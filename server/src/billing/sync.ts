// Writing someone's plan from Polar's customer state, and the daily `sync_plan` job.
// The full state is always re-read from Polar rather than taken from a webhook body, so deliveries that
// arrive late or out of order cannot leave an old answer behind.
import { tx, type Db, type Queryable } from '../db';
import type { ProProducts } from './config';
import type { PolarApi, PolarCustomerState, PolarSubscription } from './polar';
import { queueEmail } from '../email/jobs';
import { recordFunnel, type FunnelStep } from '../operator/funnel';
import { log } from '../log';
import { isPaidPlan, PAST_DUE_GRACE_MS, type PaidPlanId } from './plans';
import { noteTrial } from '../operator/emailHistory';

export const SYNC_PLAN_JOB = 'sync_plan';

const STATUS_RANK: Record<string, number> = { active: 0, trialing: 1, past_due: 2 };

/** The plan a Polar product gives: Pro's two products, Studio's two; null for any other product. */
export function planOf(productId: string, products: ProProducts): PaidPlanId | null {
  if (productId === products.month || productId === products.year) return 'pro';
  if (productId === products.studioMonth || productId === products.studioYear) return 'studio';
  return null;
}

/**
 * What Polar says a subscription costs each period: the currency code (lower case) and the amount in its cents. Null
 * when Polar does not say, or says something that is not a currency and a whole amount above 0. Stored on the
 * subscriptions row (charge_currency, charge_amount; migration 061), so the app names the real next charge.
 */
export function storedCharge(sub: Pick<PolarSubscription, 'currency' | 'amount'>): { currency: string; amount: number } | null {
  const currency = sub.currency?.toLowerCase();
  if (!currency || !/^[a-z]{3}$/.test(currency) || typeof sub.amount !== 'number' || !Number.isInteger(sub.amount) || !(sub.amount > 0) || sub.amount > 2_000_000_000) return null;
  return { currency, amount: sub.amount };
}

/** A subscription's charge when Polar says it is not in US dollars (the trial emails then name that amount). */
export function chargeOf(sub: Pick<PolarSubscription, 'currency' | 'amount'>): { currency: string; amount: number } | null {
  const charge = storedCharge(sub);
  return charge && charge.currency !== 'usd' ? charge : null;
}

/** Yearly or monthly billing, from the product. */
const intervalOf = (productId: string, products: ProProducts): 'month' | 'year' =>
  productId === products.year || productId === products.studioYear ? 'year' : 'month';

/**
 * The Pro or Studio subscription that decides the plan, if any (another product in the same org is
 * ignored). The best status first, then Studio before Pro, then the latest period end.
 */
export function pickProSubscription(state: PolarCustomerState, products: ProProducts): PolarSubscription | null {
  const ours = state.subscriptions.filter((s) => planOf(s.productId, products) !== null);
  const rank = (s: PolarSubscription) => (planOf(s.productId, products) === 'studio' ? 0 : 1);
  ours.sort((a, b) => (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9) || rank(a) - rank(b) || b.currentPeriodEnd.getTime() - a.currentPeriodEnd.getTime());
  return ours[0] ?? null;
}

/**
 * Re-reads `userId`'s customer state from Polar and writes their subscriptions row. Polar is called before the
 * transaction, so a slow Polar never holds a database connection or the lock; the write then runs under a per-user
 * lock, and a state read earlier than the one already written is dropped, so two deliveries for one person cannot
 * leave an older state after a newer one.
 */
