// The machines' runs as jobs of their own (machines/jobs.ts): added by the hourly scan once (from any number of
// servers), never run inside it; one worker per run; a run that takes too long stops taking new turns; the worker's
// stop reaches the render.
import { expect, test } from 'vitest';
import { operatorHourlyHandler } from '../email/jobs';
import { Mailer, type MailClient } from '../email/mailer';
import { runOnce } from '../jobs/queue';
import { listenWith } from '../daily/machine';
import { loopRenderer } from '../library/machine';
import { useKit } from '../testkit';
import { enqueueMachineRuns, liveMachines, MACHINE_LOCK_MS, MACHINE_MAX_ATTEMPTS, MACHINES_JOB, machineRunsOn, machinesRunHandler, purgeMachineRuns } from './jobs';

const kit = useKit();
const runs = async () => (await kit().db.query<{ payload: { machine: string }; done: boolean; attempts: number }>(
  `select payload, done_at is not null as done, attempts from jobs where kind = $1 order by id`, [MACHINES_JOB])).rows;

test('the hourly scan only adds the runs of the machines that are on, once each, from two servers at once; it runs none itself', async () => {
  const client: MailClient = { emails: { async send() { return { data: { id: 'x' }, error: null }; } } };
  const mailer = new Mailer({ db: kit().db, client, publicUrl: 'http://localhost:5173' });
  const scan = operatorHourlyHandler(kit().db, mailer, () => new Date(), undefined, undefined, () => ['daily', 'loop']);
  await Promise.all([scan({}), scan({}), enqueueMachineRuns(kit().db, ['daily', 'loop'])]);
  expect((await runs()).map((r) => r.payload.machine).sort()).toEqual(['daily', 'loop']);
  // done: the next scan adds a new one; one that used all its tries does not block it either
  await kit().db.query(`update jobs set done_at = now() where kind = $1 and payload->>'machine' = 'daily'`, [MACHINES_JOB]);
  await kit().db.query(`update jobs set attempts = $2 where kind = $1 and payload->>'machine' = 'loop'`, [MACHINES_JOB, MACHINE_MAX_ATTEMPTS]);
  await scan({});
  expect((await runs()).filter((r) => !r.done && r.attempts < MACHINE_MAX_ATTEMPTS).map((r) => r.payload.machine).sort()).toEqual(['daily', 'loop']);
});

test('one worker per run: two workers claim at once, the run happens once; the other colour cannot take it while it runs', async () => {
  await enqueueMachineRuns(kit().db, ['library']);
  let calls = 0;
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  const handlers = { [MACHINES_JOB]: machinesRunHandler({ library: async () => { calls++; await held; } }) };
  const opts = { lockTimeoutMs: MACHINE_LOCK_MS };
  const a = runOnce(kit().db, handlers, opts);
  const b = runOnce(kit().db, handlers, opts);
  // while the first runs, a third worker finds nothing to claim
  await expect.poll(() => calls).toBe(1);
  expect(await runOnce(kit().db, handlers, opts)).toBe(false);
  release();
  expect((await Promise.all([a, b])).filter(Boolean)).toHaveLength(1);
  expect(calls).toBe(1);
  expect((await runs())[0].done).toBe(true);
});

test('a run that takes too long stops taking new turns when its time is used (the turn in flight finishes); the signal is the job\'s', async () => {
  let t = 0;
  const turns: number[] = [];
  let signal: AbortSignal | undefined;
  const handler = machinesRunHandler({
    daily: async (o) => {
      signal = o.signal;
      for (let k = 0; k < 10 && !o.timeUp?.(); k++) { turns.push(k); t += 4 * 60_000; }   // each turn: 4 minutes
    },
  }, { budgetMs: 6 * 60_000, clock: () => t });
  const ac = new AbortController();
  await handler({ machine: 'daily' }, { jobId: 1, attempt: 1, maxAttempts: 5, signal: ac.signal });
  expect(turns).toEqual([0, 1]);
  expect(signal).toBe(ac.signal);
  // the budget and one turn stay well inside the worker's lock
  expect(6 * 60_000 + 4 * 60_000).toBeLessThan(MACHINE_LOCK_MS);
});

