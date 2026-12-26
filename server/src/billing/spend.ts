// Hosted mode: the limits on AI spend, checked before a turn and again before every model round of it
// (spec 5 and 6.5). The person's allowance (or Free's free replies), the global daily cap (paying Pro is
// exempt: its allowance bounds it) and the daily pools of the trial and of the free replies; the shared caps
// also count what the rounds in flight right now are expected to cost (reservations), so many people
// chatting at once cannot all slip past a cap together.
import type { Queryable } from '../db';
import { checkAllowance, GLOBAL_CAP_MESSAGE, TASTE_CAP_MESSAGE, TASTE_CAP_MESSAGE_NO_TRIAL, TRIAL_CAP_MESSAGE } from './allowance';
import { limitsToday, type Audience } from './budgets';
import { warnBudgetNear, warnCompCap, warnTestBackstop, warnTestCap, warnTestNear } from './budgetAlerts';
import { resolveCompDailyCap, resolveTestDailyCap } from './plans';

/** The daily pool a round's spend is counted in, besides the global one. */
export type SpendPool = 'trial' | 'taste' | 'visitor' | 'comp' | TestPool | null;
/** The daily pool of one named test (operator/namedTests.ts): its members' spend together. */
export type TestPool = `test:${string}`;
const isTestPool = (p: SpendPool): p is TestPool => typeof p === 'string' && p.startsWith('test:');

/** What the model rounds in flight are expected to cost, one entry per person (one chat per person at a time). */
export class SpendReservations {
  private byUser = new Map<string, { usd: number; pool: SpendPool }>();

  set(userId: string, usd: number, pool: SpendPool): void { this.byUser.set(userId, { usd, pool }); }
  clear(userId: string): void { this.byUser.delete(userId); }

  /**
   * Reserved by everyone else: in total (comped Pro and the named tests aside: their own pools), on a trial, on free
   * replies, by visitors, by comped Pro (plain grants), and by the members of every named test together (`tests`).
   */
  others(userId: string): { all: number; trial: number; taste: number; visitor: number; comp: number; tests: number } {
    let all = 0;
    let trial = 0;
    let taste = 0;
    let visitor = 0;
    let comp = 0;
    let tests = 0;
    for (const [id, r] of this.byUser) {
      if (id === userId) continue;
      if (r.pool === 'comp') { comp += r.usd; continue; }
      if (isTestPool(r.pool)) { tests += r.usd; continue; }
      all += r.usd;
      if (r.pool === 'trial') trial += r.usd;
      if (r.pool === 'taste') taste += r.usd;
      if (r.pool === 'visitor') visitor += r.usd;
    }
    return { all, trial, taste, visitor, comp, tests };
  }

  /** Reserved by the other members of one named test. */
  inPool(userId: string, pool: TestPool): number {
    let usd = 0;
    for (const [id, r] of this.byUser) if (id !== userId && r.pool === pool) usd += r.usd;
    return usd;
  }
}

/**
 * The daily caps (UTC days), from the environment; the operator's budgets in the admin view replace them
 * (billing/budgets.ts limitsToday). `visitorCapUsd`: tracks made before signing up (default $1).
 * `compCapUsd`: everyone on comped Pro by a plain grant together (default COMP_DAILY_CAP_USD, plans.ts).
 * `testCapUsd`: the members of one named test together, per test (default TEST_DAILY_CAP_USD, plans.ts).
 */
export interface SpendLimits { globalCapUsd: number; trialCapUsd: number; tasteCapUsd: number; visitorCapUsd?: number; compCapUsd?: number; testCapUsd?: number }

export interface SpendRefusal {
  status: 402 | 429;
  body: { error: string; code: 'pro_required' | 'allowance' | 'global_cap' | 'trial_cap' | 'taste_cap'; canUpgrade?: boolean };
  /** Which shared cap was reached (the caller alerts the operator once a day). */
  cap?: 'global' | 'trial' | 'taste';
}

const dayStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

