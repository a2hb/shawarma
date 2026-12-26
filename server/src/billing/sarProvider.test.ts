// Riyal prices against the fake Polar through the real SDK: the product read the guard does, a riyal checkout
// from the page's press to the subscription, what the emails then say, and a provider that adds VAT on top.
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import type { AppEnv, SessionUser } from '../auth/context';
import { createTestDb, type TestDb } from '../db/testing';
import { renderEmail } from '../email/templates';
import { DEV_POLAR_WEBHOOK_SECRET, DEV_PRODUCTS, startDevPolar, type DevPolar } from './devPolar';
import { createSarGuard, pricingMatches } from './localPrice';
import { createPolarApi, type PolarApi } from './polar';
import { registerBilling, WEBHOOK_PATH } from './routes';
import { chargeOf } from './sync';
import { createUser } from './testing';
import { paidShare } from './topups';

let t: TestDb;
let user: SessionUser;
let server: ReturnType<typeof serve>;
let base = '';
let polar: PolarApi | null = null;
let dp: DevPolar | null = null;
let alerts: string[] = [];
const lazy: PolarApi = {
  createCheckout: (i) => polar!.createCheckout(i),
  createPortalSession: (i) => polar!.createPortalSession(i),
  getCustomerStateByExternalId: (id) => polar!.getCustomerStateByExternalId(id),
  deleteCustomerByExternalId: (id) => polar!.deleteCustomerByExternalId(id),
  getProductPricing: (id) => polar!.getProductPricing(id),
};
const guard = { current: createSarGuard({ on: false, polar: lazy, products: DEV_PRODUCTS }) };

// the owner named the edge's country header (billing/localPrice.ts countryHeader: none is trusted by default)
beforeAll(() => { process.env.SHAWARMA_COUNTRY_HEADER = 'cf-ipcountry'; });
afterAll(() => { delete process.env.SHAWARMA_COUNTRY_HEADER; });
beforeAll(async () => {
  t = await createTestDb();
  const app = new Hono<AppEnv>();
  app.use('/api/*', async (c, next) => { if (c.req.path !== WEBHOOK_PATH) c.set('user', user); await next(); });
  registerBilling(app, {
    db: t.db, polar: lazy, webhookSecret: DEV_POLAR_WEBHOOK_SECRET, products: DEV_PRODUCTS, publicUrl: 'http://localhost:5173',
    // the guard of the test that runs
    sar: { get on() { return guard.current.on; }, offerFor: (c) => guard.current.offerFor(c), configured: (i) => guard.current.configured(i), fail: (i, w) => guard.current.fail(i, w), refresh: () => guard.current.refresh() },
  });
  server = await new Promise((resolve) => { const s = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, () => resolve(s)); });
  const addr = server.address();
  base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
});
afterEach(async () => { await dp?.close(); dp = null; });
afterAll(async () => { await new Promise<void>((r) => server?.close(() => r())); await t?.drop(); });

async function provider(o: { sarPrices?: Record<string, number>; sarTax?: 'inclusive' | 'exclusive' }) {
  const email = `sa${Math.random().toString(36).slice(2)}@example.com`;
  user = { id: await createUser(t.db, email), email, name: 'Buyer', avatarUrl: null };
  dp = await startDevPolar({ port: 0, webhookUrl: base + WEBHOOK_PATH, webhookSecret: DEV_POLAR_WEBHOOK_SECRET, log: () => {}, ...o });
  polar = createPolarApi({ accessToken: 'dev', server: 'sandbox', baseUrl: dp.url });
  alerts = [];
  // these tests are about the plans: the one-time track product (trackPurchase.test.ts) is left out, so the alerts
  // below are only the plans'
  const { track: _track, ...plans } = DEV_PRODUCTS;
  guard.current = createSarGuard({ on: true, polar: lazy, products: plans, alert: (m) => alerts.push(m) });
  await guard.current.refresh();
}
const checkout = (body: unknown, country?: string) => fetch(`${base}/api/billing/checkout`, {
  method: 'POST', headers: { 'content-type': 'application/json', ...(country ? { 'cf-ipcountry': country } : {}) }, body: JSON.stringify(body),
});

test("the product read: the SDK's answer becomes prices by currency with their tax behaviour", async () => {
  await provider({ sarPrices: { dev_pro_monthly: 49 } });
  const monthly = await polar!.getProductPricing('dev_pro_monthly');
  expect(monthly.prices).toEqual([{ currency: 'usd', amountCents: 1200, taxBehavior: null }, { currency: 'sar', amountCents: 4900, taxBehavior: 'inclusive' }]);
  expect(pricingMatches(monthly, 49)).toEqual({ ok: true });
  // a price with no tax behaviour of its own: the organization's default is read too
  expect(await polar!.getProductPricing('dev_pro_yearly')).toEqual({ prices: [{ currency: 'usd', amountCents: 12000, taxBehavior: null }], defaultTaxBehavior: 'location' });
});