test('the worker\'s stop reaches the render: the listen check and the loop render pass the signal on', async () => {
  const seen: (AbortSignal | undefined)[] = [];
  const render = async (_req: unknown, o: { onPcm: (b: Buffer) => unknown; signal?: AbortSignal }) => {
    seen.push(o.signal);
    await o.onPcm(Buffer.from(new Float32Array([0.5, 0.5, 0.5, 0.5]).buffer));
    return { seconds: 1, missing: [], cps: 0.5, sampleRate: 8000 } as never;
  };
  const ac = new AbortController();
  await listenWith(render as never)('s("bd")', 5, ac.signal);
  await loopRenderer(render as never)('s("bd")', 4, ac.signal);
  expect(seen).toEqual([ac.signal, ac.signal]);
});

test('the machines\' worker exists only when a machine is on: the runs of the machines that are on, or none', () => {
  const m = (on: boolean) => ({ config: { on }, run: async () => ({}) });
  expect(machineRunsOn({ daily: m(false), library: m(false), loop: m(false) })).toBeNull();
  expect(machineRunsOn({})).toBeNull();
  expect(Object.keys(machineRunsOn({ daily: m(false), library: m(true), loop: null })!)).toEqual(['library']);
});

test('finished machine runs older than 7 days are purged; waiting, running and recent ones are kept', async () => {
  const add = (payload: object, sql: string) => kit().db.query(`insert into jobs (kind, payload, run_after, attempts, locked_at, done_at) values ($1, $2::jsonb, ${sql}) returning id`, [MACHINES_JOB, JSON.stringify(payload)]);
  await add({ machine: 'daily', n: 1 }, `now() - interval '9 days', 1, null, now() - interval '9 days'`);          // done, old: purged
  await add({ machine: 'daily', n: 2 }, `now() - interval '9 days', ${MACHINE_MAX_ATTEMPTS}, null, null`);         // out of tries, old: purged
  await add({ machine: 'daily', n: 3 }, `now() - interval '2 days', 1, null, now() - interval '2 days'`);          // done, recent: kept
  await add({ machine: 'library', n: 4 }, `now() - interval '9 days', 1, null, null`);                             // waiting (a retry): kept
  await add({ machine: 'loop', n: 5 }, `now() - interval '9 days', ${MACHINE_MAX_ATTEMPTS}, now(), null`);         // running its last try: kept
  await kit().db.query(`insert into jobs (kind, payload, run_after, done_at) values ('send_email', '{}'::jsonb, now() - interval '30 days', now() - interval '30 days')`);
  expect(await purgeMachineRuns(kit().db)).toBe(2);
  expect((await kit().db.query<{ n: number }>(`select (payload->>'n')::int as n from jobs where kind = $1 order by 1`, [MACHINES_JOB])).rows.map((r) => r.n)).toEqual([3, 4, 5]);
  expect((await kit().db.query(`select 1 from jobs where kind = 'send_email'`)).rowCount).toBe(1);
});

test('liveMachines: the machines on now (a switch changed in Settings counts at once); the worker starts the first time one is on, once', async () => {
  const daily = { config: { on: false }, run: async () => 'd' };
  const loop = { config: { on: false }, run: async () => 'l' };
  const started: string[][] = [];
  let stopped = 0;
  const m = liveMachines({ daily, loop, library: null }, (runs) => { started.push(Object.keys(runs)); return async () => { stopped += 1; }; });
  expect(m.on()).toEqual([]);
  expect(m.started).toBe(false);
  daily.config.on = true;
  expect(m.on()).toEqual(['daily']);
  loop.config.on = true;
  expect(m.on()).toEqual(['daily', 'loop']);
  daily.config.on = false;
  expect(m.on()).toEqual(['loop']);
  // one worker, with every machine's run (a run whose switch went off reads it and does nothing)
  expect(started).toEqual([['daily', 'loop']]);
  await m.stop();
  expect(stopped).toBe(1);
});
