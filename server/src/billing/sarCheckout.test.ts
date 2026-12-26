// Riyal prices end to end on the billing routes: who is offered SAR, what the checkout asks Polar for, and that
// a buyer is never sent to a checkout that charges something else than the page showed.
import { Hono } from 'hono';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { AppEnv, SessionUser } from '../auth/context';
import { createTestDb, type TestDb } from '../db/testing';
import { createSarGuard, SAR_PRICES, type PriceItem, type SarGuard } from './localPrice';
import { FakePolarApi, type CheckoutInput, type ProductPricing } from './polar';
import { registerBilling, type BillingStatus } from './routes';
import { syncUserPlan } from './sync';
import { createUser, setSubscription } from './testing';
import { addToTest, createTest } from '../operator/namedTests';

const products = { month: 'prod_month', year: 'prod_year', studioMonth: 'prod_sm', studioYear: 'prod_sy', topup10: 'prod_t10', topup20: 'prod_t20' };
const NOW = new Date('2026-11-10T12:00:00Z');
const withSar = (usd: number, sar: number, tax: 'inclusive' | 'exclusive' = 'inclusive'): ProductPricing =>
  ({ prices: [{ currency: 'usd', amountCents: usd, taxBehavior: null }, { currency: 'sar', amountCents: sar * 100, taxBehavior: tax }], defaultTaxBehavior: null });
/** A Polar that charges what a real one would: riyals with tax inside when asked for `sar` and the product has them. */
const honest = (sarOf: Record<string, number>) => (i: CheckoutInput) => {
  const sar = i.currency === 'sar' ? sarOf[i.productId] : undefined;
  return sar ? { currency: 'sar', amount: sar * 100, netAmount: Math.round(sar * 100 / 1.15), taxAmount: sar * 100 - Math.round(sar * 100 / 1.15), totalAmount: sar * 100, taxBehavior: 'inclusive' }
    : { currency: 'usd', amount: 1200, totalAmount: 1200, taxBehavior: null };
};

let t: TestDb;
let polar: FakePolarApi;
let user: SessionUser;
let app: Hono<AppEnv>;
let guard: SarGuard;
let alerts: string[];
// the owner named the edge's country header (billing/localPrice.ts countryHeader: none is trusted by default)
const HEADER_BEFORE = process.env.SHAWARMA_COUNTRY_HEADER;
beforeAll(async () => { process.env.SHAWARMA_COUNTRY_HEADER = 'cf-ipcountry'; t = await createTestDb(); });
afterAll(async () => { if (HEADER_BEFORE === undefined) delete process.env.SHAWARMA_COUNTRY_HEADER; else process.env.SHAWARMA_COUNTRY_HEADER = HEADER_BEFORE; await t?.drop(); });

async function start(o: { on: boolean; prices?: Partial<Record<PriceItem, number | null>> }) {
  polar = new FakePolarApi();
  polar.pricing.set('prod_month', withSar(1200, 49));
  polar.checkoutMoney = honest({ prod_month: 49 });
  alerts = [];
  const email = `u${Math.random().toString(36).slice(2)}@example.com`;
  user = { id: await createUser(t.db, email), email, name: 'Test', avatarUrl: null };
  app = new Hono<AppEnv>();
  app.use('/api/*', async (c, next) => { c.set('user', user); await next(); });
  guard = createSarGuard({ on: o.on, polar, products, prices: { ...SAR_PRICES, ...o.prices }, alert: (m) => alerts.push(m) });
  await guard.refresh();
  registerBilling(app, { db: t.db, polar, webhookSecret: 'whsec_x', products, publicUrl: 'http://localhost:5173', now: () => NOW, sar: guard });
}
const post = (path: string, body: unknown, country?: string) => app.request(path, {
  method: 'POST', headers: { 'content-type': 'application/json', ...(country ? { 'cf-ipcountry': country } : {}) }, body: JSON.stringify(body),
});
const status = async (country?: string) => (await (await app.request('/api/billing/status', { headers: country ? { 'cf-ipcountry': country } : {} })).json()) as BillingStatus;

