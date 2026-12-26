// Plans.
//
// Every number the app enforces per plan lives here, and the prices the app shows (PRICES). Polar charges what its
// products say (deploy/polar-setup.mjs --monthly 12 --yearly 120 --studio-monthly 29 --studio-yearly 290 makes
// them): keep the two equal. Three plans: Free, Pro and Studio.
import { setting, SETTINGS } from '../appSettings/store';

export type PlanId = 'free' | 'pro' | 'studio';
/** The plans people pay for (a Polar subscription). */
export type PaidPlanId = Exclude<PlanId, 'free'>;
export const PAID_PLANS: readonly PaidPlanId[] = ['pro', 'studio'];
/** Pro or Studio: what most "has a paid plan" checks mean. */
export const isPaidPlan = (p: string | null | undefined): p is PaidPlanId => p === 'pro' || p === 'studio';

export interface Plan {
  id: PlanId;
  label: string;
  /** Monthly AI allowance in dollars of model cost (counted from usage_events). Free has none (only FREE_TASTE). */
  monthlyAllowanceUsd: number;
  /** Most projects a person on this plan can make (more existing ones are kept, never deleted). */
  maxProjects: number;
  /** Whether "Think deeper" is available. */
  thinkDeeper: boolean;
  /** Whether the chat starts with "Think deeper" (Careful mode) switched on; it can still be switched off. */
  thinkDeeperByDefault: boolean;
  /** All of one person's files (samples and exports), in bytes. */
  storageBytes: number;
  /** One export (its WAV and MP3s together), in bytes. */
  maxExportBytes: number;
  /** Exported audio files older than this many days are deleted (the daily expire_exports job); null keeps them. Projects are never deleted. */
  exportRetentionDays: number | null;
}

const MB = 1024 * 1024;

export const PLANS: Record<PlanId, Plan> = {
  free: { id: 'free', label: 'Free', monthlyAllowanceUsd: 0, maxProjects: 3, thinkDeeper: false, thinkDeeperByDefault: false, storageBytes: 200 * MB, maxExportBytes: 100 * MB, exportRetentionDays: 30 },
  pro: { id: 'pro', label: 'Pro', monthlyAllowanceUsd: 6.0, maxProjects: 200, thinkDeeper: true, thinkDeeperByDefault: false, storageBytes: 2 * 1024 * MB, maxExportBytes: 1024 * MB, exportRetentionDays: null },
  // Studio: three times Pro's chat use, more room, and client work (shared/rights.ts)
  studio: { id: 'studio', label: 'Studio', monthlyAllowanceUsd: 18.0, maxProjects: 1000, thinkDeeper: true, thinkDeeperByDefault: true, storageBytes: 20 * 1024 * MB, maxExportBytes: 1024 * MB, exportRetentionDays: null },
};

/**
 * Pro starts with a trial that needs a card (Polar collects it at checkout and charges when the trial
 * ends). While Polar's subscription status is `trialing` the person has Pro's limits but a smaller AI
 * allowance for the whole trial, and no Think deeper (it would use the trial's allowance in a few replies).
 */
export const TRIAL = { days: 7, allowanceUsd: 2.0, thinkDeeper: false } as const;

/**
 * About what one change in the chat costs in model use (rounded up). Only for the words people read: /pricing's
 * "about 50 changes a month" and the top-ups' "about 40 more". Limits are still counted in dollars of model cost.
 */
export const COST_PER_CHANGE_USD = 0.12;

/** About how many changes in the chat this much allowance buys: whole tens from 10 up ("about 40"). */
export function changesFor(allowanceUsd: number): number {
  const n = allowanceUsd / COST_PER_CHANGE_USD;
  return n >= 10 ? Math.round(n / 10) * 10 : Math.round(n);
}

/**
 * A paid plan's (or the trial's) period as changes in the chat, for the usage card: "18 of 50 changes this month".
 * `total` is the same "about 50" /pricing says (changesFor); `used` is the share of the allowance spent, as changes,
 * so the count and the percent always agree. Spent at or over the allowance: all of them.
 */
export function changesUsed(spentUsd: number, allowanceUsd: number): { used: number; total: number } {
  const total = changesFor(allowanceUsd);
  if (allowanceUsd <= 0 || total <= 0) return { used: 0, total: 0 };
  const share = Math.max(0, spentUsd) / allowanceUsd;
  return { used: share >= 1 ? total : Math.min(total, Math.floor(share * total)), total };
}

/**
 * Free's free changes: this many replies per WEEK per account (before migration 060: once ever), without Think
 * deeper. The week is the same for everyone and starts on Monday 00:00 UTC (freeWeekOf); what is not used does not
 * carry over. A reply is a turn that cost money, however many model rounds it took. All of them together are capped
 * per UTC day by FREE_TASTE_DAILY_CAP_USD.
 */
