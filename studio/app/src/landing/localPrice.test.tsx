// Prices in Saudi riyals for a visitor in Saudi Arabia: the one helper every screen shows a price through, the
// pricing page and the home line taking the server's offer, the upgrade dialog, the next charge. With no offer (the
// switch off, another country, an older server) everything is as before.
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadLang, setLang } from '../i18n';
import { UpgradeDialog } from '../account/UpgradeDialog';
import { startCheckout, startTopUp, type BillingStatus } from '../account/billingApi';
import { billingLine, nextCharge } from '../account/billingCopy';
import { applyLocal, loadPrices } from '../seo/prices';
import { Pricing, withPriceMarks } from './Pricing';
import { payNote, readLocal, sar, shownPrice, vatNote, type LocalOffer, localForAll } from './proPrices';

beforeAll(() => loadLang('ar'));
afterEach(() => { setLang('en'); vi.unstubAllGlobals(); });

const OFFER: LocalOffer = { currency: 'SAR', vatIncluded: true, amounts: { 'pro-month': 49 } };
/** The day the owner has picked every riyal price. */
const FULL: LocalOffer = { currency: 'SAR', vatIncluded: true, amounts: { 'pro-month': 49, 'pro-year': 490, 'studio-month': 119, 'studio-year': 1190, 'topup-10': 39, 'topup-20': 79, track: 19 } };
const text = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');

test('the helper: riyals for an item the server offers them for, dollars for every other item and with no offer', () => {
  expect(shownPrice('pro-month', 12, OFFER)).toEqual({ text: 'SAR 49', currency: 'SAR' });
  expect(shownPrice('pro-year', 120, OFFER)).toEqual({ text: '$120', currency: 'USD' });
  expect(shownPrice('studio-month', 29, OFFER)).toEqual({ text: '$29', currency: 'USD' });
  expect(shownPrice('topup-10', 10, OFFER)).toEqual({ text: '$10', currency: 'USD' });
  for (const none of [null, undefined]) expect(shownPrice('pro-month', 12, none)).toEqual({ text: '$12', currency: 'USD' });
  expect(sar(1190)).toBe('SAR 1,190');
});

test('in Saudi Arabic: «49 ريال» with Western digits, and the dollar price as before', () => {
  setLang('ar');
  expect(shownPrice('pro-month', 12, OFFER).text).toBe('49 ريال');
  expect(sar(1190)).toBe('1,190 ريال');
  expect(shownPrice('pro-year', 120, OFFER).text).toBe('$120');
  expect(payNote()).toContain('Apple Pay');
  expect(`${vatNote(OFFER)}${payNote()}`).not.toMatch(/[٠-٩]/);
});

test("the server's answer is read strictly: only SAR, only known items, only positive numbers", () => {
  expect(readLocal(OFFER)).toEqual(OFFER);
  expect(readLocal({ currency: 'SAR', amounts: { 'pro-month': 49, 'pro-year': null, other: 5, 'studio-month': '119', 'topup-10': 0, 'topup-20': -1 } })).toEqual(OFFER);
  for (const bad of [undefined, null, {}, { currency: 'AED', amounts: { 'pro-month': 49 } }, { currency: 'SAR' }, { currency: 'SAR', amounts: {} }, 'SAR']) expect(readLocal(bad)).toBeNull();
});

test('how to pay is true on every device: a card, and Apple Pay only where it exists', () => {
  expect(payNote()).toBe('Pay with a card, or with Apple Pay in Safari on an iPhone, iPad or Mac.');
  expect(vatNote()).toBe('Prices exclude VAT where applicable; Polar, our payment provider, handles tax.');
  expect(vatNote(OFFER)).toBe('Prices in Saudi riyals (SAR) include VAT. Prices in US dollars exclude VAT where applicable. Polar, our payment provider, handles the payment and the tax.');
});

// --- the public pages: built once in dollars, the page script puts the offer in

/** The built /pricing page as elements with data-price, in page order, each with the text it was built with. */
function builtPage(html: string) {
  const els = [...html.matchAll(/<span data-price="([^"]+)">([^<]*)<\/span>/g)].map((m) => ({ dataset: { price: m[1] }, textContent: m[2] }));
  return { els, doc: { querySelector: () => els[0] ?? null, querySelectorAll: () => els } as unknown as Document, of: (k: string) => els.filter((e) => e.dataset.price === k).map((e) => e.textContent) };
}

