import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createTestDb, type TestDb } from '../db/testing';
import { addMonthsUtc, checkAllowance, countTasteReply, effectivePlan, FREE_AI_MESSAGE, FREE_AI_MESSAGE_NO_TRIAL, freeChangesThisWeek, monthlyWindow, onTrial, tasteRepliesUsed } from './allowance';
import { globalCapReached, spentTodayUtc, trialCapReached } from './spend';
import { FREE_TASTE, freeWeekOf, PLANS, resolveFreeTasteDailyCap, resolveGlobalDailyCap, resolveTrialDailyCap, TRIAL } from './plans';
import { addUsage, createUser, setSubscription } from './testing';
import { useFreshDb } from '../testing/freshDb';

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t?.drop(); });

const d = (s: string) => new Date(s);
const DAY = 24 * 60 * 60 * 1000;

describe('calendar math', () => {
  test('adding months clamps to the end of short months', () => {
    expect(addMonthsUtc(d('2026-01-31T10:00:00Z'), 1).toISOString()).toBe('2026-02-28T10:00:00.000Z');
    expect(addMonthsUtc(d('2028-01-31T10:00:00Z'), 1).toISOString()).toBe('2028-02-29T10:00:00.000Z');
    expect(addMonthsUtc(d('2026-12-15T00:00:00Z'), 1).toISOString()).toBe('2027-01-15T00:00:00.000Z');
    expect(addMonthsUtc(d('2026-03-15T00:00:00Z'), -3).toISOString()).toBe('2025-12-15T00:00:00.000Z');
  });

  test('the monthly window holds now, anchored on the period start', () => {
    const w = monthlyWindow(d('2026-01-31T12:00:00Z'), d('2026-03-30T00:00:00Z'));
    expect(w.start.toISOString()).toBe('2026-02-28T12:00:00.000Z');
    expect(w.end.toISOString()).toBe('2026-03-31T12:00:00.000Z');
  });
});

