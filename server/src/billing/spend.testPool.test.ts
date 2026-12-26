// A named test's own daily AI pool. The plain free-Pro pool is $2 a day for everyone on a grant together
// (spend.comp.test.ts): a test of 10 to 20 people would use it in an hour. So each test has its own pool ($10 a day
// when the environment names none), apart from the plain grants' pool and from every other test, and still under the
// day's backstop for everyone not paying. Free accounts are never stopped by a test's spend.
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest';
import { createTestDb, type TestDb } from '../db/testing';
import { addToTest, createTest, listTests, removeFromTest, testReport, testsBudget } from '../operator/namedTests';
import { setBudgetAlertSender } from './budgetAlerts';
import { resolveCompDailyCap, resolveTestDailyCap, TEST_DAILY_CAP_USD } from './plans';
import { activeTestOf, spendRefusal, SpendReservations, spentTodayUtc, testSpendTodayUtc, type SpendLimits } from './spend';
import { addUsage, createUser } from './testing';

const ADMIN = 'maker@example.com';
const ENV: SpendLimits = { globalCapUsd: 30, trialCapUsd: 2, tasteCapUsd: 1, visitorCapUsd: 1, compCapUsd: 2, testCapUsd: 10 };
const START = new Date('2026-11-16T09:00:00Z');
const now = new Date('2026-11-18T12:00:00Z');
const today = (h: number) => new Date(`2026-11-18T${String(h).padStart(2, '0')}:00:00Z`);
let t: TestDb;
let alerts: string[];
let n = 0;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t?.drop(); });
beforeEach(async () => {
  await t.db.query('truncate users, usage_events, tests cascade');
  // the operator's budget for everyone not paying (Admin, Money; the seed is $5): roomy here, so each test's own pool is what is measured
  await t.db.query(`update daily_budgets set daily_usd = 30 where pool = 'global'`);
  alerts = [];
  setBudgetAlertSender(async (m) => { alerts.push(m); });
});
afterEach(() => setBudgetAlertSender(null));

const user = () => createUser(t.db, `maker+pool${++n}@example.com`);
async function plainGrant() {
  const u = await user();
  await t.db.query(`insert into plan_overrides (user_id, until, created_by) values ($1, $2, $3)`, [u, new Date('2026-12-30T00:00:00Z'), ADMIN]);
  return u;
}
async function aTest(name: string, members: number) {
  const made = await createTest(t.db, ADMIN, { name, days: 14 }, START);
  const ids: string[] = [];
  for (let i = 0; i < members; i += 1) ids.push(await user());
  expect((await addToTest(t.db, ADMIN, made.id, ids, START)).map((r) => r.result)).toEqual(ids.map(() => 'added'));
  return { id: made.id, endsAt: made.endsAt, ids };
}
const refused = async (userId: string, at = now, o: Parameters<typeof spendRefusal>[4] = {}) => (await spendRefusal(t.db, ENV, userId, at, o)).refusal;

test('the default is $10 a day per test, a constant; TEST_DAILY_CAP_USD in the environment replaces it', () => {
  expect(TEST_DAILY_CAP_USD).toBe(10);
  expect(resolveTestDailyCap(undefined)).toBe(10);
  expect(resolveTestDailyCap('')).toBe(10);
  expect(resolveTestDailyCap('25')).toBe(25);
  expect(resolveTestDailyCap('0')).toBe(0);
  expect(resolveTestDailyCap('lots')).toBe(10);
  expect(resolveTestDailyCap('-3')).toBe(10);
  // the plain grants' pool is as it was
  expect(resolveCompDailyCap(undefined)).toBe(2);
});