test('the built pricing page reads exactly as before: the new marks carry no words', () => {
  const html = renderToStaticMarkup(<Pricing />);
  const words = text(html);
  expect(words).toContain('$12 a month or $120 a year (two months free)');
  expect(words).toContain('Need more? A top-up of $10 adds about 40 changes, and $20 adds about 80.');
  expect(words).toContain('the card pays the price you picked: $12 a month or $120 a year. Cancel before then');
  expect(words).toContain("It's $29 a month or $290 a year, with no free trial.");
  expect(words).toContain('Prices exclude VAT where applicable; Polar, our payment provider, handles tax. The trial, renewal');
  expect(words).not.toMatch(/SAR|Apple Pay|riyal/);
  const { of } = builtPage(html);
  expect(of('pay')).toEqual(['']);
  expect(of('incl-month')).toEqual(['']);
  expect(of('free')).toEqual(['$0']);
});

test('an answer keeps its text; each price in it is marked, "$120" never as "$12"', () => {
  const a = 'Pay $12 a month or $120 a year. Studio is $29 or $290; a top-up is $10 or $20, about $1,200 never.';
  const html = renderToStaticMarkup(<p>{withPriceMarks(a)}</p>);
  expect(text(html)).toBe(a);
  expect([...html.matchAll(/data-price="([^"]+)">([^<]+)</g)].map((m) => `${m[1]}=${m[2]}`)).toEqual(
    ['month=$12', 'year=$120', 'studio-month=$29', 'studio-year=$290', 'topup-10=$10', 'topup-20=$20']);
});

const answer = (o: object) => (async () => new Response(JSON.stringify({ prices: { month: 12, year: 120 }, studio: { prices: { month: 29, year: 290 } }, ...o }))) as unknown as typeof fetch;

test('one currency on /pricing: riyals for only some of its prices leave every price in dollars', async () => {
  for (const amounts of [OFFER.amounts, { ...FULL.amounts, 'topup-20': undefined }]) {
    const { els, doc } = builtPage(renderToStaticMarkup(<Pricing />));
    const before = els.map((e) => e.textContent);
    await loadPrices(doc, answer({ local: { ...OFFER, amounts } }));
    expect(els.map((e) => e.textContent)).toEqual(before);
  }
});

test('with a riyal price for everything on it, the whole page is in riyals: no dollar sign is left', async () => {
  const { els, doc, of } = builtPage(renderToStaticMarkup(<Pricing />));
  await loadPrices(doc, answer({ local: FULL }));
  expect(new Set(of('month'))).toEqual(new Set(['SAR 49']));
  expect(of('incl-month')).toEqual([', VAT included']);
  expect(of('free')).toEqual(['SAR 0']);
  expect(of('pay')).toEqual([' Pay with a card, or with Apple Pay in Safari on an iPhone, iPad or Mac.']);
  expect(new Set(of('studio-year'))).toEqual(new Set(['SAR 1,190']));
  expect(new Set(of('topup-10'))).toEqual(new Set(['SAR 39']));
  expect(els.some((e) => e.textContent.includes('$'))).toBe(false);
});

test('the rule itself: all of a screen, or none of it', () => {
  expect(localForAll(OFFER, ['pro-month'])).toBe(OFFER);
  expect(localForAll(OFFER, ['pro-month', 'pro-year'])).toBeNull();
  expect(localForAll(FULL, ['pro-month', 'pro-year', 'track'])).toBe(FULL);
  expect(localForAll(null, ['pro-month'])).toBeNull();
  expect(localForAll(FULL, [])).toBeNull();
});

test('every other visitor, and an older server: the page stays as built', async () => {
  for (const body of [{ prices: { month: 12, year: 120 } }, { prices: { month: 12, year: 120 }, local: null }, { prices: { month: 12, year: 120 }, local: { currency: 'AED', amounts: { 'pro-month': 45 } } }]) {
    const { els, doc } = builtPage(renderToStaticMarkup(<Pricing />));
    const before = els.map((e) => e.textContent);
    await loadPrices(doc, (async () => new Response(JSON.stringify(body))) as typeof fetch);
    expect(els.map((e) => e.textContent)).toEqual(before);
  }
});

