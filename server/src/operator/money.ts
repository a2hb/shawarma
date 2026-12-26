// The admin view's Money tab (GET /api/admin/money): where the AI money goes, by who it was for, and the
// daily budgets the operator sets (billing/budgets.ts). Who a cost was for (usage_events.audience):
//   paid     paying Pro (its own monthly allowance bounds it; no daily budget)
//   comp     Pro given by the operator (comped), or a past-due grace
//   trial    people on Pro's 7-day trial
//   free     signed up on Free, using the free replies
//   visitor  no account yet: a track made before signing up
//   machine  spent by the product itself (the come-back mail's versions, the daily track): split by machine in `machines`
// Rows from before migration 024 were labelled by what each person is now. usage_events has one row per model call
// (each round of a turn, the router, the palette), so the counts are named modelCalls; chat turns are the routed
// requests (route_events) and visitor tracks the visitor_songs rows. The house's own accounts (houseEmails) are left
// out of today's and the 30 days' numbers and shown apart as houseUsd; the month counts every call, as the Anthropic
// limit does.
import type { Queryable } from '../db';
import { houseEmails } from './funnel';
import { activeBoosts, AUDIENCES, budgetsToday, dayOf, POOLS, type Audience, type Boost, type Pool } from '../billing/budgets';
import { spentTodayUtc, type SpendLimits } from '../billing/spend';
import { DAILY_VISITOR_ID } from '../daily/machine';
import { LIBRARY_VISITOR_ID, LOOP_VISITOR_ID } from '../library/machine';

export interface PoolToday { pool: Pool; dailyUsd: number; boostUsd: number; budgetUsd: number; spentUsd: number }

export interface MoneyReport {
  /** Today (UTC): each budget with what it has spent, and the spend by audience (paid included). */
  today: {
    day: string; pools: PoolToday[]; byAudience: Record<Audience, number>;
    /** usage_events rows: one per model call (a round, a router call), not one per reply. */
    modelCalls: Record<Audience, number>;
    /** Chat turns: requests the router sent to a model. */
    chatTurns: number;
    /** Tracks made before sign-up. */
    visitorTracks: number;
    /** What the house's own accounts spent today (left out of byAudience and modelCalls). */
    houseUsd: number;
  };
  /** Extra amounts that cover today or start later. */
  boosts: Boost[];
  /** The last 30 UTC days, today last: cost by audience. */
  daily: { day: string; byAudience: Record<Audience, number> }[];
  /**
   * This calendar month: cost by audience, the Anthropic workspace's limit, the pace forecast, and the most the
   * non-paying budgets could add if every one of them is used up every day left: the backstop's daily amount plus the
   * boosts that cover each of those days.
   */
  month: { spentUsd: number; byAudience: Record<Audience, number>; limitUsd: number; forecastUsd: number; worstCaseUsd: number; day: number; daysInMonth: number };
  /**
   * The `machine` kind split by machine, today and this month: the come-back mail's versions (email/comeback.ts), the
   * daily track (daily/machine.ts), the library pages and the loop pack (library/machine.ts), each on its own line in
   * the Money tab. Counted from visitor_id.
   */
  machines: { today: MachineSpend; month: MachineSpend };
}
export interface MachineSpend { comeback: number; daily: number; library: number; loop: number }

const zero = (): Record<Audience, number> => Object.fromEntries(AUDIENCES.map((a) => [a, 0])) as Record<Audience, number>;
const fill = (rows: { audience: string | null; cost: number }[]): Record<Audience, number> => {
  const out = zero();
  // an unlabelled row (written by the release before 024 while both ran) is counted as paid
  for (const r of rows) out[(AUDIENCES as readonly string[]).includes(r.audience ?? '') ? (r.audience as Audience) : 'paid'] += r.cost;
  return out;
};

/** True when the row is the house's own (a signed-in house account); `p` is the parameter holding their emails. */
const isHouse = (p: string) => `exists (select 1 from users hu where hu.id = usage_events.user_id and lower(hu.email) = any(${p}::text[]))`;

