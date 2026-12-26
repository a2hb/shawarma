// The admin dashboard's read endpoints that the older tabs did not have (routes in operator/routes.ts): the
// subscriptions, the revenue (MRR from the subscriptions' own prices),
// the one-off payments, the plain free-Pro grants (comps) and the audit log of every admin action.
//
// Money: the server keeps no payment history (Polar has it). What it has: each subscription's charge per period
// (subscriptions.charge_currency / charge_amount, migration 061; the plan's dollar price when null), the funnel's
// billing steps (trial_converted, churned), top-ups and single tracks with their prices. Riyals are counted in dollars
// at the fixed peg (3.75). The house's own accounts (admins, SHAWARMA_HOUSE_EMAILS) are left out of every money number.
import type { Queryable } from '../db';
import { PLAN_PRICES, type PaidPlanId } from '../billing/plans';

/** SAR is pegged to the dollar at 3.75. */
export const SAR_PER_USD = 3.75;

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const round2 = (n: number) => Math.round(n * 100) / 100;

/** An amount in a currency's cents, in dollars ("usd" as is, "sar" at the peg; anything else counted as dollars). */
export function toUsd(currency: string | null | undefined, cents: number): number {
  const c = (currency ?? 'usd').toLowerCase();
  return c === 'sar' ? cents / 100 / SAR_PER_USD : cents / 100;
}

/**
 * What one subscription brings in a month, in dollars: its own charge per period when known (a yearly plan's divided
 * by 12), else the plan's dollar price for that interval.
 */
export function monthlyUsd(plan: string, interval: string | null, currency: string | null, amount: number | null): number {
  const yearly = interval === 'year';
  if (amount !== null && amount > 0) return round2(toUsd(currency, amount) / (yearly ? 12 : 1));
  const p = PLAN_PRICES[(plan === 'studio' ? 'studio' : 'pro') as PaidPlanId];
  return round2(yearly ? p.year / 12 : p.month);
}

/** The house's accounts as a filter on `users u`; `p` is the parameter with their lower-cased emails. */
const notHouse = (p: string) => `not (lower(u.email) = any(${p}::text[]))`;

// ---- Subscriptions ---------------------------------------------------------------------------------------------------

export type SubState = 'paying' | 'trial' | 'past_due' | 'cancelling';
export interface SubscriptionRow {
  userId: string; email: string; plan: PaidPlanId; interval: 'month' | 'year' | null; state: SubState;
  /** What it brings in a month, in dollars (0 on a trial: nothing is charged yet). */
  monthlyUsd: number;
  /** What each period costs, as charged. */
  price: { currency: string; amount: number } | null;
  /** Renews, or ends (cancelling), or the trial ends. */
  nextAt: string | null;
}
export interface SubscriptionsReport {
  counts: Record<SubState, number>;
  rows: SubscriptionRow[];
}

interface SubRow {
  user_id: string; email: string; plan: string; status: string; billing_interval: 'month' | 'year' | null; cancel_at_period_end: boolean;
  current_period_end: Date | null; trial_end: Date | null; charge_currency: string | null; charge_amount: number | null;
}

const subState = (s: Pick<SubRow, 'status' | 'cancel_at_period_end'>): SubState =>
  s.status === 'past_due' ? 'past_due' : s.cancel_at_period_end ? 'cancelling' : s.status === 'trialing' ? 'trial' : 'paying';

async function liveSubs(db: Queryable, now: Date, house: ReadonlySet<string>): Promise<SubRow[]> {
  const r = await db.query<SubRow>(
    `select s.user_id, u.email::text as email, s.plan, s.status, s.billing_interval, s.cancel_at_period_end, s.current_period_end, s.trial_end,
            s.charge_currency, s.charge_amount
     from subscriptions s join users u on u.id = s.user_id
     where u.deleted_at is null and s.plan in ('pro', 'studio') and s.status in ('active', 'trialing', 'past_due')
       and not (s.cancel_at_period_end and s.current_period_end is not null and s.current_period_end <= $1)
       and ${notHouse('$2')}
     order by s.current_period_end nulls last, u.email`,
    [now, [...house]],
  );
  return r.rows;
}

export async function subscriptionsReport(db: Queryable, now = new Date(), house: ReadonlySet<string> = new Set()): Promise<SubscriptionsReport> {
  const subs = await liveSubs(db, now, house);
  const rows = subs.map((s): SubscriptionRow => {
    const state = subState(s);
    const plan = (s.plan === 'studio' ? 'studio' : 'pro') as PaidPlanId;
    const trial = s.status === 'trialing';
    return {
      userId: s.user_id, email: s.email, plan, interval: s.billing_interval, state,
      monthlyUsd: trial ? 0 : monthlyUsd(plan, s.billing_interval, s.charge_currency, s.charge_amount),
      price: s.charge_amount ? { currency: (s.charge_currency ?? 'usd').toUpperCase(), amount: s.charge_amount / 100 } : null,
      nextAt: iso(trial ? s.trial_end ?? s.current_period_end : s.current_period_end),
    };
  });
  const counts: Record<SubState, number> = { paying: 0, trial: 0, past_due: 0, cancelling: 0 };
  for (const r of rows) counts[r.state]++;
  return { counts, rows };
}

