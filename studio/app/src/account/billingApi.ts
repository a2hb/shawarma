// Billing calls to the server (server/src/billing/routes.ts) and the success-page polling.
import { failure, OfflineError } from '../api';
import { formatDate, langHeaders, t } from '../i18n';
import type { LocalOffer, TopUpPack } from '../landing/proPrices';

/** GET /api/billing/status (mirrors BillingStatus in server/src/billing/routes.ts). */
export interface BillingStatus {
  /** Has a subscription in Polar: Manage billing has something to open (absent from older servers). */
  hasBillingAccount?: boolean;
  /** Pro given by an operator, with no payment behind it. */
  comp?: boolean;
  /** While on comped Pro: when it ends (a note over the app in its last 7 days). Absent from older servers. */
  compEndsAt?: string | null;
  plan: 'free' | 'pro' | 'studio';
  status: string;
  ok: boolean;
  /** Bought top-up allowance not used yet (dollars of model cost). */
  topUpLeftUsd?: number;
  /** The same as a share of Pro's month (0.42 = 42%). */
  topUpLeftShare?: number;
  /** The same as changes in the chat ("about 40"); absent from older servers. */
  topUpLeftChanges?: number;
  /** Top-ups are set up: the $10 and $20 packs can be bought, on any plan. */
  canTopUp?: boolean;
  usedPercent: number;
  /** A paid plan's or the trial's period as changes in the chat ("18 of 50"); absent on Free and from older servers. */
  changes?: { used: number; total: number };
  resetsAt: string;
  /** On Pro's free trial (Polar status trialing): the allowance shown is the trial's. */
  trial: boolean;
  trialEndsAt: string | null;
  /** Length of Pro's trial in days (the server's TRIAL.days). */
  trialDays: number;
  /** Free: the action is "Start N-day free trial" (the Upgrade flow; Polar adds the trial). */
  canUpgrade: boolean;
  /**
   * On Free: this week's free changes (the server's FREE_TASTE: 5 a week), how many are left, and `renewsAt`: when
   * the next ones come (the next Monday 00:00 UTC, an ISO time). The one field every screen reads for "changes
   * left this week". A server from before the weekly renewal sends no `renewsAt` (billingCopy.freeRenewal fills it).
   */
  freeReplies?: { total: number; left: number; renewsAt?: string };
  /** On Free: Pro's trial was had before (by this account or an earlier one with the address); checkout charges at once. */
  trialUsed?: boolean;
  /** Why chat is refused when ok is false: pro_required (Free, its free replies used) or allowance. */
  code?: 'pro_required' | 'allowance' | 'global_cap' | 'trial_cap' | 'taste_cap';
  message?: string;
  /** While ok: a shared daily cap pauses chat for this person until tomorrow (what a message would get). */
  paused?: { code: 'global_cap' | 'trial_cap' | 'taste_cap'; message: string; canUpgrade: boolean };
  cancelAtPeriodEnd: boolean;
  periodEnd: string | null;
  /** Monthly or yearly Pro, when known. */
  interval?: 'month' | 'year' | null;
  /**
   * `past_due`: Polar could not take the last payment and Pro is still kept (until paymentGraceEndsAt,
   * 7 days past the period end). Null otherwise, including after the grace period (plan is then Free).
   */
  paymentIssue?: 'past_due' | null;
  /** While past due: when Pro ends unless the payment goes through. */
  paymentGraceEndsAt?: string | null;
  /** Pro's prices in whole US dollars, before VAT (the server's PRICES). */
  prices?: { month: number; year: number; currency: string };
  /** Every paid plan's prices (the server's PLAN_PRICES; absent from older servers). */
  planPrices?: Record<PaidPlan, { month: number; year: number; currency: string }>;
  /** Studio can be bought with a checkout now (Free, or Pro given by an operator; its products set up). */
  canStudio?: boolean;
  /**
   * A visitor in Saudi Arabia: these items are shown and charged in riyals with VAT inside (the server's
   * billing/localPrice.ts). Absent: dollars. Read it with readLocal (landing/proPrices.ts).
   */
  local?: LocalOffer;
  /**
   * What the subscription's next period costs, as the payment provider said it (the server stores it): the currency
   * code and the amount in whole units ({ currency: 'SAR', amount: 49 }). Absent: read `prices` (an older server, or
   * a subscription from before this was stored).
   */
  charge?: { currency: string; amount: number };
  /** No charge is stored and the plan can be paid in riyals or dollars: name no amount for the next charge. */
  chargeUnknown?: boolean;
  /**
   * In a named test (free Pro with an end date): its name and end, for the banner shown from day 1; `ask`: the end day
   * has come (to 3 days after), so the chat shows the one card "Keep Pro, or go back to Free"; `freeChanges`: Free's
   * free changes a week, for the card's words. Absent outside a test, for a member who pays, and from older servers.
   */
  test?: { name: string; endsAt: string; ask: boolean; freeChanges?: number; /** The plan the test gives (absent from a server before it: Pro). */ plan?: PaidPlan };
  /**
   * "Take this track with you" can be bought: one payment for one track's WAV and MP3 (the server's
   * billing/trackPurchase.ts). `priceUsd`: the dollar price before tax; a visitor who sees riyals has
   * `local.amounts.track`. Absent (an older server, or the product is not set up): the download wall offers only Pro.
   */
  trackOffer?: { priceUsd: number };
  /** The ids of this account's tracks that are paid for: their download is open. Absent: none. */
  tracksTaken?: string[];
  /** Tracks whose every file is open by a payment, the parts too. */
  partsOpen?: string[];
}

