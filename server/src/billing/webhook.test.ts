import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { createTestDb, type TestDb } from '../db/testing';
import { FakePolarApi, type PolarCustomerState } from './polar';
import { signWebhook } from './signing';
import { createSyncPlanHandler } from './sync';
import { createUser, setSubscription } from './testing';
import { handlePolarWebhook, type WebhookDeps } from './webhook';
import { useFreshDb } from '../testing/freshDb';

const SECRET = 'whsec_' + Buffer.from('test-webhook-secret-0123456789').toString('base64');
const products = { month: 'prod_month', year: 'prod_year' };

let t: TestDb;
let polar: FakePolarApi;
let deps: WebhookDeps;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t?.drop(); });
beforeEach(() => {
  polar = new FakePolarApi();
  deps = { db: t.db, polar, webhookSecret: SECRET, products };
});

// Polar customer ids are unique per person (subscriptions.polar_customer_id is unique)
const proState = (u: string, status = 'active', over: Partial<PolarCustomerState['subscriptions'][number]> = {}): PolarCustomerState => ({
  customerId: `cus_${u}`,
  subscriptions: [{
    id: 'sub_1', productId: products.month, status,
    currentPeriodStart: new Date('2026-10-10T00:00:00Z'), currentPeriodEnd: new Date('2026-11-10T00:00:00Z'), cancelAtPeriodEnd: false, ...over,
  }],
});

function subscriptionEvent(type: string, userId: string, status = 'active') {
  return JSON.stringify({ type, timestamp: new Date().toISOString(), data: { id: 'sub_1', status, product_id: products.month, customer_id: 'cus_1', customer: { id: 'cus_1', external_id: userId } } });
}

async function deliver(body: string, opts: { id?: string; secret?: string; timestampSec?: number } = {}) {
  const headers = signWebhook(opts.secret ?? SECRET, body, opts);
  return { ...(await handlePolarWebhook(deps, body, headers)), id: headers['webhook-id'] };
}

const subRow = async (userId: string) => (await t.db.query('select * from subscriptions where user_id = $1', [userId])).rows[0];
const eventRow = async (id: string) => (await t.db.query('select * from webhook_events where id = $1', [id])).rows[0];

describe('signature', () => {
  test('a wrong secret is refused with 403 and nothing is recorded or read', async () => {
    const u = await createUser(t.db, 'sig1@example.com');
    const r = await deliver(subscriptionEvent('subscription.active', u), { secret: 'whsec_' + Buffer.from('another-secret').toString('base64') });
    expect(r.status).toBe(403);
    expect(await eventRow(r.id)).toBeUndefined();
    expect(polar.stateReads).toEqual([]);
    expect(await subRow(u)).toBeUndefined();
  });

  test('a tampered body, missing headers or an old timestamp are refused', async () => {
    const u = await createUser(t.db, 'sig2@example.com');
    const body = subscriptionEvent('subscription.active', u);
    const headers = signWebhook(SECRET, body);
    expect((await handlePolarWebhook(deps, body.replace('active', 'revoked'), headers)).status).toBe(403);
    expect((await handlePolarWebhook(deps, body, {})).status).toBe(403);
    expect((await deliver(body, { timestampSec: Date.now() / 1000 - 3600 })).status).toBe(403);
  });

  test("Polar's original key form (the whole secret's bytes) also verifies", async () => {
    const body = JSON.stringify({ type: 'checkout.created', timestamp: new Date().toISOString(), data: {} });
    const { createHmac } = await import('node:crypto');
    const ts = Math.floor(Date.now() / 1000);
    const sig = createHmac('sha256', Buffer.from(SECRET, 'utf8')).update(`msg_x.${ts}.${body}`).digest('base64');
    const r = await handlePolarWebhook(deps, body, { 'webhook-id': 'msg_x', 'webhook-timestamp': String(ts), 'webhook-signature': `v1,${sig}` });
    expect(r.status).toBe(200);
  });
});