test('the home price line and every amount the owner adds later follow the same marks', () => {
  const els = ['month', 'year', 'saving', 'studio-month', 'incl-studio-month', 'studio-year', 'studio-saving', 'topup-10', 'topup-20'].map((k) => ({ dataset: { price: k }, textContent: 'old' }));
  applyLocal({ querySelectorAll: () => els } as unknown as Document,
    { currency: 'SAR', vatIncluded: true, amounts: { 'pro-month': 49, 'pro-year': 490, 'studio-month': 119, 'studio-year': 1190, 'topup-10': 39, 'topup-20': 79 } });
  expect(els.map((e) => e.textContent)).toEqual(['SAR 49', 'SAR 490', ' (two months free)', 'SAR 119', ', VAT included', 'SAR 1,190', ' (two months free)', 'SAR 39', 'SAR 79']);
});

test('in Saudi Arabic on /ar/pricing: «49 ريال بالشهر، شامل الضريبة»', async () => {
  setLang('ar');
  const html = renderToStaticMarkup(<Pricing />);
  const { doc, of } = builtPage(html);
  await loadPrices(doc, (async () => new Response(JSON.stringify({ prices: { month: 12, year: 120 }, local: FULL }))) as typeof fetch);
  expect(of('month')[0]).toBe('49 ريال');
  expect(of('incl-month')).toEqual(['، شامل الضريبة']);
  expect(of('pay')[0]).toBe(' ادفع بالبطاقة، أو بـ Apple Pay من Safari على iPhone أو iPad أو Mac.');
  expect(of('year')[0]).toBe('490 ريال');
});

// --- the upgrade dialog (the phone's sheet is the same component)

const dialog = (o: Partial<Parameters<typeof UpgradeDialog>[0]> = {}) => text(renderToStaticMarkup(
  <UpgradeDialog onClose={() => {}} trialDays={7} prices={{ month: 12, year: 120 }} studioPrices={{ month: 29, year: 290 }} canStudio {...o} />));

test('the upgrade dialog with no offer is as before', () => {
  const d = dialog();
  expect(d).toContain('$12 a month');
  expect(d).toContain('$120 a year (two months free)');
  expect(d).toContain('7 days free, then $12 a month.');
  expect(d).toContain('Studio, $29 a month');
  expect(d).toContain('One trial per person. Prices exclude VAT where applicable; Polar, our payment provider, handles tax.');
  expect(d).not.toMatch(/SAR|Apple Pay|VAT included/);
  expect(dialog({ local: null })).toBe(d);
});

test('the upgrade dialog has one currency: riyals only when all it shows has them', () => {
  // Pro monthly alone has a riyal price: the dialog is the dollar one, word for word
  expect(dialog({ local: OFFER })).toBe(dialog());
  const d = dialog({ local: FULL });
  expect(d).toContain('MonthlySAR 49 a month');
  expect(d).toContain('YearlySAR 490 a year (two months free)');
  expect(d).toContain('Studio, SAR 119 a month');
  expect(d).toContain('7 days free, then SAR 49 a month, VAT included. Pay with a card, or with Apple Pay in Safari on an iPhone, iPad or Mac.');
  expect(d).not.toContain('$');
  expect(dialog({ local: FULL, trialUsed: true })).toContain('Pro starts today at SAR 49 a month, VAT included. Pay with a card');
  expect(dialog({ local: FULL, plan: 'studio' })).toContain('Studio starts today at SAR 119 a month, VAT included.');
});

test('the upgrade dialog in Saudi Arabic', () => {
  setLang('ar');
  const d = dialog({ local: FULL });
  expect(d).toContain('49 ريال بالشهر، شامل الضريبة');
  expect(d).toContain('ادفع بالبطاقة، أو بـ Apple Pay');
  expect(d).not.toMatch(/[٠-٩]/);
});

// --- what the checkout is asked for, and the next charge