export async function syncUserPlan(db: Db, polar: PolarApi, userId: string, products: ProProducts): Promise<void> {
  const readAt = new Date();
  const state = await polar.getCustomerStateByExternalId(userId);
  const sub = state ? pickProSubscription(state, products) : null;
  await tx(db, async (c) => {
    await c.query(`select pg_advisory_xact_lock(hashtext('billing:' || $1::text))`, [userId]);
    const prev = (await c.query<PreviousPlan & { state_read_at: Date | null }>(
      'select plan, status, polar_subscription_id, cancel_at_period_end, state_read_at from subscriptions where user_id = $1', [userId])).rows[0] ?? null;
    // another sync read Polar after this one did and wrote it already
    if (prev?.state_read_at && prev.state_read_at > readAt) return;
    await recordTransitions(c, userId, prev, sub, products, readAt);
    if (sub) {
      const charge = storedCharge(sub);
      await c.query(
        `insert into subscriptions (user_id, polar_customer_id, polar_subscription_id, plan, status, current_period_start, current_period_end,
           cancel_at_period_end, trial_end, billing_interval, past_due_since, allowance_anchor, state_read_at, updated_at,
           charge_currency, charge_amount)
         values ($1, $2, $3, $11, $4, $5, $6, $7, $8, $9, case when $4 = 'past_due' then $10::timestamptz end,
           case when $4 = 'active' then $5::timestamptz end, $10, now(), $12, $13)
         on conflict (user_id) do update set polar_customer_id = excluded.polar_customer_id,
           polar_subscription_id = excluded.polar_subscription_id, plan = excluded.plan, status = excluded.status,
           current_period_start = excluded.current_period_start, current_period_end = excluded.current_period_end,
           cancel_at_period_end = excluded.cancel_at_period_end, trial_end = excluded.trial_end,
           billing_interval = excluded.billing_interval,
           -- what Polar says this subscription costs each period, and in which currency (null when it does not say)
           charge_currency = excluded.charge_currency, charge_amount = excluded.charge_amount,
           -- the first moment Polar said past_due for this subscription (the grace period runs from it)
           past_due_since = case when excluded.status <> 'past_due' then null
             when subscriptions.status = 'past_due' and subscriptions.polar_subscription_id = excluded.polar_subscription_id
               then coalesce(subscriptions.past_due_since, excluded.past_due_since)
             else excluded.past_due_since end,
           -- the first paid period's start, kept while the subscription is the same one (a monthly/yearly switch moves Polar's start)
           allowance_anchor = case when subscriptions.polar_subscription_id is distinct from excluded.polar_subscription_id then excluded.allowance_anchor
             else coalesce(subscriptions.allowance_anchor, excluded.allowance_anchor) end,
           state_read_at = excluded.state_read_at, updated_at = now()`,
        [userId, state!.customerId, sub.id, sub.status, sub.currentPeriodStart, sub.currentPeriodEnd, sub.cancelAtPeriodEnd,
          sub.status === 'trialing' ? sub.trialEnd ?? null : null, intervalOf(sub.productId, products), readAt, planOf(sub.productId, products),
          charge?.currency ?? null, charge?.amount ?? null],
      );
      return;
    }
    // no Pro or Studio subscription: free. Keep the Polar customer id (the portal still shows invoices).
    await c.query(
      `insert into subscriptions (user_id, polar_customer_id, plan, status, state_read_at, updated_at)
       values ($1, $2, 'free', 'none', $3, now())
       on conflict (user_id) do update set polar_customer_id = coalesce(excluded.polar_customer_id, subscriptions.polar_customer_id),
         plan = 'free',
         status = case when subscriptions.polar_subscription_id is null then 'none' else 'canceled' end,
         current_period_start = null, current_period_end = null, cancel_at_period_end = false, trial_end = null, billing_interval = null,
         past_due_since = null, allowance_anchor = null, charge_currency = null, charge_amount = null,
         state_read_at = excluded.state_read_at, updated_at = now()`,
      [userId, state?.customerId ?? null, readAt],
    );
  });
}

export interface SyncPlanDeps {
  db: Db;
  polar: PolarApi;
  products: ProProducts;
  now?: () => Date;
  /** Schedules the next daily run (wire to jobs/queue.ts enqueue at integration). */
  scheduleNext?: (runAfter: Date) => Promise<void>;
}

/**
 * The `sync_plan` job: payload `{ userId }` syncs one person; `{}` syncs everyone on Pro whose period or
 * trial has ended (however long ago: a late or missed run must not skip anyone) or who is past due, in case a
 * webhook was missed, then schedules tomorrow's run.
 */