describe('free plan: 5 free changes a week', () => {
  test('the plan numbers: no allowance, 3 projects, 200 MB, 5 free replies a week; Pro $6, 200 projects, 2 GB, Think deeper; the trial $2 for 7 days', () => {
    expect(PLANS.free).toMatchObject({ monthlyAllowanceUsd: 0, maxProjects: 3, thinkDeeper: false, storageBytes: 200 * 1024 * 1024 });
    expect(PLANS.pro).toMatchObject({ monthlyAllowanceUsd: 6, maxProjects: 200, thinkDeeper: true, storageBytes: 2 * 1024 ** 3 });
    expect(TRIAL).toEqual({ days: 7, allowanceUsd: 2, thinkDeeper: false });
    expect(FREE_TASTE).toEqual({ replies: 5, thinkDeeper: false });
  });

  test('a Free person gets 5 replies this week, then the trial offer and the day the next 5 come', async () => {
    const u = await createUser(t.db, 'free1@example.com');
    const at = d('2026-10-13T12:00:00Z');   // a Tuesday
    const a = await checkAllowance(t.db, u, at);
    expect(a).toMatchObject({ ok: true, plan: 'free', taste: true, freeReplies: { total: 5, left: 5, renewsAt: d('2026-10-19T00:00:00Z') }, trial: false, trialEndsAt: null, canUpgrade: true, paying: false });
    expect(a.code).toBeUndefined();
    expect(a.periodStart.toISOString()).toBe('2026-10-01T00:00:00.000Z');
    await countTasteReply(t.db, u, at);
    await countTasteReply(t.db, u, at);
    expect(await checkAllowance(t.db, u, at)).toMatchObject({ ok: true, taste: true, freeReplies: { total: 5, left: 3 } });
    for (let i = 0; i < 3; i++) await countTasteReply(t.db, u, at);
    // used up for the rest of this week, to its last second
    for (const now of [at, d('2026-10-18T23:59:59.999Z')]) {
      const out = await checkAllowance(t.db, u, now);
      expect(out).toMatchObject({ ok: false, plan: 'free', taste: false, freeReplies: { total: 5, left: 0, renewsAt: d('2026-10-19T00:00:00Z') }, usedPercent: 100, changes: null, canUpgrade: true, code: 'pro_required' });
      expect(out.message).toBe(FREE_AI_MESSAGE);
    }
    expect(FREE_AI_MESSAGE).toBe("You've used your 5 free changes for this week. 5 new free changes come on Monday. Start the 7-day free trial to keep going: no charge until it ends, and you can cancel before then.");
    expect(FREE_AI_MESSAGE_NO_TRIAL).toBe("You've used your 5 free changes for this week. 5 new free changes come on Monday. Upgrade to Pro to keep going.");
    // Monday 00:00:00 UTC: 5 again, and the next date is a week on
    expect(await checkAllowance(t.db, u, d('2026-10-19T00:00:00Z'))).toMatchObject({ ok: true, taste: true, usedPercent: 0, freeReplies: { total: 5, left: 5, renewsAt: d('2026-10-26T00:00:00Z') } });
  });

  test('the free week: Monday 00:00:00 UTC to the next, for everyone', () => {
    const w = (s: string) => { const x = freeWeekOf(d(s)); return [x.key, x.start.toISOString(), x.end.toISOString()]; };
    const week = ['2026-11-09', '2026-11-09T00:00:00.000Z', '2026-11-16T00:00:00.000Z'];
    expect(w('2026-11-09T00:00:00Z')).toEqual(week);          // the Monday's first moment
    expect(w('2026-11-12T15:30:00Z')).toEqual(week);
    expect(w('2026-11-15T23:59:59.999Z')).toEqual(week);      // Sunday's last moment
    expect(w('2026-11-16T00:00:00Z')).toEqual(['2026-11-16', '2026-11-16T00:00:00.000Z', '2026-11-23T00:00:00.000Z']);
    // over a year's end and a leap day
    expect(w('2027-01-01T10:00:00Z')[0]).toBe('2026-12-28');
    expect(w('2028-03-01T00:00:00Z')[0]).toBe('2028-02-28');
    // the database's own week (the columns' default, migration 060) is the same one
  });

  test('the column default of migration 060 is the same Monday as freeWeekOf', async () => {
    const u = await createUser(t.db, 'default-week@example.com');
    const r = await t.db.query<{ week: string; now: Date }>("select free_taste_week::text as week, now() as now from users where id = $1", [u]);
    expect(r.rows[0].week).toBe(freeWeekOf(r.rows[0].now).key);
  });

  test('the window edges: Sunday 23:59:59 UTC counts in the old week, Monday 00:00:00 in the new one; nothing carries over', async () => {
    const u = await createUser(t.db, 'edges@example.com');
    const sunday = d('2026-11-15T23:59:59Z');
    const monday = d('2026-11-16T00:00:00Z');
    // 2 used in the old week: the 3 not used do not come along
    await countTasteReply(t.db, u, d('2026-11-10T08:00:00Z'));
    await countTasteReply(t.db, u, sunday);
    expect(await freeChangesThisWeek(t.db, u, sunday)).toEqual({ total: 5, left: 3, renewsAt: monday });
    expect(await freeChangesThisWeek(t.db, u, monday)).toEqual({ total: 5, left: 5, renewsAt: d('2026-11-23T00:00:00Z') });
    // the first count of the new week starts from 0, on the account and on its address
    await countTasteReply(t.db, u, monday);
    expect(await tasteRepliesUsed(t.db, u, monday)).toBe(1);
    expect((await t.db.query('select free_taste_replies as n, free_taste_week::text as week from users where id = $1', [u])).rows[0]).toEqual({ n: 1, week: '2026-11-16' });
    expect((await t.db.query("select taste_replies as n, taste_week::text as week from email_history where email_hash = encode(sha256(convert_to('edges@example.com', 'UTF8')), 'hex')")).rows[0]).toEqual({ n: 1, week: '2026-11-16' });
    for (let i = 0; i < 4; i++) await countTasteReply(t.db, u, d('2026-11-18T00:00:00Z'));
    expect(await checkAllowance(t.db, u, d('2026-11-22T23:59:59Z'))).toMatchObject({ ok: false, freeReplies: { left: 0 } });
    // a week with no use at all, then the one after: still 5, never 10
    expect(await freeChangesThisWeek(t.db, u, d('2026-12-02T00:00:00Z'))).toMatchObject({ left: 5 });
    // and never more than 5 used shown as less than 0 left
    for (let i = 0; i < 7; i++) await countTasteReply(t.db, u, d('2026-12-02T00:00:00Z'));
    expect(await freeChangesThisWeek(t.db, u, d('2026-12-02T00:00:00Z'))).toMatchObject({ left: 0 });
  });

  test('an account at 5 of 5 before the deploy: nothing this week, 5 again on the next Monday', async () => {
    // what migration 060 leaves behind: the old count, and the week the migration ran in (the column default)
    const u = await createUser(t.db, 'before-deploy@example.com');
    await t.db.query('update users set free_taste_replies = 5 where id = $1', [u]);
    await t.db.query("insert into email_history (email_hash, taste_replies) values (encode(sha256(convert_to('before-deploy@example.com', 'UTF8')), 'hex'), 5)");
    const deployed = (await t.db.query<{ now: Date }>('select now() as now')).rows[0].now;
    const week = freeWeekOf(deployed);
    expect(await checkAllowance(t.db, u, deployed)).toMatchObject({ ok: false, code: 'pro_required', freeReplies: { total: 5, left: 0, renewsAt: week.end } });
    expect(await checkAllowance(t.db, u, new Date(week.end.getTime() - 1))).toMatchObject({ ok: false, freeReplies: { left: 0 } });
    expect(await checkAllowance(t.db, u, week.end)).toMatchObject({ ok: true, taste: true, freeReplies: { total: 5, left: 5 } });
    // an account that had used 2 of its 5 once: 3 left this week, 5 on Monday (not 3, not 8)
    const v = await createUser(t.db, 'before-deploy-2@example.com');
    await t.db.query('update users set free_taste_replies = 2 where id = $1', [v]);
    expect(await freeChangesThisWeek(t.db, v, deployed)).toMatchObject({ left: 3 });
    expect(await freeChangesThisWeek(t.db, v, week.end)).toMatchObject({ left: 5 });
  });

  test('a re-made account does not get a fresh 5 in the same week (the address remembers), and does on Monday', async () => {
    const at = d('2026-11-11T09:00:00Z');
    const first = await createUser(t.db, 'Remade@gmail.com');
    for (let i = 0; i < 4; i++) await countTasteReply(t.db, first, at);
    await t.db.query('delete from users where id = $1', [first]);
    // the same inbox under another spelling (a +tag and dots, emailHistory.personAddress)
    const second = await createUser(t.db, 're.made+again@gmail.com');
    expect(await freeChangesThisWeek(t.db, second, d('2026-11-12T00:00:00Z'))).toMatchObject({ left: 1 });
    await countTasteReply(t.db, second, d('2026-11-12T00:00:00Z'));
    expect(await checkAllowance(t.db, second, d('2026-11-15T23:59:59Z'))).toMatchObject({ ok: false, freeReplies: { left: 0 } });
    // made again once more inside the week: still nothing
    await t.db.query('delete from users where id = $1', [second]);
    const third = await createUser(t.db, 'remade@gmail.com');
    expect(await checkAllowance(t.db, third, d('2026-11-15T23:59:59Z'))).toMatchObject({ ok: false, freeReplies: { left: 0 } });
    // Monday: 5, like everyone
    expect(await freeChangesThisWeek(t.db, third, d('2026-11-16T00:00:00Z'))).toMatchObject({ left: 5 });
  });

  test('counts at the same moment all land: 5 parallel counts are 5 used', async () => {
    const u = await createUser(t.db, 'parallel-count@example.com');
    const at = d('2026-11-11T09:00:00Z');
    await Promise.all(Array.from({ length: 5 }, () => countTasteReply(t.db, u, at)));
    expect(await tasteRepliesUsed(t.db, u, at)).toBe(5);
    expect((await t.db.query("select count(*)::int as n from account_moments where user_id = $1 and kind = 'limit_reached'", [u])).rows[0].n).toBeGreaterThanOrEqual(1);
  });

  test('Pro and the trial have no free replies; only a paying active subscription counts as paying', async () => {
    const u = await createUser(t.db, 'free-then-pro@example.com');
    await setSubscription(t.db, u, { plan: 'pro', status: 'trialing', start: d('2026-10-10T00:00:00Z'), end: d('2026-10-17T00:00:00Z') });
    expect(await checkAllowance(t.db, u, d('2026-10-12T00:00:00Z'))).toMatchObject({ ok: true, taste: false, freeReplies: null, paying: false });
    await setSubscription(t.db, u, { plan: 'pro', status: 'active', start: d('2026-10-17T00:00:00Z'), end: d('2026-11-17T00:00:00Z') });
    expect(await checkAllowance(t.db, u, d('2026-10-18T00:00:00Z'))).toMatchObject({ ok: true, taste: false, freeReplies: null, paying: true });
    await setSubscription(t.db, u, { plan: 'pro', status: 'past_due', start: d('2026-10-17T00:00:00Z'), end: d('2026-11-17T00:00:00Z') });
    expect(await checkAllowance(t.db, u, d('2026-11-18T00:00:00Z'))).toMatchObject({ plan: 'pro', paying: false });
  });
});