/**
 * Today's (UTC) spend: by everyone not paying (the global backstop; paying Pro is bounded by its own
 * allowance, comped Pro by its own pool), by people on a trial, on free replies, by visitors without an
 * account, and by comped Pro.
 */
export async function spentTodayUtc(db: Queryable, now: Date): Promise<{ all: number; trial: number; taste: number; visitor: number; comp: number }> {
  const r = await db.query<{ total: number; trial: number; taste: number; visitor: number; comp: number }>(
    `select coalesce(sum(cost_usd) filter (where audience is distinct from 'paid' and audience is distinct from 'comp'), 0)::float8 as total,
            coalesce(sum(cost_usd) filter (where audience = 'trial'), 0)::float8 as trial,
            coalesce(sum(cost_usd) filter (where free_taste or audience = 'free'), 0)::float8 as taste,
            coalesce(sum(cost_usd) filter (where audience = 'visitor'), 0)::float8 as visitor,
            coalesce(sum(cost_usd) filter (where audience = 'comp'), 0)::float8 as comp
     from usage_events where created_at >= $1 and created_at <= $2`,
    [dayStart(now), now],
  );
  const x = r.rows[0];
  return { all: x.total, trial: x.trial, taste: x.taste, visitor: x.visitor, comp: x.comp };
}

/**
 * Today's (UTC) spend of the named tests (operator/namedTests.ts): per test, and all together. A cost belongs to a
 * test when its account was a member at that moment: from joining to the test's end, or to the moment the owner took
 * the person out. So the same person's spend under a later plain grant counts in the plain pool, not here.
 */
export async function testSpendTodayUtc(db: Queryable, now: Date): Promise<{ byTest: Map<string, number>; all: number }> {
  const r = await db.query<{ test_id: string; usd: number }>(
    `select m.test_id, coalesce(sum(e.cost_usd), 0)::float8 as usd
     from usage_events e join test_members m on m.user_id = e.user_id join tests t on t.id = m.test_id
     where e.audience = 'comp' and e.created_at >= $1 and e.created_at <= $2
       and e.created_at >= m.joined_at and e.created_at <= least(t.ends_at, coalesce(m.removed_at, t.ends_at))
     group by m.test_id`,
    [dayStart(now), now]);
  const byTest = new Map(r.rows.map((x) => [x.test_id, x.usd]));
  return { byTest, all: r.rows.reduce((n, x) => n + x.usd, 0) };
}

/**
 * The day's backstop as a named test's member is checked against it: today's budget for everyone not paying (the
 * operator's, Admin, Money), and what counts against it for a member: everyone's unpaid spend with every test's.
 * The admin's Tests tab shows it, because a budget smaller than a test's own pool stops the test first.
 */
export async function testBackstopToday(db: Queryable, envLimits: SpendLimits, now: Date): Promise<{ budgetUsd: number; spentUsd: number }> {
  const [spent, tests, limits] = await Promise.all([spentTodayUtc(db, now), testSpendTodayUtc(db, now), limitsToday(db, envLimits, now)]);
  return { budgetUsd: limits.globalCapUsd, spentUsd: spent.all + tests.all };
}

/** The named test whose free Pro this account is on now (its grant is the test's and has not ended); null for anyone else. */
export async function activeTestOf(db: Queryable, userId: string, now: Date): Promise<string | null> {
  const r = await db.query<{ test_id: string }>('select test_id from plan_overrides where user_id = $1 and test_id is not null and until > $2', [userId, now]);
  return r.rows[0]?.test_id ?? null;
}

/** Whether today's (UTC) AI spend across everyone has reached `capUsd`. */
export async function globalCapReached(db: Queryable, capUsd: number, now: Date = new Date()): Promise<boolean> {
  return (await spentTodayUtc(db, now)).all >= capUsd;
}

/** Whether today's (UTC) AI spend by everyone currently on a trial has reached `capUsd`. */
export async function trialCapReached(db: Queryable, capUsd: number, now: Date = new Date()): Promise<boolean> {
  return (await spentTodayUtc(db, now)).trial >= capUsd;
}