// ---- Revenue ----------------------------------------------------------------------------------------------------------

export interface RevenueReport {
  /** Monthly recurring revenue now: every subscription that is charged (paying, cancelling, past due), not trials. */
  mrrUsd: number;
  paying: number;
  newThisMonth: { count: number; usd: number };
  lostThisMonth: { count: number; usd: number };
  /** Top-ups and single tracks paid this month (refunds left out), before tax where it is known. */
  oneOff: { usd: number; count: number; topUps: { count: number; usd: number }; tracks: { count: number; usd: number } };
  /**
   * The last six months, oldest first: what was new and what was lost in each, and the MRR at its end (this month: now),
   * worked back from today's MRR (the server keeps no history of past MRR).
   */
  months: { month: string; mrrUsd: number; newUsd: number; lostUsd: number }[];
}

export async function revenueReport(db: Queryable, now = new Date(), house: ReadonlySet<string> = new Set()): Promise<RevenueReport> {
  const subs = (await liveSubs(db, now, house)).filter((s) => s.status !== 'trialing');
  const mrr = subs.reduce((t, s) => t + monthlyUsd(s.plan, s.billing_interval, s.charge_currency, s.charge_amount), 0);
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const sixAgo = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1));
  // each step priced by what that subscription charged: the trial's meta (its interval and riyal charge), else the
  // subscription row as it is now, else Pro monthly
  const steps = await db.query<{ kind: 'trial_converted' | 'churned'; month: string; plan: string | null; interval: string | null; currency: string | null; amount: number | null }>(
    `select f.kind, to_char(f.created_at at time zone 'utc', 'YYYY-MM') as month,
            s.plan, coalesce(t.meta->>'interval', s.billing_interval) as interval,
            coalesce(t.meta->>'currency', s.charge_currency) as currency,
            coalesce((t.meta->>'amount')::int, s.charge_amount) as amount
     from funnel_events f join users u on u.id = f.user_id
       left join subscriptions s on s.user_id = f.user_id and s.polar_subscription_id = f.ref
       left join funnel_events t on t.user_id = f.user_id and t.kind = 'trial_started' and t.ref = f.ref
     where f.kind in ('trial_converted', 'churned') and f.created_at >= $1 and f.created_at <= $2 and ${notHouse('$3')}`,
    [sixAgo, now, [...house]],
  );
  const priced = steps.rows.map((r) => ({ ...r, usd: monthlyUsd(r.plan === 'studio' ? 'studio' : 'pro', r.interval, r.currency, r.amount) }));
  const thisMonth = now.toISOString().slice(0, 7);
  const sum = (kind: string, month: string) => priced.filter((r) => r.kind === kind && r.month === month).reduce((t, r) => t + r.usd, 0);
  const n = (kind: string, month: string) => priced.filter((r) => r.kind === kind && r.month === month).length;
  const months: RevenueReport['months'] = [];
  let end = mrr;
  for (let i = 0; i < 6; i++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const key = d.toISOString().slice(0, 7);
    const added = sum('trial_converted', key), lost = sum('churned', key);
    months.unshift({ month: key, mrrUsd: round2(Math.max(0, end)), newUsd: round2(added), lostUsd: round2(lost) });
    end = end - added + lost;
  }
  const [tops, tracks] = await Promise.all([
    db.query<{ n: number; usd: number }>(
      `select count(*)::int as n, coalesce(sum(t.price_usd), 0)::float8 as usd from topups t join users u on u.id = t.user_id
       where not t.refunded and t.created_at >= $1 and t.created_at <= $2 and ${notHouse('$3')}`, [monthStart, now, [...house]]),
    db.query<{ currency: string; n: number; cents: number }>(
      `select p.currency, count(*)::int as n, coalesce(sum(coalesce(p.subtotal, p.amount)), 0)::float8 as cents from track_purchases p join users u on u.id = p.user_id
       where p.refunded_at is null and not p.extra and p.created_at >= $1 and p.created_at <= $2 and ${notHouse('$3')} group by p.currency`, [monthStart, now, [...house]]),
  ]);
  const trackUsd = tracks.rows.reduce((t, r) => t + toUsd(r.currency, r.cents), 0);
  const trackN = tracks.rows.reduce((t, r) => t + r.n, 0);
  return {
    mrrUsd: round2(mrr),
    paying: subs.length,
    newThisMonth: { count: n('trial_converted', thisMonth), usd: round2(sum('trial_converted', thisMonth)) },
    lostThisMonth: { count: n('churned', thisMonth), usd: round2(sum('churned', thisMonth)) },
    oneOff: {
      usd: round2(tops.rows[0].usd + trackUsd), count: tops.rows[0].n + trackN,
      topUps: { count: tops.rows[0].n, usd: round2(tops.rows[0].usd) }, tracks: { count: trackN, usd: round2(trackUsd) },
    },
    months,
  };
}