describe('Pro trial (status trialing): $2 for the whole trial, then Pro', () => {
  const start = d('2026-10-10T08:00:00Z');
  const trialEnd = d('2026-10-17T08:00:00Z');

  test('onTrial and effectivePlan', () => {
    const row = { plan: 'pro', status: 'trialing', current_period_start: start, current_period_end: trialEnd, cancel_at_period_end: false, trial_end: trialEnd };
    expect(effectivePlan(row, d('2026-10-12T00:00:00Z'))).toBe('pro');
    expect(onTrial(row, d('2026-10-12T00:00:00Z'))).toBe(true);
    expect(onTrial({ ...row, status: 'active' }, d('2026-10-12T00:00:00Z'))).toBe(false);
    expect(onTrial(null, d('2026-10-12T00:00:00Z'))).toBe(false);
    // a trial canceled during the trial: Pro until it ends, then Free
    expect(onTrial({ ...row, cancel_at_period_end: true }, d('2026-10-17T07:59:59Z'))).toBe(true);
    expect(effectivePlan({ ...row, cancel_at_period_end: true }, trialEnd)).toBe('free');
  });

  test("the trial's allowance, then the used-up message with the trial's end date and no upgrade offer", async () => {
    const u = await createUser(t.db, 'trial1@example.com');
    await setSubscription(t.db, u, { plan: 'pro', status: 'trialing', start, end: trialEnd, trialEnd });
    await addUsage(t.db, u, 1, d('2026-10-11T00:00:00Z'));
    const a = await checkAllowance(t.db, u, d('2026-10-12T00:00:00Z'));
    expect(a).toMatchObject({ ok: true, plan: 'pro', trial: true, allowanceUsd: TRIAL.allowanceUsd, usedPercent: 50, changes: { used: 10, total: 20 }, canUpgrade: false });
    expect(a.trialEndsAt?.toISOString()).toBe(trialEnd.toISOString());
    await addUsage(t.db, u, 1, d('2026-10-11T01:00:00Z'));
    const out = await checkAllowance(t.db, u, d('2026-10-12T00:00:00Z'));
    expect(out).toMatchObject({ ok: false, trial: true, code: 'allowance', canUpgrade: false, changes: { used: 20, total: 20 } });
    expect(out.message).toBe("You've used up your trial's chat use. Pro's full chat use starts when the trial ends on October 17.");
  });

  test('the trial converts (active, new period): the full Pro allowance, trial spend not counted', async () => {
    const u = await createUser(t.db, 'trial2@example.com');
    await setSubscription(t.db, u, { plan: 'pro', status: 'trialing', start, end: trialEnd, trialEnd });
    await addUsage(t.db, u, TRIAL.allowanceUsd, d('2026-10-11T00:00:00Z'));
    expect((await checkAllowance(t.db, u, d('2026-10-12T00:00:00Z'))).ok).toBe(false);
    await setSubscription(t.db, u, { plan: 'pro', status: 'active', start: trialEnd, end: d('2026-11-17T08:00:00Z') });
    const a = await checkAllowance(t.db, u, d('2026-10-18T00:00:00Z'));
    expect(a).toMatchObject({ ok: true, plan: 'pro', trial: false, trialEndsAt: null, spentUsd: 0, allowanceUsd: PLANS.pro.monthlyAllowanceUsd });
  });

  test('without a stored trial_end, the period end stands in for it', async () => {
    const u = await createUser(t.db, 'trial3@example.com');
    await setSubscription(t.db, u, { plan: 'pro', status: 'trialing', start, end: trialEnd });
    expect((await checkAllowance(t.db, u, d('2026-10-12T00:00:00Z'))).trialEndsAt?.toISOString()).toBe(trialEnd.toISOString());
  });
});