/** Whether `spent` (plus what is in flight and this round's `own` estimate) has reached `cap`. */
const over = (spent: number, inFlight: number, own: number, cap: number) => spent >= cap || (own > 0 && spent + inFlight + own > cap);

/**
 * Whether `userId` may run a model round now that is expected to cost `estimateUsd`; null when it may, with the pool
 * the round counts in. Order: the global cap (not for paying Pro; a named test's member has the test's own daily
 * pool, and the global cap over it, counted with every test's spend), the person's allowance (Free: the free
 * replies), the trial pool, the free replies' pool. The person's own allowance is not reserved against: a round that
 * starts within it may finish (HOSTED_MAX_OUTPUT_TOKENS bounds how far past it one round can go).
 */
export async function spendRefusal(
  db: Queryable, envLimits: SpendLimits, userId: string, now: Date,
  opts: { estimateUsd?: number; reservations?: SpendReservations } = {},
): Promise<{ refusal: SpendRefusal | null; pool: SpendPool; audience: Audience; /** The round is paid with a top-up by someone who does not pay for a plan. */ bought?: boolean }> {
  const others = opts.reservations?.others(userId) ?? { all: 0, trial: 0, taste: 0, visitor: 0, comp: 0, tests: 0 };
  const own = opts.estimateUsd ?? 0;
  const [spent, a, limits] = await Promise.all([spentTodayUtc(db, now), checkAllowance(db, userId, now), limitsToday(db, envLimits, now)]);
  // a top-up is the person's own money: no shared cap holds it, and it counts in none
  const onTopUp = { refusal: null, pool: null, audience: 'paid' as const, bought: true };
  if (a.bought) return onTopUp;
  const free = await sharedRefusal();
  // what is free for them is full for today (everyone's budget, the trials', the free changes'): their top-up goes on
  return free.refusal?.status === 429 && !a.paying && a.topUpLeftUsd > 0 ? onTopUp : free;

  async function sharedRefusal(): Promise<{ refusal: SpendRefusal | null; pool: SpendPool; audience: Audience }> {
    // who the spend is for (usage_events.audience): the admin's Money tab splits by it
    const audience: Audience = a.taste ? 'free' : a.trial ? 'trial' : a.paying ? 'paid' : a.plan !== 'free' ? 'comp' : 'free';
    let pool: SpendPool = a.trial ? 'trial' : a.taste ? 'taste' : audience === 'comp' ? 'comp' : null;
    // comped Pro (or a paid plan in its payment grace): its own daily pool instead of the backstop everyone not paying
    // shares
    if (audience === 'comp') {
      const [tests, testId] = await Promise.all([testSpendTodayUtc(db, now), activeTestOf(db, userId, now)]);
      if (testId) {
        // a named test's member: the test's own daily pool (10 to 20 people would use the plain grants' $2 in an hour),
        // and over it the day's backstop for everyone not paying, counted here with what every test spent today. The
        // tests' spend is not in the backstop anyone else is checked against: a test cannot stop a Free account's chat
        const testPool: TestPool = `test:${testId}`;
        pool = testPool;
        const testCap = envLimits.testCapUsd ?? resolveTestDailyCap();
        const here = tests.byTest.get(testId) ?? 0;
        if (over(spent.all + tests.all, others.all + others.tests, own, limits.globalCapUsd)) {
          // (no `cap`: that alert says everyone not paying is paused, and only the tests' members are)
          warnTestBackstop(spent.all + tests.all, limits.globalCapUsd, now);
          return { refusal: { status: 429, body: { error: GLOBAL_CAP_MESSAGE, code: 'global_cap' } }, pool, audience };
        }
        warnTestNear(testId, here, testCap, now);
        if (over(here, opts.reservations?.inPool(userId, testPool) ?? 0, own, testCap)) {
          warnTestCap(testId, now);
          return { refusal: { status: 429, body: { error: GLOBAL_CAP_MESSAGE, code: 'global_cap' } }, pool, audience };
        }
      } else {
        // a plain grant: the old pool, without what the tests' members spent
        const compCap = envLimits.compCapUsd ?? resolveCompDailyCap();
        const plain = Math.max(0, spent.comp - tests.all);
        warnBudgetNear('comp', plain, compCap, now);
        if (over(plain, others.comp, own, compCap)) {
          warnCompCap(now);
          return { refusal: { status: 429, body: { error: GLOBAL_CAP_MESSAGE, code: 'global_cap' } }, pool, audience };
        }
      }
    } else if (!a.paying) {
      warnBudgetNear('global', spent.all, limits.globalCapUsd, now);
      if (over(spent.all, others.all, own, limits.globalCapUsd)) {
        return { refusal: { status: 429, body: { error: GLOBAL_CAP_MESSAGE, code: 'global_cap' }, cap: 'global' }, pool, audience };
      }
    }
    if (pool === 'trial') warnBudgetNear('trial', spent.trial, limits.trialCapUsd, now);
    if (pool === 'taste') warnBudgetNear('taste', spent.taste, limits.tasteCapUsd, now);
    if (!a.ok) {
      return { refusal: { status: 402, body: { error: a.message!, code: a.code!, canUpgrade: a.canUpgrade } }, pool, audience };
    }
    if (pool === 'trial' && over(spent.trial, others.trial, own, limits.trialCapUsd)) {
      return { refusal: { status: 429, body: { error: TRIAL_CAP_MESSAGE, code: 'trial_cap' }, cap: 'trial' }, pool, audience };
    }
    if (pool === 'taste' && over(spent.taste, others.taste, own, limits.tasteCapUsd)) {
      return { refusal: { status: 429, body: { error: a.trialUsed ? TASTE_CAP_MESSAGE_NO_TRIAL : TASTE_CAP_MESSAGE, code: 'taste_cap', canUpgrade: true }, cap: 'taste' }, pool, audience };
    }
    return { refusal: null, pool, audience };
  }
}

