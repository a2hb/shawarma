// What the app says about someone's plan: the subscription line in the account panel and Settings, Free's
// free replies, and the banner over the app for a failed payment, a trial about to be charged, or comped Pro
// about to end. Pure, so tests can read it.
import { formatDay, type BillingStatus, type PaidPlan } from './billingApi';
import { formatDate, t } from '../i18n';
import { DEFAULT_PRICES, payNote, readLocal, sar, shownPrice, STUDIO_PRICES, vatIncluded } from '../landing/proPrices';

export interface BillingLine {
  text: string;
  /** Shown as a banner over the app too (a failed payment; a trial ending within two days; comped Pro ending within 7). */
  banner: boolean;
  /** The banner's button (Update card, Manage billing): open the Polar customer portal. */
  action?: string;
  tone: 'alert' | 'info';
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Comped Pro's end shows over the app from this long before it. */
const COMP_NOTE_MS = 7 * DAY_MS;
const usd = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

/** An amount of money in `currency` as the app writes prices: "$12", "SAR 49" (Arabic: «49 ريال»), else "EUR 9.99". */
export function money(currency: string, amount: number): string {
  const code = currency.toUpperCase();
  if (code === 'USD') return usd(amount);
  if (code === 'SAR') return sar(amount);
  return `${code} ${Number.isInteger(amount) ? amount : amount.toFixed(2)}`;
}

/**
 * What the next charge will be. The subscription's own charge when the server has it (the payment provider's word,
 * in the currency the person pays in: a subscription bought at SAR 49 renews at SAR 49, wherever the person is now).
 * Else, as before: the yearly price on a yearly plan, the monthly one otherwise; and no amount at all when the server
 * says it cannot know (Manage billing shows it).
 */
export function nextCharge(s: BillingStatus): string | null {
  const c = s.charge;
  if (c && typeof c.currency === 'string' && /^[A-Za-z]{3}$/.test(c.currency) && Number.isFinite(c.amount) && c.amount > 0) return money(c.currency, c.amount);
  if (!s.prices || s.chargeUnknown) return null;
  return usd(s.interval === 'year' ? s.prices.year : s.prices.month);
}

/** A subscription that will charge again (paid, on the trial, or a failed payment still being tried): not Free, not a gift, not cancelled. */
export const willCharge = (s: Pick<BillingStatus, 'status' | 'cancelAtPeriodEnd'> | null | undefined): boolean =>
  Boolean(s && ['active', 'trialing', 'past_due'].includes(s.status) && !s.cancelAtPeriodEnd);

export function billingLine(s: BillingStatus, now = Date.now()): BillingLine | null {
  // paymentIssue: still in the grace period (Pro kept); status past_due without it: the grace period is over
  if (s.paymentIssue === 'past_due') {
    return s.paymentGraceEndsAt
      ? { text: t('account.billing.failedBy', { day: formatDay(s.paymentGraceEndsAt) }), banner: true, action: t('account.billing.updateCard'), tone: 'alert' }
      : { text: t('account.billing.failed'), banner: true, action: t('account.billing.updateCard'), tone: 'alert' };
  }
  if (s.status === 'past_due') {
    return { text: t('account.billing.paused'), banner: true, action: t('account.billing.updateCard'), tone: 'alert' };
  }
  if (s.plan === 'free') return null;
  // a named test has its own banner from day 1 (testBanner) and its own card on the end day (testAsk)
  if (s.comp && s.test) return null;
  // comped Pro in its last 7 days: when it ends and what happens then (a note over the app, no button)
  if (s.comp && s.compEndsAt) {
    return Date.parse(s.compEndsAt) - now <= COMP_NOTE_MS
      // a gift ends with a calendar day the admin chose (its last second, UTC), so that is the day it says
      ? { text: t('account.billing.compEnds', { day: formatDay(s.compEndsAt, 'UTC') }), banner: true, tone: 'info' }
      : null;
  }
  const end = s.trial ? s.trialEndsAt ?? s.periodEnd : s.periodEnd;
  if (!end) return null;
  const day = formatDay(end);
  if (s.trial) {
    if (s.cancelAtPeriodEnd) return { text: t('account.billing.trialCancelled', { day }), banner: false, tone: 'info' };
    const charge = nextCharge(s);
    const soon = Date.parse(end) - now <= 2 * DAY_MS;
    return { text: charge ? t('account.billing.trialCharge', { day, price: charge }) : t('account.billing.trialThen', { day }), banner: soon, action: t('account.manageBilling'), tone: 'info' };
  }
  if (s.cancelAtPeriodEnd) return { text: t('account.billing.proCancelled', { day }), banner: false, tone: 'info' };
  const charge = nextCharge(s);
  return { text: charge ? t('account.billing.renewsFor', { day, price: charge }) : t('account.billing.renews', { day }), banner: false, tone: 'info' };
}

/** "Top-up left: about 40 changes", or null with none left (or from a server that does not count it in changes). */
export function topUpLeftLine(s: Pick<BillingStatus, 'topUpLeftChanges'> | null | undefined): string | null {
  const count = s?.topUpLeftChanges ?? 0;
  return count > 0 ? t('account.menu.topUpLeft', { count }) : null;
}

/** Free's free changes a week, when the server does not say (an older server). */
const FREE_CHANGES_A_WEEK = 5;
type TestStatus = Pick<BillingStatus, 'plan' | 'comp' | 'test' | 'prices' | 'planPrices' | 'local'> | null | undefined;
/** The end of a test as the person's own local day and date ("Monday", "November 30"). `timeZone` is for tests. */
const testDay = (endsAt: string, timeZone?: string) => {
  const at = new Date(endsAt);
  return { weekday: formatDate(at, { weekday: 'long', timeZone }), date: formatDate(at, { month: 'long', day: 'numeric', timeZone }) };
};
/** The plan a test gives, and its name as the words show it. */
const testPlan = (s: NonNullable<TestStatus>): PaidPlan => (s.test?.plan === 'studio' ? 'studio' : 'pro');
const PLAN_NAME: Record<PaidPlan, string> = { pro: 'Pro', studio: 'Studio' };
/** The test plan's monthly price as this person is shown it, from the product's one price helper (dollars, or riyals where the server offers them). */
const testPrice = (s: NonNullable<TestStatus>) => testPlan(s) === 'studio'
  ? shownPrice('studio-month', s.planPrices?.studio?.month ?? STUDIO_PRICES.month, readLocal(s.local))
  : shownPrice('pro-month', s.prices?.month ?? DEFAULT_PRICES.month, readLocal(s.local));

/**
 * The quiet banner of a named test, from day 1 and on every day of the test: the test's name, the end date in the
 * person's own local date, the price after it, and that the tracks stay. Null outside a test, once the ask shows in
 * its place (the end day), and after the end.
 */
export function testBanner(s: TestStatus, timeZone?: string): { name: string; text: string } | null {
  const test = s?.test;
  if (!s || !test || test.ask || !s.comp || s.plan === 'free') return null;
  if (!Number.isFinite(Date.parse(test.endsAt))) return null;
  return { name: test.name, text: t('account.test.banner', { ...testDay(test.endsAt, timeZone), price: testPrice(s).text, plan: PLAN_NAME[testPlan(s)] }) };
}

export interface TestAskCopy {
  /** "Your free Pro test ends today, Monday, November 30." */
  lead: string;
  /** The price, how to pay, and what happens with no action. */
  body: string;
  keep: string;
  back: string;
  /** The quiet way to put the card off for this visit. */
  later: string;
  /** The currency of the price shown: the checkout is asked for in it. */
  currency: 'USD' | 'SAR';
  /** The plan the test gave: the one "Keep" checks out. */
  plan: PaidPlan;
}

/**
 * The one card of a named test's end: on the end day and for 3 days after (the server says when, `ask`). Keep Pro
 * for the price a month, or go back to Free; and what happens with no action: no charge, Free with its free changes
 * a week, the tracks stay. Null whenever the server does not ask.
 */
export function testAsk(s: TestStatus, now: number = Date.now(), timeZone?: string): TestAskCopy | null {
  const test = s?.test;
  if (!s || !test?.ask) return null;
  const end = Date.parse(test.endsAt);
  if (!Number.isFinite(end)) return null;
  const day = testDay(test.endsAt, timeZone);
  const sameDay = formatDate(new Date(now), { year: 'numeric', month: 'numeric', day: 'numeric', timeZone }) === formatDate(new Date(end), { year: 'numeric', month: 'numeric', day: 'numeric', timeZone });
  const over = now >= end;
  const price = testPrice(s);
  const plan = PLAN_NAME[testPlan(s)];
  const vars = { plan, price: price.text, vat: price.currency === 'SAR' ? vatIncluded() : '', pay: payNote(), count: test.freeChanges ?? FREE_CHANGES_A_WEEK };
  return {
    lead: t(over ? 'account.test.askEnded' : sameDay ? 'account.test.askToday' : 'account.test.askOn', { ...day, plan }),
    body: t(over ? 'account.test.askBodyEnded' : 'account.test.askBody', vars),
    keep: t('account.test.keep', { price: price.text, plan }),
    back: t('account.test.back'),
    later: t('account.test.later'),
    currency: price.currency,
    plan: testPlan(s),
  };
}

type Free = Pick<BillingStatus, 'plan' | 'freeReplies'> | null | undefined;
const freeOf = (s: Free) => (s?.plan === 'free' ? s.freeReplies : undefined);

/**
 * Free's free changes of this week (the server's FREE_TASTE: 5 a week, new ones every Monday): the counter that is
 * always in view under the chat box, "3 of 5 free changes left this week.", also at 0. Null on Pro, and from
 * servers that don't send them.
 */
export function freeRepliesLine(s: Free): string | null {
  const f = freeOf(s);
  return f ? t('account.billing.freeLeft', { left: f.left, count: f.total }) : null;
}

/** The first screen's line: "You have 5 free changes this week." with all of them left, else the counter. */
export function freeStartLine(s: Free): string | null {
  const f = freeOf(s);
  if (!f) return null;
  return f.left >= f.total ? t('account.billing.freeAll', { count: f.total }) : freeRepliesLine(s);
}

/** The next Monday 00:00 UTC after `now`: when everyone's free changes come back (the server's freeWeekOf). */
export function nextFreeWeek(now: number = Date.now()): Date {
  const d = new Date(now);
  const sinceMonday = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - sinceMonday + 7));
}