test('a test of 12 people spends past the plain grants\' $2 and is not stopped; at its own $10 its members pause, and nobody else does', async () => {
  const a = await aTest('Game night test', 12);
  const b = await aTest('Second table', 2);
  const plain = await plainGrant();
  const free = await user();
  // every member is on the test's pool
  const first = await spendRefusal(t.db, ENV, a.ids[0], now);
  expect(first).toMatchObject({ refusal: null, pool: `test:${a.id}`, audience: 'comp' });
  expect(await activeTestOf(t.db, a.ids[0], now)).toBe(a.id);
  expect(await activeTestOf(t.db, plain, now)).toBeNull();
  // 12 people at $0.80 each: $9.60, far past the old shared $2
  for (const id of a.ids) await addUsage(t.db, id, 0.8, today(1), { audience: 'comp' });
  expect((await testSpendTodayUtc(t.db, now)).byTest.get(a.id)).toBeCloseTo(9.6);
  for (const id of a.ids) expect(await refused(id)).toBeNull();
  // the plain grant's pool does not hold the test's spend, and the Free account's backstop does not either
  expect((await spendRefusal(t.db, ENV, plain, now))).toMatchObject({ refusal: null, pool: 'comp' });
  expect(await refused(free)).toBeNull();
  expect((await spentTodayUtc(t.db, now)).all).toBe(0);
  // the early warning names the test's pool, once
  expect(alerts.filter((x) => /named test/.test(x) && /80%/.test(x))).toHaveLength(1);
  expect(alerts.some((x) => /free Pro \(comped/.test(x))).toBe(false);
  // the test's $10 is reached: every member of THIS test pauses until tomorrow
  await addUsage(t.db, a.ids[3], 0.4, today(2), { audience: 'comp' });
  for (const id of a.ids) expect(await refused(id)).toMatchObject({ status: 429, body: { code: 'global_cap' } });
  expect(alerts.filter((x) => /named test is spent/.test(x) && /Settings, Budgets \(Each named test\)/.test(x))).toHaveLength(1);
  // the other test, the plain grant and Free go on
  for (const id of b.ids) expect(await refused(id)).toBeNull();
  expect(await refused(plain)).toBeNull();
  expect(await refused(free)).toBeNull();
  // the next UTC day the pool is whole again
  expect(await refused(a.ids[0], new Date('2026-11-19T00:00:01Z'))).toBeNull();
});

test('plain grants keep the old pool: $2 a day together, whatever a test spends; a test member is not stopped by it', async () => {
  const a = await aTest('Game night test', 2);
  const p1 = await plainGrant();
  const p2 = await plainGrant();
  await addUsage(t.db, a.ids[0], 5, today(1), { audience: 'comp' });
  await addUsage(t.db, p1, 1.9, today(1), { audience: 'comp' });
  expect(await refused(p2)).toBeNull();
  await addUsage(t.db, p2, 0.1, today(2), { audience: 'comp' });
  expect(await refused(p1)).toMatchObject({ status: 429, body: { code: 'global_cap' } });
  expect(await refused(p2)).toMatchObject({ status: 429, body: { code: 'global_cap' } });
  expect(alerts.some((x) => /free Pro \(comped/.test(x) && /spent/.test(x))).toBe(true);
  expect(await refused(a.ids[1])).toBeNull();
});

test('still under the day\'s backstop: the tests\' spend with everyone else\'s unpaid spend cannot pass it, and a Free account is not stopped by the tests', async () => {
  const a = await aTest('Game night test', 2);
  const b = await aTest('Second table', 2);
  const free = await user();
  const small = ENV;
  await t.db.query(`update daily_budgets set daily_usd = 12 where pool = 'global'`);
  await addUsage(t.db, a.ids[0], 6, today(1), { audience: 'comp' });
  await addUsage(t.db, b.ids[0], 4, today(1), { audience: 'comp' });
  await addUsage(t.db, free, 1.5, today(1), { audience: 'trial' });
  // 6 + 4 + 1.5 = 11.5 of 12: each test is under its own $10, all go on
  expect((await spendRefusal(t.db, small, a.ids[1], now)).refusal).toBeNull();
  await addUsage(t.db, free, 0.5, today(2), { audience: 'trial' });
  // 12 of 12: both tests' members pause, each still under its own pool
  const r = await spendRefusal(t.db, small, a.ids[1], now);
  expect(r.refusal).toMatchObject({ status: 429, body: { code: 'global_cap' } });
  // (not the alert that says everyone not paying is paused: only the tests' members are)
  expect(r.refusal?.cap).toBeUndefined();
  expect((await spendRefusal(t.db, small, b.ids[1], now)).refusal).toMatchObject({ status: 429 });
  expect(alerts.filter((x) => /named tests' members are paused/.test(x))).toHaveLength(1);
  // the Free account's backstop counts $2 of 12: it goes on
  expect((await spendRefusal(t.db, small, free, now)).refusal).toBeNull();
});

test('rounds in flight count in the member\'s own test only', async () => {
  const a = await aTest('Game night test', 3);
  const b = await aTest('Second table', 4);
  const plain = await plainGrant();
  await addUsage(t.db, a.ids[0], 9.5, today(1), { audience: 'comp' });
  const reservations = new SpendReservations();
  // another member of the same test has a round running that is expected to cost $0.40
  reservations.set(a.ids[1], 0.4, `test:${a.id}`);
  expect(reservations.inPool(a.ids[2], `test:${a.id}`)).toBeCloseTo(0.4);
  expect(reservations.inPool(a.ids[1], `test:${a.id}`)).toBe(0);
  expect(reservations.others(plain)).toMatchObject({ all: 0, comp: 0, tests: 0.4 });
  // 9.5 + 0.4 in flight + 0.2 of its own is past $10: this round waits; a cheaper one fits
  expect(await refused(a.ids[2], now, { estimateUsd: 0.2, reservations })).toMatchObject({ status: 429 });
  expect(await refused(a.ids[2], now, { estimateUsd: 0.05, reservations })).toBeNull();
  // it is not in the way of the other test, nor of the plain grant's pool
  for (const id of b.ids.slice(0, 3)) await addUsage(t.db, id, 3.2, today(1), { audience: 'comp' });
  expect(await refused(b.ids[3], now, { estimateUsd: 0.2, reservations })).toBeNull();
  await addUsage(t.db, plain, 1.9, today(1), { audience: 'comp' });
  expect(await refused(plain, now, { estimateUsd: 0.05, reservations })).toBeNull();
});

test('whose spend it is: a member\'s, from joining to the test\'s end or to the moment the owner took them out', async () => {
  const a = await aTest('Game night test', 2);
  const [stays, leaves] = a.ids;
  await addUsage(t.db, leaves, 3, today(1), { audience: 'comp' });
  await addUsage(t.db, stays, 1, today(1), { audience: 'comp' });
  // taken out at 03:00, then given a plain grant: what they spend from then on is the plain pool's
  expect(await removeFromTest(t.db, ADMIN, a.id, leaves, today(3))).toBe(true);
  await t.db.query(`insert into plan_overrides (user_id, until, created_by) values ($1, $2, $3)`, [leaves, new Date('2026-12-30T00:00:00Z'), ADMIN]);
  await addUsage(t.db, leaves, 1.5, today(4), { audience: 'comp' });
  const spend = await testSpendTodayUtc(t.db, now);
  expect(spend.byTest.get(a.id)).toBeCloseTo(4);
  expect(spend.all).toBeCloseTo(4);
  expect(await activeTestOf(t.db, leaves, now)).toBeNull();
  expect((await spendRefusal(t.db, ENV, leaves, now)).pool).toBe('comp');
  // their $1.50 since is in the plain pool ($2): $0.60 more does not fit
  expect(await refused(leaves, now, { estimateUsd: 0.6 })).toMatchObject({ status: 429 });
  expect(await refused(leaves, now, { estimateUsd: 0.4 })).toBeNull();
  // after the end the member is Free: no test pool, the free changes' own rules
  const after = new Date(a.endsAt.getTime() + 3600e3);
  expect(await activeTestOf(t.db, stays, after)).toBeNull();
  const free = await spendRefusal(t.db, ENV, stays, after);
  expect(free.audience).toBe('free');
  expect(free.pool).not.toBe(`test:${a.id}`);
});

test('the owner\'s Tests numbers say today\'s spend of each test and the day\'s amount', async () => {
  const a = await aTest('Game night test', 2);
  const b = await aTest('Second table', 1);
  await addUsage(t.db, a.ids[0], 1.25, today(1), { audience: 'comp' });
  await addUsage(t.db, a.ids[1], 0.5, today(2), { audience: 'comp' });
  // yesterday's spend is not today's
  await addUsage(t.db, a.ids[1], 7, new Date('2026-11-17T20:00:00Z'), { audience: 'comp' });
  const free = await user();
  await addUsage(t.db, free, 0.75, today(3), { audience: 'free' });
  // the day's budget for everyone not paying stays over the test: the report says it, and what counts against it
  expect((await testReport(t.db, a.id, now, ENV))?.ai).toEqual({ todayUsd: 1.75, capUsd: 10, backstop: { budgetUsd: 30, spentUsd: 2.5 } });
  expect((await testReport(t.db, b.id, now, ENV))?.ai).toEqual({ todayUsd: 0, capUsd: 10, backstop: { budgetUsd: 30, spentUsd: 2.5 } });
  expect((await testReport(t.db, a.id, now))?.ai).toEqual({ todayUsd: 1.75, capUsd: resolveTestDailyCap() });
  const list = await listTests(t.db, now, { ...ENV, testCapUsd: 25 });
  expect(list.find((x) => x.id === a.id)?.ai).toMatchObject({ todayUsd: 1.75, capUsd: 25 });
});

test('with the seeded $5 for everyone not paying, the backstop stops a test before its own $10 (the Tests tab says so)', async () => {
  await t.db.query(`update daily_budgets set daily_usd = 5 where pool = 'global'`);
  const a = await aTest('Game night test', 2);
  await addUsage(t.db, a.ids[0], 4.9, today(1), { audience: 'comp' });
  expect(await refused(a.ids[1])).toBeNull();
  await addUsage(t.db, a.ids[0], 0.1, today(2), { audience: 'comp' });
  expect(await refused(a.ids[1])).toMatchObject({ status: 429, body: { code: 'global_cap' } });
  expect((await testReport(t.db, a.id, now, ENV))?.ai).toEqual({ todayUsd: 5, capUsd: 10, backstop: { budgetUsd: 5, spentUsd: 5 } });
});

test('review 12: the owner\'s list of tests says the two numbers before any test exists: a test\'s own pool and the day\'s budget for everyone not paying', async () => {
  await t.db.query(`update daily_budgets set daily_usd = 5 where pool = 'global'`);
  expect(await testsBudget(t.db, ENV, now)).toEqual({ capUsd: 10, budgetUsd: 5 });
  await t.db.query(`update daily_budgets set daily_usd = 40 where pool = 'global'`);
  expect(await testsBudget(t.db, { ...ENV, testCapUsd: 25 }, now)).toEqual({ capUsd: 25, budgetUsd: 40 });
});