describe('switch off: exactly as before', () => {
  beforeEach(() => start({ on: false }));
  test('no riyal offer in the status, for a visitor in Saudi Arabia too', async () => {
    const s = await status('SA');
    expect(s.local).toBeUndefined();
    expect(s.chargeUnknown).toBeUndefined();
    expect(s.prices).toEqual({ month: 12, year: 120, currency: 'USD' });
  });
  test('a named test\'s member in Saudi Arabia gets the test and NO riyal offer: the banner and the ask card say dollars', async () => {
    const made = await createTest(t.db, 'maker@example.com', { name: 'Game night test', days: 14 }, NOW);
    await addToTest(t.db, 'maker@example.com', made.id, [user.id], NOW);
    const s = await status('SA');
    expect(s).toMatchObject({ plan: 'pro', comp: true, test: { name: 'Game night test', ask: false }, prices: { month: 12, year: 120, currency: 'USD' } });
    expect(s.local).toBeUndefined();
    const r = await post('/api/billing/checkout', { interval: 'month' }, 'SA');
    expect(r.status).toBe(200);
    expect(polar.checkouts[0]).toMatchObject({ productId: 'prod_month', currency: 'usd', allowTrial: false });
    expect((await post('/api/billing/checkout', { interval: 'month', currency: 'SAR' }, 'SA')).status).toBe(409);
  });
  test('a subscriber is shown the charge Polar said for the subscription; a row with none is as before', async () => {
    await setSubscription(t.db, user.id, { plan: 'pro', status: 'active', start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') });
    await t.db.query(`update subscriptions set billing_interval = 'month' where user_id = $1`, [user.id]);
    const before = await status('SA');
    expect(before.charge).toBeUndefined();
    expect(before.chargeUnknown).toBeUndefined();
    await t.db.query(`update subscriptions set charge_currency = 'usd', charge_amount = 1200 where user_id = $1`, [user.id]);
    expect((await status('SA')).charge).toEqual({ currency: 'USD', amount: 12 });
  });
  test('every checkout tells Polar "dollars" (left alone it picks the currency by the buyer\'s place: a riyal price on the product would charge SAR 49 under a page that said $12); no country, and its answer is not judged', async () => {
    polar.checkoutMoney = {};
    for (const [body, product] of [[{ interval: 'month' }, 'prod_month'], [{ interval: 'year' }, 'prod_year'], [{ interval: 'month', plan: 'studio' }, 'prod_sm'], [{ interval: 'year', plan: 'studio' }, 'prod_sy']] as const) {
      for (const country of ['SA', 'DE', undefined]) {
        const r = await post('/api/billing/checkout', body, country);
        expect(r.status).toBe(200);
        expect(polar.checkouts.at(-1)).toMatchObject({ productId: product, currency: 'usd' });
        expect(polar.checkouts.at(-1)).not.toHaveProperty('billingCountry');
      }
    }
    expect(polar.pricingReads).toEqual([]);
  });
  test('a top-up tells Polar "dollars" too', async () => {
    await setSubscription(t.db, user.id, { plan: 'pro', status: 'active', start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') });
    for (const pack of ['10', '20']) {
      expect((await post('/api/billing/topup', { pack }, 'SA')).status).toBe(200);
      expect(polar.checkouts.at(-1)).toMatchObject({ currency: 'usd' });
      expect(polar.checkouts.at(-1)).not.toHaveProperty('billingCountry');
    }
  });
  test('a page that showed riyals (the switch went off since): 409 price_changed, no checkout', async () => {
    const r = await post('/api/billing/checkout', { interval: 'month', currency: 'SAR' }, 'SA');
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ code: 'price_changed' });
    expect(polar.checkouts).toHaveLength(0);
  });
  test('a page that says it showed dollars is the same as saying nothing', async () => {
    expect((await post('/api/billing/checkout', { interval: 'month', currency: 'USD' })).status).toBe(200);
    expect(polar.checkouts[0]).toMatchObject({ currency: 'usd' });
  });
});

describe('switch on', () => {
  beforeEach(() => start({ on: true }));

  test('a visitor in Saudi Arabia is offered SAR 49 for Pro monthly; the dollar prices stay next to it', async () => {
    const s = await status('SA');
    expect(s.local).toEqual({ currency: 'SAR', vatIncluded: true, amounts: { 'pro-month': 49 } });
    expect(s.prices).toEqual({ month: 12, year: 120, currency: 'USD' });
    expect(s.planPrices.studio).toEqual({ month: 29, year: 290, currency: 'USD' });
  });
  test('any other visitor, and one with no country, sees dollars', async () => {
    for (const country of ['AE', 'US', undefined]) expect((await status(country)).local).toBeUndefined();
  });

  test('saw SAR 49, pays SAR 49: Polar is asked for riyals with the country set, and its answer is checked', async () => {
    const r = await post('/api/billing/checkout', { interval: 'month', currency: 'SAR' }, 'SA');
    expect(r.status).toBe(200);
    expect(polar.checkouts[0]).toMatchObject({ productId: 'prod_month', currency: 'sar', billingCountry: 'SA' });
    expect(await r.json()).toEqual({ url: polar.checkouts[0].url });
    expect(alerts).toEqual([]);
  });

  test('saw dollars (an older page, or no riyal offer), in Saudi Arabia: Polar is told dollars, so it cannot pick riyals itself', async () => {
    const r = await post('/api/billing/checkout', { interval: 'month' }, 'SA');
    expect(r.status).toBe(200);
    expect(polar.checkouts[0]).toMatchObject({ productId: 'prod_month', currency: 'usd' });
    expect(polar.checkouts[0]).not.toHaveProperty('billingCountry');
  });

  test('yearly Pro and Studio have no riyal price: Polar is told dollars, in Saudi Arabia too', async () => {
    await post('/api/billing/checkout', { interval: 'year' }, 'SA');
    await post('/api/billing/checkout', { interval: 'month', plan: 'studio' }, 'SA');
    expect(polar.checkouts.map((c) => c.productId)).toEqual(['prod_year', 'prod_sm']);
    for (const c of polar.checkouts) { expect(c).toMatchObject({ currency: 'usd' }); expect(c).not.toHaveProperty('billingCountry'); }
    // and nobody can ask for riyals where there are none
    expect((await post('/api/billing/checkout', { interval: 'year', currency: 'SAR' }, 'SA')).status).toBe(409);
    expect(polar.checkouts).toHaveLength(2);
  });

  test('a page that showed riyals to someone who is not in Saudi Arabia now: 409 price_changed, no checkout', async () => {
    for (const country of ['AE', undefined]) {
      const r = await post('/api/billing/checkout', { interval: 'month', currency: 'SAR' }, country);
      expect(r.status).toBe(409);
      expect(await r.json()).toMatchObject({ code: 'price_changed' });
    }
    expect(polar.checkouts).toHaveLength(0);
  });

  test.each([
    ['dollars instead', { currency: 'usd', amount: 1200, totalAmount: 1200 }],
    ['VAT on top', { currency: 'sar', amount: 4900, netAmount: 4900, taxAmount: 735, totalAmount: 5635, taxBehavior: 'exclusive' }],
    ['another amount', { currency: 'sar', amount: 5175, totalAmount: 5175, taxBehavior: 'inclusive' }],
    ['nothing about money', {}],
  ])('Polar answers a riyal checkout with %s: the buyer is not sent there, riyals go off for everyone, one alert', async (_name, money) => {
    polar.checkoutMoney = money;
    const r = await post('/api/billing/checkout', { interval: 'month', currency: 'SAR' }, 'SA');
    expect(r.status).toBe(409);
    const body = await r.json() as { code?: string; url?: string };
    expect(body.code).toBe('price_changed');
    expect(body.url).toBeUndefined();
    expect((await status('SA')).local).toBeUndefined();
    expect(alerts).toHaveLength(1);
    // the next press, on the dollar price the page now shows, pays in dollars
    polar.checkoutMoney = honest({ prod_month: 49 });
    expect((await post('/api/billing/checkout', { interval: 'month' }, 'SA')).status).toBe(200);
    expect(polar.checkouts.at(-1)).toMatchObject({ currency: 'usd' });
  });

  test("Polar's product no longer has the riyal price: no offer, and a page still showing SAR gets price_changed", async () => {
    polar.pricing.set('prod_month', { prices: [{ currency: 'usd', amountCents: 1200, taxBehavior: null }], defaultTaxBehavior: null });
    await guard.refresh();
    expect((await status('SA')).local).toBeUndefined();
    expect((await post('/api/billing/checkout', { interval: 'month', currency: 'SAR' }, 'SA')).status).toBe(409);
    expect(polar.checkouts).toHaveLength(0);
  });

  test('the body takes only USD or SAR as the currency', async () => {
    expect((await post('/api/billing/checkout', { interval: 'month', currency: 'AED' }, 'SA')).status).toBe(400);
    expect((await post('/api/billing/checkout', { interval: 'month', currency: 'sar' }, 'SA')).status).toBe(400);
  });

  test('someone with a subscription gets no riyal offer; the next charge is the one Polar said, in its currency', async () => {
    const sub = (over: object) => ({ id: 'sub_1', productId: 'prod_month', status: 'active', currentPeriodStart: new Date('2026-11-01T00:00:00Z'), currentPeriodEnd: new Date('2026-12-01T00:00:00Z'), cancelAtPeriodEnd: false, trialEnd: null, ...over });
    // paid in riyals (the webhook's sync stores what Polar says: migration 061)
    polar.states.set(user.id, { customerId: `cus_${user.id}`, subscriptions: [sub({ currency: 'sar', amount: 4900 })] });
    await syncUserPlan(t.db, polar, user.id, products);
    expect((await t.db.query('select charge_currency, charge_amount from subscriptions where user_id = $1', [user.id])).rows[0]).toEqual({ charge_currency: 'sar', charge_amount: 4900 });
    const riyals = await status('SA');
    expect(riyals.local).toBeUndefined();
    expect(riyals.charge).toEqual({ currency: 'SAR', amount: 49 });
    expect(riyals.chargeUnknown).toBeUndefined();
    // the same person seen from another country: still their own subscription's currency
    expect((await status('DE')).charge).toEqual({ currency: 'SAR', amount: 49 });
    // paid in dollars, in Saudi Arabia too
    polar.states.set(user.id, { customerId: `cus_${user.id}`, subscriptions: [sub({ currency: 'usd', amount: 1200 })] });
    await syncUserPlan(t.db, polar, user.id, products);
    expect((await status('SA')).charge).toEqual({ currency: 'USD', amount: 12 });
    expect((await status('SA')).chargeUnknown).toBeUndefined();
    // the subscription ends: nothing is charged, nothing is kept
    polar.states.set(user.id, { customerId: `cus_${user.id}`, subscriptions: [] });
    await syncUserPlan(t.db, polar, user.id, products);
    expect((await t.db.query('select charge_currency, charge_amount from subscriptions where user_id = $1', [user.id])).rows[0]).toEqual({ charge_currency: null, charge_amount: null });
    expect((await status('SA')).charge).toBeUndefined();
  });

  test('a row with no stored charge (the release before wrote it, or Polar did not say): no amount is named for an item that has a riyal price', async () => {
    await setSubscription(t.db, user.id, { plan: 'pro', status: 'active', start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') });
    await t.db.query(`update subscriptions set billing_interval = 'month' where user_id = $1`, [user.id]);
    const monthly = await status('SA');
    expect(monthly.local).toBeUndefined();
    expect(monthly.charge).toBeUndefined();
    expect(monthly.chargeUnknown).toBe(true);
    // yearly has no riyal price: it is charged in dollars, as the status says
    await t.db.query(`update subscriptions set billing_interval = 'year' where user_id = $1`, [user.id]);
    expect((await status('SA')).chargeUnknown).toBeUndefined();
    // a junk currency or amount from the provider is not stored
    polar.states.set(user.id, { customerId: `cus_${user.id}`, subscriptions: [{ id: 'sub_2', productId: 'prod_month', status: 'active', currentPeriodStart: new Date('2026-11-01T00:00:00Z'), currentPeriodEnd: new Date('2026-12-01T00:00:00Z'), cancelAtPeriodEnd: false, trialEnd: null, currency: 'riyal!', amount: -5 }] });
    await syncUserPlan(t.db, polar, user.id, products);
    expect((await t.db.query('select charge_currency, charge_amount from subscriptions where user_id = $1', [user.id])).rows[0]).toEqual({ charge_currency: null, charge_amount: null });
  });

  test('top-ups have no riyal price: Polar is told dollars; asking for riyals is refused', async () => {
    await setSubscription(t.db, user.id, { plan: 'pro', status: 'active', start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') });
    expect((await post('/api/billing/topup', { pack: '10' }, 'SA')).status).toBe(200);
    expect(polar.checkouts[0]).toMatchObject({ currency: 'usd' });
    expect((await post('/api/billing/topup', { pack: '10', currency: 'SAR' }, 'SA')).status).toBe(409);
    expect(polar.checkouts).toHaveLength(1);
  });
});

describe('switch on, no country header named: the country comes from the bundled list of Saudi address ranges', () => {
  // the live chain: Caddy writes X-Forwarded-For itself, the server runs with TRUST_PROXY=1 (billing/countryTrust.test.ts)
  const SA_ADDR = '2.88.0.1';
  const ELSEWHERE = '8.8.8.8';
  let env: { header?: string; trust?: string };
  beforeEach(async () => {
    env = { header: process.env.SHAWARMA_COUNTRY_HEADER, trust: process.env.TRUST_PROXY };
    delete process.env.SHAWARMA_COUNTRY_HEADER;
    process.env.TRUST_PROXY = '1';
    await start({ on: true });
  });
  afterEach(() => {
    if (env.header === undefined) delete process.env.SHAWARMA_COUNTRY_HEADER; else process.env.SHAWARMA_COUNTRY_HEADER = env.header;
    if (env.trust === undefined) delete process.env.TRUST_PROXY; else process.env.TRUST_PROXY = env.trust;
  });
  const from = (addr: string, more: Record<string, string> = {}) => ({ 'x-forwarded-for': addr, ...more });
  const postFrom = (path: string, body: unknown, headers: Record<string, string>) =>
    app.request(path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const statusFrom = async (headers: Record<string, string>) => (await (await app.request('/api/billing/status', { headers })).json()) as BillingStatus;

  test('a visitor on a Saudi network is offered SAR 49 and pays SAR 49; Polar is told riyals, the country and the same address', async () => {
    expect((await statusFrom(from(SA_ADDR))).local).toEqual({ currency: 'SAR', vatIncluded: true, amounts: { 'pro-month': 49 } });
    const r = await postFrom('/api/billing/checkout', { interval: 'month', currency: 'SAR' }, from(SA_ADDR));
    expect(r.status).toBe(200);
    expect(polar.checkouts[0]).toMatchObject({ productId: 'prod_month', currency: 'sar', billingCountry: 'SA', customerIpAddress: SA_ADDR });
    expect(alerts).toEqual([]);
  });
  test('a visitor elsewhere who sends country headers gets dollars: no offer, no riyal checkout, and Polar is told dollars', async () => {
    const lies = from(ELSEWHERE, { 'cf-ipcountry': 'SA', 'x-country': 'SA', 'x-real-ip': SA_ADDR, 'cf-connecting-ip': SA_ADDR });
    expect((await statusFrom(lies)).local).toBeUndefined();
    expect((await postFrom('/api/billing/checkout', { interval: 'month', currency: 'SAR' }, lies)).status).toBe(409);
    expect(polar.checkouts).toHaveLength(0);
    expect((await postFrom('/api/billing/checkout', { interval: 'month' }, lies)).status).toBe(200);
    expect(polar.checkouts[0]).toMatchObject({ currency: 'usd', customerIpAddress: ELSEWHERE });
    expect(polar.checkouts[0]).not.toHaveProperty('billingCountry');
  });
  // So the member is shown, and at "Keep Pro" charged, riyals exactly when any other visitor from that address would
  // be.
  test('a named test\'s member on a Saudi network: the status carries the test AND the riyal offer; Keep Pro pays SAR 49 with no free week; elsewhere the same member gets dollars', async () => {
    const made = await createTest(t.db, 'maker@example.com', { name: 'Game night test', days: 14 }, NOW);
    expect(await addToTest(t.db, 'maker@example.com', made.id, [user.id], NOW)).toEqual([{ who: user.id, result: 'added' }]);
    const sa = await statusFrom(from(SA_ADDR));
    expect(sa).toMatchObject({ plan: 'pro', comp: true, test: { name: 'Game night test', endsAt: made.endsAt.toISOString(), ask: false } });
    expect(sa.local).toEqual({ currency: 'SAR', vatIncluded: true, amounts: { 'pro-month': 49 } });
    expect(sa.prices).toEqual({ month: 12, year: 120, currency: 'USD' });
    const out = await statusFrom(from(ELSEWHERE));
    expect(out).toMatchObject({ plan: 'pro', comp: true, test: { name: 'Game night test' } });
    expect(out.local).toBeUndefined();
    // the ask card's "Keep Pro, SAR 49 a month": the checkout is in riyals and has no trial (the test was the free time)
    expect((await postFrom('/api/billing/checkout', { interval: 'month', currency: 'SAR' }, from(SA_ADDR))).status).toBe(200);
    expect(polar.checkouts[0]).toMatchObject({ productId: 'prod_month', currency: 'sar', billingCountry: 'SA', allowTrial: false });
    // the same card elsewhere says $12: a riyal checkout from there is refused, the dollar one goes through, with no trial either
    expect((await postFrom('/api/billing/checkout', { interval: 'month', currency: 'SAR' }, from(ELSEWHERE))).status).toBe(409);
    expect((await postFrom('/api/billing/checkout', { interval: 'month', currency: 'USD' }, from(ELSEWHERE))).status).toBe(200);
    expect(polar.checkouts[1]).toMatchObject({ productId: 'prod_month', currency: 'usd', allowTrial: false });
    expect(alerts).toEqual([]);
  });
  test('the list says Saudi Arabia, Polar answers in dollars (its own idea of where the buyer is): the buyer is not sent there, riyals go off, one alert', async () => {
    // a Polar that picks the currency itself, whatever it was asked for
    polar.checkoutMoney = { currency: 'usd', amount: 1200, totalAmount: 1200 };
    const r = await postFrom('/api/billing/checkout', { interval: 'month', currency: 'SAR' }, from(SA_ADDR));
    expect(r.status).toBe(409);
    const body = await r.json() as { code?: string; url?: string };
    expect(body).toMatchObject({ code: 'price_changed' });
    expect(body.url).toBeUndefined();
    expect(alerts).toEqual(['SAR price for pro-month is not shown: a checkout did not match (currency usd)']);
    expect((await statusFrom(from(SA_ADDR))).local).toBeUndefined();
    // the page now shows $12; that press pays $12
    const again = await postFrom('/api/billing/checkout', { interval: 'month' }, from(SA_ADDR));
    expect(again.status).toBe(200);
    expect(polar.checkouts.at(-1)).toMatchObject({ currency: 'usd' });
  });
  test.each([
    ['a visitor the list does not know (in Saudi Arabia on a foreign network, say)', ELSEWHERE],
    ['a visitor on a Saudi network whose page showed dollars', SA_ADDR],
  ])('the reverse, %s: the page showed dollars, Polar answers in riyals: the buyer is not sent there, one alert', async (_name, addr) => {
    // a Polar that charges riyals to a buyer it places in Saudi Arabia, although it was told dollars
    polar.checkoutMoney = { currency: 'sar', amount: 4900, totalAmount: 4900, taxBehavior: 'inclusive' };
    const r = await postFrom('/api/billing/checkout', { interval: 'month' }, from(addr));
    expect(polar.checkouts[0]).toMatchObject({ currency: 'usd' });
    expect(r.status).toBe(502);
    const body = await r.json() as { error?: string; url?: string };
    expect(body.url).toBeUndefined();
    expect(body.error).toBe("Couldn't reach the payment service. Try again in a minute.");
    expect(alerts).toEqual(['SAR price for pro-month is not shown: a checkout did not match (a dollar checkout came back in sar)']);
    // the same for a top-up and for a plan with no riyal price (no alert line to repeat, still no checkout link)
    await setSubscription(t.db, user.id, { plan: 'pro', status: 'active', start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') });
    const top = await postFrom('/api/billing/topup', { pack: '10' }, from(addr));
    expect(top.status).toBe(502);
    expect((await top.json() as { url?: string }).url).toBeUndefined();
  });
  test('a dollar checkout that Polar answers in dollars, or with no currency at all, goes through as before', async () => {
    for (const money of [{ currency: 'usd', amount: 1200 }, { currency: 'USD', amount: 1200 }, {}, { currency: null }]) {
      polar.checkoutMoney = money;
      expect((await postFrom('/api/billing/checkout', { interval: 'month' }, from(ELSEWHERE))).status).toBe(200);
    }
    expect(alerts).toEqual([]);
  });
  test('with no proxy in front (TRUST_PROXY unset) X-Forwarded-For is not read: nobody gets riyals by sending it', async () => {
    delete process.env.TRUST_PROXY;
    expect((await statusFrom(from(SA_ADDR))).local).toBeUndefined();
    expect((await postFrom('/api/billing/checkout', { interval: 'month', currency: 'SAR' }, from(SA_ADDR))).status).toBe(409);
    expect(polar.checkouts).toHaveLength(0);
  });
});

describe('switch on, with riyal prices the owner added later', () => {
  test('a top-up with a riyal price: shown riyals pays riyals, checked like a plan', async () => {
    await start({ on: true, prices: { 'topup-10': 39 } });
    polar.pricing.set('prod_t10', withSar(1000, 39));
    polar.checkoutMoney = honest({ prod_month: 49, prod_t10: 39 });
    await guard.refresh();
    await setSubscription(t.db, user.id, { plan: 'pro', status: 'active', start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') });
    expect((await post('/api/billing/topup', { pack: '10', currency: 'SAR' }, 'SA')).status).toBe(200);
    expect(polar.checkouts[0]).toMatchObject({ productId: 'prod_t10', currency: 'sar', billingCountry: 'SA' });
    expect((await post('/api/billing/topup', { pack: '10' }, 'SA')).status).toBe(200);
    expect(polar.checkouts[1]).toMatchObject({ productId: 'prod_t10', currency: 'usd' });
  });
});
