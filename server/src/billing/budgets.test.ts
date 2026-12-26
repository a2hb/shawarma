// The operator's daily budgets: the seeds, extra amounts for a day or several, the global backstop rising with
// them, and the rule that matters most: paying Pro is never stopped by any of these budgets.
import { afterEach, beforeEach, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { createTestDb, type TestDb } from '../db/testing';
import { activeBoosts, addBoost, budgetsToday, BudgetError, cancelBoost, limitsToday, setDailyBudget } from './budgets';
import { SpendReservations, spendRefusal, spentTodayUtc, visitorRefusal, type SpendLimits } from './spend';
import { addUsage, createUser, setSubscription } from './testing';

let t: TestDb;
beforeEach(async () => { t = await createTestDb(); });
afterEach(async () => { await t?.drop(); });

const ENV: SpendLimits = { globalCapUsd: 50, trialCapUsd: 20, tasteCapUsd: 10 };
const now = new Date('2026-10-23T12:00:00Z');

test('the seeds: visitors $1, free replies $3, trials $2, everyone not paying $5 (not the environment\'s old caps)', async () => {
  const b = await budgetsToday(t.db, ENV, now);
  expect(Object.fromEntries(Object.values(b).map((x) => [x.pool, x.todayUsd]))).toEqual({ visitor: 1, free: 3, trial: 2, global: 5 });
  expect(await limitsToday(t.db, ENV, now)).toEqual({ globalCapUsd: 5, trialCapUsd: 2, tasteCapUsd: 3, visitorCapUsd: 1 });
});

test('the free pool moves from $1 to $3 only where nobody set it by hand (migration 096)', async () => {
  const sql = readFileSync(new URL('../../migrations/096_free_pool_three.sql', import.meta.url), 'utf8');
  await setDailyBudget(t.db, 'free', 1, 'sam@example.com');
  await t.db.query(sql);
  expect((await budgetsToday(t.db, ENV, now)).free.dailyUsd).toBe(1);
  await t.db.query("update daily_budgets set updated_by = 'seed' where pool = 'free'");
  await t.db.query(sql);
  expect((await budgetsToday(t.db, ENV, now)).free.dailyUsd).toBe(3);
  expect((await budgetsToday(t.db, ENV, now)).global.dailyUsd).toBe(5);
});

test('a daily amount is changed; bad amounts are refused', async () => {
  expect(await setDailyBudget(t.db, 'visitor', '3.456', 'sam@example.com')).toBe(3.46);
  expect((await budgetsToday(t.db, ENV, now)).visitor.dailyUsd).toBe(3.46);
  for (const [pool, usd] of [['visitor', -1], ['visitor', 501], ['visitor', 'x'], ['paid', 5]] as const) {
    await expect(setDailyBudget(t.db, pool, usd, 'sam@example.com')).rejects.toBeInstanceOf(BudgetError);
  }
});

test('extra money for some days adds to its pool and to the backstop, only on those days, until cancelled', async () => {
  const boost = await addBoost(t.db, { pool: 'visitor', extraUsd: 10, days: 3, note: 'TikTok promo' }, 'sam@example.com', now);
  expect(boost).toMatchObject({ pool: 'visitor', extraUsd: 10, startsOn: '2026-10-23', endsOn: '2026-10-25', note: 'TikTok promo' });
  await addBoost(t.db, { pool: 'free', extraUsd: 2, days: 1 }, 'sam@example.com', now);
  const today = await budgetsToday(t.db, ENV, now);
  expect(today.visitor).toMatchObject({ dailyUsd: 1, boostUsd: 10, todayUsd: 11 });
  expect(today.free.todayUsd).toBe(5);
  expect(today.global).toMatchObject({ dailyUsd: 5, boostUsd: 12, todayUsd: 17 });
  // the free boost was one day; the visitor one runs to the 25th
  const later = await budgetsToday(t.db, ENV, new Date('2026-10-25T23:00:00Z'));
  expect([later.visitor.todayUsd, later.free.todayUsd, later.global.todayUsd]).toEqual([11, 3, 15]);
  expect((await budgetsToday(t.db, ENV, new Date('2026-10-26T00:00:00Z'))).visitor.todayUsd).toBe(1);
  expect((await activeBoosts(t.db, now)).map((b) => b.pool)).toEqual(['visitor', 'free']);
  await cancelBoost(t.db, boost.id);
  expect((await budgetsToday(t.db, ENV, now)).visitor.todayUsd).toBe(1);
  await expect(cancelBoost(t.db, boost.id)).rejects.toBeInstanceOf(BudgetError);
  await expect(addBoost(t.db, { pool: 'visitor', extraUsd: 5, days: 61 }, 'a', now)).rejects.toBeInstanceOf(BudgetError);
  await expect(addBoost(t.db, { pool: 'visitor', extraUsd: 0.1, days: 1 }, 'a', now)).rejects.toBeInstanceOf(BudgetError);
});

test('paying Pro is never stopped by the daily budgets, even all at $0 and all spent', async () => {
  for (const p of ['visitor', 'free', 'trial', 'global']) await setDailyBudget(t.db, p, 0, 'sam@example.com');
  const payer = await createUser(t.db, 'payer@example.com');
  await setSubscription(t.db, payer, { plan: 'pro', status: 'active', start: new Date('2026-10-20T00:00:00Z'), end: new Date('2026-11-20T00:00:00Z') });
  const freeUser = await createUser(t.db, 'free@example.com');
  await addUsage(t.db, freeUser, 3, new Date('2026-10-23T01:00:00Z'), { freeTaste: true });
  const r = await spendRefusal(t.db, ENV, payer, now, { estimateUsd: 0.05 });
  expect(r).toMatchObject({ refusal: null, audience: 'paid' });
  // and their own allowance is what bounds them
  await addUsage(t.db, payer, 6, new Date('2026-10-23T02:00:00Z'), { audience: 'paid' });
  expect((await spendRefusal(t.db, ENV, payer, now)).refusal?.body.code).toBe('allowance');
  // the same zero budgets do stop someone on Free
  expect((await spendRefusal(t.db, ENV, freeUser, now)).refusal?.body.code).toBe('global_cap');
});

test('paying Pro\'s spend does not use up the budget everyone else shares', async () => {
  const payer = await createUser(t.db, 'payer@example.com');
  await addUsage(t.db, payer, 40, new Date('2026-10-23T01:00:00Z'), { audience: 'paid' });
  const freeUser = await createUser(t.db, 'free@example.com');
  expect((await spentTodayUtc(t.db, now)).all).toBe(0);
  expect((await spendRefusal(t.db, ENV, freeUser, now)).refusal).toBeNull();
});

test('visitors: their own budget and the backstop, with what is in flight counted', async () => {
  const res = new SpendReservations();
  expect(await visitorRefusal(t.db, ENV, 'visitor:a', now, { estimateUsd: 0.05, reservations: res })).toBeNull();
  await t.db.query(`insert into usage_events (visitor_id, model, input_tokens, output_tokens, cost_usd, created_at, audience)
                    values ('v1', 'claude-haiku-5-5', 100, 100, 0.97, $1, 'visitor')`, [new Date('2026-10-23T03:00:00Z')]);
  res.set('visitor:b', 0.02, 'visitor');
  expect(await visitorRefusal(t.db, ENV, 'visitor:a', now, { estimateUsd: 0.02, reservations: res })).toBe('visitor');
  await addBoost(t.db, { pool: 'visitor', extraUsd: 1, days: 1 }, 'sam@example.com', now);
  expect(await visitorRefusal(t.db, ENV, 'visitor:a', now, { estimateUsd: 0.02, reservations: res })).toBeNull();
  // the backstop over everyone not paying stops visitors too
  await setDailyBudget(t.db, 'global', 0, 'sam@example.com');
  await cancelBoost(t.db, (await activeBoosts(t.db, now))[0].id);
  expect(await visitorRefusal(t.db, ENV, 'visitor:a', now, { estimateUsd: 0.02, reservations: res })).toBe('global');
});
