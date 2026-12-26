// Billing routes. Checkout, portal and status act for the signed-in user
// (c.get('user')); the Polar webhook has no user and must be reachable without a session.
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../auth/context';
import type { Db } from '../db';
import { checkAllowance, onTrial, pastDueGraceEnd, readSubscription, subscriptionPlan } from './allowance';
import { spendRefusal, type SpendLimits } from './spend';
import { studioReady, type ProProducts } from './config';
import { changesFor, FREE_TASTE, isPaidPlan, PLAN_PRICES, PLANS, PRICES, TRIAL, type PaidPlanId, type PlanId, type Prices } from './plans';
import { PolarNotFoundError, type PolarApi } from './polar';
import type { RevenueSink } from './revenue';
import { handlePolarWebhook } from './webhook';
import { isSoldPack } from './topups';
import { log } from '../log';
import { safeReturnPath } from '../auth/google';
import { localePath } from '@shawarma/shared';
import { requestLang } from '../i18n';
import { clientIp } from '../auth/limits';
import { isIP } from 'node:net';
import { trialUsed } from '../operator/emailHistory';
import { testFor } from '../operator/namedTests';
import { checkoutMatches, visitorCountry, type LocalOffer, type PriceItem, type SarGuard } from './localPrice';
import { noteTrackCheckout, ownsTrack, stopTrackOffer, TRACK_PRICE_USD, trackOf, trackOfferStopped, trackReceipts, tracksTaken, usdCheckoutMatches } from './trackPurchase';
import { canExportSong } from '../http/hosted';
import { isPassKind, passesOnSale, PASSES, passProduct, passTracks, stopPassOffer } from './passes';
import { setting } from '../appSettings/store';

export interface BillingDeps {
  db: Db;
  polar: PolarApi;
  webhookSecret: string;
  products: ProProducts;
  /** Where people reach Shawarma, without a trailing slash (e.g. http://localhost:5173). */
  publicUrl: string;
  /** What the app shows as Pro's prices (default PRICES). */
  prices?: Prices;
  /** The shared daily caps: a status says when one of them pauses this person's chat (`paused`). */
  limits?: SpendLimits;
  /** Umami's Revenue report (billing/revenue.ts): paid orders are sent there. */
  revenue?: RevenueSink;
  /** Prices in Saudi riyals for visitors in Saudi Arabia (billing/localPrice.ts). Absent: dollars for everyone. */
  sar?: SarGuard;
  /** One line to the operator: a track checkout that would not charge the price shown, a paid order that needs a hand. */
  alert?: (message: string) => void;
  now?: () => Date;
}

