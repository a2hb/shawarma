import { Hono } from 'hono';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { AppEnv, SessionUser } from '../auth/context';
import { createTestDb, type TestDb } from '../db/testing';
import { countTasteReply, FREE_AI_MESSAGE } from './allowance';
import { FakePolarApi } from './polar';
import { registerBilling, type BillingStatus } from './routes';
import { signWebhook } from './signing';
import { addUsage, createUser, setSubscription } from './testing';

const SECRET = 'whsec_' + Buffer.from('routes-test-secret').toString('base64');
const products = { month: 'prod_month', year: 'prod_year' };
const NOW = new Date('2026-10-13T12:00:00Z');

let t: TestDb;
let polar: FakePolarApi;
let user: SessionUser;
let app: Hono<AppEnv>;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t?.drop(); });
beforeEach(async () => {
  polar = new FakePolarApi();
  const email = `u${Math.random().toString(36).slice(2)}@example.com`;
  user = { id: await createUser(t.db, email), email, name: 'Test', avatarUrl: null };
  app = new Hono<AppEnv>();
  // stands in for the session middleware; the webhook must not need it
  app.use('/api/*', async (c, next) => {
    if (c.req.path !== '/api/billing/polar/webhook') c.set('user', user);
    await next();
  });
  registerBilling(app, { db: t.db, polar, webhookSecret: SECRET, products, publicUrl: 'http://localhost:5173', now: () => NOW });
});

const post = (path: string, body?: unknown) => app.request(path, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
});
const status = async () => (await (await app.request('/api/billing/status')).json()) as BillingStatus;

describe('POST /api/billing/checkout', () => {
  test('monthly and yearly create a Polar checkout for this user and return its URL', async () => {
    const m = await post('/api/billing/checkout', { interval: 'month' });
    expect(m.status).toBe(200);
    const y = await post('/api/billing/checkout', { interval: 'year' });
    expect(polar.checkouts.map((c) => c.productId)).toEqual(['prod_month', 'prod_year']);
    expect(polar.checkouts[0]).toMatchObject({
      externalCustomerId: user.id,
      customerEmail: user.email,
      successUrl: 'http://localhost:5173/billing/success?checkout_id={CHECKOUT_ID}',
    });
    expect(await m.json()).toEqual({ url: polar.checkouts[0].url });
    expect(await y.json()).toEqual({ url: polar.checkouts[1].url });
  });

  test('from an Arabic page, Polar returns to the Arabic success page and portal return', async () => {
    const r = await app.request('/api/billing/checkout', { method: 'POST', headers: { 'content-type': 'application/json', 'x-ui-lang': 'ar' }, body: JSON.stringify({ interval: 'month' }) });
    expect(r.status).toBe(200);
    expect(polar.checkouts[0].successUrl).toBe('http://localhost:5173/ar/billing/success?checkout_id={CHECKOUT_ID}');
    // English stays as it was
    await post('/api/billing/checkout', { interval: 'year' });
    expect(polar.checkouts[1].successUrl).toBe('http://localhost:5173/billing/success?checkout_id={CHECKOUT_ID}');
  });

  test('a missing or unknown interval is a 400', async () => {
    expect((await post('/api/billing/checkout', { interval: 'week' })).status).toBe(400);
    expect((await post('/api/billing/checkout', {})).status).toBe(400);
    expect((await app.request('/api/billing/checkout', { method: 'POST', body: 'nope' })).status).toBe(400);
    expect(polar.checkouts).toEqual([]);
  });

  test('someone already on Pro is sent to Manage billing instead', async () => {
    await setSubscription(t.db, user.id, { plan: 'pro', status: 'active', start: new Date('2026-10-01T00:00:00Z'), end: new Date('2026-11-01T00:00:00Z') });
    const r = await post('/api/billing/checkout', { interval: 'month' });
    expect(r.status).toBe(409);
    expect((await r.json()).error).toMatch(/already on Pro/);
  });

  test('Polar failing reads as a plain sentence, never the raw error', async () => {
    polar.failNext = new Error('Polar API returned an error: 401 - {"detail":"invalid token"}');
    const r = await post('/api/billing/checkout', { interval: 'month' });
    expect(r.status).toBe(502);
    expect(await r.json()).toEqual({ error: "Couldn't reach the payment service. Try again in a minute." });
  });
});