describe('processing', () => {
  test('a subscription event re-reads the customer state and makes the user Pro', async () => {
    const u = await createUser(t.db, 'p1@example.com');
    polar.setState(u, proState(u));
    const r = await deliver(subscriptionEvent('subscription.active', u));
    expect(r.status).toBe(200);
    expect(polar.stateReads).toEqual([u]);
    expect(await subRow(u)).toMatchObject({
      plan: 'pro', status: 'active', polar_customer_id: `cus_${u}`, polar_subscription_id: 'sub_1',
      current_period_start: new Date('2026-10-10T00:00:00Z'), current_period_end: new Date('2026-11-10T00:00:00Z'), cancel_at_period_end: false,
    });
    expect(await eventRow(r.id)).toMatchObject({ type: 'subscription.active', error: null });
    expect((await eventRow(r.id)).processed_at).toBeInstanceOf(Date);
  });

  test('a trial is stored with its end; the conversion (subscription.cycled) clears it', async () => {
    const u = await createUser(t.db, 'trial@example.com');
    const trialEnd = new Date('2026-10-17T00:00:00Z');
    polar.setState(u, proState(u, 'trialing', { currentPeriodStart: new Date('2026-10-10T00:00:00Z'), currentPeriodEnd: trialEnd, trialEnd }));
    expect((await deliver(subscriptionEvent('subscription.created', u, 'trialing'))).status).toBe(200);
    expect(await subRow(u)).toMatchObject({ plan: 'pro', status: 'trialing', trial_end: trialEnd, current_period_end: trialEnd });
    polar.setState(u, proState(u, 'active', { currentPeriodStart: trialEnd, currentPeriodEnd: new Date('2026-11-17T00:00:00Z'), trialEnd }));
    expect((await deliver(subscriptionEvent('subscription.cycled', u))).status).toBe(200);
    expect(await subRow(u)).toMatchObject({ plan: 'pro', status: 'active', trial_end: null, current_period_start: trialEnd });
  });

  test('customer.state_changed finds the user by the external id on the customer', async () => {
    const u = await createUser(t.db, 'p2@example.com');
    polar.setState(u, proState(u, 'trialing'));
    const body = JSON.stringify({ type: 'customer.state_changed', timestamp: new Date().toISOString(), data: { id: 'cus_1', external_id: u, active_subscriptions: [] } });
    expect((await deliver(body)).status).toBe(200);
    expect(await subRow(u)).toMatchObject({ plan: 'pro', status: 'trialing' });
  });

  test('duplicate delivery: the second copy returns 200 and does nothing', async () => {
    const u = await createUser(t.db, 'dup@example.com');
    polar.setState(u, proState(u));
    const body = subscriptionEvent('subscription.created', u);
    const first = await deliver(body, { id: 'msg_dup' });
    expect(first.status).toBe(200);
    polar.setState(u, null); // anything read now would downgrade
    const second = await deliver(body, { id: 'msg_dup' });
    expect(second).toMatchObject({ status: 200, body: { duplicate: true } });
    expect(polar.stateReads).toEqual([u]);
    expect(await subRow(u)).toMatchObject({ plan: 'pro' });
    expect((await t.db.query(`select count(*)::int as n from webhook_events where id = 'msg_dup'`)).rows[0].n).toBe(1);
  });

  test('out-of-order events: a late "active" after "canceled" cannot bring Pro back', async () => {
    const u = await createUser(t.db, 'order@example.com');
    // Polar's truth now: the subscription is over
    polar.setState(u, { customerId: `cus_${u}`, subscriptions: [] });
    expect((await deliver(subscriptionEvent('subscription.revoked', u, 'canceled'))).status).toBe(200);
    expect((await deliver(subscriptionEvent('subscription.active', u, 'active'))).status).toBe(200); // arrives late
    expect(await subRow(u)).toMatchObject({ plan: 'free', status: 'none' });
  });

  test('out-of-order events: a late "past_due" after recovery leaves the user active', async () => {
    const u = await createUser(t.db, 'order2@example.com');
    polar.setState(u, proState(u, 'active'));
    await deliver(subscriptionEvent('subscription.active', u, 'active'));
    await deliver(subscriptionEvent('subscription.past_due', u, 'past_due'));
    expect(await subRow(u)).toMatchObject({ plan: 'pro', status: 'active' });
  });

  test('past_due is stored so the grace period applies; ending the subscription later marks it canceled', async () => {
    const u = await createUser(t.db, 'pd@example.com');
    polar.setState(u, proState(u, 'past_due'));
    await deliver(subscriptionEvent('subscription.past_due', u, 'past_due'));
    expect(await subRow(u)).toMatchObject({ plan: 'pro', status: 'past_due' });
    polar.setState(u, { customerId: `cus_${u}`, subscriptions: [] });
    await deliver(subscriptionEvent('subscription.revoked', u, 'canceled'));
    expect(await subRow(u)).toMatchObject({ plan: 'free', status: 'canceled', polar_customer_id: `cus_${u}`, current_period_end: null });
  });

  test('a failure stores the error and returns 500; the retry succeeds', async () => {
    const u = await createUser(t.db, 'fail@example.com');
    polar.setState(u, proState(u));
    polar.failNext = new Error('Polar API network error: timeout');
    const body = subscriptionEvent('subscription.updated', u);
    const r = await deliver(body, { id: 'msg_retry' });
    expect(r.status).toBe(500);
    expect(await eventRow('msg_retry')).toMatchObject({ processed_at: null, error: 'Polar API network error: timeout' });
    expect(await subRow(u)).toBeUndefined();
    const retry = await deliver(body, { id: 'msg_retry' });
    expect(retry.status).toBe(200);
    expect(await eventRow('msg_retry')).toMatchObject({ error: null });
    expect(await subRow(u)).toMatchObject({ plan: 'pro' });
  });

  test('subscriptions to other products in the same Polar org do not grant Pro', async () => {
    const u = await createUser(t.db, 'other@example.com');
    polar.setState(u, { ...proState(u), subscriptions: [{ ...proState(u).subscriptions[0], productId: 'prod_someone_elses' }] });
    await deliver(subscriptionEvent('subscription.active', u));
    expect(await subRow(u)).toMatchObject({ plan: 'free' });
  });

  test('events for customers that are not our users are recorded and ignored', async () => {
    for (const external of ['other-app-player-7', '00000000-0000-4000-8000-000000000000', null]) {
      const body = JSON.stringify({ type: 'subscription.active', timestamp: new Date().toISOString(), data: { customer_id: 'cus_unknown', customer: { id: 'cus_unknown', external_id: external } } });
      const r = await deliver(body);
      expect(r.status).toBe(200);
      expect((await eventRow(r.id)).processed_at).toBeInstanceOf(Date);
    }
    expect(polar.stateReads).toEqual([]);
  });

  test('an event without an external id is matched through the stored Polar customer id', async () => {
    const u = await createUser(t.db, 'byid@example.com');
    await t.db.query(`insert into subscriptions (user_id, polar_customer_id, plan, status) values ($1, 'cus_known', 'free', 'none')`, [u]);
    polar.setState(u, { ...proState(u), customerId: 'cus_known' });
    const body = JSON.stringify({ type: 'order.paid', timestamp: new Date().toISOString(), data: { customer_id: 'cus_known', customer: { id: 'cus_known', external_id: null } } });
    expect((await deliver(body)).status).toBe(200);
    expect(await subRow(u)).toMatchObject({ plan: 'pro', polar_customer_id: 'cus_known' });
  });

  test('event types that do not touch plans are recorded without reading Polar', async () => {
    const r = await deliver(JSON.stringify({ type: 'checkout.updated', timestamp: new Date().toISOString(), data: { id: 'chk' } }));
    expect(r.status).toBe(200);
    expect(polar.stateReads).toEqual([]);
    expect(await eventRow(r.id)).toMatchObject({ type: 'checkout.updated' });
  });

  test('an unknown event type with a good signature is accepted and ignored', async () => {
    const r = await deliver(JSON.stringify({ type: 'something.new', data: {} }));
    expect(r.status).toBe(202);
  });
});