/** One paid track in the account's receipts (GET /api/billing/tracks). */
export interface TrackReceipt { track: string; slug: string | null; currency: string; amount: number; paidAt: string; refunded: boolean; orderId: string }

export type PaidPlan = 'pro' | 'studio';

/** The label of the action that starts Pro's trial (checkout). */
export const trialAction = (days: number) => t('account.billing.startTrial', { days });

export type BillingInterval = 'month' | 'year';

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  // the page's language goes along (the server's errors are in it)
  const headers = new Headers(init?.headers);
  for (const [k, v] of Object.entries(langHeaders())) headers.set(k, v);
  try { res = await fetch(url, { ...init, headers }); } catch { throw new OfflineError(); }
  if (!res.ok) throw await failure(res);
  return res.json() as Promise<T>;
}
const post = <T,>(url: string, body?: unknown) =>
  call<T>(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });

export const getBillingStatus = () => call<BillingStatus>('/api/billing/status');
/** A top-up pack's checkout; back at `returnTo` with ?topup=done once paid. */
export const startTopUp = (pack: TopUpPack, returnTo: string, currency: 'USD' | 'SAR' = 'USD') =>
  post<{ url: string }>('/api/billing/topup', currency === 'SAR' ? { pack, returnTo, currency } : { pack, returnTo });
/**
 * Creates a Polar checkout; the browser should go to the returned URL. `currency`: the currency of the price the
 * page showed for this choice; riyals are named so the server charges them (dollars need no word: every older
 * page showed dollars). A 409 with code `price_changed` means the server no longer charges the price shown.
 */
export const startCheckout = (interval: BillingInterval, plan: PaidPlan = 'pro', currency: 'USD' | 'SAR' = 'USD') =>
  post<{ url: string }>('/api/billing/checkout', { interval, ...(plan === 'pro' ? {} : { plan }), ...(currency === 'SAR' ? { currency } : {}) });
/**
 * What a named test's member did at its ask: saw the card, tapped Keep Pro, tapped Go back to Free. The server stores
 * each once; it changes no plan and no charge. A failed send is dropped (false).
 */
export async function sendTestEvent(event: 'ask_seen' | 'keep_pro' | 'back_to_free'): Promise<boolean> {
  try {
    const r = await fetch('/api/me/test', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event }), keepalive: true });
    return r.ok;
  } catch { return false; }
}
/**
 * The checkout of "Take this track with you" for one track of this account; back at `returnTo` with ?took=<track>
 * once paid. `shown`: the price the wall showed (its currency and whole amount): the server charges exactly that or
 * answers 409 `price_changed`. 409 `owned`: the track is already paid for.
 */
export const startTrackCheckout = (project: string, shown: { currency: 'USD' | 'SAR'; amount: number }, returnTo: string) =>
  post<{ url: string }>('/api/billing/track', { project, currency: shown.currency, amount: shown.amount, returnTo });
/** The account's receipts for tracks it paid for, newest first. */
export const getTrackReceipts = () => call<{ purchases: TrackReceipt[] }>('/api/billing/tracks').then((r) => r.purchases);
/** Creates a Polar customer portal session (Manage billing). */
export const openPortal = () => post<{ url: string }>('/api/billing/portal');

/**
 * "November 1", in the page's language: the day it is for the person when it happens. A renewal, a reset and a trial's
 * end are moments (the subscription's start plus whole months, to the second), so on one device they all show as its
 * own local day; UTC here beside local days elsewhere gave one plan two dates. `timeZone` is for tests.
 */
export const formatDay = (iso: string, timeZone?: string) => formatDate(new Date(iso), { month: 'long', day: 'numeric', timeZone });

/** The chat use is used up, with the day it comes back; null when that is not why the chat is refused. */
export function allowanceOut(s: { ok: boolean; code?: string; resetsAt?: string; trial?: boolean; trialEndsAt?: string | null }, timeZone?: string): string | null {
  if (s.ok || s.code !== 'allowance' || !s.resetsAt) return null;
  if (!s.trial) return t('account.allowance.out', { day: formatDay(s.resetsAt, timeZone) });
  return s.trialEndsAt ? t('account.allowance.trialOut', { day: formatDay(s.trialEndsAt, timeZone) }) : null;
}

export interface WaitOptions {
  getStatus?: () => Promise<BillingStatus>;
  timeoutMs?: number;
  intervalMs?: number;
  signal?: AbortSignal;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/**
 * Polls the status until the plan shows Pro (the webhook has landed) or `timeoutMs` passes: 'trial'
 * when it is Pro's free trial. Network blips while polling are retried, not reported.
 */
export async function waitForPro(opts: WaitOptions = {}): Promise<'pro' | 'studio' | 'trial' | 'timeout' | 'aborted'> {
  const getStatus = opts.getStatus ?? getBillingStatus;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = opts.now ?? Date.now;
  const deadline = now() + (opts.timeoutMs ?? 30_000);
  for (;;) {
    if (opts.signal?.aborted) return 'aborted';
    try {
      const s = await getStatus();
      if (s.plan === 'studio') return 'studio';
      if (s.plan === 'pro') return s.trial ? 'trial' : 'pro';
    } catch { /* try again */ }
    if (now() >= deadline) return 'timeout';
    await sleep(opts.intervalMs ?? 1500);
  }
}