export async function moneyReport(db: Queryable, envLimits: SpendLimits, now: Date, limitUsd: number,
  house: ReadonlySet<string> = houseEmails()): Promise<MoneyReport> {
  const h = [...house];
  const dayStart = new Date(`${dayOf(now)}T00:00:00Z`);
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const first = new Date(dayStart.getTime() - 29 * 864e5);
  const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const tomorrow = dayOf(new Date(dayStart.getTime() + 864e5));
  const monthEnd = dayOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), daysInMonth)));
  const [budgets, spent, boosts, today, daily, month, later, turns, tracks, machines] = await Promise.all([
    budgetsToday(db, envLimits, now),
    spentTodayUtc(db, now),
    activeBoosts(db, now),
    db.query<{ audience: string | null; cost: number; calls: number; house: boolean }>(
      `select audience, ${isHouse('$3')} as house, sum(cost_usd)::float8 as cost, count(*)::int as calls from usage_events
       where created_at >= $1 and created_at <= $2 group by 1, 2`, [dayStart, now, h]),
    db.query<{ day: string; audience: string | null; cost: number }>(
      `select to_char(created_at at time zone 'utc', 'YYYY-MM-DD') as day, audience, sum(cost_usd)::float8 as cost from usage_events
       where created_at >= $1 and created_at <= $2 and not ${isHouse('$3')} group by 1, 2`, [first, now, h]),
    db.query<{ audience: string | null; cost: number }>(
      `select audience, sum(cost_usd)::float8 as cost from usage_events where created_at >= $1 and created_at <= $2 group by audience`, [monthStart, now]),
    // each boost's extra amount on each day it covers from tomorrow to the month's last day
    db.query<{ extra: number }>(
      `select coalesce(sum(extra_usd * greatest(0, least(ends_on, $2::date) - greatest(starts_on, $1::date) + 1)), 0)::float8 as extra
       from budget_boosts where cancelled_at is null and ends_on >= $1::date and starts_on <= $2::date`, [tomorrow, monthEnd]),
    db.query<{ n: number }>(
      `select count(*)::int as n from route_events r where r.created_at >= $1 and r.created_at <= $2
       and not exists (select 1 from users hu where hu.id = r.user_id and lower(hu.email) = any($3::text[]))`, [dayStart, now, h]),
    db.query<{ n: number }>(`select count(*)::int as n from visitor_songs where example is null and created_at >= $1 and created_at <= $2`, [dayStart, now]),
    db.query<{ visitor_id: string | null; today: number; month: number }>(
      `select visitor_id, coalesce(sum(cost_usd) filter (where created_at >= $1), 0)::float8 as today, sum(cost_usd)::float8 as month
       from usage_events where audience = 'machine' and created_at >= $2 and created_at <= $3 group by visitor_id`, [dayStart, monthStart, now]),
  ]);
  const of = (id: string, k: 'today' | 'month') => machines.rows.filter((r) => r.visitor_id === id).reduce((a, r) => a + r[k], 0);
  const named = new Set([DAILY_VISITOR_ID, LIBRARY_VISITOR_ID, LOOP_VISITOR_ID]);
  const machineSpend = (k: 'today' | 'month'): MachineSpend => ({
    daily: of(DAILY_VISITOR_ID, k), library: of(LIBRARY_VISITOR_ID, k), loop: of(LOOP_VISITOR_ID, k),
    comeback: machines.rows.filter((r) => !named.has(r.visitor_id ?? '')).reduce((a, r) => a + r[k], 0),
  });
  const spentIn: Record<Pool, number> = { visitor: spent.visitor, free: spent.taste, trial: spent.trial, global: spent.all };
  const guests = today.rows.filter((r) => !r.house);
  const modelCalls = zero();
  for (const r of guests) modelCalls[(AUDIENCES as readonly string[]).includes(r.audience ?? '') ? (r.audience as Audience) : 'paid'] += r.calls;
  const byMonth = fill(month.rows);
  const spentMonth = Object.values(byMonth).reduce((a, b) => a + b, 0);
  const dayOfMonth = now.getUTCDate();
  // today's backstop is the most everyone not paying can spend in a day; today counts what is left of it
  const leftToday = Math.max(0, budgets.global.todayUsd - spent.all);
  // every day left: the backstop's daily amount, plus the boosts covering that day (they raise the backstop)
  const worstCaseUsd = spentMonth + leftToday + budgets.global.dailyUsd * (daysInMonth - dayOfMonth) + later.rows[0].extra;
  return {
    today: {
      day: dayOf(now),
      pools: POOLS.map((p) => ({ pool: p, dailyUsd: budgets[p].dailyUsd, boostUsd: budgets[p].boostUsd, budgetUsd: budgets[p].todayUsd, spentUsd: spentIn[p] })),
      byAudience: fill(guests),
      modelCalls,
      chatTurns: turns.rows[0].n,
      visitorTracks: tracks.rows[0].n,
      houseUsd: today.rows.filter((r) => r.house).reduce((a, r) => a + r.cost, 0),
    },
    boosts,
    daily: Array.from({ length: 30 }, (_, i) => dayOf(new Date(first.getTime() + i * 864e5)))
      .map((d) => ({ day: d, byAudience: fill(daily.rows.filter((r) => r.day === d)) })),
    month: { spentUsd: spentMonth, byAudience: byMonth, limitUsd, forecastUsd: (spentMonth / dayOfMonth) * daysInMonth, worstCaseUsd, day: dayOfMonth, daysInMonth },
    machines: { today: machineSpend('today'), month: machineSpend('month') },
  };
}