/** When this person's next free changes come: what the server says, or the same rule worked out here (an older server). */
export function freeRenewal(f: { renewsAt?: string } | null | undefined, now: number = Date.now()): Date {
  const at = f?.renewsAt ? Date.parse(f.renewsAt) : NaN;
  return Number.isFinite(at) ? new Date(at) : nextFreeWeek(now);
}

/** How soon the page asks again after an answer that still says the old week: one minute, then twice as long each time, at most 15 minutes. */
const RETRY_MS = 60_000;
const RETRY_MAX_MS = 15 * 60_000;

/**
 * Watches for the moment the week's free changes come back (`renewsAt`, the server's Monday 00:00 UTC) and calls
 * `refresh` (ask the billing status again) once the page's clock has passed it. The server's clock decides, not
 * the page's: a page whose clock runs ahead gets the old week back, so the watch asks again, less and less often,
 * until the caller starts a new watch for the new `renewsAt` (and stops this one). `seen`: the page came back on
 * screen (a hidden page's timers do not run on time). Returns the stop function.
 */
export function watchRenewal(renewsAt: number, refresh: () => void): (() => void) & { seen(): void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let tries = 0;
  let stopped = false;
  const arm = () => {
    const wait = Date.now() < renewsAt ? renewsAt - Date.now() + 1000 : Math.min(RETRY_MS * 2 ** Math.max(0, tries - 1), RETRY_MAX_MS);
    timer = setTimeout(tick, Math.min(wait, 2 ** 31 - 1));
  };
  const tick = () => {
    if (stopped) return;
    if (Date.now() >= renewsAt) { tries += 1; refresh(); }
    arm();
  };
  const stop = () => { stopped = true; if (timer !== undefined) clearTimeout(timer); };
  arm();
  return Object.assign(stop, { seen: () => { if (!stopped && Date.now() >= renewsAt) { if (timer !== undefined) clearTimeout(timer); tick(); } } });
}

