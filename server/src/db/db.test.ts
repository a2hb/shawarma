import { afterAll, beforeAll, expect, test } from 'vitest';
import { migrate, tx } from './index';
import { createTestDb, type TestDb } from './testing';

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t?.drop(); });

test('the schema is in place, with pgvector', async () => {
  const tables = (await t.db.query(`select table_name from information_schema.tables where table_schema = 'public' order by 1`)).rows.map((r) => r.table_name);
  expect(tables).toEqual(expect.arrayContaining(['users', 'sessions', 'projects', 'versions', 'chat_entries', 'model_histories', 'samples', 'exports', 'usage_events', 'subscriptions', 'webhook_events', 'search_chunks', 'jobs', 'rate_limits']));
  const ext = (await t.db.query(`select extname from pg_extension`)).rows.map((r) => r.extname);
  expect(ext).toEqual(expect.arrayContaining(['vector', 'citext', 'pg_trgm']));
});

test('migrating again changes nothing', async () => {
  expect(await migrate(t.db)).toEqual([]);
});

test('a failed transaction leaves nothing behind', async () => {
  await expect(tx(t.db, async (c) => {
    await c.query(`insert into users (email) values ('a@example.com')`);
    throw new Error('boom');
  })).rejects.toThrow('boom');
  expect((await t.db.query(`select count(*)::int as n from users`)).rows[0].n).toBe(0);
});

test('every migration has a number of its own, so the order is the same everywhere', async () => {
  const { readdirSync } = await import('node:fs');
  const { MIGRATIONS_DIR } = await import('./index');
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql'));
  const numbers = files.map((f) => /^(\d{3})_[a-z0-9_]+\.sql$/.exec(f)?.[1]);
  expect(numbers.every(Boolean), files.join(', ')).toBe(true);
  expect(new Set(numbers).size).toBe(files.length);
  // the render worker's tables (031) and the agent API's.
  expect(files).toEqual(expect.arrayContaining(['030_user_issues.sql', '031_renders.sql', '032_agent_api.sql', '033_operator_mail.sql']));
});
