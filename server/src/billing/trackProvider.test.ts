// "Take this track with you" end to end on this machine: the real PolarApi (official SDK) against the local fake
// Polar, which sends signed webhooks back to a running server with the billing routes. The track's id travels
// through the SDK as checkout metadata and comes back on the paid order.
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import type { AppEnv, SessionUser } from '../auth/context';
import { createTestDb, type TestDb } from '../db/testing';
import { canExportSong } from '../http/hosted';
import { DEV_POLAR_WEBHOOK_SECRET as HOOK, DEV_PRODUCTS, startDevPolar, type DevPolar, type DevPolarOptions } from './devPolar';
import { createSarGuard } from './localPrice';
import { createPolarApi, type PolarApi } from './polar';
import { registerBilling, WEBHOOK_PATH, type BillingStatus } from './routes';
import { createUser } from './testing';

let t: TestDb;
let dp: DevPolar | null = null;
let server: ReturnType<typeof serve>;
let base = '';
let user: SessionUser;
let real: PolarApi | null = null;
let alerts: string[] = [];
const HEADER_BEFORE = process.env.SHAWARMA_COUNTRY_HEADER;

/** A server with the billing routes and a fake Polar behind the real SDK; `sar`: the riyal switch on, Polar's track product at SAR 19. */
async function start(o: Partial<DevPolarOptions> & { sar?: boolean } = {}) {
  const email = `b${Math.random().toString(36).slice(2)}@example.com`;
  user = { id: await createUser(t.db, email), email, name: 'Buyer', avatarUrl: null };
  alerts = [];
  const polar: PolarApi = {
    createCheckout: (i) => real!.createCheckout(i),
    createPortalSession: (i) => real!.createPortalSession(i),
    getCustomerStateByExternalId: (id) => real!.getCustomerStateByExternalId(id),
    deleteCustomerByExternalId: (id) => real!.deleteCustomerByExternalId(id),
    getProductPricing: (id) => real!.getProductPricing(id),
  };
  const guard = o.sar ? createSarGuard({ on: true, polar, products: { month: DEV_PRODUCTS.month, year: DEV_PRODUCTS.year, track: DEV_PRODUCTS.track }, alert: (m) => alerts.push(m) }) : undefined;
  const app = new Hono<AppEnv>();
  app.use('/api/*', async (c, next) => { if (c.req.path !== WEBHOOK_PATH) c.set('user', user); await next(); });
  registerBilling(app, { db: t.db, polar, webhookSecret: HOOK, products: DEV_PRODUCTS, publicUrl: 'http://localhost:5173', alert: (m) => alerts.push(m), ...(guard ? { sar: guard } : {}) });
  server = await new Promise((resolve) => { const s = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, () => resolve(s)); });
  const addr = server.address();
  base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  const { sar: _sar, ...rest } = o;
  dp = await startDevPolar({ port: 0, webhookUrl: base + WEBHOOK_PATH, webhookSecret: HOOK, log: () => {}, ...(o.sar ? { sarPrices: { [DEV_PRODUCTS.month]: 49, [DEV_PRODUCTS.track!]: 19 } } : {}), ...rest });
  real = createPolarApi({ accessToken: 'dev', server: 'sandbox', baseUrl: dp.url });
  await guard?.refresh();
}
beforeAll(async () => { process.env.SHAWARMA_COUNTRY_HEADER = 'cf-ipcountry'; t = await createTestDb(); });
afterEach(async () => { await dp?.close(); dp = null; await new Promise<void>((r) => server?.close(() => r())); });
afterAll(async () => { if (HEADER_BEFORE === undefined) delete process.env.SHAWARMA_COUNTRY_HEADER; else process.env.SHAWARMA_COUNTRY_HEADER = HEADER_BEFORE; await t?.drop(); });

const postJson = (path: string, body: unknown, country?: string) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(country ? { 'cf-ipcountry': country } : {}) }, body: JSON.stringify(body) });
const status = async () => (await (await fetch(`${base}/api/billing/status`)).json()) as BillingStatus;
async function track(name: string) {
  const slug = name.toLowerCase().replace(/\s+/g, '-');
  const r = await t.db.query<{ id: string }>('insert into projects (owner_id, slug, name, code) values ($1, $2, $3, $4) returning id', [user.id, slug, name, 's("bd")']);
  return { id: r.rows[0].id, slug };
}
const pay = (url: string) => fetch(`${url}/confirm`, { method: 'POST', redirect: 'manual' });