/** GET /api/billing/status */
export interface BillingStatus {
  plan: PlanId;
  /** Bought top-up allowance not used yet, in dollars of model cost. */
  topUpLeftUsd: number;
  /** The same as a share of the plan's month (0.42 = 42%; Pro's on Free), for showing. */
  topUpLeftShare: number;
  /** The same as changes in the chat ("about 40"), for showing. */
  topUpLeftChanges: number;
  /** Top-ups are set up: the $10 and $20 packs can be bought, on any plan. */
  canTopUp: boolean;
  /** Polar's subscription status, or 'none'. */
  status: string;
  /** Whether a chat reply may start now. */
  ok: boolean;
  usedPercent: number;
  /** A paid plan's or the trial's period as changes in the chat: "18 of 50 changes this month". Absent on Free. */
  changes?: { used: number; total: number };
  resetsAt: string;
  /** On Pro's trial: the allowance shown is the trial's. */
  trial: boolean;
  /** When the trial ends, while on it. */
  trialEndsAt: string | null;
  /** How long Pro's trial is (TRIAL.days), for the "Start 7-day free trial" action. */
  trialDays: number;
  /** Free: the action is "Start 7-day free trial" (the Upgrade flow; Polar adds the trial). */
  canUpgrade: boolean;
  /**
   * On Free: its free changes of this week (FREE_TASTE: 5 a week), how many are left, and `renewsAt`: when the
   * next ones come (the next Monday 00:00 UTC, an ISO time; the app shows it as the person's local day and date).
   * The one field every screen reads for "changes left this week" (also in /api/me's `billing`).
   */
  freeReplies?: { total: number; left: number; renewsAt: string };
  /** On Free: Pro's free trial was had before (this account or an earlier one with the address); checkout charges at once. */
  trialUsed: boolean;
  /** Why chat is refused, when ok is false: pro_required (Free, its free replies used) or allowance. */
  code?: 'pro_required' | 'allowance';
  message?: string;
  /**
   * Set while ok is true but a shared daily cap (everyone's, the trials', the free replies') pauses this
   * person's chat until tomorrow (UTC): the refusal a new message would get, so the app can say so before it.
   */
  paused?: { code: 'global_cap' | 'trial_cap' | 'taste_cap'; message: string; canUpgrade: boolean };
  cancelAtPeriodEnd: boolean;
  /** End of the paid period (renewal, or the end when canceled), when on Pro. */
  periodEnd: string | null;
  /**
   * `past_due`: Polar could not take the last payment. Pro stays until `paymentGraceEndsAt` (7 days after
   * the payment failed); the person should update their card in Manage billing. Null otherwise.
   */
  paymentIssue: 'past_due' | null;
  /** While past due: when Pro ends unless the payment goes through. */
  paymentGraceEndsAt: string | null;
  /** Monthly or yearly Pro, when known (what the next charge is). */
  interval: 'month' | 'year' | null;
  /** Pro's prices in whole US dollars, before VAT. */
  prices: Prices;
  /** Every paid plan's prices (Pro's are `prices` too). */
  planPrices: Record<PaidPlanId, Prices>;
  /**
   * Studio can be bought with a checkout now: its products are set up and Polar has no Pro or Studio
   * subscription for this person (Free, or Pro given by an operator). Paid Pro changes to Studio in
   * Manage billing instead (Polar prorates it).
   */
  canStudio: boolean;
  /** Has a subscription in Polar (paid, trial, past due or canceled): Manage billing has something to open. */
  hasBillingAccount: boolean;
  /**
   * This visitor sees these items in Saudi riyals with VAT inside, not the dollar price (billing/localPrice.ts).
   * Absent: dollars. It is the price of a new checkout: an account with a subscription in Polar gets only the top-ups.
   */
  local?: LocalOffer;
  /**
   * What the subscription's next period costs, as Polar said it and this server stored it (subscriptions
   * charge_currency and charge_amount, migration 061): the currency code in capitals and the amount in whole units
   * (49, 12, 9.99). The app's "Renews ... for ..." line names this. Absent: no paid subscription, or not stored.
   */
  charge?: { currency: string; amount: number };
  /**
   * No charge is stored for this subscription (the release before this one wrote the row, or Polar did not say) and
   * its plan can be bought in riyals or in dollars: the app names no amount for the next charge (Manage billing
   * shows it). Absent, with no `charge`: `prices` is what is charged, as before.
   */
  chargeUnknown?: true;
  /**
   * "Take this track with you" can be bought (billing/trackPurchase.ts): the one-time product is set up. `priceUsd`
   * is the price in US dollars before tax; a visitor who sees riyals has `local.amounts.track` instead. Absent: the
   * download wall offers only Pro, as before.
   */
  trackOffer?: { priceUsd: number };
  /** The addresses (the app's track ids) of this account's tracks that are paid for: their WAV and MP3 download is open. Absent: none. */
  tracksTaken?: string[];
  /** Tracks whose every file is open, the parts too (billing/passes.ts); they are in `tracksTaken` as well. Absent: none. */
  partsOpen?: string[];
  /** Pro given by an operator (Comp Pro in /admin), with no Polar subscription behind it. */
  comp: boolean;
  /** While on comped Pro: when it ends. Null otherwise. */
  compEndsAt: string | null;
  /**
   * In a named test (operator/namedTests.ts): its name and end, for the banner the app shows from day 1; `ask`: the
   * end day has come (to 3 days after), so the app shows the one card "Keep Pro, or go back to Free". Absent for
   * everyone outside a test, for a member who pays, and once the ask's days are over.
   */
  test?: { name: string; endsAt: string; ask: boolean; /** The plan the test gives: what the banner, the ask and its checkout name. */ plan: 'pro' | 'studio'; /** Free's free changes a week (FREE_TASTE), for the ask's words. */ freeChanges: number };
}

export const WEBHOOK_PATH = '/api/billing/polar/webhook';

