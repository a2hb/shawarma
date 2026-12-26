// Recurring jobs: daily purges, the daily plan sync and the hourly email scan. Each kind has exactly one waiting
// run (payload {}), kept by the database (migration 036: a unique index on the waiting run of these kinds) and by
// the worker, not by the handlers: the worker marks a run done and adds the next one in one transaction, and a run
// that failed its last try waits for the next regular time instead of stopping for good. ensureRecurring (at
// startup and every hour) adds a missing run and revives one left behind by an older server.
import type { Queryable } from '../db';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** Every recurring kind and its interval. Keep the list in step with migration 036's index. */
export const RECURRING_JOBS = {
  purge_auth: DAY,
  purge_trash: DAY,
  expire_exports: DAY,
  sync_plan: DAY,
  operator_hourly: HOUR,
} as const satisfies Record<string, number>;
export type RecurringKind = keyof typeof RECURRING_JOBS;

/** A recurring job's own run has no payload ({}); other jobs of the same kind (sync_plan for one person) are not recurring. */
export const isRecurringRun = (payload: unknown) =>
  payload !== null && typeof payload === 'object' && !Array.isArray(payload) && Object.keys(payload).length === 0;

/**
 * Makes sure each of `kinds` has one waiting run: a run that used all its tries (left by an older server) is
 * revived to run now, and a missing one is added to run now. Safe to call at any time, from any number of servers.
 */
export async function ensureRecurring(db: Queryable, kinds: readonly string[], maxAttempts = 5): Promise<void> {
  if (!kinds.length) return;
  await db.query(
    `update jobs set attempts = 0, locked_at = null, run_after = now()
     where kind = any($1::text[]) and payload = '{}'::jsonb and done_at is null and attempts >= $2`,
    [kinds, maxAttempts],
  );
  await db.query(
    `insert into jobs (kind, payload, run_after)
     select k, '{}'::jsonb, now() from unnest($1::text[]) as k
     where not exists (select 1 from jobs j where j.kind = k and j.payload = '{}'::jsonb and j.done_at is null)
     on conflict do nothing`,
    [kinds],
  );
}
