// Prices in Saudi riyals for visitors in Saudi Arabia.
//
// One config (SAR_PRICES) says which amounts exist; a switch (Admin, Settings: Prices in riyals; SHAWARMA_PRICE_SAR=on
// before it) turns them on. With
// the switch off, or for a visitor anywhere else, or for an item with no amount, everything stays in US
// dollars exactly as before. A riyal amount is the whole price: VAT is inside it. "In Saudi Arabia" means the
// visitor's address is in the list of Saudi address ranges the server carries (visitorCountry, billing/country.ts).
//
// What a person is shown must be what Polar charges. Polar owns the charge, so the guard (createSarGuard)
// shows a riyal amount only while Polar's product has that same amount as a riyal price with tax inside,
// and the checkout route checks every riyal checkout Polar makes before it sends the buyer there
// (billing/routes.ts). Anything that does not match: dollars, and one alert to the operator.
import type { Context } from 'hono';
import type { ProProducts } from './config';
import type { PolarApi, ProductPricing } from './polar';
import { clientAddress } from '../auth/limits';
import { log } from '../log';
import { countryOf } from './country';
import { setting } from '../appSettings/store';

/** What can have a riyal price: each paid plan by billing interval, the two top-up packs, and one track's download ("Take this track with you"). */
export type PriceItem = 'pro-month' | 'pro-year' | 'studio-month' | 'studio-year' | 'topup-10' | 'topup-20' | 'track';
export const PRICE_ITEMS: readonly PriceItem[] = ['pro-month', 'pro-year', 'studio-month', 'studio-year', 'topup-10', 'topup-20', 'track'];

/**
 * The riyal prices, whole riyals with VAT inside; null: no riyal price, the item stays in dollars. Pro monthly is
 * SAR 49 ($12 at 3.75 plus 15% VAT would be SAR 51.75). One track's download is SAR 19 once (the owner can change it
 * here, with its dollar twin TRACK_PRICE_USD in billing/trackPurchase.ts). The others are empty until the owner
 * picks them: a number here also needs the same riyal price on the Polar product ("Prices in Saudi riyals").
 */
export const SAR_PRICES: Readonly<Record<PriceItem, number | null>> = {
  'pro-month': 49,
  'pro-year': null,
  'studio-month': null,
  'studio-year': null,
  'topup-10': null,
  'topup-20': null,
  track: 19,
};

/** The one country that sees riyals (ISO 3166-1 alpha-2). */
export const SAR_COUNTRY = 'SA';

/** The switch (Settings: Prices in riyals; else SHAWARMA_PRICE_SAR=on): the riyal prices are offered. Off: dollars for everyone. */
export const sarSwitchOn = (env: NodeJS.ProcessEnv = process.env): boolean => setting('priceSar', env);

/**
 * Whether this server may show riyals at all: the switch is on. Who is "in Saudi Arabia" comes from the list of
 * Saudi address ranges the server carries (billing/country.ts), so nothing else has to be set.
 */
export function sarAvailable(env: NodeJS.ProcessEnv = process.env): { on: boolean; why?: string } {
  return { on: sarSwitchOn(env) };
}

/**
 * OPTIONAL: a header that carries the visitor's country, named by the owner in SHAWARMA_COUNTRY_HEADER; null when
 * it is not set. There is NO default: a header is trusted only when the owner says his edge sets it AND takes it
 * away from what clients send (Cloudflare's proxy does that for CF-IPCountry; a plain reverse proxy passes a
 * client's own header through). Anyone who can send the header picks their own currency, and the riyal price can
 * be the cheaper one (SAR 49 with VAT inside is about $13; $12 plus 20% VAT is $14.40).
 */
export function countryHeader(env: NodeJS.ProcessEnv = process.env): string | null {
  const name = env.SHAWARMA_COUNTRY_HEADER?.trim().toLowerCase() ?? '';
  return /^[a-z0-9-]{1,64}$/.test(name) ? name : null;
}

/**
 * The visitor's country ("SA"; "XX" and "T1" are not countries), from two sources nobody outside can set:
 *   1. the owner's trusted header (countryHeader), when one is named and it says Saudi Arabia;
 *   2. the visitor's address, looked up in the list of Saudi address ranges the server carries (countryOf).
 * The address is the one the rate limits already trust (auth/limits.ts clientAddress): the socket's peer, or with
 * TRUST_PROXY=1 the first X-Forwarded-For hop, which the site's own Caddy writes itself from the connection (it
 * drops whatever the client sent; deploy/Caddyfile). No other header is read, and never the page's language.
 * Null: dollars.
 */