test('a buyer in Saudi Arabia who saw SAR 49 reaches a checkout of SAR 49 with VAT inside, and the trial emails say SAR 49', async () => {
  await provider({ sarPrices: { dev_pro_monthly: 49 } });
  expect(guard.current.offerFor('SA')).toEqual({ currency: 'SAR', vatIncluded: true, amounts: { 'pro-month': 49 } });
  const r = await checkout({ interval: 'month', currency: 'SAR' }, 'SA');
  expect(r.status).toBe(200);
  const { url } = await r.json() as { url: string };
  expect(dp!.checkouts.at(-1)).toMatchObject({ productId: 'dev_pro_monthly', currency: 'sar', amount: 4900, total: 4900 });
  const page = await (await fetch(url)).text();
  expect(page).toContain('SAR 49.00 / month, VAT included');
  expect(page).toContain('7-day free trial: SAR 0.00 today');
  expect(page).not.toContain('$12');
  // pay: the subscription is in riyals, and the trial's start keeps that for the emails
  expect((await fetch(`${url}/confirm`, { method: 'POST', redirect: 'manual' })).status).toBe(303);
  const meta = (await t.db.query<{ meta: Record<string, unknown> }>(`select meta from funnel_events where user_id = $1 and kind = 'trial_started'`, [user.id])).rows[0].meta;
  expect(meta).toEqual({ interval: 'month', currency: 'sar', amount: 4900 });
  const job = (await t.db.query<{ payload: { kind: string; userId: string; data: Record<string, unknown> } }>(
    `select payload from jobs where kind = 'send_email' and payload->>'userId' = $1 and payload->>'kind' = 'trial_started'`, [user.id])).rows[0].payload;
  expect(job.data.charge).toEqual({ currency: 'sar', amount: 4900 });
  expect(alerts).toEqual([]);
});

test('a buyer anywhere else, and a Saudi one who saw dollars, pay $12 as before', async () => {
  await provider({ sarPrices: { dev_pro_monthly: 49 } });
  expect((await checkout({ interval: 'month' }, 'US')).status).toBe(200);
  expect((await checkout({ interval: 'month' }, 'SA')).status).toBe(200);
  for (const c of dp!.checkouts) expect(c).toMatchObject({ currency: 'usd', amount: 1200 });
  const page = await (await fetch(`${dp!.url}/checkout/${dp!.checkouts[0].id}`)).text();
  expect(page).toContain('$12.00 / month');
  expect(page).not.toContain('SAR');
});

test('the provider adds VAT on top of the riyal price: riyals are never shown', async () => {
  await provider({ sarPrices: { dev_pro_monthly: 49 }, sarTax: 'exclusive' });
  expect(guard.current.offerFor('SA')).toBeNull();
  expect(alerts).toEqual(['SAR price for pro-month is not shown: tax is not inside the SAR price (tax behaviour: exclusive)']);
  expect((await checkout({ interval: 'month', currency: 'SAR' }, 'SA')).status).toBe(409);
  expect(dp!.checkouts).toHaveLength(0);
});

test('the provider has no riyal price yet (the switch was turned on too early): dollars, nobody is sent to a riyal checkout', async () => {
  await provider({});
  expect(guard.current.offerFor('SA')).toBeNull();
  expect(alerts).toEqual(['SAR price for pro-month is not shown: the product has no SAR price']);
  expect((await checkout({ interval: 'month' }, 'SA')).status).toBe(200);
  expect(dp!.checkouts.at(-1)).toMatchObject({ currency: 'usd', amount: 1200 });
});

test('a subscription charge in another currency is kept for the emails; dollars and nothing said are not', () => {
  expect(chargeOf({ currency: 'sar', amount: 4900 })).toEqual({ currency: 'sar', amount: 4900 });
  expect(chargeOf({ currency: 'SAR', amount: 4900 })).toEqual({ currency: 'sar', amount: 4900 });
  expect(chargeOf({ currency: 'usd', amount: 1200 })).toBeNull();
  expect(chargeOf({ currency: null, amount: null })).toBeNull();
  expect(chargeOf({})).toBeNull();
  expect(chargeOf({ currency: 'sar', amount: 0 })).toBeNull();
});

test('the trial emails name the price Polar charges: SAR 49 with VAT inside, in English and in Arabic; dollars as before', () => {
  const sar = { trialEnd: '2026-11-17T00:00:00Z', interval: 'month' as const, charge: { currency: 'sar', amount: 4900 } };
  for (const kind of ['trial_started', 'trial_ending'] as const) {
    const en = renderEmail(kind, sar, 'https://x.example').text;
    expect(en).toContain('SAR 49 a month, VAT included');
    expect(en).not.toContain('$');
    const ar = renderEmail(kind, sar, 'https://x.example', 'ar').text;
    expect(ar).toContain('49 ريال بالشهر شامل الضريبة');
    expect(ar).not.toContain('$');
    expect(ar).not.toMatch(/[٠-٩]/);
    // no charge noted: the dollar price, as before
    expect(renderEmail(kind, { trialEnd: sar.trialEnd, interval: 'month' }, 'https://x.example').text).toContain('$12 a month');
    expect(renderEmail(kind, { trialEnd: sar.trialEnd, interval: 'month' }, 'https://x.example', 'ar').text).toContain('12$ بالشهر');
  }
  // a riyal amount that is not ours says nothing about VAT; another currency shows its code
  expect(renderEmail('trial_ending', { ...sar, charge: { currency: 'sar', amount: 5500 } }, 'https://x.example').text).toMatch(/SAR 55 a month,? charged/);
  expect(renderEmail('trial_ending', { ...sar, charge: { currency: 'aed', amount: 4550 } }, 'https://x.example').text).toContain('AED 45.50 a month');
});

test('a top-up order in riyals: the credit is the share of its own price that was paid, not halalas over cents', () => {
  expect(paidShare('10', { currency: 'sar', subtotal_amount: 3900, discount_amount: 0, net_amount: 3391, tax_amount: 509, total_amount: 3900 })).toBe(1);
  expect(paidShare('10', { currency: 'sar', subtotal_amount: 3900, discount_amount: 1950, net_amount: 1696, total_amount: 1950 })).toBe(0.5);
  expect(paidShare('10', { currency: 'sar', net_amount: 300, total_amount: 345 })).toBe(1);
  // dollars: as before
  expect(paidShare('10', { currency: 'usd', net_amount: 500, total_amount: 500 })).toBe(0.5);
  expect(paidShare('10', { net_amount: 1000 })).toBe(1);
});