export const FREE_TASTE = { replies: 5, thinkDeeper: false } as const;

/**
 * Free's MP3 downloads: this many a calendar month (UTC) per inbox, with the credit in the file's tags
 * (billing/entitlements.ts). The same version of a track again does not count, up to `sameVersion` times in all.
 * `rendersPerDay`: files an agent or the API may ask our render worker for in a day on Free (failed ones count).
 */
export const FREE_MP3 = { perMonth: 3, sameVersion: 5, rendersPerDay: 10 } as const;

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** The free week that holds `now`: [Monday 00:00 UTC, the next Monday 00:00 UTC). */
export function freeWeekOf(now: Date): { start: Date; end: Date; /** The Monday's date, `YYYY-MM-DD` (free_taste_week). */ key: string } {
  const day = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const sinceMonday = (now.getUTCDay() + 6) % 7;   // Sunday is 0 in JavaScript: 6 days after Monday
  const start = new Date(day - sinceMonday * 24 * 60 * 60 * 1000);
  return { start, end: new Date(start.getTime() + WEEK_MS), key: start.toISOString().slice(0, 10) };
}

/** Subscription statuses that count as the paid plan (Pro or Studio) outright. Only Pro has a trial. */
export const PRO_STATUSES = new Set(['active', 'trialing']);
/**
 * A past_due subscription (Pro or Studio) keeps its plan for this long after the payment failed, with
 * the trial's allowance (TRIAL.allowanceUsd) for that time, not a fresh month.
 */
export const PAST_DUE_GRACE_MS = 7 * 24 * 60 * 60 * 1000;
/**
 * An active or trialing row this long past its period end, which no webhook or daily sync has renewed, stops
 * granting the paid plan until a sync says so (the daily sync_plan re-reads every such row).
 */
export const STALE_PERIOD_MS = 3 * 24 * 60 * 60 * 1000;

export interface Prices {
  /** Monthly, whole US dollars, before VAT. */
  month: number;
  /** Yearly, whole US dollars, before VAT. */
  year: number;
  currency: 'USD';
}

/**
 * Each paid plan's prices, the one source: the app, emails and GET /api/pricing show these, and the public
 * pages (studio/app/src/landing/proPrices.ts) are prerendered with the same numbers (a test keeps them equal).
 * No environment override: a price change is a code change, a deploy and new Polar products together.
 */
export const PLAN_PRICES: Record<PaidPlanId, Prices> = {
  pro: { month: 12, year: 120, currency: 'USD' },
  studio: { month: 29, year: 290, currency: 'USD' },
};
/** Pro's prices (the plan most messages offer). */
export const PRICES: Prices = PLAN_PRICES.pro;

function dollars(raw: string | undefined, fallback: number): number {
  const n = raw === undefined || raw.trim() === '' ? NaN : Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/** Kill switch across all users per UTC day. GLOBAL_DAILY_CAP_USD, default 10. */
export function resolveGlobalDailyCap(raw: string | undefined = process.env.GLOBAL_DAILY_CAP_USD): number {
  return dollars(raw, 10);
}

/** AI spend per UTC day by everyone on a trial together. TRIAL_DAILY_CAP_USD, default 3. */
export function resolveTrialDailyCap(raw: string | undefined = process.env.TRIAL_DAILY_CAP_USD): number {
  return dollars(raw, 3);
}

/**
 * AI spend per UTC day by everyone on Pro comped by the operator (or in a failed payment's grace), together:
 * their own pool, so they cannot use up the budget everyone not paying shares. Admin, Settings (else
 * COMP_DAILY_CAP_USD), default 2. `raw`: a value to read instead (tests).
 */
export function resolveCompDailyCap(raw?: string): number {
  return raw === undefined ? setting('compDailyCapUsd') : dollars(raw, SETTINGS.compDailyCapUsd.default);
}

/** A named test's AI spend per UTC day when the environment names none: the test's 10 to 20 members together. */
export const TEST_DAILY_CAP_USD: number = SETTINGS.testDailyCapUsd.default;
/**
 * AI spend per UTC day by the members of ONE named test together (operator/namedTests.ts): each test has its own
 * pool, apart from the pool of the plain free-Pro grants (COMP_DAILY_CAP_USD), and still under the day's backstop
 * for everyone not paying. Admin, Settings (else TEST_DAILY_CAP_USD), default 10. `raw`: a value to read instead (tests).
 */
export function resolveTestDailyCap(raw?: string): number {
  return raw === undefined ? setting('testDailyCapUsd') : dollars(raw, TEST_DAILY_CAP_USD);
}

/** AI spend per UTC day on Free's free replies, everyone's together. FREE_TASTE_DAILY_CAP_USD, default 3. */
export function resolveFreeTasteDailyCap(raw: string | undefined = process.env.FREE_TASTE_DAILY_CAP_USD): number {
  return dollars(raw, 3);
}