export function visitorCountry(c: Pick<Context, 'req'>, env: NodeJS.ProcessEnv = process.env): string | null {
  const name = countryHeader(env);
  const raw = name ? c.req.header(name)?.trim().toUpperCase() ?? '' : '';
  const said = /^[A-Z]{2}$/.test(raw) && raw !== 'XX' ? raw : null;
  if (said === SAR_COUNTRY) return said;
  return countryOf(clientAddress(c as Context, env)) ?? said;
}

/** What the pages get for a visitor who sees riyals (GET /api/pricing and the billing status, `local`). */
export interface LocalOffer {
  currency: 'SAR';
  /** The amounts are the whole price: VAT is inside. */
  vatIncluded: true;
  /** Whole riyals per item; an item that is missing stays in US dollars. */
  amounts: Partial<Record<PriceItem, number>>;
}

/** The Polar product behind an item, when it is set up. */
export function productFor(item: PriceItem, p: ProProducts): string | undefined {
  switch (item) {
    case 'pro-month': return p.month;
    case 'pro-year': return p.year;
    case 'studio-month': return p.studioMonth;
    case 'studio-year': return p.studioYear;
    case 'topup-10': return p.topup10;
    case 'topup-20': return p.topup20;
    case 'track': return p.track;
  }
}

/**
 * Whether Polar's product charges exactly `sar` riyals with tax inside: an active fixed riyal price of that
 * amount whose tax behaviour is inclusive, or by location (Polar: tax inside everywhere but the US, Canada
 * and India). A price with no tax behaviour of its own takes the organization's default.
 */
export function pricingMatches(p: ProductPricing, sar: number): { ok: true } | { ok: false; why: string } {
  const riyal = p.prices.filter((x) => x.currency.toLowerCase() === 'sar');
  if (!riyal.length) return { ok: false, why: 'the product has no SAR price' };
  if (riyal.length > 1) return { ok: false, why: 'the product has more than one SAR price' };
  const [price] = riyal;
  if (price.amountCents !== sar * 100) return { ok: false, why: `the product's SAR price is ${price.amountCents / 100}, not ${sar}` };
  const tax = price.taxBehavior ?? p.defaultTaxBehavior;
  if (tax !== 'inclusive' && tax !== 'location') return { ok: false, why: `tax is not inside the SAR price (tax behaviour: ${tax ?? 'unknown'})` };
  return { ok: true };
}

export interface SarGuard {
  /** The switch is on (whatever Polar says). */
  readonly on: boolean;
  /** The riyal offer for a visitor in `country`: only items checked against Polar; null: dollars for everything. */
  offerFor(country: string | null): LocalOffer | null;
  /** The riyal amount of `item` in the config while the switch is on, checked or not: Polar may know this price. */
  configured(item: PriceItem): number | null;
  /** A checkout for `item` did not come back as the riyal price: no more riyals for it until a restart. */
  fail(item: PriceItem, why: string): void;
  /** Reads the products from Polar again now. */
  refresh(): Promise<void>;
}

export interface SarGuardOptions {
  on: boolean;
  polar: Pick<PolarApi, 'getProductPricing'>;
  products: ProProducts;
  prices?: Readonly<Record<PriceItem, number | null>>;
  now?: () => number;
  /** How long a check holds before Polar is asked again (in the background). */
  ttlMs?: number;
  /** A check older than this counts for nothing: dollars until Polar answers again. */
  maxAgeMs?: number;
  /** One line to the operator when a riyal price cannot be shown. */
  alert?: (message: string) => void;
}

const TTL_MS = 10 * 60_000;
const MAX_AGE_MS = 60 * 60_000;
const NEVER: SarGuard = { on: false, offerFor: () => null, configured: () => null, fail: () => {}, refresh: async () => {} };

/**
 * Shows a riyal amount only while Polar's product has it (pricingMatches). The answer is kept for 10 minutes and
 * renewed in the background, so no visitor waits for Polar and no number of page loads makes more calls. Before
 * the first answer, and when Polar cannot be read for an hour, it is dollars.
 */