describe('sync_plan job', () => {
  const fresh = useFreshDb();
  test('re-reads everyone whose period has ended (however long ago), plus past-due people, then schedules tomorrow', async () => {
    const t2 = fresh();
    const now = new Date('2026-10-13T12:00:00Z');
    const ended = await createUser(t2.db, 'ended@example.com');
    const later = await createUser(t2.db, 'later@example.com');
    const old = await createUser(t2.db, 'old@example.com');
    const pastDue = await createUser(t2.db, 'pastdue@example.com');
    const trialEnded = await createUser(t2.db, 'trialended@example.com');
    // a trial whose end passed in the last day (the period end is stored later than it here, to check trial_end is used)
    await setSubscription(t2.db, trialEnded, { plan: 'pro', status: 'trialing', start: new Date('2026-10-06T00:00:00Z'), end: new Date('2026-10-20T00:00:00Z'), trialEnd: new Date('2026-10-13T00:00:00Z') });
    await setSubscription(t2.db, ended, { plan: 'pro', status: 'active', start: new Date('2026-09-13T06:00:00Z'), end: new Date('2026-10-13T06:00:00Z') });
    await setSubscription(t2.db, later, { plan: 'pro', status: 'active', start: new Date('2026-10-01T00:00:00Z'), end: new Date('2026-11-01T00:00:00Z') });
    await setSubscription(t2.db, old, { plan: 'pro', status: 'active', start: new Date('2026-09-01T00:00:00Z'), end: new Date('2026-10-01T00:00:00Z') });
    await setSubscription(t2.db, pastDue, { plan: 'pro', status: 'past_due', start: new Date('2026-09-01T00:00:00Z'), end: new Date('2026-10-08T00:00:00Z') });
    // Polar: `ended` renewed, `pastDue` is gone
    polar.setState(ended, proState(ended, 'active', { currentPeriodStart: new Date('2026-10-13T06:00:00Z'), currentPeriodEnd: new Date('2026-11-13T06:00:00Z') }));
    const scheduled: Date[] = [];
    const run = createSyncPlanHandler({ db: t2.db, polar, products, now: () => now, scheduleNext: async (d) => { scheduled.push(d); } });
    await run({});
    // `old` too: a missed day of this job must not leave a stale active row behind
    expect(polar.stateReads.sort()).toEqual([ended, old, pastDue, trialEnded].sort());
    const rows = (await t2.db.query('select user_id, plan, status, current_period_end from subscriptions')).rows;
    const byUser = Object.fromEntries(rows.map((r) => [r.user_id, r]));
    expect(byUser[ended]).toMatchObject({ plan: 'pro', current_period_end: new Date('2026-11-13T06:00:00Z') });
    expect(byUser[pastDue]).toMatchObject({ plan: 'free' });
    expect(scheduled).toEqual([new Date('2026-10-14T12:00:00Z')]);

    polar.stateReads.length = 0;
    await run({ userId: later });
    expect(polar.stateReads).toEqual([later]);
  });
});