/**
 * Whether the product may spend `estimateUsd` by itself, for nobody's request (audience `machine`: the come-back
 * mail's new version): inside the backstop over everyone not paying, counting what is in flight. Its own daily cap
 * is the machine's (email/comeback.ts). Null when it may.
 */
export async function machineRefusal(
  db: Queryable, envLimits: SpendLimits, key: string, now: Date,
  opts: { estimateUsd?: number; reservations?: SpendReservations } = {},
): Promise<'global' | null> {
  const others = opts.reservations?.others(key) ?? { all: 0, trial: 0, taste: 0, visitor: 0, comp: 0 };
  const [spent, limits] = await Promise.all([spentTodayUtc(db, now), limitsToday(db, envLimits, now)]);
  warnBudgetNear('global', spent.all, limits.globalCapUsd, now);
  return over(spent.all, others.all, opts.estimateUsd ?? 0, limits.globalCapUsd) ? 'global' : null;
}

/**
 * Whether a visitor without an account may run a model round now expected to cost `estimateUsd`: within
 * the visitors' budget and the global backstop, counting what is in flight. Null when it may. The visitor's
 * own key in `reservations` is `visitor:<id>`.
 */
export async function visitorRefusal(
  db: Queryable, envLimits: SpendLimits, visitorKey: string, now: Date,
  opts: { estimateUsd?: number; reservations?: SpendReservations } = {},
): Promise<'global' | 'visitor' | null> {
  const others = opts.reservations?.others(visitorKey) ?? { all: 0, trial: 0, taste: 0, visitor: 0, comp: 0 };
  const own = opts.estimateUsd ?? 0;
  const [spent, limits] = await Promise.all([spentTodayUtc(db, now), limitsToday(db, envLimits, now)]);
  warnBudgetNear('global', spent.all, limits.globalCapUsd, now);
  warnBudgetNear('visitor', spent.visitor, limits.visitorCapUsd ?? 0, now);
  if (over(spent.all, others.all, own, limits.globalCapUsd)) return 'global';
  if (over(spent.visitor, others.visitor, own, limits.visitorCapUsd ?? 0)) return 'visitor';
  return null;
}