export function createSyncPlanHandler(deps: SyncPlanDeps): (payload: { userId?: string } | null | undefined) => Promise<void> {
  return async (payload) => {
    if (payload?.userId) {
      await syncUserPlan(deps.db, deps.polar, payload.userId, deps.products);
      return;
    }
    const now = deps.now?.() ?? new Date();
    const r = await deps.db.query<{ user_id: string }>(
      `select user_id from subscriptions
       where plan in ('pro', 'studio') and (current_period_end <= $1 or trial_end <= $1 or status = 'past_due')`,
      [now],
    );
    const errors: string[] = [];
    for (const { user_id } of r.rows) {
      try {
        await syncUserPlan(deps.db, deps.polar, user_id, deps.products);
      } catch (e) {
        errors.push(`${user_id}: ${(e as Error).message}`);
      }
    }
    // per-person failures are reported, not thrown: a retry would schedule a second daily run, and
    // tomorrow's run (or the next webhook) picks them up again (the row's period end has still passed)
    if (errors.length) log.warn('sync_plan could not sync everyone', { failed: errors.length, of: r.rows.length, errors: errors.slice(0, 3).join('; ') });
    await deps.scheduleNext?.(new Date(now.getTime() + 24 * 60 * 60 * 1000));
  };
}

interface PreviousPlan { plan: string; status: string; polar_subscription_id: string | null; cancel_at_period_end: boolean }

/** A funnel step or an email that a change from `prev` to `next` means (pure; see recordTransitions). */
export type Transition =
  | { funnel: FunnelStep; ref: string; meta?: Record<string, unknown> }
  | { email: 'trial_started' | 'payment_failed' | 'canceled'; key: string; data: Record<string, unknown> };

export function planTransitions(prev: PreviousPlan | null, next: PolarSubscription | null, products: ProProducts, now: Date = new Date()): Transition[] {
  const out: Transition[] = [];
  const wasPro = isPaidPlan(prev?.plan);
  const prevSub = prev?.polar_subscription_id ?? '';
  if (next) {
    const same = prev?.polar_subscription_id === next.id;
    const interval = intervalOf(next.productId, products);
    // Studio's emails name Studio (no field: Pro, as before)
    const studio = planOf(next.productId, products) === 'studio' ? { plan: 'studio' } : {};
    if (next.status === 'trialing' && !(same && prev?.status === 'trialing')) {
      // what Polar will charge when it is not US dollars (a riyal price, billing/localPrice.ts): the emails say that amount
      const charge = chargeOf(next);
      out.push({ funnel: 'trial_started', ref: next.id, meta: { interval, ...(charge ?? {}) } });
      if (next.trialEnd ?? next.currentPeriodEnd) {
        out.push({ email: 'trial_started', key: next.id, data: { trialEnd: (next.trialEnd ?? next.currentPeriodEnd).toISOString(), interval, ...(charge ? { charge } : {}) } });
      }
    }
    if (next.status === 'active' && same && prev?.status === 'trialing') out.push({ funnel: 'trial_converted', ref: next.id });
    if (next.cancelAtPeriodEnd && !(same && prev?.cancel_at_period_end)) {
      out.push({ funnel: 'canceled', ref: next.id });
      const endsAt = next.status === 'trialing' ? next.trialEnd ?? next.currentPeriodEnd : next.currentPeriodEnd;
      out.push({ email: 'canceled', key: `${next.id}/${endsAt.toISOString()}`, data: { endsAt: endsAt.toISOString(), trial: next.status === 'trialing', ...studio } });
    }
    if (next.status === 'past_due' && !(same && prev?.status === 'past_due')) {
      out.push({ email: 'payment_failed', key: `${next.id}/${next.currentPeriodEnd.toISOString()}`,
        // the grace period runs from now, when the payment failed (Polar has moved the period on already)
        data: { graceUntil: new Date(now.getTime() + PAST_DUE_GRACE_MS).toISOString(), ...studio } });
    }
  } else if (wasPro) {
    // Pro ended: revoked at once (a cancel never announced) or at the end of a canceled period
    if (!prev?.cancel_at_period_end) out.push({ funnel: 'canceled', ref: prevSub });
    out.push({ funnel: 'churned', ref: prevSub });
  }
  return out;
}

/** Writes the funnel steps and queues the emails of a plan change, in the sync's transaction. */
async function recordTransitions(c: Queryable, userId: string, prev: PreviousPlan | null, next: PolarSubscription | null, products: ProProducts, now: Date): Promise<void> {
  for (const t of planTransitions(prev, next, products, now)) {
    if ('funnel' in t) {
      await recordFunnel(c, userId, t.funnel, t.ref, t.meta ?? {});
      // kept past the account's deletion: a new account with the address is not promised a second trial
      if (t.funnel === 'trial_started') await noteTrial(c, userId, now);
    }
    else {
      await queueEmail(c, { userId, kind: t.email, key: t.key, data: t.data });
      log.info('email queued', { kind: t.email });
    }
  }
}