describe('pro plan: periods from Polar', () => {
  test("counts from Polar's current_period_start, not the calendar month", async () => {
    const u = await createUser(t.db, 'pro1@example.com');
    await setSubscription(t.db, u, { plan: 'pro', status: 'active', start: d('2026-10-10T08:00:00Z'), end: d('2026-11-10T08:00:00Z') });
    await addUsage(t.db, u, 3, d('2026-10-10T07:59:59Z')); // before the period
    await addUsage(t.db, u, 2, d('2026-10-10T08:00:00Z'));
    const a = await checkAllowance(t.db, u, d('2026-10-13T00:00:00Z'));
    expect(a).toMatchObject({ ok: true, plan: 'pro', spentUsd: 2, allowanceUsd: PLANS.pro.monthlyAllowanceUsd, canUpgrade: false });
    expect(a.periodStart.toISOString()).toBe('2026-10-10T08:00:00.000Z');
    expect(a.resetsAt.toISOString()).toBe('2026-11-10T08:00:00.000Z');
  });

  test('used up: the message has no upgrade offer', async () => {
    const u = await createUser(t.db, 'pro2@example.com');
    await setSubscription(t.db, u, { plan: 'pro', status: 'active', start: d('2026-10-10T08:00:00Z'), end: d('2026-11-10T08:00:00Z') });
    await addUsage(t.db, u, 6, d('2026-10-11T00:00:00Z'));
    const a = await checkAllowance(t.db, u, d('2026-10-13T00:00:00Z'));
    expect(a.ok).toBe(false);
    expect(a.message).toBe("You've used up this month's chat use. It resets on November 10.");
  });

  test('a yearly subscription still gets a monthly allowance', async () => {
    const u = await createUser(t.db, 'pro3@example.com');
    await setSubscription(t.db, u, { plan: 'pro', status: 'active', start: d('2026-01-20T00:00:00Z'), end: d('2027-01-20T00:00:00Z') });
    await addUsage(t.db, u, 5, d('2026-09-25T00:00:00Z'));
    await addUsage(t.db, u, 1, d('2026-09-20T00:00:00Z'));
    const a = await checkAllowance(t.db, u, d('2026-10-13T00:00:00Z'));
    expect(a.periodStart.toISOString()).toBe('2026-09-20T00:00:00.000Z');
    expect(a.resetsAt.toISOString()).toBe('2026-10-20T00:00:00.000Z');
    expect(a.ok).toBe(false);
    expect((await checkAllowance(t.db, u, d('2026-10-20T00:00:00Z'))).ok).toBe(true);
  });

  test('canceled at period end: Pro until the end, then free', async () => {
    const u = await createUser(t.db, 'pro4@example.com');
    await setSubscription(t.db, u, { plan: 'pro', status: 'active', start: d('2026-10-01T00:00:00Z'), end: d('2026-11-01T00:00:00Z'), cancelAtPeriodEnd: true });
    expect((await checkAllowance(t.db, u, d('2026-10-31T23:59:59Z'))).plan).toBe('pro');
    expect((await checkAllowance(t.db, u, d('2026-11-01T00:00:00Z'))).plan).toBe('free');
  });

  test('a revoked or canceled subscription is free', async () => {
    const u = await createUser(t.db, 'pro5@example.com');
    await setSubscription(t.db, u, { plan: 'pro', status: 'canceled', start: d('2026-10-01T00:00:00Z'), end: d('2026-11-01T00:00:00Z') });
    expect((await checkAllowance(t.db, u, d('2026-10-13T00:00:00Z'))).plan).toBe('free');
  });
});

