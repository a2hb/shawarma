// A small Postgres job queue (table `jobs`). Workers claim one due job at a time with
// FOR UPDATE SKIP LOCKED, so several workers (or processes) never run the same job. A failed job is
// retried later with exponential backoff until it has used `maxAttempts`; then it stays in the table
// with its last error (done_at null) for a person to look at. A job whose worker died mid-run is
// claimed again once its lock is older than `lockTimeoutMs`. A worker being stopped aborts the signal its
// handler gets: a handler that gives up because of it puts the job back at once, its try not counted, so
// the next worker (the other colour, after a deploy) starts it again without waiting for the lock timeout.
import { tx, type Db, type Queryable } from '../db';
import { log } from '../log';
import { reportError } from '../monitoring';
import { isRecurringRun } from './recurring';

/** What a handler knows about the run: its try (1-based) of `maxAttempts`, and a signal aborted when the worker stops. */
export interface JobContext { jobId: number; attempt: number; maxAttempts: number; signal: AbortSignal }
/** `ctx` is always passed by the worker (optional so a handler can be called directly, as tests do). */
export type JobHandler = (payload: any, ctx?: JobContext) => Promise<void>;
export type JobHandlers = Record<string, JobHandler>;

/**
 * Thrown by a handler whose job cannot run right now through no fault of its own (the render worker is busy with
 * something else): the job waits `ms` and runs again, its try not counted and no failure reported.
 */
export class JobLater extends Error {
  constructor(readonly ms: number, reason: string) { super(reason); }
}

export interface WorkerOptions {
  /** Wait between polls when no job is due (default 1000 ms). */
  pollMs?: number;
  /** Tries per job, the first run included (default 5). */
  maxAttempts?: number;
  /** Delay before the next try after failed attempt number `attempt` (1-based); default 2^(attempt-1) s, at most 1 h. */
  backoffMs?: (attempt: number) => number;
  /** A claimed job whose lock is older than this is considered abandoned (default 10 min). */
  lockTimeoutMs?: number;
  /** Called for each failed attempt (default: a console warning). */
  onError?: (job: { id: number; kind: string; attempts: number }, error: Error) => void;
  /** Aborted when the worker stops (startWorker sets it); passed on to the handler. */
  signal?: AbortSignal;
  /**
   * Recurring kinds and their interval in ms (jobs/recurring.ts). Their run with payload {} is followed by the next
   * one: added in the same transaction that marks the run done, or, after its last failed try, the same row waits
   * for the next regular time (tries counted again). Handlers of these kinds do not schedule themselves.
   */
  recurring?: Readonly<Record<string, number>>;
}

const defaults = {
  pollMs: 1000,
  maxAttempts: 5,
  backoffMs: (attempt: number) => Math.min(1000 * 2 ** (attempt - 1), 3_600_000),
  lockTimeoutMs: 10 * 60_000,
  onError: (job: { id: number; kind: string; attempts: number }, e: Error) => {
    log.warn('job failed', { job: job.id, kind: job.kind, attempt: job.attempts, err: e });
    reportError(e, { where: `job ${job.kind}` });
  },
};

/**
 * Adds a job; it runs as soon as a worker with a handler for `kind` is free (or after `runAfter`). Returns its id.
 * A recurring kind's run ({} payload) is added only when none is waiting (migration 036); then the waiting one's id.
 */
export async function enqueue(db: Queryable, kind: string, payload: unknown, runAfter?: Date): Promise<number> {
  const json = JSON.stringify(payload ?? null);
  const r = await db.query<{ id: number }>(
    'insert into jobs (kind, payload, run_after) values ($1, $2, coalesce($3, now())) on conflict do nothing returning id',
    [kind, json, runAfter ?? null],
  );
  if (r.rows[0]) return r.rows[0].id;
  const waiting = await db.query<{ id: number }>('select id from jobs where kind = $1 and payload = $2::jsonb and done_at is null order by id limit 1', [kind, json]);
  return waiting.rows[0]?.id ?? 0;
}

