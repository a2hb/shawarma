// Monthly AI allowance, the trial's allowance, Free's free replies, and the daily caps. Counted in dollars of model
// cost from usage_events (the free replies in users.free_taste_replies and, per email address,
// email_history.taste_replies, each for the week in free_taste_week / taste_week: 5 a week, renewed every Monday
// 00:00 UTC, migration 060); Polar only tells us which plan someone is on (the subscriptions row).
import type { Queryable } from '../db';
import { log } from '../log';
import { topUpLeft } from './topups';
import { changesUsed, FREE_TASTE, freeWeekOf, isPaidPlan, PAST_DUE_GRACE_MS, PLANS, PRO_STATUSES, STALE_PERIOD_MS, TRIAL, type PlanId } from './plans';
import { fingerprintSql, trialUsed } from '../operator/emailHistory';

export interface SubscriptionRow {
  plan: string;
  status: string;
  current_period_start: Date | null;
  current_period_end: Date | null;
  cancel_at_period_end: boolean;
  /** Polar's trial_end, while there is one (migration 004). */
  trial_end?: Date | null;
  /** Pro comped by the operator until then (plan_overrides, migration 005), on top of Polar's state. */
  comp_until?: Date | null;
  /** The plan that comp gives: 'pro', or 'studio' from a named test that gives Studio (migration 083). Absent: Pro. */
  comp_plan?: string | null;
  /** Spend before this moment no longer counts against the allowance (the admin's "reset allowance"). */
  allowance_reset_at?: Date | null;
  /** Monthly or yearly Pro (migration 006). */
  billing_interval?: 'month' | 'year' | null;
  /** When Polar first said past_due (migration 040): the grace period runs from it. */
  past_due_since?: Date | null;
  /** The first paid period's start (migration 040): Pro's monthly allowance windows count from it. */
  allowance_anchor?: Date | null;
  /** What Polar says each period costs, and in which currency: 'usd' 1200, 'sar' 4900 (migration 061). Null: not known. */
  charge_currency?: string | null;
  charge_amount?: number | null;
}

export interface Allowance {
  ok: boolean;
  plan: PlanId;
  spentUsd: number;
  allowanceUsd: number;
  /** Share of the allowance used, 0..100 (rounded down; 100 once it is used up). */
  usedPercent: number;
  /** A paid plan's or the trial's period as changes in the chat (plans.ts changesUsed); null on Free (freeReplies). */
  changes: { used: number; total: number } | null;
  periodStart: Date;
  resetsAt: Date;
  /** On Pro's trial (Polar status `trialing`): the allowance is the trial's, for the whole trial. */
  trial: boolean;
  /** When the trial ends (Pro's full allowance starts then), while on the trial. */
  trialEndsAt: Date | null;
  /** Free users can start Pro's trial; shown as a "Start 7-day free trial" button next to the message. */
  canUpgrade: boolean;
  /**
   * On Free: the free replies of this week (FREE_TASTE), how many are left, and when the next ones come (the next
   * Monday 00:00 UTC). Null on Pro and the trial.
   */
  freeReplies: FreeChanges | null;
  /** The next reply would be one of the free replies (its spend is marked and pooled per day). */
  taste: boolean;
  /** Paying Pro or Studio (Polar status `active`, not the trial, a comp or a past-due grace): exempt from the global daily cap. */
  paying: boolean;
  /**
   * On Free: this person (or an earlier account with the same address) has had Pro's free trial, so
   * checkout charges at once (Polar refuses a second trial) and the messages offer Pro, not a trial.
   */
  trialUsed: boolean;
  /** Bought top-up allowance not used yet (billing/topups.ts): spent after the monthly allowance, or Free's free changes. */
  topUpLeftUsd: number;
  /**
   * The next reply is paid with a top-up by someone who is not a paying subscriber (Free, the trial, a comp): what is
   * free for them is used up. It is their own money, so no shared daily cap holds it (spend.ts).
   */
  bought: boolean;
  /** Set when ok is false: why (`pro_required` on Free once the free replies are used; `allowance` when it is used up). */
  code?: 'pro_required' | 'allowance';
  /** Set when ok is false: what to tell the person. */
  message?: string;
}

/** Free's free changes this week: what every screen that talks about them reads (freeChangesThisWeek). */
export interface FreeChanges { total: number; left: number; renewsAt: Date }