describe('past-due grace (7 days after the period end)', () => {
  const end = d('2026-10-10T00:00:00Z');
  const row = { plan: 'pro', status: 'past_due', current_period_start: d('2026-09-10T00:00:00Z'), current_period_end: end, cancel_at_period_end: false };

  test('Pro inside the grace window, free from the moment it ends', () => {
    expect(effectivePlan(row, new Date(end.getTime() + 7 * DAY - 1))).toBe('pro');
    expect(effectivePlan(row, new Date(end.getTime() + 7 * DAY))).toBe('free');
  });

  test('the allowance follows the grace window', async () => {
    const u = await createUser(t.db, 'pastdue@example.com');
    await setSubscription(t.db, u, { plan: 'pro', status: 'past_due', start: row.current_period_start, end });
    await addUsage(t.db, u, 0.5, d('2026-10-12T00:00:00Z'));
    // the grace period has the trial's allowance, not a fresh month
    const inGrace = await checkAllowance(t.db, u, d('2026-10-13T00:00:00Z'));
    expect(inGrace).toMatchObject({ ok: true, plan: 'pro', spentUsd: 0.5, allowanceUsd: TRIAL.allowanceUsd, paying: false });
    // the grace window is over: back on Free (and its free replies, never used)
    const after = await checkAllowance(t.db, u, d('2026-10-17T00:00:00Z'));
    expect(after).toMatchObject({ ok: true, plan: 'free', canUpgrade: true, taste: true, freeReplies: { total: 5, left: 5 } });
  });

  test('statuses other than active, trialing and past_due are free', () => {
    for (const status of ['none', 'incomplete', 'unpaid', 'canceled', 'revoked']) {
      expect(effectivePlan({ ...row, status }, d('2026-10-11T00:00:00Z'))).toBe('free');
    }
    expect(effectivePlan({ ...row, status: 'trialing' }, d('2026-10-11T00:00:00Z'))).toBe('pro');
  });
});

