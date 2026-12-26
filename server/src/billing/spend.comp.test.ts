// comped Pro has its own daily limit (it cannot use up the budget everyone not paying shares), and the operator gets
// an early warning at 80% of a daily budget, next to the one at 100%.
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest';
import { createTestDb, type TestDb } from '../db/testing';
import { setBudgetAlertSender } from './budgetAlerts';
import { resolveCompDailyCap } from './plans';
import { spendRefusal, spentTodayUtc, type SpendLimits } from './spend';
import { addUsage, createUser } from './testing';

const ENV: SpendLimits = { globalCapUsd: 5, trialCapUsd: 2, tasteCapUsd: 1, visitorCapUsd: 1, compCapUsd: 2 };
const now = new Date('2026-10-23T12:00:00Z');
let t: TestDb;
let alerts: string[];
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t?.drop(); });
beforeEach(async () => {
  await t.db.query('truncate users, usage_events cascade');
  alerts = [];
  setBudgetAlertSender(async (m) => { alerts.push(m); });
});
afterEach(() => setBudgetAlertSender(null));

async function comped(email: string) {
  const u = await createUser(t.db, email);
  await t.db.query(`insert into plan_overrides (user_id, until, created_by) values ($1, $2, 'maker@example.com')`, [u, new Date('2026-11-30T00:00:00Z')]);
  return u;
}

test('comped Pro spends from its own daily pool, not the one everyone not paying shares', async () => {
  expect(resolveCompDailyCap(undefined)).toBeGreaterThan(0);
  const comp = await comped('maker+m02a@example.com');
  const free = await createUser(t.db, 'maker+m02b@example.com');
  await addUsage(t.db, comp, 1.9, new Date('2026-10-23T01:00:00Z'), { audience: 'comp' });
  const spent = await spentTodayUtc(t.db, now);
  expect(spent.comp).toBeCloseTo(1.9);
  expect(spent.all).toBe(0);
  // under its own cap: fine, and its spend leaves the free user's backstop alone
  expect((await spendRefusal(t.db, ENV, comp, now)).refusal).toBeNull();
  expect((await spendRefusal(t.db, ENV, free, now)).refusal).toBeNull();
  // its own cap reached: comped Pro pauses until tomorrow; Free does not
  await addUsage(t.db, comp, 0.2, new Date('2026-10-23T02:00:00Z'), { audience: 'comp' });
  const r = await spendRefusal(t.db, ENV, comp, now);
  expect(r.refusal).toMatchObject({ status: 429, body: { code: 'global_cap' } });
  expect(r.audience).toBe('comp');
  expect((await spendRefusal(t.db, ENV, free, now)).refusal).toBeNull();
  expect(alerts.some((a) => /free Pro/i.test(a) && /spent/.test(a))).toBe(true);
});

test('an early warning once a daily budget reaches 80%, once per budget per day', async () => {
  const free = await createUser(t.db, 'maker+m02c@example.com');
  await addUsage(t.db, free, 3.9, new Date('2026-10-23T01:00:00Z'), { audience: 'trial' });
  await spendRefusal(t.db, ENV, free, now);
  expect(alerts).toEqual([]);
  await addUsage(t.db, free, 0.2, new Date('2026-10-23T02:00:00Z'), { audience: 'trial' });
  await spendRefusal(t.db, ENV, free, now);
  await spendRefusal(t.db, ENV, free, now);
  expect(alerts.filter((a) => /80%/.test(a))).toHaveLength(1);
  expect(alerts[0]).toMatch(/everyone not paying/);
  // the next UTC day warns again
  await addUsage(t.db, free, 4.1, new Date('2026-10-24T01:00:00Z'), { audience: 'trial' });
  await spendRefusal(t.db, ENV, free, new Date('2026-10-24T12:00:00Z'));
  expect(alerts.filter((a) => /80%/.test(a))).toHaveLength(2);
});