test('the checkout names riyals only when riyals were shown; dollars send what they always sent', async () => {
  const sent: unknown[] = [];
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body))); return new Response(JSON.stringify({ url: 'https://pay.example/x' })); });
  await startCheckout('month');
  await startCheckout('year', 'studio');
  await startCheckout('month', 'pro', 'USD');
  await startCheckout('month', 'pro', 'SAR');
  await startTopUp('10', '/');
  await startTopUp('10', '/', 'SAR');
  expect(sent).toEqual([{ interval: 'month' }, { interval: 'year', plan: 'studio' }, { interval: 'month' }, { interval: 'month', currency: 'SAR' }, { pack: '10', returnTo: '/' }, { pack: '10', returnTo: '/', currency: 'SAR' }]);
});

test('the renewal line names the subscription\'s own charge, in its own currency; with none stored and riyals possible, no amount', () => {
  const s: BillingStatus = {
    plan: 'pro', status: 'active', ok: true, usedPercent: 0, resetsAt: '2026-12-01T00:00:00.000Z', trial: false, trialEndsAt: null, trialDays: 7, canUpgrade: false,
    cancelAtPeriodEnd: false, periodEnd: '2026-12-01T00:00:00.000Z', interval: 'month', prices: { month: 12, year: 120, currency: 'USD' },
  };
  expect(nextCharge(s)).toBe('$12');
  expect(billingLine(s)!.text).toBe('Renews December 1 for $12.');
  expect(nextCharge({ ...s, chargeUnknown: true })).toBeNull();
  expect(billingLine({ ...s, chargeUnknown: true })!.text).not.toMatch(/\$|SAR/);
  // the stored charge wins: a subscription bought in riyals renews in riyals, a dollar one in dollars (also at another amount)
  const riyals = { ...s, charge: { currency: 'SAR', amount: 49 } };
  expect(nextCharge(riyals)).toBe('SAR 49');
  expect(billingLine(riyals)!.text).toBe('Renews December 1 for SAR 49.');
  expect(billingLine({ ...s, charge: { currency: 'USD', amount: 12 } })!.text).toBe('Renews December 1 for $12.');
  expect(nextCharge({ ...s, interval: 'year', charge: { currency: 'USD', amount: 120 } })).toBe('$120');
  expect(nextCharge({ ...s, charge: { currency: 'USD', amount: 9.99 } })).toBe('$9.99');
  expect(nextCharge({ ...s, charge: { currency: 'eur', amount: 11 } })).toBe('EUR 11');
  // a trial about to be charged says the same amount
  const trial = { ...riyals, status: 'trialing', trial: true, trialEndsAt: '2026-12-01T00:00:00.000Z' };
  expect(billingLine(trial, Date.parse('2026-11-25T00:00:00Z'))!.text).toContain('SAR 49');
  // a charge that is not one (a broken answer) falls back to the plan's price
  expect(nextCharge({ ...s, charge: { currency: 'SAR', amount: 0 } })).toBe('$12');
  expect(nextCharge({ ...s, charge: { currency: '<b>', amount: 5 } })).toBe('$12');
  setLang('ar');
  expect(nextCharge(riyals)).toBe('49 ريال');
  setLang('en');
});

// --- with the weekly free changes: the Free card says the week in both currencies

test("the pricing page's Free line says 5 changes in the chat every week, whatever currency the visitor sees, English and Arabic", async () => {
  const freeCard = (html: string) => /<section class="ld-plan" aria-labelledby="plan-free"[\s\S]*?<\/ul>/.exec(html)?.[0] ?? '';
  for (const [lang, line, zero] of [['en', '5 changes in the chat every week', 'SAR 0'], ['ar', '5 تعديلات في الشات كل أسبوع', '0 ريال']] as const) {
    setLang(lang);
    const html = renderToStaticMarkup(<Pricing />);
    const card = freeCard(html);
    expect(text(card), lang).toContain(line);
    // the riyal offer changes only the marked prices: the line carries no mark, so it reads the same in riyals
    const li = card.split('<li>').find((x) => x.includes(line))!;
    expect(li, lang).not.toContain('data-price');
    const { doc, of } = builtPage(html);
    await loadPrices(doc, (async () => new Response(JSON.stringify({ prices: { month: 12, year: 120 }, studio: { prices: { month: 29, year: 290 } }, local: FULL }))) as typeof fetch);
    expect(of('free'), lang).toEqual([zero]);
    expect(of('month')[0], lang).toBe(lang === 'ar' ? '49 ريال' : 'SAR 49');
    expect(text(html), lang).not.toMatch(/to try it, once|مرة وحدة/);
  }
});
