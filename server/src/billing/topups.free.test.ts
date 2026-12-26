// Top-ups on every plan: Free uses its free changes first, then the bought ones; a bought change is the person's own
// money, so no shared daily cap holds it and none counts it; free changes never touch the credit.
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { createTestDb, type TestDb } from '../db/testing';
import { checkAllowance, countTasteReply } from './allowance';
import { spendRefusal, spentTodayUtc, type SpendLimits } from './spend';
import { addUsage, createUser, setSubscription } from './testing';
import { chargeTopUps, recordTopUp, topUpLeft } from './topups';
import { FREE_TASTE } from './plans';

const ENV: SpendLimits = { globalCapUsd: 5, trialCapUsd: 2, tasteCapUsd: 3, visitorCapUsd: 1, compCapUsd: 2 };
const now = new Date('2026-12-23T12:00:00Z');
const today = new Date('2026-12-23T01:00:00Z');
let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t?.drop(); });
beforeEach(async () => {
  await t.db.query('truncate users, usage_events cascade');
  await t.db.query('delete from daily_budgets');
});
const useFreeChanges = async (u: string) => { for (let i = 0; i < FREE_TASTE.replies; i++) await countTasteReply(t.db, u, now); };

test('Free: the free changes come first, then the top-up; without one, Free waits for Monday', async () => {
  const u = await createUser(t.db, 'topfree-a@example.com');
  await recordTopUp(t.db, u, 'ord_f1', '10', now);
  let r = await spendRefusal(t.db, ENV, u, now, { estimateUsd: 0.1 });
  expect(r).toMatchObject({ refusal: null, pool: 'taste', audience: 'free' });
  await useFreeChanges(u);
  expect(await checkAllowance(t.db, u, now)).toMatchObject({ plan: 'free', ok: true, bought: true, taste: false });
  r = await spendRefusal(t.db, ENV, u, now, { estimateUsd: 0.1 });
  expect(r).toEqual({ refusal: null, pool: null, audience: 'paid', bought: true });
  const without = await createUser(t.db, 'topfree-b@example.com');
  await useFreeChanges(without);
  expect((await spendRefusal(t.db, ENV, without, now)).refusal?.body.code).toBe('pro_required');
});

test('Free: a bought change costs its own price; what the free changes cost this month is never taken from the credit', async () => {
  const u = await createUser(t.db, 'topfree-c@example.com');
  await addUsage(t.db, u, 0.6, today, { freeTaste: true });
  await useFreeChanges(u);
  await recordTopUp(t.db, u, 'ord_f2', '10', now);
  await addUsage(t.db, u, 0.12, now, { audience: 'paid' });
  await chargeTopUps(t.db, u, 0.12, now, { bought: true });
  expect(await topUpLeft(t.db, u)).toBeCloseTo(4.88);
  // a round that was not a bought one (a free one) takes nothing
  await chargeTopUps(t.db, u, 0.12, now);
  expect(await topUpLeft(t.db, u)).toBeCloseTo(4.88);
});

test('used up: the top-up ends at zero, and Free waits again', async () => {
  const u = await createUser(t.db, 'topfree-d@example.com');
  await useFreeChanges(u);
  await recordTopUp(t.db, u, 'ord_f3', '10', now);
  await chargeTopUps(t.db, u, 4.95, now, { bought: true });
  await chargeTopUps(t.db, u, 0.2, now, { bought: true });
  expect(await topUpLeft(t.db, u)).toBe(0);
  expect((await spendRefusal(t.db, ENV, u, now)).refusal?.body.code).toBe('pro_required');
});

test('a full shared cap does not stop a person who bought a top-up, and what they spend fills none', async () => {
  const other = await createUser(t.db, 'topfree-e@example.com');
  await addUsage(t.db, other, 5.2, today, { audience: 'trial' });
  const u = await createUser(t.db, 'topfree-f@example.com');
  expect((await spendRefusal(t.db, ENV, u, now)).refusal?.body.code).toBe('global_cap');
  await recordTopUp(t.db, u, 'ord_f4', '20', now);
  // the free changes of the week are left, and the pool they come from is full: the credit goes on
  expect(await spendRefusal(t.db, ENV, u, now, { estimateUsd: 0.1 })).toMatchObject({ refusal: null, pool: null, audience: 'paid', bought: true });
  const before = (await spentTodayUtc(t.db, now)).all;
  await addUsage(t.db, u, 0.3, now, { audience: 'paid' });
  expect((await spentTodayUtc(t.db, now)).all).toBeCloseTo(before);
});

test('the trial: its own allowance first, then the top-up', async () => {
  const u = await createUser(t.db, 'topfree-g@example.com');
  await setSubscription(t.db, u, { plan: 'pro', status: 'trialing', start: new Date('2026-12-20T00:00:00Z'), end: new Date('2026-12-27T00:00:00Z'), trialEnd: new Date('2026-12-27T00:00:00Z') });
  await recordTopUp(t.db, u, 'ord_f5', '10', now);
  expect((await spendRefusal(t.db, ENV, u, now)).pool).toBe('trial');
  await addUsage(t.db, u, 1.9, new Date('2026-12-22T00:00:00Z'), { audience: 'trial' });
  // the round that goes past the trial's $2: only what is past it is charged
  await addUsage(t.db, u, 0.3, now, { audience: 'trial' });
  await chargeTopUps(t.db, u, 0.3, now);
  expect(await topUpLeft(t.db, u)).toBeCloseTo(4.8);
  expect(await spendRefusal(t.db, ENV, u, now)).toMatchObject({ refusal: null, audience: 'paid', bought: true });
  await addUsage(t.db, u, 0.1, now, { audience: 'paid' });
  await chargeTopUps(t.db, u, 0.1, now, { bought: true });
  expect(await topUpLeft(t.db, u)).toBeCloseTo(4.7);
});

test('a subscriber who cancelled keeps the credit they bought, on Free too; paying Pro is as before', async () => {
  const u = await createUser(t.db, 'topfree-h@example.com');
  await setSubscription(t.db, u, { plan: 'pro', status: 'active', start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z'), cancelAtPeriodEnd: true });
  await recordTopUp(t.db, u, 'ord_f6', '10', new Date('2026-11-20T00:00:00Z'));
  await useFreeChanges(u);
  expect(await checkAllowance(t.db, u, now)).toMatchObject({ plan: 'free', ok: true, topUpLeftUsd: 5, bought: true });
  const pro = await createUser(t.db, 'topfree-i@example.com');
  await setSubscription(t.db, pro, { plan: 'pro', status: 'active', start: new Date('2026-12-10T00:00:00Z'), end: new Date('2027-01-10T00:00:00Z') });
  await recordTopUp(t.db, pro, 'ord_f7', '10', now);
  await addUsage(t.db, pro, 7, now, { audience: 'paid' });
  expect(await spendRefusal(t.db, ENV, pro, now)).toMatchObject({ refusal: null, pool: null, audience: 'paid' });
  expect((await checkAllowance(t.db, pro, now)).bought).toBe(false);
});