export const GLOBAL_CAP_MESSAGE = "Shawarma has reached today's limit for everyone. Try again tomorrow.";
export const FREE_AI_MESSAGE = `You've used your ${FREE_TASTE.replies} free changes for this week. ${FREE_TASTE.replies} new free changes come on Monday. Start the ${TRIAL.days}-day free trial to keep going: no charge until it ends, and you can cancel before then.`;
export const TRIAL_CAP_MESSAGE = "The chat is full for free trials today. It's back tomorrow.";
export const TASTE_CAP_MESSAGE = `You've used today's free changes. Start the ${TRIAL.days}-day free trial to keep going, or come back tomorrow.`;
/** The same two messages for someone who has had the trial already: Pro starts at once. */
export const FREE_AI_MESSAGE_NO_TRIAL = `You've used your ${FREE_TASTE.replies} free changes for this week. ${FREE_TASTE.replies} new free changes come on Monday. Upgrade to Pro to keep going.`;
export const TASTE_CAP_MESSAGE_NO_TRIAL = "You've used today's free changes. Upgrade to Pro to keep going, or come back tomorrow.";

/** Whether `row` is a Pro trial that grants Pro at `now` (Polar status `trialing`). */
export function onTrial(row: SubscriptionRow | null | undefined, now: Date): boolean {
  // only Pro has a trial (Studio is paid from the first day)
  return effectivePlan(row, now) === 'pro' && row!.plan === 'pro' && row!.status === 'trialing';
}

/** The plan a subscriptions row grants at `now`, or Pro while the operator's comp lasts. */
export function effectivePlan(row: SubscriptionRow | null | undefined, now: Date): PlanId {
  const plan = subscriptionPlan(row, now);
  if (plan === 'free' && row?.comp_until && now < row.comp_until) return row.comp_plan === 'studio' ? 'studio' : 'pro';
  return plan;
}

/** The plan Polar's subscription gives on its own (no operator comp): what billing and deletion go by. */
export function subscriptionPlan(row: SubscriptionRow | null | undefined, now: Date): PlanId {
  if (!row || !isPaidPlan(row.plan)) return 'free';
  const end = row.current_period_end;
  if (PRO_STATUSES.has(row.status)) {
    // canceled at period end and the period is over: the plan is gone even if the webhook is late
    if (row.cancel_at_period_end && end && now >= end) return 'free';
    // long past a period nobody renewed (every webhook and a daily sync missed): not paid until a sync says so
    if (end && now.getTime() >= end.getTime() + STALE_PERIOD_MS) return 'free';
    return row.plan;
  }
  const graceEnd = pastDueGraceEnd(row);
  if (row.status === 'past_due' && graceEnd && now < graceEnd) return row.plan;
  return 'free';
}

/**
 * When a past_due subscription's grace period ends: 7 days after the payment failed (past_due_since). Polar has
 * moved the period on by then, so its period end is used only for rows synced before migration 040.
 */
export function pastDueGraceEnd(row: SubscriptionRow | null | undefined): Date | null {
  const from = row?.past_due_since ?? row?.current_period_end;
  return from ? new Date(from.getTime() + PAST_DUE_GRACE_MS) : null;
}

/** In the grace period of a failed payment: the plan's features, the trial's allowance, counted from the failure. */
export function inPaymentGrace(row: SubscriptionRow | null | undefined, now: Date): boolean {
  return row?.status === 'past_due' && isPaidPlan(subscriptionPlan(row, now));
}

/** `anchor` moved by `months` calendar months in UTC, the day clamped to the target month's length. */
export function addMonthsUtc(anchor: Date, months: number): Date {
  const total = anchor.getUTCFullYear() * 12 + anchor.getUTCMonth() + months;
  const year = Math.floor(total / 12);
  const month = total - year * 12;
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(anchor.getUTCDate(), daysInMonth),
    anchor.getUTCHours(), anchor.getUTCMinutes(), anchor.getUTCSeconds(), anchor.getUTCMilliseconds()));
}

/** The monthly window [start, end) that contains `now`, counted in whole months from `anchor`. */
export function monthlyWindow(anchor: Date, now: Date): { start: Date; end: Date } {
  let k = (now.getUTCFullYear() - anchor.getUTCFullYear()) * 12 + (now.getUTCMonth() - anchor.getUTCMonth());
  while (addMonthsUtc(anchor, k) > now) k--;
  while (addMonthsUtc(anchor, k + 1) <= now) k++;
  return { start: addMonthsUtc(anchor, k), end: addMonthsUtc(anchor, k + 1) };
}