describe('billing interval', () => {
  test('the Pro product decides monthly or yearly; going free clears it', async () => {
    const u = await createUser(t.db, 'interval@example.com');
    polar.setState(u, proState(u, 'active', { productId: products.year }));
    expect((await deliver(subscriptionEvent("subscription.active", u))).status).toBe(200);
    expect((await subRow(u)).billing_interval).toBe('year');
    polar.setState(u, proState(u, 'active'));
    await deliver(subscriptionEvent('subscription.updated', u));
    expect((await subRow(u)).billing_interval).toBe('month');
    polar.setState(u, { customerId: `cus_${u}`, subscriptions: [] });
    await deliver(subscriptionEvent('subscription.revoked', u));
    expect((await subRow(u)).billing_interval).toBeNull();
  });
});

describe('revenue', () => {
  test('a paid order of a known user sends its amount to Umami once; a repeat delivery sends nothing', async () => {
    const u = await createUser(t.db, 'paid@example.com');
    polar.setState(u, proState(u));
    const sent: unknown[] = [];
    deps.revenue = async (e) => { sent.push(e); };
    const body = JSON.stringify({ type: 'order.paid', timestamp: new Date().toISOString(), data: { id: 'ord_1', product_id: products.year, total_amount: 12000, currency: 'usd', customer_id: 'cus_1', customer: { id: 'cus_1', external_id: u } } });
    const first = await deliver(body, { id: 'msg_paid_1' });
    expect(first.status).toBe(200);
    expect(sent).toEqual([{ revenue: 120, currency: 'USD', plan: 'pro-year' }]);
    expect((await deliver(body, { id: 'msg_paid_1' })).body).toEqual({ duplicate: true });
    expect(sent).toHaveLength(1);
  });

  test('no amount, someone else\'s order, or a non-payment event: nothing is sent', async () => {
    const u = await createUser(t.db, 'nopay@example.com');
    polar.setState(u, proState(u));
    const sent: unknown[] = [];
    deps.revenue = async (e) => { sent.push(e); };
    await deliver(JSON.stringify({ type: 'order.paid', timestamp: new Date().toISOString(), data: { id: 'ord_0', product_id: products.month, total_amount: 0, customer_id: 'cus_1', customer: { id: 'cus_1', external_id: u } } }));
    await deliver(JSON.stringify({ type: 'order.paid', timestamp: new Date().toISOString(), data: { id: 'ord_x', product_id: products.month, total_amount: 1200, customer_id: 'cus_x', customer: { id: 'cus_x', external_id: 'other-app-player-7' } } }));
    await deliver(subscriptionEvent('subscription.active', u));
    expect(sent).toEqual([]);
  });
});