/** The riyal offer as one account gets it: all of it with no subscription in Polar, else its top-ups; undefined when nothing is left. */
function localFor(offer: LocalOffer | null, subscribed: boolean): LocalOffer | undefined {
  if (!offer) return undefined;
  if (!subscribed) return offer;
  const amounts = Object.fromEntries(Object.entries(offer.amounts).filter(([item]) => item.startsWith('topup-')));
  return Object.keys(amounts).length ? { ...offer, amounts } : undefined;
}

// `currency`: the currency of the price the page showed for this choice (absent: US dollars, as every older page showed)
const checkoutBody = z.object({ interval: z.enum(['month', 'year']), plan: z.enum(['pro', 'studio']).optional(), currency: z.enum(['USD', 'SAR']).optional() }).strict();
// "Take this track with you": the track's id in the app, and the price the page showed for it (currency, whole amount)
const trackBody = z.object({ project: z.string().min(1).max(200), currency: z.enum(['USD', 'SAR']).optional(), amount: z.number().positive().max(100000).optional(), returnTo: z.string().max(500).optional() }).strict();
/** The page showed a price this server does not charge (any more): the app reads the prices again and shows them. */
const PRICE_CHANGED = 'The price on this page has changed. Check the new price, then continue.';
const POLAR_DOWN = "Couldn't reach the payment service. Try again in a minute.";

/** Someone's plan and allowance as the app shows them (GET /api/billing/status, and /api/me in hosted mode). */
export async function billingStatus(db: Db, userId: string, t: Date = new Date(), prices: Prices = PRICES, limits?: SpendLimits, products?: ProProducts,
  sar?: { guard: SarGuard; country: string | null }): Promise<BillingStatus> {
  // "Take this track" is offered with its Polar product set up and its switch on (Admin, Settings: Buy one track)
  const trackOn = Boolean(products?.track) && setting('buyTrack');
  const [a, sub, paidTracks, open, trackStopped] = await Promise.all([checkAllowance(db, userId, t), readSubscription(db, userId), tracksTaken(db, userId), passTracks(db, userId),
    trackOn ? trackOfferStopped(db) : Promise.resolve(false)]);
  const taken = [...new Set([...paidTracks, ...open])];
  const pause = a.ok && limits ? (await spendRefusal(db, limits, userId, t)).refusal?.body : undefined;
  const paused = pause && pause.code !== 'pro_required' && pause.code !== 'allowance'
    ? { code: pause.code, message: pause.error, canUpgrade: Boolean(pause.canUpgrade) }
    : undefined;
  // past due and still in the grace period (after it, the plan is Free and the payment no longer matters here)
  const paid = isPaidPlan(a.plan);
  const pastDue = paid && sub?.status === 'past_due';
  const hasBillingAccount = Boolean(sub && sub.status !== 'none');
  // the price of a new checkout: for someone with a subscription only the top-ups (the plan is charged as Polar has it)
  const local = localFor(sar?.guard.offerFor(sar.country) ?? null, hasBillingAccount);
  // the next charge: what Polar said for this subscription (migration 061). None stored: the plan's dollar price as
  // before, unless the plan also has a riyal price, when no amount is named
  const running = hasBillingAccount && isPaidPlan(sub?.plan) && Boolean(sub!.billing_interval);
  const charge = running && sub!.charge_currency && typeof sub!.charge_amount === 'number' && sub!.charge_amount > 0
    ? { currency: sub!.charge_currency.toUpperCase(), amount: sub!.charge_amount / 100 } : undefined;
  // a named test's member who has no subscription of their own: the banner's words, and the ask on the end day
  const test = await testFor(db, userId, t, subscriptionPlan(sub, t) !== 'free');
  const chargeUnknown = running && !charge && sar?.guard.configured(`${sub!.plan}-${sub!.billing_interval}` as PriceItem) != null;
  return {
    plan: a.plan,
    status: sub?.status ?? 'none',
    ok: a.ok,
    usedPercent: a.usedPercent,
    ...(a.changes ? { changes: a.changes } : {}),
    resetsAt: a.resetsAt.toISOString(),
    trial: a.trial,
    trialEndsAt: a.trialEndsAt ? a.trialEndsAt.toISOString() : null,
    trialDays: TRIAL.days,
    canUpgrade: a.canUpgrade,
    trialUsed: a.trialUsed,
    ...(a.freeReplies ? { freeReplies: { ...a.freeReplies, renewsAt: a.freeReplies.renewsAt.toISOString() } } : {}),
    ...(a.code ? { code: a.code } : {}),
    ...(a.message ? { message: a.message } : {}),
    ...(paused ? { paused } : {}),
    cancelAtPeriodEnd: paid && !!sub?.cancel_at_period_end,
    periodEnd: paid && sub?.current_period_end ? sub.current_period_end.toISOString() : null,
    paymentIssue: pastDue ? 'past_due' : null,
    paymentGraceEndsAt: pastDue ? pastDueGraceEnd(sub)?.toISOString() ?? null : null,
    interval: isPaidPlan(sub?.plan) ? sub!.billing_interval ?? null : null,
    prices,
    planPrices: { ...PLAN_PRICES, pro: prices },
    canStudio: Boolean(products && studioReady(products)) && subscriptionPlan(sub, t) === 'free',
    hasBillingAccount,
    ...(local ? { local } : {}),
    ...(charge ? { charge } : {}),
    ...(chargeUnknown ? { chargeUnknown: true as const } : {}),
    ...(trackOn && !trackStopped ? { trackOffer: { priceUsd: TRACK_PRICE_USD } } : {}),
    ...(taken.length ? { tracksTaken: taken } : {}),
    ...(open.length ? { partsOpen: open } : {}),
    comp: paid && (!sub || sub.status === 'none'),
    compEndsAt: paid && (!sub || sub.status === 'none') && sub?.comp_until ? sub.comp_until.toISOString() : null,
    ...(test ? { test: { name: test.name, endsAt: test.endsAt.toISOString(), ask: test.ask, plan: test.plan, freeChanges: FREE_TASTE.replies } } : {}),
    topUpLeftUsd: a.topUpLeftUsd,
    topUpLeftShare: a.topUpLeftUsd / PLANS[paid ? a.plan : 'pro'].monthlyAllowanceUsd,
    topUpLeftChanges: a.topUpLeftUsd > 0 ? Math.max(1, changesFor(a.topUpLeftUsd)) : 0,
    // on every plan: bought credit works on Free too, so also once a plan is cancelled
    canTopUp: Boolean(products?.topup10 && products.topup20),
  };
}

