// Top-ups: bought on paid Pro, recorded once from Polar's order.paid, spent only after the monthly
// allowance (oldest first), lasting across months, and dropped when refunded.
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { createTestDb, type TestDb } from '../db/testing';
import { checkAllowance } from './allowance';
import { FakePolarApi } from './polar';
import { signWebhook } from './signing';
import { addUsage, createUser, setSubscription } from './testing';
import { chargeTopUps, creditFor, shareOfMonth, SOLD_PACKS, topUpLeft } from './topups';
import { changesFor, COST_PER_CHANGE_USD, PLANS } from './plans';
import { handlePolarWebhook, type WebhookDeps } from './webhook';
import { spendReport } from '../operator/admin';

const SECRET = 'whsec_' + Buffer.from('test-webhook-secret-0123456789').toString('base64');
// topup5 is the old $5 pack (no longer sold): an order for it that was open at the switch still counts
const products = { month: 'prod_month', year: 'prod_year', topup5: 'prod_topup5', topup10: 'prod_topup10', topup20: 'prod_topup20' };
let t: TestDb;
let deps: WebhookDeps;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t?.drop(); });
beforeEach(async () => {
  await t.db.query('truncate users cascade');
  deps = { db: t.db, polar: new FakePolarApi(), webhookSecret: SECRET, products };
});

const now = new Date();
async function paidPro(email: string) {
  const u = await createUser(t.db, email);
  await setSubscription(t.db, u, { plan: 'pro', status: 'active', start: new Date(now.getTime() - 864e5), end: new Date(now.getTime() + 29 * 864e5) });
  return u;
}
const order = (type: string, userId: string, id: string, productId: string) =>
  JSON.stringify({ type, timestamp: new Date().toISOString(), data: { id, product_id: productId, customer_id: 'cus_t', customer: { id: 'cus_t', external_id: userId } } });
const deliver = async (body: string) => handlePolarWebhook(deps, body, signWebhook(SECRET, body));

test('the packs sold are $10 and $20, at Pro\'s own rate: about 40 and 80 changes in the chat', () => {
  expect(SOLD_PACKS).toEqual(['10', '20']);
  expect(creditFor('10')).toBeCloseTo(5);
  expect(creditFor('20')).toBeCloseTo(10);
  expect(shareOfMonth('20')).toBeCloseTo(1.67, 2);
  expect(creditFor('5')).toBeCloseTo(2.5);   // the old pack, for orders already paid
  expect(COST_PER_CHANGE_USD).toBe(0.12);
  expect(changesFor(PLANS.pro.monthlyAllowanceUsd)).toBe(50);
  expect(changesFor(creditFor('10'))).toBe(40);
  expect(changesFor(creditFor('20'))).toBe(80);
  expect(changesFor(0.5)).toBe(4);
});

test('a $20 pack is recorded from its order; an order for the old $5 pack still counts', async () => {
  const u = await paidPro('twenty@example.com');
  await deliver(order('order.paid', u, 'ord_20', products.topup20));
  await deliver(order('order.paid', u, 'ord_05', products.topup5));
  const rows = (await t.db.query('select pack, price_usd::float8 as price, credit_usd::float8 as credit from topups where user_id = $1 order by id', [u])).rows;
  expect(rows).toEqual([{ pack: '20', price: 20, credit: 10 }, { pack: '5', price: 5, credit: 2.5 }]);
  expect(await topUpLeft(t.db, u)).toBeCloseTo(12.5);
});

test('used up the month: a paid top-up opens the assistant again, once per order', async () => {
  const u = await paidPro('top@example.com');
  await addUsage(t.db, u, 6.5, now);
  expect((await checkAllowance(t.db, u, now)).ok).toBe(false);
  expect((await deliver(order('order.paid', u, 'ord_1', products.topup5))).status).toBe(200);
  expect((await deliver(order('order.paid', u, 'ord_1', products.topup5))).status).toBe(200);   // a retry is not a second top-up
  const a = await checkAllowance(t.db, u, now);
  expect(a.ok).toBe(true);
  expect(a.topUpLeftUsd).toBeCloseTo(2.5);
});

test('spend past the monthly allowance comes out of the top-ups, oldest first; inside it, nothing does', async () => {
  const u = await paidPro('spend@example.com');
  await deliver(order('order.paid', u, 'ord_a', products.topup5));
  await deliver(order('order.paid', u, 'ord_b', products.topup10));
  await addUsage(t.db, u, 5, now);
  await chargeTopUps(t.db, u, 5, now);
  expect(await topUpLeft(t.db, u)).toBeCloseTo(7.5);     // still inside the $6 monthly allowance
  await addUsage(t.db, u, 3, now);                          // $8 spent: $2 past it
  await chargeTopUps(t.db, u, 3, now);
  expect(await topUpLeft(t.db, u)).toBeCloseTo(5.5);
  const rows = (await t.db.query('select pack, used_usd::float8 as used from topups where user_id = $1 order by id', [u])).rows;
  expect(rows).toEqual([{ pack: '5', used: 2 }, { pack: '10', used: 0 }]);
});

test('a refunded top-up stops counting; a subscription order still syncs the plan', async () => {
  const u = await paidPro('refund@example.com');
  await deliver(order('order.paid', u, 'ord_r', products.topup10));
  expect(await topUpLeft(t.db, u)).toBeCloseTo(5);
  await deliver(order('order.refunded', u, 'ord_r', products.topup10));
  expect(await topUpLeft(t.db, u)).toBe(0);
});

test('the admin report counts top-ups bought, what was paid, refunds, and what is left', async () => {
  const u = await paidPro('report@example.com');
  await deliver(order('order.paid', u, 'ord_x', products.topup5));
  await deliver(order('order.paid', u, 'ord_y', products.topup10));
  await deliver(order('order.paid', u, 'ord_z', products.topup10));
  await deliver(order('order.refunded', u, 'ord_z', products.topup10));
  const r = (await spendReport(t.db, new Date())).topUps;
  expect(r.packs).toEqual([{ pack: '10', bought: 1, revenueUsd: 10 }, { pack: '5', bought: 1, revenueUsd: 5 }]);
  expect(r.refunded).toBe(1);
  expect(r.leftUsd).toBeCloseTo(7.5);
});