// ---- Payments (one-off) -------------------------------------------------------------------------------------------------

export interface PaymentRow {
  at: string; userId: string; email: string; kind: 'topup' | 'track';
  /** The top-up's pack ("10"), or the track's name. */
  what: string;
  currency: string; amount: number; usd: number; refunded: boolean;
}
export interface PaymentsReport {
  days: number;
  totals: { usd: number; count: number; refunded: number; topUpsUsd: number; tracksUsd: number };
  rows: PaymentRow[];
}

/** Top-ups and single tracks of the last `days` days, newest first (the house's left out). */
export async function paymentsReport(db: Queryable, now = new Date(), house: ReadonlySet<string> = new Set(), days = 90): Promise<PaymentsReport> {
  const since = new Date(now.getTime() - days * 864e5);
  const [tops, tracks] = await Promise.all([
    db.query<{ at: Date; user_id: string; email: string; pack: string; price: number; refunded: boolean }>(
      `select t.created_at as at, t.user_id, u.email::text as email, t.pack, t.price_usd::float8 as price, t.refunded
       from topups t join users u on u.id = t.user_id where t.created_at >= $1 and t.created_at <= $2 and ${notHouse('$3')}`, [since, now, [...house]]),
    db.query<{ at: Date; user_id: string; email: string; name: string; currency: string; cents: number; refunded: boolean }>(
      `select p.created_at as at, p.user_id, u.email::text as email, p.track_name as name, p.currency, coalesce(p.subtotal, p.amount) as cents, p.refunded_at is not null as refunded
       from track_purchases p join users u on u.id = p.user_id where not p.extra and p.created_at >= $1 and p.created_at <= $2 and ${notHouse('$3')}`, [since, now, [...house]]),
  ]);
  const rows: PaymentRow[] = [
    ...tops.rows.map((t) => ({ at: t.at.toISOString(), userId: t.user_id, email: t.email, kind: 'topup' as const, what: t.pack, currency: 'USD', amount: t.price, usd: t.price, refunded: t.refunded })),
    ...tracks.rows.map((p) => ({
      at: p.at.toISOString(), userId: p.user_id, email: p.email, kind: 'track' as const, what: p.name, currency: p.currency.toUpperCase(),
      amount: p.cents / 100, usd: round2(toUsd(p.currency, p.cents)), refunded: p.refunded,
    })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  const kept = rows.filter((r) => !r.refunded);
  return {
    days,
    totals: {
      usd: round2(kept.reduce((t, r) => t + r.usd, 0)), count: kept.length, refunded: rows.length - kept.length,
      topUpsUsd: round2(kept.filter((r) => r.kind === 'topup').reduce((t, r) => t + r.usd, 0)),
      tracksUsd: round2(kept.filter((r) => r.kind === 'track').reduce((t, r) => t + r.usd, 0)),
    },
    rows,
  };
}

// ---- Comps ----------------------------------------------------------------------------------------------------------------

export interface CompRow { userId: string; email: string; until: string; by: string; since: string }

/** The plain free-Pro grants made by hand (not a named offer's), still running, ending soonest first. */
export async function listComps(db: Queryable, now = new Date()): Promise<CompRow[]> {
  const r = await db.query<{ user_id: string; email: string; until: Date; created_by: string; created_at: Date }>(
    `select o.user_id, u.email::text as email, o.until, o.created_by::text as created_by, o.created_at
     from plan_overrides o join users u on u.id = o.user_id
     where o.test_id is null and o.until > $1 and u.deleted_at is null order by o.until, u.email`, [now]);
  return r.rows.map((x) => ({ userId: x.user_id, email: x.email, until: x.until.toISOString(), by: x.created_by, since: x.created_at.toISOString() }));
}

/** The account with this address (any case), or null. */
export async function userIdByEmail(db: Queryable, email: string): Promise<string | null> {
  const r = await db.query<{ id: string }>('select id from users where lower(email) = lower($1) and deleted_at is null', [email.trim()]);
  return r.rows[0]?.id ?? null;
}

// ---- Audit log --------------------------------------------------------------------------------------------------------------

export interface AuditLogRow { id: number; at: string; by: string; action: string; target: { id: string; email: string } | null; detail: Record<string, unknown> }

/** Every admin action, newest first. */
export async function auditLog(db: Queryable, limit = 200): Promise<AuditLogRow[]> {
  const r = await db.query<{ id: number; created_at: Date; admin_email: string; action: string; target_user_id: string | null; email: string | null; detail: Record<string, unknown> }>(
    `select a.id, a.created_at, a.admin_email::text as admin_email, a.action, a.target_user_id, u.email::text as email, a.detail
     from admin_audit a left join users u on u.id = a.target_user_id order by a.id desc limit $1`, [limit]);
  return r.rows.map((a) => ({
    id: Number(a.id), at: a.created_at.toISOString(), by: a.admin_email, action: a.action,
    target: a.target_user_id && a.email ? { id: a.target_user_id, email: a.email } : null, detail: a.detail ?? {},
  }));
}
