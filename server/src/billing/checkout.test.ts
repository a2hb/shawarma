// Checkout and top-up routes: no second trial, comped Pro can subscribe, the customer's IP and no discount codes,
// and no top-ups once Pro is cancelled.
import { Hono } from 'hono';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest';
import type { AppEnv, SessionUser } from '../auth/context';
import { createTestDb, type TestDb } from '../db/testing';
import { noteTrial } from '../operator/emailHistory';
import { FakePolarApi } from './polar';
import { registerBilling, type BillingStatus } from './routes';
import { createUser, setSubscription } from './testing';

const SECRET = 'whsec_' + Buffer.from('checkout-test-secret').toString('base64');
const products = { month: 'prod_month', year: 'prod_year', topup5: 'prod_t5', topup10: 'prod_t10', topup20: 'prod_t20' };
const NOW = new Date('2026-10-13T12:00:00Z');

let t: TestDb;
let polar: FakePolarApi;
let user: SessionUser;
let app: Hono<AppEnv>;
const trustProxy = process.env.TRUST_PROXY;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t?.drop(); });
afterEach(() => { if (trustProxy === undefined) delete process.env.TRUST_PROXY; else process.env.TRUST_PROXY = trustProxy; });
beforeEach(async () => {
  polar = new FakePolarApi();
  const email = `maker+c${Math.random().toString(36).slice(2, 8)}@example.com`;
  user = { id: await createUser(t.db, email), email, name: 'Test', avatarUrl: null };
  app = new Hono<AppEnv>();
  app.use('/api/*', async (c, next) => { c.set('user', user); await next(); });
  registerBilling(app, { db: t.db, polar, webhookSecret: SECRET, products, publicUrl: 'http://localhost:5173', now: () => NOW });
});

const post = (path: string, body: unknown, headers: Record<string, string> = {}) => app.request(path, {
  method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
});
const status = async () => (await (await app.request('/api/billing/status')).json()) as BillingStatus;

test('someone who had the trial gets a checkout with the trial turned off; a first-timer keeps it', async () => {
  await post('/api/billing/checkout', { interval: 'month' });
  expect(polar.checkouts[0].allowTrial).toBeUndefined();
  await noteTrial(t.db, user.id, new Date('2026-09-01T00:00:00Z'));
  await post('/api/billing/checkout', { interval: 'month' });
  expect(polar.checkouts[1].allowTrial).toBe(false);
});

test("checkouts turn discount codes off and pass the customer's IP so Polar sees their country", async () => {
  process.env.TRUST_PROXY = '1';
  await post('/api/billing/checkout', { interval: 'year' }, { 'x-forwarded-for': '203.0.113.7, 10.0.0.1' });
  expect(polar.checkouts[0]).toMatchObject({ allowDiscountCodes: false, customerIpAddress: '203.0.113.7' });
  await setSubscription(t.db, user.id, { plan: 'pro', status: 'active', start: new Date('2026-10-01T00:00:00Z'), end: new Date('2026-11-01T00:00:00Z') });
  await post('/api/billing/topup', { pack: '10' }, { 'x-forwarded-for': '203.0.113.7' });
  expect(polar.checkouts[1]).toMatchObject({ productId: 'prod_t10', allowDiscountCodes: false, customerIpAddress: '203.0.113.7' });
});

test('a user on comped Pro can start a paid subscription', async () => {
  await t.db.query(`insert into plan_overrides (user_id, until, created_by) values ($1, $2, 'maker@example.com')`, [user.id, new Date('2026-11-30T00:00:00Z')]);
  expect((await status()).comp).toBe(true);
  const r = await post('/api/billing/checkout', { interval: 'month' });
  expect(r.status).toBe(200);
  expect(polar.checkouts).toHaveLength(1);
});

test('top-ups are sold on every plan: Free, a cancelled Pro and paid Pro, in dollars, with no discount codes', async () => {
  expect((await status()).canTopUp).toBe(true);
  expect((await post('/api/billing/topup', { pack: '10' })).status).toBe(200);
  expect(polar.checkouts[0]).toMatchObject({ productId: 'prod_t10', allowDiscountCodes: false });
  await setSubscription(t.db, user.id, { plan: 'pro', status: 'active', start: new Date('2026-10-01T00:00:00Z'), end: new Date('2026-11-01T00:00:00Z'), cancelAtPeriodEnd: true });
  expect((await status()).canTopUp).toBe(true);
  expect((await post('/api/billing/topup', { pack: '20' })).status).toBe(200);
  expect((await post('/api/billing/topup', { pack: '5' })).status).toBe(400);
});
