// End to end on this machine: the real PolarApi (official SDK) against the local fake Polar, which
// sends signed webhooks back to a running server with the billing routes.
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { AppEnv, SessionUser } from '../auth/context';
import { createTestDb, type TestDb } from '../db/testing';
import { DEV_POLAR_WEBHOOK_SECRET, DEV_PRODUCTS, startDevPolar, type DevPolar } from './devPolar';
import { createPolarApi, type PolarApi } from './polar';
import { registerBilling, WEBHOOK_PATH, type BillingStatus } from './routes';
import { createUser } from './testing';

let t: TestDb;
let dp: DevPolar;
let server: ReturnType<typeof serve>;
let base = '';
let user: SessionUser;

beforeAll(async () => {
  t = await createTestDb();
  user = { id: await createUser(t.db, 'buyer@example.com'), email: 'buyer@example.com', name: 'Buyer', avatarUrl: null };
  let real: PolarApi | null = null;
  // the fake Polar's port is only known once it runs, and it needs the server's URL first
  const polar: PolarApi = {
    createCheckout: (i) => real!.createCheckout(i),
    createPortalSession: (i) => real!.createPortalSession(i),
    getCustomerStateByExternalId: (id) => real!.getCustomerStateByExternalId(id),
    deleteCustomerByExternalId: (id) => real!.deleteCustomerByExternalId(id),
    getProductPricing: (id) => real!.getProductPricing(id),
  };
  const app = new Hono<AppEnv>();
  app.use('/api/*', async (c, next) => { if (c.req.path !== WEBHOOK_PATH) c.set('user', user); await next(); });
  registerBilling(app, { db: t.db, polar, webhookSecret: DEV_POLAR_WEBHOOK_SECRET, products: DEV_PRODUCTS, publicUrl: 'http://localhost:5173' });
  server = await new Promise((resolve) => { const s = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, () => resolve(s)); });
  const addr = server.address();
  base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  dp = await startDevPolar({ port: 0, webhookUrl: base + WEBHOOK_PATH, webhookSecret: DEV_POLAR_WEBHOOK_SECRET, log: () => {} });
  real = createPolarApi({ accessToken: 'dev-token', server: 'sandbox', baseUrl: dp.url });
});

afterAll(async () => {
  await dp?.close();
  await new Promise<void>((r) => server?.close(() => r()));
  await t?.drop();
});

