// Pro's and Studio's prices as the public pages show them. The server owns them (server/src/billing/plans.ts PLAN_PRICES)
// and serves them at GET /api/pricing; these are the same numbers, used to prerender /pricing, the
// landing page, the Terms and the structured data (a server test keeps them equal).
import { formatNumber, t, type MessageKey } from '../i18n';

export interface ProPrices { month: number; year: number }

export const DEFAULT_PRICES: ProPrices = { month: 12, year: 120 };
/** Studio's prices (the server's PLAN_PRICES.studio; no trial). */
export const STUDIO_PRICES: ProPrices = { month: 29, year: 290 };
export const TRIAL_DAYS = 7;
/** About how many changes in the chat Pro's monthly allowance buys (server: changesFor in billing/plans.ts). */
export const PRO_CHANGES_PER_MONTH = 50;
/** The same for Studio's (three times Pro's). */
export const STUDIO_CHANGES_PER_MONTH = 150;
/** Where /pricing's "Get Studio" goes: signs in first when needed, then Studio's checkout (or, on Pro, Manage billing). */
export const STUDIO_PATH = '/billing/studio';
/** The top-up packs paid Pro can buy, smallest first, with about how many more changes each buys
 *  (server: SOLD_PACKS in billing/topups.ts). */
export const TOP_UPS = [
  { pack: '10', price: 10, changes: 40 },
  { pack: '20', price: 20, changes: 80 },
] as const;
export type TopUpPack = (typeof TOP_UPS)[number]['pack'];

/** "$12", "$9.99": the dollar sign before the number in every language. (Intl's Arabic currency format writes
 *  "12 US$", which reads oddly; "$12" is how prices are written in Saudi shops and apps, and it stays one
 *  left-to-right run inside an Arabic sentence.) Western digits. */
export const usd = (n: number) => {
  const digits = Number.isInteger(n) ? 0 : 2;
  return `$${formatNumber(n, { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
};
/** What can have a price in Saudi riyals (the server's PriceItem, billing/localPrice.ts). */
export type PriceItem = 'pro-month' | 'pro-year' | 'studio-month' | 'studio-year' | 'topup-10' | 'topup-20' | 'track';
const PRICE_ITEMS: readonly PriceItem[] = ['pro-month', 'pro-year', 'studio-month', 'studio-year', 'topup-10', 'topup-20', 'track'];
/**
 * The server's offer to a visitor in Saudi Arabia (GET /api/pricing and the billing status, `local`): these items
 * are shown and charged in riyals with VAT inside; every other item stays in US dollars.
 */
export interface LocalOffer { currency: 'SAR'; vatIncluded: true; amounts: Partial<Record<PriceItem, number>> }

/** The offer from a server's answer, or null when it has none (an older server, another country, the switch off). */
export function readLocal(v: unknown): LocalOffer | null {
  const o = v as { currency?: unknown; amounts?: unknown } | null | undefined;
  if (!o || o.currency !== 'SAR' || !o.amounts || typeof o.amounts !== 'object') return null;
  const amounts: Partial<Record<PriceItem, number>> = {};
  for (const item of PRICE_ITEMS) {
    const n = (o.amounts as Record<string, unknown>)[item];
    if (typeof n === 'number' && Number.isFinite(n) && n > 0) amounts[item] = n;
  }
  return Object.keys(amounts).length ? { currency: 'SAR', vatIncluded: true, amounts } : null;
}

/** "SAR 49"; in Arabic «49 ريال». Western digits. */
export const sar = (n: number) => {
  const digits = Number.isInteger(n) ? 0 : 2;
  return t('site.price.sar', { amount: formatNumber(n, { minimumFractionDigits: digits, maximumFractionDigits: digits }) });
};

/**
 * The price of `item` as this visitor is shown it, and the currency the checkout must then charge: riyals when
 * the server offers them for the item, else `dollars`. Every place that shows a price to buy goes through here.
 */
export function shownPrice(item: PriceItem, dollars: number, local?: LocalOffer | null): { text: string; currency: 'USD' | 'SAR' } {
  const riyals = local?.currency === 'SAR' ? local.amounts[item] : undefined;
  return typeof riyals === 'number' && riyals > 0 ? { text: sar(riyals), currency: 'SAR' } : { text: usd(dollars), currency: 'USD' };
}

/**
 * One currency per screen: the riyal offer only where EVERY price the screen shows has a riyal amount, else null
 * (dollars for all of them). A page never puts SAR 49 beside $120.
 */
export function localForAll(local: LocalOffer | null | undefined, items: readonly PriceItem[]): LocalOffer | null {
  return local && items.length > 0 && items.every((i) => (local.amounts[i] ?? 0) > 0) ? local : null;
}
/** The two top-up packs are always shown together. */
export const TOP_UP_ITEMS: readonly PriceItem[] = ['topup-10', 'topup-20'];

const SAVING: Record<number, MessageKey> = { 1: 'site.pricing.saving1', 2: 'site.pricing.saving2', 3: 'site.pricing.saving3', 4: 'site.pricing.saving4' };
/** "two months free" when the yearly price is ten months; otherwise nothing. */
export function yearlySaving(p: ProPrices): string | null {
  const months = 12 - p.year / p.month;
  if (!(months >= 1)) return null;
  return Number.isInteger(months) ? (SAVING[months] ? t(SAVING[months]) : t('site.pricing.savingN', { count: months })) : null;
}
/**
 * The tax line under the prices (pricing page, the upgrade dialog). With riyal prices on the page it says what
 * holds for both: riyal prices include VAT, dollar prices do not.
 */
export const vatNote = (local?: LocalOffer | null) => t(local ? 'site.pricing.vatLocal' : 'site.pricing.vat');
/** ", VAT included", after a riyal price. */
export const vatIncluded = () => t('site.pricing.vatIncluded');
/** How to pay, true on every device: a card, and Apple Pay where the provider's checkout offers it. */
export const payNote = () => t('site.pricing.pay');
