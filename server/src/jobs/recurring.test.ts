import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { MIGRATIONS_DIR } from '../db';
import { createTestDb, type TestDb } from '../db/testing';
import { RECURRING_JOBS } from './recurring';

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t?.drop(); });

test('migration 036 revives used-up runs, closes second chains, and its index covers every recurring kind', async () => {
  const sql = await readFile(path.join(MIGRATIONS_DIR, '036_recurring_jobs.sql'), 'utf8');
  for (const kind of Object.keys(RECURRING_JOBS)) expect(sql, kind).toContain(`'${kind}'`);
  // the state before the migration: two chains of the hourly scan, a used-up daily purge, a sync for one person
  await t.db.query('drop index jobs_one_waiting_recurring');
  await t.db.query(`insert into jobs (kind, payload, run_after) values
    ('operator_hourly', '{}', now() + interval '10 minutes'), ('operator_hourly', '{}', now() + interval '20 minutes'),
    ('purge_auth', '{}', now() - interval '2 days'), ('sync_plan', '{"userId": "u1"}', now()), ('sync_plan', '{"userId": "u2"}', now())`);
  await t.db.query(`update jobs set attempts = 5 where kind = 'purge_auth'`);
  await t.db.query(sql);
  const rows = (await t.db.query(`select kind, attempts, done_at is null as waiting from jobs order by id`)).rows;
  expect(rows).toEqual([
    { kind: 'operator_hourly', attempts: 0, waiting: true },
    { kind: 'operator_hourly', attempts: 0, waiting: false },
    { kind: 'purge_auth', attempts: 0, waiting: true },
    { kind: 'sync_plan', attempts: 0, waiting: true },
    { kind: 'sync_plan', attempts: 0, waiting: true },
  ]);
  // one waiting run per recurring kind from now on (payload {} only)
  for (const kind of Object.keys(RECURRING_JOBS)) {
    await t.db.query(`delete from jobs where kind = $1`, [kind]);
    await t.db.query(`insert into jobs (kind, payload) values ($1, '{}')`, [kind]);
    await expect(t.db.query(`insert into jobs (kind, payload) values ($1, '{}')`, [kind]), kind).rejects.toThrow(/unique/);
  }
});
