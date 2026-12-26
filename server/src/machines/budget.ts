// The machines' money for the month. Every machine's model turns are booked as the `machine` cost kind
// (usage_events.audience, migration 065); what turns in flight may still cost is held in the machines' day rows
// (daily_track_runs, machine_runs). The daily track, the library pages and the loop pack check this before each
// turn.
import type { Queryable } from '../db';
import { setting, SETTINGS } from '../appSettings/store';

export const MACHINES_MONTH_CAP_USD: number = SETTINGS.machinesMonthUsd.default;

export function machinesMonthCap(env: NodeJS.ProcessEnv = process.env): number {
  return setting('machinesMonthUsd', env);
}

export const monthStartOf = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

/** What the machines spent this calendar month (UTC) and what their turns in flight may still cost. */
export async function machinesMonth(db: Queryable, now: Date): Promise<{ spentUsd: number; heldUsd: number }> {
  const start = monthStartOf(now);
  const day = start.toISOString().slice(0, 10);
  const r = (await db.query<{ spent: number; held: number }>(
    `select (select coalesce(sum(cost_usd), 0) from usage_events where audience = 'machine' and created_at >= $1 and created_at <= $2)::float8 as spent,
            ((select coalesce(sum(held_usd), 0) from daily_track_runs where day >= $3::date)
             + (select coalesce(sum(held_usd), 0) from machine_runs where day >= $3::date))::float8 as held`, [start, now, day])).rows[0];
  return { spentUsd: r.spent, heldUsd: r.held };
}

/** Whether a turn that may cost `estimateUsd` would take the machines past the month's budget. */
export async function overMonthCap(db: Queryable, now: Date, estimateUsd: number, capUsd = machinesMonthCap()): Promise<boolean> {
  const m = await machinesMonth(db, now);
  return m.spentUsd + m.heldUsd + estimateUsd > capUsd;
}
