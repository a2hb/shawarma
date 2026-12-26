import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { createTestDb, type TestDb } from '../db/testing';
import { enqueue, runOnce, startWorker, type JobContext } from './queue';
import { ensureRecurring, RECURRING_JOBS } from './recurring';

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t?.drop(); });
beforeEach(async () => { await t.db.query('truncate jobs'); });

const job = async (id: number) => (await t.db.query('select * from jobs where id = $1', [id])).rows[0];
const until = async (fn: () => Promise<boolean>, ms = 15_000) => {   // ends as soon as fn holds; 15 s is room for a slow CI runner
  const end = Date.now() + ms;
  while (!(await fn())) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
};

test('a job runs once with its payload and is marked done', async () => {
  const seen: unknown[] = [];
  const id = await enqueue(t.db, 'hello', { n: 1 });
  expect(await runOnce(t.db, { hello: async (p) => { seen.push(p); } })).toBe(true);
  expect(seen).toEqual([{ n: 1 }]);
  expect(await job(id)).toMatchObject({ attempts: 1, last_error: null, locked_at: null });
  expect((await job(id)).done_at).toBeInstanceOf(Date);
  expect(await runOnce(t.db, { hello: async () => { seen.push('again'); } })).toBe(false);
  expect(seen).toHaveLength(1);
});

test('runAfter delays a job; kinds without a handler are left for other workers', async () => {
  await enqueue(t.db, 'later', {}, new Date(Date.now() + 60_000));
  const other = await enqueue(t.db, 'someone-else', {});
  expect(await runOnce(t.db, { later: async () => {} })).toBe(false);
  expect(await job(other)).toMatchObject({ attempts: 0, done_at: null });
});

test('a failing job is retried with exponential backoff, then given up after maxAttempts', async () => {
  const id = await enqueue(t.db, 'flaky', {});
  const handlers = { flaky: async () => { throw new Error('nope'); } };
  const opts = { maxAttempts: 3, backoffMs: (attempt: number) => 1000 * 2 ** (attempt - 1) };
  // the database sets run_after on its own clock, so measure on that clock too (the two can differ by ~100 ms)
  const dbNow = async () => ((await t.db.query('select clock_timestamp() as n')).rows[0].n as Date).getTime();
  const before = await dbNow();
  await runOnce(t.db, handlers, opts);
  let j = await job(id);
  expect(j).toMatchObject({ attempts: 1, last_error: 'nope', done_at: null, locked_at: null });
  expect(j.run_after.getTime() - before).toBeGreaterThanOrEqual(900);
  expect(j.run_after.getTime() - before).toBeLessThan(5000);
  // not due yet
  expect(await runOnce(t.db, handlers, opts)).toBe(false);
  await t.db.query('update jobs set run_after = now() where id = $1', [id]);
  await runOnce(t.db, handlers, opts);
  j = await job(id);
  expect(j.attempts).toBe(2);
  expect(j.run_after.getTime() - (await dbNow())).toBeGreaterThan(1500);   // 2 s on the second failure
  await t.db.query('update jobs set run_after = now() where id = $1', [id]);
  await runOnce(t.db, handlers, opts);
  await t.db.query('update jobs set run_after = now() where id = $1', [id]);
  expect(await runOnce(t.db, handlers, opts)).toBe(false);   // three attempts used: given up
  expect(await job(id)).toMatchObject({ attempts: 3, last_error: 'nope', done_at: null });
});

test('two workers never run the same job (FOR UPDATE SKIP LOCKED)', async () => {
  const n = 30;
  for (let i = 0; i < n; i++) await enqueue(t.db, 'count', { i });
  const runs: number[] = [];
  const handlers = { count: async (p: { i: number }) => { runs.push(p.i); await new Promise((r) => setTimeout(r, 5)); } };
  const stops = [startWorker(t.db, handlers, { pollMs: 10 }), startWorker(t.db, handlers, { pollMs: 10 }), startWorker(t.db, handlers, { pollMs: 10 })];
  await until(async () => (await t.db.query('select count(*)::int as c from jobs where done_at is not null')).rows[0].c === n);
  await Promise.all(stops.map((s) => s()));
  expect(runs.sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i));
});

test('a job locked by a crashed worker is picked up again after the lock timeout', async () => {
  const id = await enqueue(t.db, 'stuck', {});
  await t.db.query(`update jobs set locked_at = now() - interval '1 hour', attempts = 1 where id = $1`, [id]);
  let ran = false;
  expect(await runOnce(t.db, { stuck: async () => { ran = true; } }, { lockTimeoutMs: 60_000 })).toBe(true);
  expect(ran).toBe(true);
  expect(await job(id)).toMatchObject({ attempts: 2 });
});

test('stop() waits for the running job and then the worker takes no more', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const done: string[] = [];
  await enqueue(t.db, 'slow', { k: 'a' });
  const stop = startWorker(t.db, { slow: async (p: { k: string }) => { await gate; done.push(p.k); } }, { pollMs: 10 });
  await until(async () => (await t.db.query('select count(*)::int as c from jobs where locked_at is not null')).rows[0].c === 1);
  const stopped = stop();
  await enqueue(t.db, 'slow', { k: 'b' });
  release();
  await stopped;
  expect(done).toEqual(['a']);
  expect((await t.db.query(`select count(*)::int as c from jobs where done_at is null`)).rows[0].c).toBe(1);
});

