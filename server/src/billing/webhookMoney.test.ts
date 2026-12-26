// Money from Polar's webhooks: a delivery still running is not processed twice, partial and early refunds of
// top-ups, credit by what was paid, and Umami revenue that is ours, net of tax and of refunds.
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { createTestDb, type TestDb } from '../db/testing';
import { FakePolarApi } from './polar';
import type { RevenueEvent } from './revenue';
import { signWebhook } from './signing';
import { createUser, setSubscription } from './testing';
import { creditFor, topUpLeft } from './topups';
import { handlePolarWebhook, type WebhookDeps } from './webhook';

const SECRET = 'whsec_' + Buffer.from('test-webhook-secret-0123456789').toString('base64');
const products = { month: 'prod_month', year: 'prod_year', topup5: 'prod_topup5', topup10: 'prod_topup10' };
let t: TestDb;
let deps: WebhookDeps;
let revenue: RevenueEvent[];
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t?.drop(); });
beforeEach(async () => {
  await t.db.query('truncate users, webhook_events, revenue_refunds cascade');
  revenue = [];
  deps = { db: t.db, polar: new FakePolarApi(), webhookSecret: SECRET, products, revenue: async (e) => { revenue.push(e); } };
});

const now = new Date();
async function paidPro(email: string) {
  const u = await createUser(t.db, email);
  await setSubscription(t.db, u, { plan: 'pro', status: 'active', start: new Date(now.getTime() - 864e5), end: new Date(now.getTime() + 29 * 864e5) });
  return u;
}
const order = (type: string, userId: string, id: string, productId: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ type, timestamp: new Date().toISOString(), data: { id, product_id: productId, customer_id: 'cus_t', customer: { id: 'cus_t', external_id: userId }, currency: 'usd', ...extra } });
const deliver = async (body: string, id?: string) => handlePolarWebhook(deps, body, signWebhook(SECRET, body, id ? { id } : {}));

test('a retry of a delivery that is still running waits (non-2xx, so Polar retries); a stale one is taken over', async () => {
  const u = await paidPro('maker+p066@example.com');
  const body = order('order.paid', u, 'ord_y', products.year, { total_amount: 12000, net_amount: 12000, tax_amount: 0 });
  await t.db.query(`insert into webhook_events (id, type, started_at) values ('msg_running', 'order.paid', now())`);
  const r = await deliver(body, 'msg_running');
  expect(r.status).toBe(409);
  expect(revenue).toEqual([]);
  // the first attempt died long ago: this retry runs it
  await t.db.query(`update webhook_events set started_at = now() - interval '10 minutes' where id = 'msg_running'`);
  expect((await deliver(body, 'msg_running')).status).toBe(200);
  expect(revenue).toHaveLength(1);
  // processed: a later retry is a duplicate
  expect((await deliver(body, 'msg_running')).body).toEqual({ duplicate: true });
  expect(revenue).toHaveLength(1);
});

test('a partial refund lowers the pack by the refunded share; only a full refund voids it', async () => {
  const u = await paidPro('maker+p064@example.com');
  await deliver(order('order.paid', u, 'ord_p', products.topup10, { total_amount: 1000, net_amount: 1000, tax_amount: 0 }));
  expect(await topUpLeft(t.db, u)).toBeCloseTo(creditFor('10'));
  await deliver(order('order.refunded', u, 'ord_p', products.topup10, { status: 'partially_refunded', total_amount: 1000, net_amount: 1000, refunded_amount: 200 }));
  expect(await topUpLeft(t.db, u)).toBeCloseTo(creditFor('10') * 0.8);
  // the same refund delivered again (the running total) does not take more
  await deliver(order('order.refunded', u, 'ord_p', products.topup10, { status: 'partially_refunded', total_amount: 1000, net_amount: 1000, refunded_amount: 200 }));
  expect(await topUpLeft(t.db, u)).toBeCloseTo(creditFor('10') * 0.8);
  await deliver(order('order.refunded', u, 'ord_p', products.topup10, { status: 'refunded', total_amount: 1000, net_amount: 1000, refunded_amount: 1000 }));
  expect(await topUpLeft(t.db, u)).toBe(0);
});

test('a refund that arrives before its order.paid is kept, and the late order.paid adds nothing', async () => {
  const u = await paidPro('maker+p099@example.com');
  await deliver(order('order.refunded', u, 'ord_e', products.topup10, { status: 'refunded', total_amount: 1000, refunded_amount: 1000 }));
  await deliver(order('order.paid', u, 'ord_e', products.topup10, { total_amount: 1000, net_amount: 1000, tax_amount: 0 }));
  expect(await topUpLeft(t.db, u)).toBe(0);
});

test('a top-up paid with a discount adds credit for what was paid, not the full pack', async () => {
  const u = await paidPro('maker+p141@example.com');
  await deliver(order('order.paid', u, 'ord_d', products.topup10, { subtotal_amount: 1000, discount_amount: 500, net_amount: 500, tax_amount: 0, total_amount: 500 }));
  expect(await topUpLeft(t.db, u)).toBeCloseTo(creditFor('10') / 2);
  await deliver(order('order.paid', u, 'ord_free', products.topup5, { subtotal_amount: 500, discount_amount: 500, net_amount: 0, tax_amount: 0, total_amount: 0 }));
  expect(await topUpLeft(t.db, u)).toBeCloseTo(creditFor('10') / 2);
});

test('an order for another product in the shared Polar org is not sent to Umami', async () => {
  const u = await paidPro('maker+p142@example.com');
  await deliver(order('order.paid', u, 'ord_other', 'prod_someone_else', { total_amount: 4900, net_amount: 4900, tax_amount: 0 }));
  expect(revenue).toEqual([]);
  await deliver(order('order.paid', u, 'ord_m', products.month, { total_amount: 1200, net_amount: 1200, tax_amount: 0 }));
  expect(revenue.map((e) => e.plan)).toEqual(['pro-month']);
});

test('revenue is net of VAT, and a refund sends the refunded net amount back once', async () => {
  const u = await paidPro('maker+p161@example.com');
  // $12.00 with $1.57 Saudi VAT inside it
  await deliver(order('order.paid', u, 'ord_v', products.month, { total_amount: 1200, net_amount: 1043, tax_amount: 157 }));
  expect(revenue).toEqual([{ revenue: 10.43, currency: 'USD', plan: 'pro-month' }]);
  const refunded = order('order.refunded', u, 'ord_v', products.month, { status: 'refunded', total_amount: 1200, net_amount: 1043, tax_amount: 157, refunded_amount: 1200, refunded_tax_amount: 157 });
  await deliver(refunded);
  await deliver(refunded);   // a second delivery of the same refund (another webhook id)
  expect(revenue).toEqual([{ revenue: 10.43, currency: 'USD', plan: 'pro-month' }, { revenue: -10.43, currency: 'USD', plan: 'pro-month' }]);
});