/**
 * The card over the switched-off chat box once this week's free changes are used: that they are used, that the track
 * is saved, and the real day and date the next ones come, in the person's language and their own time zone ("Monday,
 * November 16"; in Los Angeles the same moment is "Sunday, November 15"). Null unless on Free with none left.
 * `timeZone` is for tests.
 */
export function freeLimitCard(s: Free, now: number = Date.now(), timeZone?: string): { used: string; saved: string; next: string } | null {
  const f = freeOf(s);
  if (!f || f.left > 0) return null;
  const at = freeRenewal(f, now);
  return {
    used: t('account.billing.freeUsed', { count: f.total }),
    saved: t('account.billing.freeSaved'),
    next: t('account.billing.freeNext', { count: f.total, weekday: formatDate(at, { weekday: 'long', timeZone }), date: formatDate(at, { month: 'long', day: 'numeric', timeZone }) }),
  };
}

/**
 * Why Think deeper is locked (shown under the composer): on Free it comes with paid Pro, after the trial
 * unless the person has had the trial already; on the trial it starts when the trial becomes paid Pro.
 */
export function thinkDeeperHint(onFree: boolean, trialUsed = false): string {
  const what = t('account.billing.deep');
  if (!onFree) return t('account.billing.deepTrial', { what });
  return trialUsed ? t('account.billing.deepPro', { what }) : t('account.billing.deepPaid', { what });
}