export function createSarGuard(opts: SarGuardOptions): SarGuard {
  if (!opts.on) return NEVER;
  const prices = opts.prices ?? SAR_PRICES;
  const now = opts.now ?? Date.now;
  const ttl = opts.ttlMs ?? TTL_MS;
  const maxAge = opts.maxAgeMs ?? MAX_AGE_MS;
  const items = PRICE_ITEMS.filter((i) => (prices[i] ?? 0) > 0 && productFor(i, opts.products));
  const good = new Map<PriceItem, number>();   // item -> when Polar last agreed
  const failed = new Set<PriceItem>();
  const told = new Set<string>();
  let checkedAt = -Infinity;
  let running: Promise<void> | null = null;
  const tell = (item: PriceItem, why: string) => {
    const line = `SAR price for ${item} is not shown: ${why}`;
    if (told.has(line)) return;
    told.add(line);
    log.warn('sar price off', { item, why });
    opts.alert?.(line);
  };

  const refresh = (): Promise<void> => (running ??= (async () => {
    try {
      for (const item of items) {
        if (failed.has(item)) continue;
        try {
          const r = pricingMatches(await opts.polar.getProductPricing(productFor(item, opts.products)!), prices[item]!);
          if (r.ok) good.set(item, now());
          else { good.delete(item); tell(item, r.why); }
        } catch (e) {
          // Polar not reachable (or the token may not read products): the last answer holds until it is too old
          log.warn('sar price check failed', { item, err: e });
          if (!good.has(item)) tell(item, 'Polar could not be read (the access token needs products:read, and organizations:read when the price has no tax behaviour of its own)');
        }
      }
    } finally {
      checkedAt = now();
      running = null;
    }
  })());

  return {
    on: true,
    offerFor(country) {
      if (now() - checkedAt > ttl) void refresh();
      if (country !== SAR_COUNTRY) return null;
      const amounts: Partial<Record<PriceItem, number>> = {};
      for (const item of items) {
        const at = good.get(item);
        if (at !== undefined && !failed.has(item) && now() - at <= maxAge) amounts[item] = prices[item]!;
      }
      return Object.keys(amounts).length ? { currency: 'SAR', vatIncluded: true, amounts } : null;
    },
    configured: (item) => (items.includes(item) ? prices[item]! : null),
    fail(item, why) {
      failed.add(item);
      good.delete(item);
      tell(item, `a checkout did not match (${why})`);
    },
    refresh,
  };
}

/**
 * A guard that follows the switch as it stands (Admin, Settings: Prices in riyals): while `isOn()` says no it shows
 * dollars to everyone, as with no guard at all; the first time it is on, the real guard is made (and asks Polar).
 */
export function switchedSarGuard(isOn: () => boolean, make: () => SarGuard): SarGuard {
  let real: SarGuard | null = null;
  const now = () => (isOn() ? (real ??= make()) : NEVER);
  return {
    get on() { return now().on; },
    offerFor: (country) => now().offerFor(country),
    configured: (item) => now().configured(item),
    fail: (item, why) => now().fail(item, why),
    refresh: () => now().refresh(),
  };
}

/** What a riyal checkout from Polar must say before a buyer who saw `sar` riyals is sent to it. */
export interface CheckoutMoney { currency?: string | null; amount?: number | null; netAmount?: number | null; taxAmount?: number | null; totalAmount?: number | null; taxBehavior?: string | null }

/**
 * Whether Polar's checkout charges exactly `sar` riyals with tax inside: the currency is SAR, tax is not added
 * on top, and the price (or the total, or net plus tax) is that amount.
 */
export function checkoutMatches(c: CheckoutMoney, sar: number): { ok: true } | { ok: false; why: string } {
  if (c.currency?.toLowerCase() !== 'sar') return { ok: false, why: `currency ${c.currency ?? 'unknown'}` };
  if (c.taxBehavior === 'exclusive') return { ok: false, why: 'tax is added on top' };
  const want = sar * 100;
  const sums = [c.amount, c.totalAmount, c.netAmount != null && c.taxAmount != null ? c.netAmount + c.taxAmount : null];
  // tax inside: the total with tax is the price. A total above it means tax on top, whatever the label says.
  if (c.totalAmount != null && c.totalAmount > want) return { ok: false, why: `total ${c.totalAmount / 100}` };
  if (!sums.some((x) => x === want)) return { ok: false, why: `amount ${c.amount != null ? c.amount / 100 : 'unknown'}` };
  return { ok: true };
}