describe('POST /api/billing/portal', () => {
  test('without a billing account it says to upgrade first', async () => {
    const r = await post('/api/billing/portal');
    expect(r.status).toBe(404);
    // a code: the page shows the server's own sentence (studio/app/src/songs/pageError.ts maps uncoded errors away)
    expect(await r.json()).toEqual({ error: 'There is no billing account yet. Upgrade to Pro first.', code: 'no_billing_account' });
  });

  test('Pro given in /admin (no Polar subscription): says there is nothing to manage, never asks Polar', async () => {
    await t.db.query(`insert into plan_overrides (user_id, until, created_by) values ($1, $2, 'admin@example.com')`, [user.id, new Date('2027-01-01T00:00:00Z')]);
    const r = await post('/api/billing/portal');
    expect(r.status).toBe(404);
    expect(await r.json()).toEqual({ error: 'Your Pro is complimentary, so there is no billing to manage.', code: 'comp' });
    expect(polar.portalSessions).toEqual([]);
    expect(await status()).toMatchObject({ plan: 'pro', hasBillingAccount: false, comp: true });
  });

  test('returns the Polar customer portal URL', async () => {
    await setSubscription(t.db, user.id, { plan: 'pro', status: 'active', start: new Date('2026-10-01T00:00:00Z'), end: new Date('2026-11-01T00:00:00Z') });
    polar.setState(user.id, { customerId: 'cus_portal', subscriptions: [] });
    const r = await post('/api/billing/portal');
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ url: 'https://fake-polar.test/portal/cus_portal' });
    expect(polar.portalSessions).toEqual([{ externalCustomerId: user.id, returnUrl: 'http://localhost:5173' }]);
  });

  test('from an Arabic page, the portal returns to the Arabic studio', async () => {
    await setSubscription(t.db, user.id, { plan: 'pro', status: 'active', start: new Date('2026-10-01T00:00:00Z'), end: new Date('2026-11-01T00:00:00Z') });
    polar.setState(user.id, { customerId: 'cus_portal', subscriptions: [] });
    const r = await app.request('/api/billing/portal', { method: 'POST', headers: { 'x-ui-lang': 'ar' } });
    expect(r.status).toBe(200);
    expect(polar.portalSessions).toEqual([{ externalCustomerId: user.id, returnUrl: 'http://localhost:5173/ar' }]);
  });
});

describe('GET /api/billing/status', () => {
  test('free: the free replies left, with the trial offer; then the trial offer alone', async () => {
    expect(await status()).toEqual({
      plan: 'free', status: 'none', ok: true, usedPercent: 0, resetsAt: '2026-11-01T00:00:00.000Z', trial: false, trialEndsAt: null, trialDays: 7,
      canUpgrade: true, trialUsed: false, freeReplies: { total: 5, left: 5, renewsAt: '2026-10-19T00:00:00.000Z' }, cancelAtPeriodEnd: false, periodEnd: null,
      paymentIssue: null, paymentGraceEndsAt: null, interval: null, prices: { month: 12, year: 120, currency: 'USD' },
      planPrices: { pro: { month: 12, year: 120, currency: 'USD' }, studio: { month: 29, year: 290, currency: 'USD' } },
      // this test's products have no Studio: not offered
      canStudio: false,
      hasBillingAccount: false, comp: false, compEndsAt: null, topUpLeftUsd: 0, topUpLeftShare: 0, topUpLeftChanges: 0, canTopUp: false,
    });
    for (let i = 0; i < 5; i++) await countTasteReply(t.db, user.id, NOW);
    expect(await status()).toMatchObject({ ok: false, usedPercent: 100, code: 'pro_required', message: FREE_AI_MESSAGE, freeReplies: { total: 5, left: 0, renewsAt: '2026-10-19T00:00:00.000Z' } });
  });

  test('on the trial: the trial allowance and when it ends', async () => {
    const trialEnd = new Date('2026-10-17T00:00:00Z');
    await setSubscription(t.db, user.id, { plan: 'pro', status: 'trialing', start: new Date('2026-10-10T00:00:00Z'), end: trialEnd, trialEnd });
    await addUsage(t.db, user.id, 0.5, new Date('2026-10-11T00:00:00Z'));
    expect(await status()).toMatchObject({
      plan: 'pro', status: 'trialing', ok: true, usedPercent: 25, changes: { used: 5, total: 20 }, trial: true, trialEndsAt: '2026-10-17T00:00:00.000Z', canUpgrade: false, periodEnd: '2026-10-17T00:00:00.000Z',
    });
    // already on the trial: checkout says so
    const r = await post('/api/billing/checkout', { interval: 'month' });
    expect(r.status).toBe(409);
    expect((await r.json()).error).toBe("You're already on Pro's free trial. Use Manage billing to change your plan.");
  });

  test('pro, canceled at period end', async () => {
    await setSubscription(t.db, user.id, { plan: 'pro', status: 'active', start: new Date('2026-10-01T00:00:00Z'), end: new Date('2026-11-01T00:00:00Z'), cancelAtPeriodEnd: true });
    expect(await status()).toMatchObject({ plan: 'pro', status: 'active', canUpgrade: false, cancelAtPeriodEnd: true, periodEnd: '2026-11-01T00:00:00.000Z' });
  });

  test('past due: still Pro during the grace period, with the payment issue and when Pro ends', async () => {
    await setSubscription(t.db, user.id, { plan: 'pro', status: 'past_due', start: new Date('2026-09-12T00:00:00Z'), end: new Date('2026-10-12T00:00:00Z') });
    expect(await status()).toMatchObject({ plan: 'pro', status: 'past_due', paymentIssue: 'past_due', paymentGraceEndsAt: '2026-10-19T00:00:00.000Z' });
    // past the grace period: Free, and nothing to fix here any more
    await setSubscription(t.db, user.id, { plan: 'pro', status: 'past_due', start: new Date('2026-08-12T00:00:00Z'), end: new Date('2026-09-12T00:00:00Z') });
    expect(await status()).toMatchObject({ plan: 'free', paymentIssue: null, paymentGraceEndsAt: null });
    // paying normally: no issue
    await setSubscription(t.db, user.id, { plan: 'pro', status: 'active', start: new Date('2026-10-01T00:00:00Z'), end: new Date('2026-11-01T00:00:00Z') });
    expect(await status()).toMatchObject({ paymentIssue: null, paymentGraceEndsAt: null });
  });

  test('used up: not ok, with the message', async () => {
    await setSubscription(t.db, user.id, { plan: 'pro', status: 'active', start: new Date('2026-10-01T00:00:00Z'), end: new Date('2026-11-01T00:00:00Z') });
    await addUsage(t.db, user.id, 6.5, new Date('2026-10-05T00:00:00Z'));
    expect(await status()).toMatchObject({ ok: false, usedPercent: 100, changes: { used: 50, total: 50 }, code: 'allowance', canUpgrade: false, message: "You've used up this month's chat use. It resets on November 1." });
  });
});

