// The machines' runs as jobs of their own: the daily track, the library and the loop pack each run as a
// `machines_run` job, one per machine and hour, in a worker of their own (index.ts), not inside the hourly scan. So
// a long machine run never holds up the emails, the come-back mail or push, and never outlasts the job's lock:
//   - the hourly scan only adds a run of each machine that is on (enqueueMachineRuns), unless one already waits or runs
//     (a lock and "none waiting" in one transaction, so two servers add one); each run is safe to repeat (the day's
//     turns and money are claimed in the database);
//   - a run has a time budget (MACHINE_RUN_BUDGET_MS): when it is used, no new model turn starts and the one in flight
//     finishes (a turn, its checks and its render take a few minutes at most);
//   - the machines' worker claims with a lock far longer than budget + one turn (MACHINE_LOCK_MS), so the other colour
//     never takes the same run during a deploy; the job queue's FOR UPDATE SKIP LOCKED gives a run to one worker only;
//   - a worker that stops aborts the run's signal: the turn and its render are given up and the job goes back at once.
import { tx, type Queryable, type Db } from '../db';
import type { JobHandler } from '../jobs/queue';
import { log } from '../log';
import type { MachineRunOptions } from '../daily/machine';

export const MACHINES_JOB = 'machines_run';
export const MACHINE_NAMES = ['daily', 'library', 'loop'] as const;
export type MachineName = (typeof MACHINE_NAMES)[number];
/** A run's own time: after it, no new turn starts. */
export const MACHINE_RUN_BUDGET_MS = 6 * 60_000;
/** Tries per run (the job queue's default): a run that used them all no longer counts as waiting. */
export const MACHINE_MAX_ATTEMPTS = 5;
/** The machines' worker's lock: budget + the longest turn (about 4 minutes) with room to spare. */
export const MACHINE_LOCK_MS = 20 * 60_000;

/** Adds a run of each machine named (the ones that are on), unless one already waits or runs; from any server. */
export async function enqueueMachineRuns(db: Db, names: readonly MachineName[]): Promise<void> {
  for (const machine of names) {
    const payload = JSON.stringify({ machine });
    await tx(db, async (c: Queryable) => {
      await c.query('select pg_advisory_xact_lock(hashtext($1))', [`${MACHINES_JOB}:${payload}`]);
      await c.query(
        `insert into jobs (kind, payload, run_after) select $1, $2::jsonb, now()
         where not exists (select 1 from jobs where kind = $1 and payload = $2::jsonb and done_at is null and attempts < $3)`,
        [MACHINES_JOB, payload, MACHINE_MAX_ATTEMPTS]);
    });
  }
}

export type MachineRuns = Partial<Record<MachineName, (o: MachineRunOptions) => Promise<unknown>>>;

/** A machine as the app has it: its switch and its run. */
export interface MachineSource { config: { on: boolean }; run(o: MachineRunOptions): Promise<unknown> }

/**
 * The runs of the machines that are on, or null when none is: then no machines' worker is started (index.ts) and the
 * hourly scan adds no run, so switches off cost nothing, not even a poll. The switches are read once, at start.
 */
export function machineRunsOn(m: Partial<Record<MachineName, MachineSource | null | undefined>>): MachineRuns | null {
  const runs: MachineRuns = {};
  for (const name of MACHINE_NAMES) {
    const x = m[name];
    if (x?.config.on) runs[name] = (o) => x.run(o);
  }
  return Object.keys(runs).length ? runs : null;
}

/**
 * The machines as their switches stand now (Admin, Settings: a switch can change while the server runs). `on()` names
 * the machines that are on at this moment and starts the machines' worker (`start`, given every machine's run) the
 * first time one is; a run whose machine was switched off meanwhile does nothing (each run reads its switch). Every
 * machine off at start and never switched on: no worker, no poll, so the switches off still cost nothing.
 */
export function liveMachines(m: Partial<Record<MachineName, MachineSource | null | undefined>>, start: (runs: MachineRuns) => () => Promise<void>) {
  const runs: MachineRuns = {};
  for (const name of MACHINE_NAMES) {
    const x = m[name];
    if (x) runs[name] = (o) => x.run(o);
  }
  let stop: (() => Promise<void>) | null = null;
  return {
    on(): MachineName[] {
      const on = MACHINE_NAMES.filter((n) => m[n]?.config.on);
      if (on.length && !stop) stop = start(runs);
      return on;
    },
    get started(): boolean { return stop !== null; },
    async stop(): Promise<void> { await stop?.(); },
  };
}

/** How long finished runs (done, or out of tries) are kept: the daily cleanup (purge_auth) removes older ones. */
export const MACHINE_RUNS_KEPT_DAYS = 7;

/** Removes finished machine runs older than MACHINE_RUNS_KEPT_DAYS; never one that waits or runs. */
export async function purgeMachineRuns(db: Queryable): Promise<number> {
  const r = await db.query(
    `delete from jobs where kind = $1 and (done_at is not null or attempts >= $2) and locked_at is null
       and coalesce(done_at, run_after) < now() - make_interval(days => $3)`, [MACHINES_JOB, MACHINE_MAX_ATTEMPTS, MACHINE_RUNS_KEPT_DAYS]);
  return r.rowCount ?? 0;
}

/** The machines' job: runs the payload's machine with the job's signal and a time budget. */
export function machinesRunHandler(runs: MachineRuns, o: { budgetMs?: number; clock?: () => number } = {}): JobHandler {
  const budget = o.budgetMs ?? MACHINE_RUN_BUDGET_MS;
  const clock = o.clock ?? Date.now;
  return async (payload, ctx) => {
    const name = (payload as { machine?: string } | null)?.machine as MachineName | undefined;
    const run = name ? runs[name] : undefined;
    if (!run) { log.warn('machines job for no machine here', { machine: name ?? null }); return; }
    const start = clock();
    const timeUp = () => clock() - start >= budget;
    const result = await run({ ...(ctx?.signal ? { signal: ctx.signal } : {}), timeUp });
    if (timeUp()) log.info('machine run used its time; the rest waits for the next hour', { machine: name, result });
  };
}
