// The past-due grace period, stale 'active' rows and the daily sync, the allowance window across a plan switch and
// the plan sync's Polar calls outside the transaction.
import { expect, test } from 'vitest';
import { useKit } from '../testkit';
import { checkAllowance, effectivePlan, readSubscription } from './allowance';
import { PAST_DUE_GRACE_MS, PLANS, TRIAL } from './plans';
import { FakePolarApi, type PolarApi, type PolarCustomerState, type PolarSubscription } from './polar';
import { createSyncPlanHandler, planTransitions, syncUserPlan } from './sync';
import { addUsage, createUser, setSubscription } from './testing';

const kit = useKit();
const products = { month: 'prod_month', year: 'prod_year' };
const DAY = 864e5;
const d = (s: string) => new Date(s);
const sub = (o: Partial<PolarSubscription> = {}): PolarSubscription => ({
  id: 'sub_1', productId: products.month, status: 'active', currentPeriodStart: d('2026-10-01T00:00:00Z'),
  currentPeriodEnd: d('2026-11-01T00:00:00Z'), cancelAtPeriodEnd: false, ...o,
});
const state = (s: PolarSubscription): PolarCustomerState => ({ customerId: 'cus_1', subscriptions: [s] });

test('a failed renewal keeps Pro for 7 days from when it failed, not from the end of the new period', async () => {
  const db = kit().db;
  const uid = await createUser(db, 'maker+p100@example.com');
  const polar = new FakePolarApi();
  // renewal failed: Polar already moved the period on a month
  polar.setState(uid, state(sub({ status: 'past_due', currentPeriodStart: d('2026-11-01T00:00:00Z'), currentPeriodEnd: d('2026-12-01T00:00:00Z') })));
  const before = Date.now();
  await syncUserPlan(db, polar, uid, products);
  const row = await readSubscription(db, uid);
  const since = row!.past_due_since!.getTime();
  expect(since).toBeGreaterThanOrEqual(before - 1000);
  expect(effectivePlan(row, new Date(since + 6 * DAY))).toBe('pro');
  expect(effectivePlan(row, new Date(since + PAST_DUE_GRACE_MS + 1000))).toBe('free');
  // a second sync while still past due keeps the first moment
  await db.query(`update subscriptions set past_due_since = past_due_since - interval '2 days' where user_id = $1`, [uid]);
  const earlier = (await readSubscription(db, uid))!.past_due_since!.getTime();
  await syncUserPlan(db, polar, uid, products);
  expect((await readSubscription(db, uid))!.past_due_since!.getTime()).toBe(earlier);
  // the payment email gives the same date: 7 days from now, not from Dec 1
  const now = d('2026-11-01T03:00:00Z');
  const t = planTransitions({ plan: 'pro', status: 'active', polar_subscription_id: 'sub_1', cancel_at_period_end: false },
    sub({ status: 'past_due', currentPeriodStart: d('2026-11-01T00:00:00Z'), currentPeriodEnd: d('2026-12-01T00:00:00Z') }), products, now);
  expect(t).toEqual([{ email: 'payment_failed', key: 'sub_1/2026-12-01T00:00:00.000Z', data: { graceUntil: new Date(now.getTime() + PAST_DUE_GRACE_MS).toISOString() } }]);
  // paid after all: the moment is cleared
  polar.setState(uid, state(sub({ currentPeriodStart: d('2026-11-01T00:00:00Z'), currentPeriodEnd: d('2026-12-01T00:00:00Z') })));
  await syncUserPlan(db, polar, uid, products);
  expect((await readSubscription(db, uid))!.past_due_since).toBeNull();
});

test('past due (a failed charge at the end of the trial) gives the trial-sized allowance, not a fresh full month', async () => {
  const db = kit().db;
  const uid = await createUser(db, 'maker+p061@example.com');
  const now = new Date();
  const failedAt = new Date(now.getTime() - DAY);
  await setSubscription(db, uid, { plan: 'pro', status: 'past_due', start: failedAt, end: new Date(failedAt.getTime() + 30 * DAY) });
  await db.query('update subscriptions set past_due_since = $2 where user_id = $1', [uid, failedAt]);
  await addUsage(db, uid, 0.9, new Date(now.getTime() - 3 * DAY));   // the trial's spend, before the failure
  await addUsage(db, uid, 0.5, new Date(now.getTime() - 3600_000));
  let a = await checkAllowance(db, uid, now);
  expect(a.plan).toBe('pro');
  expect(a.allowanceUsd).toBe(TRIAL.allowanceUsd);
  expect(a.allowanceUsd).toBeLessThan(PLANS.pro.monthlyAllowanceUsd);
  expect(a.spentUsd).toBeCloseTo(0.5);
  expect(a.paying).toBe(false);
  expect(a.resetsAt.getTime()).toBe(failedAt.getTime() + PAST_DUE_GRACE_MS);
  // past the trial-sized allowance (TRIAL.allowanceUsd) since the failure
  await addUsage(db, uid, TRIAL.allowanceUsd, new Date(now.getTime() - 60_000));
  a = await checkAllowance(db, uid, now);
  expect(a.ok).toBe(false);
  expect(a.code).toBe('allowance');
});