/**
 * The allowance period at `now`. Free: the calendar month in UTC. Pro: monthly windows anchored on the first
 * paid period's start (allowance_anchor; else Polar's current_period_start, as on the trial). For a monthly
 * subscription that is exactly Polar's period; a yearly one still gets a monthly allowance, a period Polar
 * has renewed but we have not heard about yet rolls on, and a switch between monthly and yearly (which moves
 * Polar's period start) does not open a fresh window. Past due: the grace period, from the failed payment.
 */
export function allowancePeriod(plan: PlanId, row: SubscriptionRow | null | undefined, now: Date): { start: Date; end: Date } {
  if (isPaidPlan(plan) && inPaymentGrace(row, now)) {
    const end = pastDueGraceEnd(row)!;
    return { start: new Date(end.getTime() - PAST_DUE_GRACE_MS), end };
  }
  const paidAnchor = row?.status === 'trialing' ? row.current_period_start : row?.allowance_anchor ?? row?.current_period_start;
  const anchor = isPaidPlan(plan) && paidAnchor
    ? paidAnchor
    : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  return monthlyWindow(anchor, now);
}

const formatDay = (d: Date) => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });

/** Someone's subscriptions row with the operator's comp and allowance reset; null when there is none of these. */
export async function readSubscription(db: Queryable, userId: string): Promise<SubscriptionRow | null> {
  const r = await db.query<SubscriptionRow & { has_sub: boolean }>(
    `select s.user_id is not null as has_sub, coalesce(s.plan, 'free') as plan, coalesce(s.status, 'none') as status,
       s.current_period_start, s.current_period_end, coalesce(s.cancel_at_period_end, false) as cancel_at_period_end, s.trial_end,
       s.billing_interval, s.past_due_since, s.allowance_anchor, s.charge_currency, s.charge_amount, o.until as comp_until, o.plan as comp_plan, u.allowance_reset_at
     from users u left join subscriptions s on s.user_id = u.id left join plan_overrides o on o.user_id = u.id
     where u.id = $1`,
    [userId],
  );
  const row = r.rows[0];
  if (!row || (!row.has_sub && !row.comp_until && !row.allowance_reset_at)) return null;
  const { has_sub: _, ...out } = row;
  return out;
}

/** In SQL: the free replies of the week `$weekParam` in a row's count and week columns (another week's count is 0). */
const inWeek = (count: string, week: string, weekParam: string) => `case when ${week} = ${weekParam}::date then ${count} else 0 end`;

/**
 * How many of this week's free replies `userId` has used: on this account, or on an earlier one with the same
 * address (email_history.taste_replies, kept when an account is deleted, so a re-made account does not get a
 * fresh 5 inside the week). The week is the one that holds `now` (Monday 00:00 UTC); a count from an earlier
 * week is 0: nothing carries over.
 */
export async function tasteRepliesUsed(db: Queryable, userId: string, now: Date = new Date()): Promise<number> {
  const r = await db.query<{ n: number }>(
    `select greatest(${inWeek('u.free_taste_replies', 'u.free_taste_week', '$2')}, ${inWeek('coalesce(h.taste_replies, 0)', 'h.taste_week', '$2')}) as n
     from users u left join email_history h on h.email_hash = ${fingerprintSql('u.email')}
     where u.id = $1`,
    [userId, freeWeekOf(now).key],
  );
  return r.rows[0]?.n ?? 0;
}

/**
 * Free's free changes of this week for `userId`: how many are left and when the next ones come. The ONE place
 * other screens read them from (the app gets the same as `billing.freeReplies` of /api/me and
 * /api/billing/status, with `renewsAt` as an ISO time). It does not look at the plan: ask only for Free accounts.
 */
export async function freeChangesThisWeek(db: Queryable, userId: string, now: Date = new Date()): Promise<FreeChanges> {
  return { total: FREE_TASTE.replies, left: Math.max(0, FREE_TASTE.replies - await tasteRepliesUsed(db, userId, now)), renewsAt: freeWeekOf(now).end };
}