const api = (path: string, init?: RequestInit) => fetch(base + path, init);
const postJson = (path: string, body?: unknown) => api(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const status = async () => (await (await api('/api/billing/status')).json()) as BillingStatus;
const submit = (url: string) => fetch(url, { method: 'POST', redirect: 'manual' });

test('checkout starts the trial; the portal ends it (Pro, charged); fail a payment; end it; a second checkout pays at once', async () => {
  expect(await status()).toMatchObject({ plan: 'free', trial: false, canUpgrade: true, ok: true, freeReplies: { total: 5, left: 5 } });
  expect((await postJson('/api/billing/portal')).status).toBe(404);

  const checkout = await postJson('/api/billing/checkout', { interval: 'month' });
  expect(checkout.status).toBe(200);
  const { url } = await checkout.json() as { url: string };
  expect(url.startsWith(`${dp.url}/checkout/`)).toBe(true);

  const pageHtml = await (await fetch(url)).text();
  expect(pageHtml).toContain('Start trial (test)');
  expect(pageHtml).toContain('7-day free trial: $0.00 today');
  expect(pageHtml).toContain('buyer@example.com');

  const started = await submit(`${url}/confirm`);
  expect(started.status).toBe(303);
  const checkoutId = url.split('/').pop();
  expect(started.headers.get('location')).toBe(`http://localhost:5173/billing/success?checkout_id=${checkoutId}`);
  expect(dp.deliveries).toEqual([
    { type: 'subscription.created', status: 200 },
    { type: 'customer.state_changed', status: 200 },
  ]);
  const trial = await status();
  expect(trial).toMatchObject({ plan: 'pro', status: 'trialing', trial: true, ok: true, canUpgrade: false, cancelAtPeriodEnd: false });
  const sevenDays = Date.now() + 7 * 24 * 3600_000;
  expect(Math.abs(new Date(trial.trialEndsAt!).getTime() - sevenDays)).toBeLessThan(60_000);
  expect(trial.periodEnd).toBe(trial.trialEndsAt);

  // already on the trial: no second checkout
  const again = await postJson('/api/billing/checkout', { interval: 'year' });
  expect(again.status).toBe(409);
  expect((await again.json()).error).toMatch(/free trial/);

  const portal = await postJson('/api/billing/portal');
  expect(portal.status).toBe(200);
  const portalUrl = (await portal.json() as { url: string }).url;
  expect(portalUrl.startsWith(`${dp.url}/portal/`)).toBe(true);
  const portalHtml = await (await fetch(portalUrl)).text();
  expect(portalHtml).toContain('Cancel trial');
  expect(portalHtml).toContain('End trial now (charge)');

  const cust = dp.customers.get(user.id)!;
  const sub = cust.subscriptions[0];
  const action = (name: string) => submit(`${dp.url}/portal/${cust.id}/${sub.id}/${name}`);

  // end the trial now: converted, charged, a full month from now
  dp.deliveries.length = 0;
  expect((await action('end-trial')).status).toBe(303);
  expect(dp.deliveries.map((x) => x.type)).toEqual(['subscription.cycled', 'subscription.active', 'subscription.updated', 'order.paid', 'customer.state_changed']);
  const pro = await status();
  expect(pro).toMatchObject({ plan: 'pro', status: 'active', trial: false, trialEndsAt: null, canUpgrade: false, cancelAtPeriodEnd: false });
  expect(new Date(pro.periodEnd!).getTime()).toBeGreaterThan(Date.now() + 27 * 24 * 3600_000);
  expect((await action('end-trial')).status).toBe(409);

  expect((await action('cancel')).status).toBe(303);
  expect(await status()).toMatchObject({ plan: 'pro', cancelAtPeriodEnd: true });
  await action('uncancel');

  // a failed renewal: past_due drops out of Polar's customer state, but the grace period keeps Pro
  await action('fail');
  const due = await status();
  expect(due).toMatchObject({ plan: 'pro', status: 'past_due' });
  // the grace period runs 7 days from the failure, though the period has moved on a month
  expect(Math.abs(Date.parse(due.paymentGraceEndsAt!) - (Date.now() + 7 * 24 * 3600_000))).toBeLessThan(60_000);
  await action('recover');
  expect(await status()).toMatchObject({ plan: 'pro', status: 'active' });

  await action('revoke');
  expect(await status()).toMatchObject({ plan: 'free', status: 'canceled', periodEnd: null });

  // one trial per customer (Polar's "Prevent trial abuse"): the next checkout is paid at once
  const second = (await (await postJson('/api/billing/checkout', { interval: 'month' })).json() as { url: string }).url;
  expect(await (await fetch(second)).text()).toContain('Pay (test)');
  await submit(`${second}/confirm`);
  expect(await status()).toMatchObject({ plan: 'pro', status: 'active', trial: false });
  expect(dp.deliveries.every((x) => x.status === 200)).toBe(true);
});

test('canceling during the trial keeps Pro until the trial ends, with no charge', async () => {
  const other = { id: await createUser(t.db, 'trier@example.com'), email: 'trier@example.com', name: null, avatarUrl: null };
  const saved = user;
  user = other;
  try {
    const { url } = await (await postJson('/api/billing/checkout', { interval: 'year' })).json() as { url: string };
    await submit(`${url}/confirm`);
    const cust = dp.customers.get(other.id)!;
    const sub = cust.subscriptions[0];
    dp.deliveries.length = 0;
    await submit(`${dp.url}/portal/${cust.id}/${sub.id}/cancel`);
    expect(dp.deliveries.map((x) => x.type)).not.toContain('order.paid');
    expect(await status()).toMatchObject({ plan: 'pro', status: 'trialing', trial: true, cancelAtPeriodEnd: true });
    expect(await (await fetch(`${dp.url}/portal/${cust.id}`)).text()).toContain('trial ends (no charge)');
  } finally {
    user = saved;
  }
});

test('deleting the customer by our id (the SDK call account deletion makes) removes it; a missing one is fine', async () => {
  const gone = { id: await createUser(t.db, 'leaver@example.com'), email: 'leaver@example.com', name: null, avatarUrl: null };
  const saved = user;
  user = gone;
  try {
    const { url } = await (await postJson('/api/billing/checkout', { interval: 'month' })).json() as { url: string };
    await submit(`${url}/confirm`);
    expect(dp.customers.has(gone.id)).toBe(true);
    const sdk = createPolarApi({ accessToken: 'dev-token', server: 'sandbox', baseUrl: dp.url });
    await sdk.deleteCustomerByExternalId(gone.id);
    expect(dp.customers.has(gone.id)).toBe(false);
    expect(await sdk.getCustomerStateByExternalId(gone.id)).toBeNull();
    await expect(sdk.deleteCustomerByExternalId(gone.id)).resolves.toBeUndefined();
  } finally {
    user = saved;
  }
});

test('the fake refuses calls without an access token, like Polar', async () => {
  const r = await fetch(`${dp.url}/v1/customers/external/x/state`);
  expect(r.status).toBe(401);
});