describe('POST /api/billing/polar/webhook', () => {
  test('verifies the exact bytes sent and needs no user', async () => {
    polar.setState(user.id, { customerId: `cus_${user.id}`, subscriptions: [{ id: 'sub', productId: 'prod_year', status: 'active', currentPeriodStart: new Date('2026-10-01T00:00:00Z'), currentPeriodEnd: new Date('2027-10-01T00:00:00Z'), cancelAtPeriodEnd: false }] });
    // odd spacing on purpose: re-serialised JSON would no longer match the signature
    const body = `{"type":  "subscription.active", "data": {"customer": {"external_id": "${user.id}"}}}`;
    const r = await app.request('/api/billing/polar/webhook', { method: 'POST', headers: { 'content-type': 'application/json', ...signWebhook(SECRET, body) }, body });
    expect(r.status).toBe(200);
    expect((await status()).plan).toBe('pro');
    const bad = await app.request('/api/billing/polar/webhook', { method: 'POST', headers: { 'content-type': 'application/json', ...signWebhook('whsec_d3Jvbmc=', body) }, body });
    expect(bad.status).toBe(403);
  });

  const refund = (id: string) => {
    const body = JSON.stringify({
      type: 'order.refunded', timestamp: NOW.toISOString(),
      data: { id: `ord_${id}`, customer_id: `cus_${user.id}`, customer: { id: `cus_${user.id}`, external_id: user.id }, subscription_id: 'sub', billing_reason: 'subscription_cycle' },
    });
    return app.request('/api/billing/polar/webhook', { method: 'POST', headers: { 'content-type': 'application/json', ...signWebhook(SECRET, body, { id: `msg_refund_${id}` }) }, body });
  };

  test('a refunded subscription order ends Pro when Polar ended the subscription with it', async () => {
    await setSubscription(t.db, user.id, { plan: 'pro', status: 'active', start: new Date('2026-10-01T00:00:00Z'), end: new Date('2026-11-01T00:00:00Z') });
    await t.db.query(`update subscriptions set polar_customer_id = $2, polar_subscription_id = 'sub' where user_id = $1`, [user.id, `cus_${user.id}`]);
    expect((await status()).plan).toBe('pro');
    // the refund revoked the subscription in Polar: its customer state no longer lists it
    polar.setState(user.id, { customerId: `cus_${user.id}`, subscriptions: [] });
    const r = await refund('1');
    expect(r.status).toBe(200);
    expect(await status()).toMatchObject({ plan: 'free', status: 'canceled' });
  });

  test('a refund that leaves the subscription running in Polar keeps Pro', async () => {
    const sub = { id: 'sub', productId: 'prod_month', status: 'active', currentPeriodStart: new Date('2026-10-01T00:00:00Z'), currentPeriodEnd: new Date('2026-11-01T00:00:00Z'), cancelAtPeriodEnd: false };
    polar.setState(user.id, { customerId: `cus_${user.id}`, subscriptions: [sub] });
    expect((await refund('2')).status).toBe(200);
    expect(await status()).toMatchObject({ plan: 'pro', status: 'active' });
  });
});