/** Counts one free reply used (a turn on the free replies that cost money), on the account and its address, in the week of `now`. */
export async function countTasteReply(db: Queryable, userId: string, now: Date = new Date()): Promise<void> {
  // One statement, so two counts at once both land. The first count of a new week starts from 0. The address's
  // count goes up by one, and never stays below the account's (the release before migration 010 counted on the
  // account alone)
  await db.query(
    `with u as (update users set free_taste_replies = ${inWeek('free_taste_replies', 'free_taste_week', '$2')} + 1, free_taste_week = $2::date
                where id = $1 returning email, free_taste_replies)
     insert into email_history (email_hash, taste_replies, taste_week) select ${fingerprintSql('u.email')}, u.free_taste_replies, $2::date from u
     on conflict (email_hash) do update set
       taste_replies = greatest(${inWeek('email_history.taste_replies', 'email_history.taste_week', '$2')} + 1, excluded.taste_replies),
       taste_week = $2::date`,
    [userId, freeWeekOf(now).key],
  );
  // the reply that used the week's last free change, for the admin view's Week 2 table (why turns ended: "limit")
  if (await tasteRepliesUsed(db, userId, now) >= FREE_TASTE.replies) {
    await db.query("insert into account_moments (user_id, kind) values ($1, 'limit_reached')", [userId]).catch((err) => log.warn('could not record the free limit', { err }));
  }
}

/** Whether `userId` may start another chat reply at `now`, with the numbers behind the answer. */
export async function checkAllowance(db: Queryable, userId: string, now: Date = new Date()): Promise<Allowance> {
  const row = await readSubscription(db, userId);
  const plan = effectivePlan(row, now);
  const trial = onTrial(row, now);
  const trialEndsAt = trial ? row!.trial_end ?? row!.current_period_end : null;
  const { start, end } = allowancePeriod(plan, row, now);
  // after an operator's reset only later spend counts (until the period rolls over)
  const from = row?.allowance_reset_at && row.allowance_reset_at > start ? row.allowance_reset_at : start;
  const r = await db.query<{ spent: number }>(
    // a reply cut by a deploy's restart is not the person's (usage_events.forgiven, migration 082)
    'select coalesce(sum(cost_usd), 0)::float8 as spent from usage_events where user_id = $1 and created_at >= $2 and created_at < $3 and not forgiven',
    [userId, from, end],
  );
  const spentUsd = r.rows[0].spent;
  // a failed payment's grace (a comp running at the same time gives Pro's own allowance)
  const grace = isPaidPlan(plan) && inPaymentGrace(row, now) && !(row!.comp_until && now < row!.comp_until);
  const allowanceUsd = trial || grace ? TRIAL.allowanceUsd : PLANS[plan].monthlyAllowanceUsd;
  const freeReplies = plan === 'free' ? await freeChangesThisWeek(db, userId, now) : null;
  const taste = !!freeReplies && freeReplies.left > 0;
  const topUpLeftUsd = await topUpLeft(db, userId, now);
  const ok = taste || spentUsd < allowanceUsd || topUpLeftUsd > 0;
  const usedPercent = freeReplies
    ? Math.floor(((freeReplies.total - freeReplies.left) / Math.max(1, freeReplies.total)) * 100)
    : allowanceUsd <= 0 ? 100 : Math.min(100, Math.floor((spentUsd / allowanceUsd) * 100));
  const counted = freeReplies ? null : changesUsed(spentUsd, allowanceUsd);
  const changes = counted && counted.total > 0 ? (ok ? counted : { used: counted.total, total: counted.total }) : null;
  const canUpgrade = plan === 'free';
  const usedTrial = plan === 'free' && await trialUsed(db, userId);
  const paying = isPaidPlan(plan) && !trial && row!.status === 'active' && subscriptionPlan(row, now) === plan;
  const out: Allowance = {
    ok, plan, spentUsd, allowanceUsd, usedPercent: ok ? usedPercent : 100, changes, periodStart: start, resetsAt: end, trial, trialEndsAt, canUpgrade,
    freeReplies, taste, paying, trialUsed: usedTrial, topUpLeftUsd,
    bought: !paying && !taste && spentUsd >= allowanceUsd && topUpLeftUsd > 0,
  };
  if (!ok) {
    if (plan === 'free') {
      out.code = 'pro_required';
      out.message = usedTrial ? FREE_AI_MESSAGE_NO_TRIAL : FREE_AI_MESSAGE;
    } else {
      out.code = 'allowance';
      out.message = trial
        ? (trialEndsAt
          ? `You've used up your trial's chat use. Pro's full chat use starts when the trial ends on ${formatDay(trialEndsAt)}.`
          : "You've used up your trial's chat use. Pro's full chat use starts when the trial ends.")
        : `You've used up this month's chat use. It resets on ${formatDay(end)}.`;
    }
  }
  return out;
}