describe('global daily cap', () => {
  const fresh = useFreshDb();
  test("adds everyone's spend for the UTC day", async () => {
    const t2 = fresh();
    const a = await createUser(t2.db, 'a@example.com');
    const b = await createUser(t2.db, 'b@example.com');
    await addUsage(t2.db, a, 30, d('2026-10-12T23:59:59Z')); // yesterday
    await addUsage(t2.db, a, 20, d('2026-10-13T00:00:00Z'));
    await addUsage(t2.db, b, 29.99, d('2026-10-13T10:00:00Z'));
    const now = d('2026-10-13T12:00:00Z');
    expect(await globalCapReached(t2.db, 50, now)).toBe(false);
    await addUsage(t2.db, b, 0.01, d('2026-10-13T11:00:00Z'));
    expect(await globalCapReached(t2.db, 50, now)).toBe(true);
    expect(await globalCapReached(t2.db, 50, d('2026-10-14T00:00:00Z'))).toBe(false);
  });
});

describe('trial pool cap', () => {
  const fresh = useFreshDb();
  test('adds today\'s spend made on a trial, and nobody else\'s', async () => {
    const t2 = fresh();
    const now = d('2026-10-13T12:00:00Z');
    const trialEnd = d('2026-10-17T00:00:00Z');
    const a = await createUser(t2.db, 'ta@example.com');
    const b = await createUser(t2.db, 'tb@example.com');
    const paying = await createUser(t2.db, 'pay@example.com');
    const free = await createUser(t2.db, 'free@example.com');
    for (const u of [a, b]) await setSubscription(t2.db, u, { plan: 'pro', status: 'trialing', start: d('2026-10-10T00:00:00Z'), end: trialEnd, trialEnd });
    await setSubscription(t2.db, paying, { plan: 'pro', status: 'active', start: d('2026-10-01T00:00:00Z'), end: d('2026-11-01T00:00:00Z') });
    const trial = { audience: 'trial' };
    await addUsage(t2.db, a, 2, d('2026-10-12T23:59:59Z'), trial); // yesterday
    await addUsage(t2.db, a, 1, d('2026-10-13T01:00:00Z'), trial);
    await addUsage(t2.db, b, 1.99, d('2026-10-13T02:00:00Z'), trial);
    await addUsage(t2.db, paying, 50, d('2026-10-13T03:00:00Z'), { audience: 'paid' });
    await addUsage(t2.db, free, 50, d('2026-10-13T03:00:00Z'), { freeTaste: true });
    expect(await trialCapReached(t2.db, 3, now)).toBe(false);
    await addUsage(t2.db, b, 0.01, d('2026-10-13T04:00:00Z'), trial);
    expect(await trialCapReached(t2.db, 3, now)).toBe(true);
    expect(await trialCapReached(t2.db, 3, d('2026-10-14T00:00:00Z'))).toBe(false);
    // what was spent on the trial stays the trial's, even after someone converts the same day
    await setSubscription(t2.db, b, { plan: 'pro', status: 'active', start: now, end: d('2026-11-13T12:00:00Z') });
    expect(await trialCapReached(t2.db, 3, now)).toBe(true);
  });

  test('defaults: $10 a day for everyone, $3 a day for all trials; settings override them', () => {
    expect(resolveGlobalDailyCap(undefined)).toBe(10);
    expect(resolveGlobalDailyCap('25')).toBe(25);
    expect(resolveGlobalDailyCap('nope')).toBe(10);
    expect(resolveTrialDailyCap(undefined)).toBe(3);
    expect(resolveTrialDailyCap(' ')).toBe(3);
    expect(resolveTrialDailyCap('0')).toBe(0);
    expect(resolveTrialDailyCap('-1')).toBe(3);
    expect(resolveFreeTasteDailyCap(undefined)).toBe(3);
    expect(resolveFreeTasteDailyCap('2.5')).toBe(2.5);
    expect(resolveFreeTasteDailyCap('x')).toBe(3);
  });
});

describe('free taste pool', () => {
  const fresh = useFreshDb();
  test("adds today's spend on free replies (marked when recorded), and nothing else", async () => {
    const t2 = fresh();
    const a = await createUser(t2.db, 'taste-a@example.com');
    const b = await createUser(t2.db, 'taste-b@example.com');
    await addUsage(t2.db, a, 0.3, d('2026-10-12T23:59:59Z'), { freeTaste: true }); // yesterday
    await addUsage(t2.db, a, 0.25, d('2026-10-13T01:00:00Z'), { freeTaste: true });
    await addUsage(t2.db, b, 0.5, d('2026-10-13T02:00:00Z'), { freeTaste: true });
    await addUsage(t2.db, b, 4, d('2026-10-13T03:00:00Z'));   // not a free reply (they were on a trial then)
    expect(await spentTodayUtc(t2.db, d('2026-10-13T12:00:00Z'))).toEqual({ all: 4.75, trial: 0, taste: 0.75, visitor: 0, comp: 0 });
  });
});
