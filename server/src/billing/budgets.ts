// The daily AI budgets (migration 024), set by the operator in the admin view's Money tab. Four pools, each
// counted per UTC day in dollars of model cost:
//   visitor  songs made before signing up (no account; demo/tryRoutes.ts)
//   free     Free's free replies, everyone's together
//   trial    everyone on Pro's trial together
//   global   everyone not paying, together: the backstop over the three (paying Pro is bounded by its own
//            monthly allowance and never counts here)
// A pool's budget today = its daily amount + the extra amounts (boosts) that cover today. Extra money on any
// pool also raises the global backstop by the same amount, so a boost is never eaten by it. A missing row
// falls back to the environment's old caps (FREE_TASTE_DAILY_CAP_USD, TRIAL_DAILY_CAP_USD, GLOBAL_DAILY_CAP_USD).
import type { Queryable } from '../db';
import type { SpendLimits } from './spend';

export const POOLS = ['visitor', 'free', 'trial', 'global'] as const;
export type Pool = typeof POOLS[number];
export const isPool = (s: unknown): s is Pool => typeof s === 'string' && (POOLS as readonly string[]).includes(s);

/** Who a cost was for (usage_events.audience). */
/** `machine`: spent by the product itself, for nobody's request (the come-back mail's new version; migration 065). */
export const AUDIENCES = ['paid', 'comp', 'trial', 'free', 'visitor', 'machine'] as const;
export type Audience = typeof AUDIENCES[number];

/** The most one day's amount or one boost may be, per pool (a typo guard, not a policy). */
export const MAX_USD = 500;
/** The longest a boost may run, in days. */
export const MAX_BOOST_DAYS = 60;

export interface Boost { id: number; pool: Pool; extraUsd: number; startsOn: string; endsOn: string; note: string | null; createdBy: string; createdAt: string }
export interface PoolBudget { pool: Pool; dailyUsd: number; boostUsd: number; todayUsd: number }

export const dayOf = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (day: string, n: number) => dayOf(new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5));

/** Each pool's daily amount, its boosts covering `now`'s UTC day, and the sum: today's budget. */
export async function budgetsToday(db: Queryable, fallback: SpendLimits, now: Date): Promise<Record<Pool, PoolBudget>> {
  const day = dayOf(now);
  const [rows, boosts] = await Promise.all([
    db.query<{ pool: Pool; daily: number }>('select pool, daily_usd::float8 as daily from daily_budgets'),
    db.query<{ pool: Pool; extra: number }>(
      `select pool, sum(extra_usd)::float8 as extra from budget_boosts
       where cancelled_at is null and starts_on <= $1::date and ends_on >= $1::date group by pool`, [day]),
  ]);
  const env: Record<Pool, number> = { visitor: fallback.visitorCapUsd ?? 1, free: fallback.tasteCapUsd, trial: fallback.trialCapUsd, global: fallback.globalCapUsd };
  const daily = (p: Pool) => rows.rows.find((r) => r.pool === p)?.daily ?? env[p];
  const extra = (p: Pool) => boosts.rows.find((r) => r.pool === p)?.extra ?? 0;
  const allExtra = boosts.rows.reduce((s, r) => s + r.extra, 0);
  const out = {} as Record<Pool, PoolBudget>;
  for (const p of POOLS) {
    // extra money anywhere also lifts the backstop over everyone not paying
    const boostUsd = p === 'global' ? allExtra : extra(p);
    out[p] = { pool: p, dailyUsd: daily(p), boostUsd, todayUsd: daily(p) + boostUsd };
  }
  return out;
}

/** The caps spendRefusal checks against today: the operator's budgets (or the environment's when unset). */
export async function limitsToday(db: Queryable, fallback: SpendLimits, now: Date): Promise<SpendLimits> {
  const b = await budgetsToday(db, fallback, now);
  return { globalCapUsd: b.global.todayUsd, trialCapUsd: b.trial.todayUsd, tasteCapUsd: b.free.todayUsd, visitorCapUsd: b.visitor.todayUsd };
}

export class BudgetError extends Error {
  constructor(message: string, readonly status: 400 | 404 = 400) { super(message); }
}

const amount = (raw: unknown, what: string, min: number): number => {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
  if (!Number.isFinite(n) || n < min || n > MAX_USD) throw new BudgetError(`${what} must be between $${min} and $${MAX_USD}`);
  return Math.round(n * 100) / 100;
};

/** Sets a pool's daily amount (from the next check on; today's spend is kept). */
export async function setDailyBudget(db: Queryable, pool: unknown, dailyUsd: unknown, by: string): Promise<number> {
  if (!isPool(pool)) throw new BudgetError('Unknown budget');
  const usd = amount(dailyUsd, 'A daily amount', 0);
  await db.query(
    `insert into daily_budgets (pool, daily_usd, updated_at, updated_by) values ($1, $2, now(), $3)
     on conflict (pool) do update set daily_usd = excluded.daily_usd, updated_at = now(), updated_by = excluded.updated_by`,
    [pool, usd, by],
  );
  return usd;
}

/** Adds `extraUsd` a day to a pool for `days` UTC days starting today. */
export async function addBoost(db: Queryable, input: { pool: unknown; extraUsd: unknown; days: unknown; note?: unknown }, by: string, now: Date): Promise<Boost> {
  if (!isPool(input.pool)) throw new BudgetError('Unknown budget');
  const extra = amount(input.extraUsd, 'An extra amount', 0.5);
  const days = typeof input.days === 'number' ? input.days : Number(input.days ?? 1);
  if (!Number.isInteger(days) || days < 1 || days > MAX_BOOST_DAYS) throw new BudgetError(`Days must be a whole number from 1 to ${MAX_BOOST_DAYS}`);
  const note = typeof input.note === 'string' && input.note.trim() ? input.note.trim().slice(0, 120) : null;
  const start = dayOf(now);
  const r = await db.query<BoostRow>(
    `insert into budget_boosts (pool, extra_usd, starts_on, ends_on, note, created_by) values ($1, $2, $3, $4, $5, $6)
     returning ${BOOST_COLS}`,
    [input.pool, extra, start, addDays(start, days - 1), note, by],
  );
  return boostOf(r.rows[0]);
}

/** Stops a boost from now on (today's spend already counted against it stays counted). */
export async function cancelBoost(db: Queryable, id: number): Promise<void> {
  const r = await db.query('update budget_boosts set cancelled_at = now() where id = $1 and cancelled_at is null', [id]);
  if (!r.rowCount) throw new BudgetError('No such extra amount, or it was cancelled already', 404);
}

/** Boosts that cover today or start later, soonest first. */
export async function activeBoosts(db: Queryable, now: Date): Promise<Boost[]> {
  const r = await db.query<BoostRow>(
    `select ${BOOST_COLS} from budget_boosts where cancelled_at is null and ends_on >= $1::date order by starts_on, id`, [dayOf(now)]);
  return r.rows.map(boostOf);
}

type BoostRow = { id: string; pool: Pool; extra: number; starts_on: string; ends_on: string; note: string | null; created_by: string; created_at: Date };
const BOOST_COLS = `id, pool, extra_usd::float8 as extra, to_char(starts_on, 'YYYY-MM-DD') as starts_on, to_char(ends_on, 'YYYY-MM-DD') as ends_on, note, created_by, created_at`;
const boostOf = (r: BoostRow): Boost => ({
  id: Number(r.id), pool: r.pool, extraUsd: r.extra, startsOn: r.starts_on, endsOn: r.ends_on, note: r.note, createdBy: r.created_by, createdAt: r.created_at.toISOString(),
});