test('dollars: checkout of $5 with the track as metadata, paid, unlocked; the order again changes nothing; a refund locks it', async () => {
  await start();
  const a = await track('Tavern night');
  const b = await track('Rainy lofi');
  expect((await status()).trackOffer).toEqual({ priceUsd: 5 });
  const res = await postJson('/api/billing/track', { project: a.slug, currency: 'USD', amount: 5 });
  expect(res.status).toBe(200);
  const { url } = (await res.json()) as { url: string };
  expect(dp!.checkouts.at(-1)).toMatchObject({ productId: DEV_PRODUCTS.track, currency: 'usd', amount: 500, total: 500, metadata: { kind: 'track', track_id: a.id } });
  const page = await (await fetch(url)).text();
  expect(page).toContain('$5.00 once');
  expect(page).toContain('Pay (test)');
  const done = await pay(url);
  expect(done.status).toBe(303);
  expect(done.headers.get('location')).toBe(`http://localhost:5173/?took=${a.slug}`);
  expect(dp!.deliveries.at(-1)).toEqual({ type: 'order.paid', status: 200 });
  expect((await status()).tracksTaken).toEqual([a.slug]);
  expect(await canExportSong(t.db, user.id, new Date(), a.slug)).toBe(true);
  expect(await canExportSong(t.db, user.id, new Date(), b.slug)).toBe(false);
  const orderId = dp!.orders.at(-1)!.id;
  expect(await dp!.resend(orderId)).toBe(true);
  expect((await t.db.query('select count(*)::int as n from track_purchases where user_id = $1', [user.id])).rows[0].n).toBe(1);
  expect(await dp!.refund(orderId)).toBe(true);
  expect(dp!.deliveries.at(-1)).toEqual({ type: 'order.refunded', status: 200 });
  expect((await status()).tracksTaken).toBeUndefined();
  expect(await canExportSong(t.db, user.id, new Date(), a.slug)).toBe(false);
  expect(alerts).toEqual([]);
});

test('riyals: a visitor in Saudi Arabia pays SAR 19 with VAT inside, and the receipt says so', async () => {
  await start({ sar: true });
  const a = await track('Majlis oud');
  const s = (await (await fetch(`${base}/api/billing/status`, { headers: { 'cf-ipcountry': 'SA' } })).json()) as BillingStatus;
  expect(s.local?.amounts.track).toBe(19);
  const res = await postJson('/api/billing/track', { project: a.slug, currency: 'SAR', amount: 19 }, 'SA');
  expect(res.status).toBe(200);
  const { url } = (await res.json()) as { url: string };
  expect(dp!.checkouts.at(-1)).toMatchObject({ currency: 'sar', amount: 1900, total: 1900 });
  expect(await (await fetch(url)).text()).toContain('SAR 19.00 once, VAT included');
  expect((await pay(url)).status).toBe(303);
  const receipts = (await (await fetch(`${base}/api/billing/tracks`)).json()) as { purchases: Record<string, unknown>[] };
  expect(receipts.purchases).toEqual([expect.objectContaining({ track: 'Majlis oud', slug: a.slug, currency: 'SAR', amount: 19, refunded: false })]);
  expect(alerts).toEqual([]);
});

test('the provider adds VAT on top of the riyal price: nobody is shown riyals for the track, and dollars still work', async () => {
  await start({ sar: true, sarTax: 'exclusive' });
  const a = await track('Tax on top');
  const s = (await (await fetch(`${base}/api/billing/status`, { headers: { 'cf-ipcountry': 'SA' } })).json()) as BillingStatus;
  expect(s.local).toBeUndefined();
  expect((await postJson('/api/billing/track', { project: a.slug, currency: 'SAR', amount: 19 }, 'SA')).status).toBe(409);
  expect((await postJson('/api/billing/track', { project: a.slug }, 'SA')).status).toBe(200);
  expect(dp!.checkouts.at(-1)).toMatchObject({ currency: 'usd', amount: 500 });
});

test('the provider\'s dollar price is not the one shown: the buyer is not sent to pay', async () => {
  await start({ trackUsd: 7 });
  const a = await track('Wrong price');
  const res = await postJson('/api/billing/track', { project: a.slug });
  expect(res.status).toBe(409);
  expect(((await res.json()) as { code: string }).code).toBe('price_changed');
  expect(alerts.join('\n')).toMatch(/did not match \$5 \(amount 7\)/);
  expect((await status()).trackOffer).toBeUndefined();
  expect(dp!.orders).toHaveLength(0);
});