test("an 'active' row long past its period end stops granting Pro on its own; the daily sync re-reads every such row", async () => {
  const db = kit().db;
  const now = d('2026-10-20T12:00:00Z');
  const stale = await createUser(db, 'maker+p062@example.com');
  await setSubscription(db, stale, { plan: 'pro', status: 'active', start: d('2026-09-01T00:00:00Z'), end: d('2026-10-01T00:00:00Z') });
  const row = await readSubscription(db, stale);
  // a day past the end (a renewal webhook a little late): still Pro
  expect(effectivePlan(row, d('2026-10-02T00:00:00Z'))).toBe('pro');
  // weeks past it: not Pro until a sync says so
  expect(effectivePlan(row, now)).toBe('free');
  // a missed day of the daily job: the row is still picked up
  const polar = new FakePolarApi();
  const run = createSyncPlanHandler({ db, polar, products, now: () => now });
  await run({});
  expect(polar.stateReads).toEqual([stale]);
});

test('switching monthly <-> yearly does not open a fresh allowance (the window stays on the first paid period)', async () => {
  const db = kit().db;
  const uid = await createUser(db, 'maker+p160@example.com');
  const polar = new FakePolarApi();
  const start = new Date(Date.now() - 10 * DAY);
  polar.setState(uid, state(sub({ currentPeriodStart: start, currentPeriodEnd: new Date(start.getTime() + 30 * DAY) })));
  await syncUserPlan(db, polar, uid, products);
  await addUsage(db, uid, 5.9, new Date(Date.now() - DAY));
  expect((await checkAllowance(db, uid)).spentUsd).toBeCloseTo(5.9);
  // switch to yearly: Polar starts a new period now, same subscription
  const switched = new Date(Date.now() - 1000);
  polar.setState(uid, state(sub({ productId: products.year, currentPeriodStart: switched, currentPeriodEnd: new Date(switched.getTime() + 365 * DAY) })));
  await syncUserPlan(db, polar, uid, products);
  const a = await checkAllowance(db, uid);
  expect(a.spentUsd).toBeCloseTo(5.9);
  expect(a.periodStart.getTime()).toBe(start.getTime());
});

test('Polar is called with no transaction open, and an older read never overwrites a newer one', async () => {
  const db = kit().db;
  const uid = await createUser(db, 'maker+p138@example.com');
  const inTx: number[] = [];
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  let calls = 0;
  const fake = new FakePolarApi();
  const polar: PolarApi = {
    createCheckout: (i) => fake.createCheckout(i),
    createPortalSession: (i) => fake.createPortalSession(i),
    deleteCustomerByExternalId: (i) => fake.deleteCustomerByExternalId(i),
    getProductPricing: (i) => fake.getProductPricing(i),
    async getCustomerStateByExternalId() {
      const r = await db.query<{ n: number }>(
        `select count(*)::int as n from pg_stat_activity where datname = current_database() and state like 'idle in transaction%'`);
      inTx.push(r.rows[0].n);
      calls++;
      // the first read is slow and sees the old state (active); the second sees the cancel
      if (calls === 1) { await gate; return state(sub()); }
      return state(sub({ cancelAtPeriodEnd: true }));
    },
  };
  const first = syncUserPlan(db, polar, uid, products);
  while (calls < 1) await new Promise((r) => setTimeout(r, 5));
  // (the old code held the lock through the slow read: the second sync waited for it)
  setTimeout(() => release(), 300);
  await syncUserPlan(db, polar, uid, products);
  release();
  await first;
  expect(inTx).toEqual([0, 0]);
  const r = await db.query('select cancel_at_period_end from subscriptions where user_id = $1', [uid]);
  expect(r.rows[0].cancel_at_period_end).toBe(true);
});