/** Claims and runs one due job whose kind has a handler. Returns whether a job was run. */
export async function runOnce(db: Db, handlers: JobHandlers, opts: WorkerOptions = {}): Promise<boolean> {
  const o = { ...defaults, ...opts };
  const kinds = Object.keys(handlers);
  if (!kinds.length) return false;
  const claimed = await db.query<{ id: number; kind: string; payload: unknown; attempts: number }>(
    `update jobs set locked_at = now(), attempts = attempts + 1
     where id = (
       select id from jobs
       where done_at is null and run_after <= now() and attempts < $1 and kind = any($2::text[])
         and (locked_at is null or locked_at < now() - make_interval(secs => $3::double precision / 1000))
       order by run_after, id
       for update skip locked
       limit 1)
     returning id, kind, payload, attempts`,
    [o.maxAttempts, kinds, o.lockTimeoutMs],
  );
  const job = claimed.rows[0];
  if (!job) return false;
  const signal = o.signal ?? new AbortController().signal;
  const everyMs = isRecurringRun(job.payload) ? o.recurring?.[job.kind] : undefined;
  try {
    await handlers[job.kind](job.payload, { jobId: job.id, attempt: job.attempts, maxAttempts: o.maxAttempts, signal });
    if (everyMs === undefined) {
      await db.query('update jobs set done_at = now(), locked_at = null, last_error = null where id = $1', [job.id]);
    } else {
      // done and the next run together: a failed update leaves neither, so a retried run never makes a second chain
      await tx(db, async (c) => {
        await c.query('update jobs set done_at = now(), locked_at = null, last_error = null where id = $1', [job.id]);
        await c.query(
          `insert into jobs (kind, payload, run_after) values ($1, '{}'::jsonb, now() + make_interval(secs => $2::double precision / 1000))
           on conflict do nothing`,
          [job.kind, everyMs],
        );
      });
    }
  } catch (e) {
    if (signal.aborted) {
      // the worker is stopping and the job gave up for it: back in the queue now, this try not counted
      await db.query('update jobs set locked_at = null, attempts = greatest(attempts - 1, 0), run_after = now() where id = $1', [job.id]);
      return true;
    }
    if (e instanceof JobLater) {
      await db.query(
        `update jobs set locked_at = null, attempts = greatest(attempts - 1, 0), last_error = $2, run_after = now() + make_interval(secs => $3::double precision / 1000) where id = $1`,
        [job.id, e.message.slice(0, 4000), e.ms],
      );
      return true;
    }
    const err = e instanceof Error ? e : new Error(String(e));
    o.onError(job, err);
    if (everyMs !== undefined && job.attempts >= o.maxAttempts) {
      // a recurring run that used all its tries is not given up: it waits for the next regular time
      await db.query(
        `update jobs set locked_at = null, attempts = 0, last_error = $2, run_after = now() + make_interval(secs => $3::double precision / 1000) where id = $1`,
        [job.id, err.message.slice(0, 4000), everyMs],
      );
      return true;
    }
    await db.query(
      `update jobs set locked_at = null, last_error = $2, run_after = now() + make_interval(secs => $3::double precision / 1000) where id = $1`,
      [job.id, err.message.slice(0, 4000), o.backoffMs(job.attempts)],
    );
  }
  return true;
}

/**
 * Runs jobs until stopped: one at a time, back to back while jobs are due, polling every `pollMs`
 * otherwise. The returned function stops the worker; it resolves once the job in hand has finished (a
 * handler that listens to its signal stops early, and its job goes back to the queue).
 */
export function startWorker(db: Db, handlers: JobHandlers, opts: WorkerOptions = {}): () => Promise<void> {
  const pollMs = opts.pollMs ?? defaults.pollMs;
  const abort = new AbortController();
  let stopped = false;
  let wake: (() => void) | null = null;
  const loop = (async () => {
    while (!stopped) {
      let ran = false;
      try {
        ran = await runOnce(db, handlers, { ...opts, signal: abort.signal });
      } catch (e) {
        // the database itself failed (restart, network): wait a poll and try again
        log.warn('job worker', { err: e });
      }
      if (ran || stopped) continue;
      await new Promise<void>((r) => {
        const timer = setTimeout(r, pollMs);
        wake = () => { clearTimeout(timer); r(); };
      });
      wake = null;
    }
  })();
  return async () => {
    stopped = true;
    abort.abort();
    (wake as (() => void) | null)?.();
    await loop;
  };
}