export function registerBilling(app: Hono<AppEnv>, deps: BillingDeps): void {
  const now = () => deps.now?.() ?? new Date();
  const prices = deps.prices ?? PRICES;
  // "Take this track with you" stops (on every server: offer_stops) once a dollar checkout did not charge the price shown
  /** What every checkout sends Polar besides the product: no discount codes, and the customer's IP. */
  const checkoutExtras = (c: Context<AppEnv>) => {
    const ip = clientIp(c);
    return { allowDiscountCodes: false, ...(isIP(ip) ? { customerIpAddress: ip } : {}) };
  };
  /**
   * A checkout asked for in dollars must come back in dollars. Polar also knows where the buyer is (the address
   * above, its own lookup), and the server's list of Saudi address ranges can say something else: if Polar ever
   * priced a dollar checkout in another currency, the buyer would pay an amount the page did not show. Then: no
   * checkout link, and one alert. No word on the currency from Polar is not judged (as before).
   */
  const dollarsCameBack = (item: PriceItem, checkout: { currency?: string | null }): boolean => {
    const got = checkout.currency?.toLowerCase();
    if (!got || got === 'usd') return true;
    log.error('polar priced a dollar checkout in another currency', { item, currency: got });
    if (deps.sar?.configured(item) != null) deps.sar.fail(item, `a dollar checkout came back in ${got}`);
    return false;
  };

  app.post('/api/billing/checkout', async (c) => {
    const user = c.get('user');
    let raw: unknown;
    try { raw = await c.req.json(); } catch { return c.json({ error: 'Send {"interval": "month"} or {"interval": "year"}' }, 400); }
    const parsed = checkoutBody.safeParse(raw);
    if (!parsed.success) return c.json({ error: 'Choose monthly or yearly billing' }, 400);
    const want = parsed.data.plan ?? 'pro';
    const sub = await readSubscription(deps.db, user.id);
    // a real Polar subscription only: Pro comped by the operator can still be turned into a paid one
    const has = subscriptionPlan(sub, now());
    if (has === 'studio') return c.json({ error: "You're already on Studio. Use Manage billing to change your plan." }, 409);
    if (want === 'studio') {
      // paid Pro (or its trial) changes product in Polar's portal, which prorates; an operator's comp has no subscription to change
      if (has === 'pro') {
        return c.json({ error: "You're on Pro. To change to Studio, open Manage billing and change your plan there. You pay only the difference for the rest of this period.", code: 'change_plan' }, 409);
      }
      if (!studioReady(deps.products)) return c.json({ error: "Studio isn't available yet." }, 503);
    } else if (has === 'pro') {
      return c.json({ error: onTrial(sub, now())
        ? "You're already on Pro's free trial. Use Manage billing to change your plan."
        : "You're already on Pro. Use Manage billing to change your plan." }, 409);
    }
    const products = want === 'studio' && studioReady(deps.products)
      ? { month: deps.products.studioMonth, year: deps.products.studioYear }
      : { month: deps.products.month, year: deps.products.year };
    // The price the page showed is the price charged. Riyals: only when this server offers this visitor that riyal
    // price now, and Polar is told to charge riyals. EVERY other checkout tells Polar "dollars", whatever the switch
    // says: left alone, Polar picks the currency from where the buyer is, so a product that has a riyal price (added
    // before the switch, or left after it) would charge a buyer in Saudi Arabia SAR 49 under a page that said $12.
    const item = `${want}-${parsed.data.interval}` as PriceItem;
    const sar = parsed.data.currency === 'SAR' ? deps.sar?.offerFor(visitorCountry(c))?.amounts[item] ?? null : null;
    if (parsed.data.currency === 'SAR' && sar === null) return c.json({ error: PRICE_CHANGED, code: 'price_changed' }, 409);
    const money = sar !== null ? { currency: 'sar' as const, billingCountry: 'SA' } : { currency: 'usd' as const };
    try {
      const checkout = await deps.polar.createCheckout({
        productId: parsed.data.interval === 'year' ? products.year : products.month,
        externalCustomerId: user.id,
        customerEmail: user.email,
        // back to the success page in the language of the page the checkout started on
        successUrl: `${deps.publicUrl}${localePath(requestLang(c), '/billing/success')}?checkout_id={CHECKOUT_ID}`,
        // Studio is paid from the first day (only Pro has a trial, allowance.ts onTrial), whatever Polar's product says;
        // Pro: had the trial before (this account or an earlier one with the address), no second one
        ...(want === 'studio' || await trialUsed(deps.db, user.id) ? { allowTrial: false as const } : {}),
        ...checkoutExtras(c),
        ...money,
      });
      if (sar !== null) {
        // Polar's own word on what this checkout charges: not the riyal price shown, so the buyer is not sent there
        const match = checkoutMatches(checkout, sar);
        if (!match.ok) {
          deps.sar!.fail(item, match.why);
          return c.json({ error: PRICE_CHANGED, code: 'price_changed' }, 409);
        }
      } else if (!dollarsCameBack(item, checkout)) {
        return c.json({ error: POLAR_DOWN }, 502);
      }
      return c.json({ url: checkout.url });
    } catch (e) {
      log.warn('polar checkout failed', { err: e });
      return c.json({ error: POLAR_DOWN }, 502);
    }
  });

  // a top-up pack ($10 or $20, billing/topups.ts SOLD_PACKS): any plan, a one-time Polar checkout
  app.post('/api/billing/topup', async (c) => {
    const user = c.get('user');
    let raw: unknown;
    try { raw = await c.req.json(); } catch { raw = null; }
    const pack = (raw as { pack?: unknown } | null)?.pack;
    if (!isSoldPack(pack)) return c.json({ error: 'Choose the $10 or the $20 top-up' }, 400);
    const productId = pack === '10' ? deps.products.topup10 : deps.products.topup20;
    // both packs or neither: the app offers the two together (canTopUp)
    if (!productId || !deps.products.topup10 || !deps.products.topup20) return c.json({ error: "Top-ups aren't available yet." }, 503);
    const back = typeof (raw as { returnTo?: unknown }).returnTo === 'string' ? safeReturnPath((raw as { returnTo: string }).returnTo) : '/';
    // the same rule as the plans' checkout: the currency the page showed is the currency charged
    const item = `topup-${pack}` as PriceItem;
    const shownSar = (raw as { currency?: unknown }).currency === 'SAR';
    const sar = shownSar ? deps.sar?.offerFor(visitorCountry(c))?.amounts[item] ?? null : null;
    if (shownSar && sar === null) return c.json({ error: PRICE_CHANGED, code: 'price_changed' }, 409);
    const money = sar !== null ? { currency: 'sar' as const, billingCountry: 'SA' } : { currency: 'usd' as const };
    try {
      const checkout = await deps.polar.createCheckout({
        productId,
        externalCustomerId: user.id,
        customerEmail: user.email,
        successUrl: `${deps.publicUrl}${back}${back.includes('?') ? '&' : '?'}topup=done`,
        ...checkoutExtras(c),
        ...money,
      });
      if (sar !== null) {
        const match = checkoutMatches(checkout, sar);
        if (!match.ok) {
          deps.sar!.fail(item, match.why);
          return c.json({ error: PRICE_CHANGED, code: 'price_changed' }, 409);
        }
      } else if (!dollarsCameBack(item, checkout)) {
        return c.json({ error: POLAR_DOWN }, 502);
      }
      return c.json({ url: checkout.url });
    } catch (e) {
      log.warn('polar top-up checkout failed', { err: e });
      return c.json({ error: POLAR_DOWN }, 502);
    }
  });

  // "Take this track with you" (billing/trackPurchase.ts): one payment for the WAV and MP3 download of ONE track of
  // this account. A one-time Polar checkout that carries the track's id; only the paid order's webhook unlocks it.
  app.post('/api/billing/track', async (c) => {
    const user = c.get('user');
    let raw: unknown;
    try { raw = await c.req.json(); } catch { raw = null; }
    const parsed = trackBody.safeParse(raw);
    if (!parsed.success) return c.json({ error: 'Choose the track to take with you.' }, 400);
    const productId = deps.products.track;
    if (!productId || !setting('buyTrack') || await trackOfferStopped(deps.db)) return c.json({ error: "Buying one track isn't available yet.", code: 'track_off' }, 503);
    const project = await trackOf(deps.db, user.id, parsed.data.project);
    if (!project) return c.json({ error: 'This track is not in your account.', code: 'not_found' }, 404);
    // Pro, its trial, or a Free account from before downloads moved to Pro: nothing to buy
    if (await canExportSong(deps.db, user.id, now())) return c.json({ error: 'You can already download this track.', code: 'not_needed' }, 409);
    if (await ownsTrack(deps.db, user.id, project.id)) return c.json({ error: 'This track is already yours. Download it.', code: 'owned' }, 409);
    // the price the page showed is the price charged, in both currencies: riyals only while this server offers this
    // visitor the riyal price now; the amount the page showed (when it says) must be this server's
    const shownSar = parsed.data.currency === 'SAR';
    const sar = shownSar ? deps.sar?.offerFor(visitorCountry(c))?.amounts.track ?? null : null;
    if (shownSar && sar === null) return c.json({ error: PRICE_CHANGED, code: 'price_changed' }, 409);
    const price = sar ?? TRACK_PRICE_USD;
    if (parsed.data.amount !== undefined && parsed.data.amount !== price) return c.json({ error: PRICE_CHANGED, code: 'price_changed' }, 409);
    const money = sar !== null ? { currency: 'sar' as const, billingCountry: 'SA' } : { currency: 'usd' as const };
    const back = parsed.data.returnTo ? safeReturnPath(parsed.data.returnTo) : '/';
    try {
      const checkout = await deps.polar.createCheckout({
        productId,
        externalCustomerId: user.id,
        customerEmail: user.email,
        successUrl: `${deps.publicUrl}${back}${back.includes('?') ? '&' : '?'}took=${encodeURIComponent(parsed.data.project)}`,
        metadata: { kind: 'track', track_id: project.id },
        ...checkoutExtras(c),
        ...money,
      });
      // Polar's own word on what this checkout charges: not the price shown, so the buyer is not sent there
      const match = sar !== null ? checkoutMatches(checkout, sar) : usdCheckoutMatches(checkout, TRACK_PRICE_USD);
      if (!match.ok) {
        if (sar !== null) deps.sar!.fail('track', match.why);
        else {
          log.warn('track price off', { why: match.why });
          if (await stopTrackOffer(deps.db, match.why)) {
            deps.alert?.(`"Take this track" is not offered: a checkout did not match $${TRACK_PRICE_USD} (${match.why}). Fix the product's price in Polar, then run "shawarma track-offer on" on the server.`);
          }
        }
        return c.json({ error: PRICE_CHANGED, code: 'price_changed' }, 409);
      }
      await noteTrackCheckout(deps.db, { checkoutId: checkout.id, userId: user.id, projectId: project.id, currency: money.currency, amount: price * 100 });
      return c.json({ url: checkout.url });
    } catch (e) {
      log.warn('polar track checkout failed', { err: e });
      return c.json({ error: POLAR_DOWN }, 502);
    }
  });

  // a pass (billing/passes.ts), from its card on /pricing: refused while it is not on sale. Dollars only
  app.post('/api/billing/offer', async (c) => {
    const user = c.get('user');
    const raw = await c.req.json().catch(() => null) as { offer?: unknown; amount?: unknown } | null;
    const kind = raw?.offer;
    if (!isPassKind(kind) || !(await passesOnSale(deps.db, deps.products)).includes(kind)) return c.json({ error: "This pass isn't available yet." }, 503);
    const { priceUsd } = PASSES[kind];
    if (raw!.amount !== priceUsd) return c.json({ error: PRICE_CHANGED, code: 'price_changed' }, 409);
    try {
      const checkout = await deps.polar.createCheckout({
        productId: passProduct(deps.products, kind)!, externalCustomerId: user.id, customerEmail: user.email,
        successUrl: `${deps.publicUrl}${localePath(requestLang(c), '/')}?topup=done`,
        ...checkoutExtras(c), currency: 'usd',
      });
      const match = usdCheckoutMatches(checkout, priceUsd);
      if (!match.ok) {
        log.warn('pass price off', { pass: kind, why: match.why });
        if (await stopPassOffer(deps.db, `${kind}: ${match.why}`)) {
          deps.alert?.(`The passes are not offered: a ${kind} pass checkout did not match $${priceUsd} (${match.why}). Fix the product's price in Polar, then run "shawarma pass-offer on" on the server.`);
        }
        return c.json({ error: PRICE_CHANGED, code: 'price_changed' }, 409);
      }
      return c.json({ url: checkout.url });
    } catch (e) {
      log.warn('polar pass checkout failed', { err: e });
      return c.json({ error: POLAR_DOWN }, 502);
    }
  });

  // the account's receipts for tracks it paid for (the Account page; refunded ones too)
  app.get('/api/billing/tracks', async (c) => c.json({ purchases: await trackReceipts(deps.db, c.get('user').id) }));

  app.post('/api/billing/portal', async (c) => {
    const user = c.get('user');
    const noAccount = () => c.json({ error: 'There is no billing account yet. Upgrade to Pro first.', code: 'no_billing_account' }, 404);
    const sub = await readSubscription(deps.db, user.id);
    if (!sub) return noAccount();
    // Pro given in /admin has no Polar customer behind it: nothing to manage
    if (sub.status === 'none') return c.json({ error: 'Your Pro is complimentary, so there is no billing to manage.', code: 'comp' }, 404);
    try {
      const lang = requestLang(c);
      const session = await deps.polar.createPortalSession({ externalCustomerId: user.id, returnUrl: lang === 'en' ? deps.publicUrl : `${deps.publicUrl}${localePath(lang, '/')}` });
      return c.json({ url: session.url });
    } catch (e) {
      if (e instanceof PolarNotFoundError) return noAccount();
      log.warn('polar portal failed', { err: e });
      return c.json({ error: POLAR_DOWN }, 502);
    }
  });

  app.get('/api/billing/status', async (c) => c.json(await billingStatus(deps.db, c.get('user').id, now(), prices, deps.limits, deps.products,
    deps.sar ? { guard: deps.sar, country: visitorCountry(c) } : undefined)));

  // No user and no JSON parsing: the signature covers the exact bytes Polar sent.
  app.post(WEBHOOK_PATH, async (c) => {
    const raw = await c.req.text();
    const r = await handlePolarWebhook(deps, raw, c.req.header());
    return c.json(r.body, r.status);
  });
}