test('a handler learns its attempt number and the attempts it has in all', async () => {
  const seen: { attempt: number; maxAttempts: number; jobId: number }[] = [];
  const id = await enqueue(t.db, 'count-me', {});
  const handlers = { 'count-me': async (_p: unknown, ctx?: JobContext) => { seen.push({ attempt: ctx!.attempt, maxAttempts: ctx!.maxAttempts, jobId: ctx!.jobId }); throw new Error('again'); } };
  await runOnce(t.db, handlers, { maxAttempts: 2, onError: () => {} });
  await t.db.query('update jobs set run_after = now() where id = $1', [id]);
  await runOnce(t.db, handlers, { maxAttempts: 2, onError: () => {} });
  expect(seen).toEqual([{ attempt: 1, maxAttempts: 2, jobId: id }, { attempt: 2, maxAttempts: 2, jobId: id }]);
});

test('stop() aborts a job that listens to its signal: the job goes back to the queue with its attempt not counted', async () => {
  const errors: string[] = [];
  const id = await enqueue(t.db, 'long', {});
  const stop = startWorker(t.db, {
    long: (_p: unknown, ctx?: JobContext) => new Promise<void>((_resolve, reject) => {
      ctx!.signal.addEventListener('abort', () => reject(new Error('aborted')));
    }),
  }, { pollMs: 10, onError: (_j, e) => { errors.push(e.message); } });
  await until(async () => (await job(id)).locked_at !== null);
  await stop();
  // released at once (another worker may take it now), not counted as a failed try, no error reported
  expect(await job(id)).toMatchObject({ attempts: 0, locked_at: null, done_at: null, last_error: null });
  expect((await job(id)).run_after.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
  expect(errors).toEqual([]);
  // the next worker runs it
  let ran = false;
  expect(await runOnce(t.db, { long: async () => { ran = true; } })).toBe(true);
  expect(ran).toBe(true);
});

const waiting = async (kind: string) => (await t.db.query(`select id, attempts, run_after, last_error from jobs where kind = $1 and payload = '{}'::jsonb and done_at is null order by id`, [kind])).rows;
const recurring = { recurring: RECURRING_JOBS, backoffMs: () => 0 };

test('a recurring job that fails every try is not given up: it waits for its next regular run', async () => {
  await ensureRecurring(t.db, ['purge_auth']);
  const handlers = { purge_auth: async () => { throw new Error('column gone'); } };
  for (let i = 0; i < 5; i++) expect(await runOnce(t.db, handlers, recurring)).toBe(true);
  const [w, ...more] = await waiting('purge_auth');
  expect(more).toHaveLength(0);
  expect(w).toMatchObject({ attempts: 0, last_error: 'column gone' });
  expect(w.run_after.getTime() - Date.now()).toBeGreaterThan(23 * 3600_000);
  // a later success adds the next day's run in the same step
  await t.db.query('update jobs set run_after = now() where id = $1', [w.id]);
  expect(await runOnce(t.db, { purge_auth: async () => {} }, recurring)).toBe(true);
  const [next, ...extra] = await waiting('purge_auth');
  expect(extra).toHaveLength(0);
  expect(next.id).not.toBe(w.id);
  expect(next.run_after.getTime() - Date.now()).toBeGreaterThan(23 * 3600_000);
});

test('ensureRecurring revives a run that used all its tries (an older server), and adds a missing one only once', async () => {
  const dead = await enqueue(t.db, 'purge_trash', {});
  await t.db.query('update jobs set attempts = 5 where id = $1', [dead]);
  await ensureRecurring(t.db, ['purge_trash', 'expire_exports']);
  await ensureRecurring(t.db, ['purge_trash', 'expire_exports']);
  expect(await waiting('purge_trash')).toMatchObject([{ id: dead, attempts: 0 }]);
  expect(await waiting('expire_exports')).toHaveLength(1);
});

test('a run retried after it already queued its next run leaves one chain, not two', async () => {
  const first = await enqueue(t.db, 'operator_hourly', {});
  let tries = 0;
  // like operator_hourly: it queues its next run itself, then (the first time) its run is not marked done
  const handlers = {
    operator_hourly: async () => {
      await enqueue(t.db, 'operator_hourly', {}, new Date(Date.now() + 3600_000));
      if (tries++ === 0) throw new Error('database blip after the next run was queued');
    },
  };
  expect(await runOnce(t.db, handlers, recurring)).toBe(true);
  expect(await runOnce(t.db, handlers, recurring)).toBe(true);
  expect((await job(first)).done_at).toBeInstanceOf(Date);
  expect(await waiting('operator_hourly')).toHaveLength(1);
  // and a recurring kind's run is never added twice
  await enqueue(t.db, 'operator_hourly', {});
  expect(await waiting('operator_hourly')).toHaveLength(1);
});
