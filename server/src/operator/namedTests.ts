// A named test: free Pro given by hand to a small group (10 to 20 tabletop game masters), with an end date that
// every member is told on day 1 and one ask on the end day. Before this, 11 of 12 outside accounts had Pro free by
// hand with no end date told and no ask: 0 trials, 0 payments.
//
// The rules, all in this file:
//   who      only the owner makes a test, adds people and removes them (the admin API, operator/routes.ts).
//   end      set once, when the test is made: `days` days on, at the end of the owner's day (the admin form sends that
//            moment; without it, the end of the UTC day). Nothing changes it afterwards: a test cannot extend itself.
//            Every member gets Pro until that same moment, whenever they joined. The grant is a plan_overrides row
//            (as every free-Pro grant) linked to the test: it stops by itself at the end (billing/allowance.ts
//            effectivePlan reads the clock, no job is needed), and the account is Free with its weekly free changes.
//   money    a person who pays (or is on a trial, or past due) is not added: nothing changes for them. A person with
//            a plain grant is not added either (the grant would be cut short without a word). One test per person,
//            ever: a second one would be more free time. The test is the free time: a member's checkout has no
//            7-day trial (the address is noted as having had its trial, operator/emailHistory.ts). Taken out within
//            24 hours of being added, the person gets that trial back (the owner's mistake costs them nothing).
//   ask      from ASK_BEFORE_MS before the end to ASK_AFTER_MS after it the app shows one card: keep Pro, or go back
//            to Free. Never to a person outside a test, to one who pays, or to one who answered "Go back to Free".
//            Nothing is ever charged here: Keep Pro only opens the person's own checkout.
//   AI money each test has its own daily pool for its members' AI spend (billing/spend.ts: TEST_DAILY_CAP_USD, $10 a day
//            when the environment names none), apart from the plain grants' pool and still under the day's backstop for
//            everyone not paying. The report says today's spend beside it.
//   plan each test gives one plan: Pro (the default) or Studio (migration 083). The grant carries it
//     (plan_overrides.plan), the app's banner, ask and checkout name it, and so does the last-day mail. "Pro" below
//     means the test's plan.
//   numbers per member: worked in week 1 (hours 0 to 168 from joining), worked in week 2 (hours 168 to 336,
//     operator/week2.ts), saw the ask, tapped Keep Pro, pays, went back to Free. People are counted; no chat text is
//     read.
import { findAccountByEmail } from '../auth/identity';
import { readSubscription, subscriptionPlan } from '../billing/allowance';
import { resolveTestDailyCap } from '../billing/plans';
import { testBackstopToday, testSpendTodayUtc, type SpendLimits } from '../billing/spend';
import { tx, type Db, type Queryable } from '../db';
import { AdminError } from './admin';
import { noteTrial, unnoteTrial } from './emailHistory';
import { WEEK2_HOURS } from './week2';

const HOUR = 3600e3;
const DAY = 24 * HOUR;
/** The ask shows from this long before the end ("the end day")... */
export const ASK_BEFORE_MS = DAY;
/** ...to this long after it; then it goes quiet. */
export const ASK_AFTER_MS = 3 * DAY;
/** A person taken out this soon after being added was added by mistake: they keep their 7-day trial. */
export const UNDO_MS = DAY;
/** A test's length when the owner names none. */
export const DEFAULT_TEST_DAYS = 14;
export const MAX_TEST_DAYS = 60;
/** People in one test, members and waiting addresses together: free Pro by hand stays a small thing. */
export const MAX_TEST_PEOPLE = 50;
export const PASS = { week2: 0.4, paid: 0.2 } as const;
/** Week 1 and week 2 in hours after joining: [from, to). Week 2 is the Week 2 table's own. */
export const WEEK1_HOURS = [0, WEEK2_HOURS[0]] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

/** The plans a test can give. */
export const TEST_PLANS = ['pro', 'studio'] as const;
export type TestPlan = typeof TEST_PLANS[number];
const planOf = (p: string | null | undefined): TestPlan => (p === 'studio' ? 'studio' : 'pro');

export interface NamedTest { id: string; name: string; days: number; plan: TestPlan; startsAt: Date; endsAt: Date }
interface TestRow { id: string; name: string; days: number; plan: string; starts_at: Date; ends_at: Date }
const shape = (r: TestRow): NamedTest => ({ id: r.id, name: r.name, days: r.days, plan: planOf(r.plan), startsAt: r.starts_at, endsAt: r.ends_at });

const audit = (db: Queryable, admin: string, action: string, target: string | null, detail: Record<string, unknown>) =>
  db.query('insert into admin_audit (admin_email, action, target_user_id, detail) values ($1, $2, $3, $4)', [admin, action, target, JSON.stringify(detail)]);

/**
 * Makes a test. `endsAt`: the end of the owner's own day, `days` days on (within a day of exactly `days` days from
 * now); absent: the end of the UTC day.
 */
export async function createTest(db: Queryable, admin: string, o: { name: string; days?: number; endsAt?: Date | null; plan?: TestPlan }, now = new Date()): Promise<NamedTest> {
  const name = o.name.trim().replace(/\s+/g, ' ');
  const days = o.days ?? DEFAULT_TEST_DAYS;
  const plan = o.plan ?? 'pro';
  if (!TEST_PLANS.includes(plan)) throw new AdminError('plan: pro or studio');
  if (!name || name.length > 60) throw new AdminError('name: 1 to 60 characters');
  if (!Number.isInteger(days) || days < 1 || days > MAX_TEST_DAYS) throw new AdminError(`days: a whole number from 1 to ${MAX_TEST_DAYS}`);
  const on = new Date(now.getTime() + days * DAY);
  const end = o.endsAt ?? new Date(Date.UTC(on.getUTCFullYear(), on.getUTCMonth(), on.getUTCDate(), 23, 59, 59, 999));
  if (Number.isNaN(end.getTime()) || Math.abs(end.getTime() - on.getTime()) > DAY || end <= now) throw new AdminError('endsAt: the end must be the given number of days from now');
  const r = await db.query<TestRow>(
    'insert into tests (name, days, starts_at, ends_at, created_by, plan) values ($1, $2, $3, $4, $5, $6) returning id, name, days, plan, starts_at, ends_at', [name, days, now, end, admin, plan]);
  await audit(db, admin, 'test_create', null, { test: r.rows[0].id, days, plan, endsAt: end.toISOString() });
  return shape(r.rows[0]);
}

export async function getTest(db: Queryable, id: string): Promise<NamedTest | null> {
  if (!UUID.test(id)) return null;
  const r = await db.query<TestRow>('select id, name, days, plan, starts_at, ends_at from tests where id = $1', [id]);
  return r.rows[0] ? shape(r.rows[0]) : null;
}

/**
 * `added`: in the test, Pro until its end. `invited`: no account has this address yet; it joins at its first sign-in.
 * `already`: in this test. Everything else changed nothing: `paying` (pays, is on a trial or past due), `has_grant`
 * (has a plain free-Pro grant: remove it first), `other_test` (is or was in another test), `no_account`, `invalid`,
 * `full` (the test has MAX_TEST_PEOPLE people).
 */
export type AddResult = 'added' | 'invited' | 'already' | 'paying' | 'has_grant' | 'other_test' | 'no_account' | 'invalid' | 'full';

/** Puts one account in a test, under the account's row lock. The one write path for a member. */
async function join(c: Queryable, admin: string, t: NamedTest, userId: string, now: Date): Promise<AddResult> {
  const u = await c.query('select 1 from users where id = $1 and deleted_at is null for update', [userId]);
  if (!u.rowCount) return 'no_account';
  const mine = await c.query<{ test_id: string; removed_at: Date | null }>('select test_id, removed_at from test_members where user_id = $1', [userId]);
  if (mine.rows.some((m) => m.test_id !== t.id)) return 'other_test';
  if (mine.rows.some((m) => !m.removed_at)) return 'already';
  // a real subscription: nothing changes for a person who pays
  if (subscriptionPlan(await readSubscription(c, userId), now) !== 'free') return 'paying';
  const grant = await c.query<{ until: Date; test_id: string | null }>('select until, test_id from plan_overrides where user_id = $1', [userId]);
  if (grant.rows[0] && grant.rows[0].until > now && grant.rows[0].test_id !== t.id) return 'has_grant';
  const n = await c.query<{ n: number }>(
    `select (select count(*) from test_members where test_id = $1 and removed_at is null)::int + (select count(*) from test_invites where test_id = $1)::int as n`, [t.id]);
  // a waiting address that signs in takes its own place: it is counted already
  // (one inbox is one person, however it is written: dots and +tags in Gmail, capitals; auth/identity.ts)
  const waiting = await c.query('select 1 from test_invites i join users u on person_address(u.email::text) = person_address(i.email::text) where i.test_id = $1 and u.id = $2', [t.id, userId]);
  if (n.rows[0].n - (waiting.rowCount ? 1 : 0) >= MAX_TEST_PEOPLE) return 'full';
  await c.query(
    `insert into test_members (test_id, user_id, added_by, joined_at) values ($1, $2, $3, $4)
     on conflict (test_id, user_id) do update set removed_at = null, added_by = excluded.added_by`, [t.id, userId, admin, now]);
  await c.query(
    `insert into plan_overrides (user_id, until, created_by, test_id, plan) values ($1, $2, $3, $4, $5)
     on conflict (user_id) do update set until = excluded.until, created_by = excluded.created_by, created_at = now(), test_id = excluded.test_id, plan = excluded.plan`,
    [userId, t.endsAt, admin, t.id, t.plan]);
  // the test is the free time: no 7-day trial at this person's checkout
  await noteTrial(c, userId, now);
  await audit(c, admin, 'test_add', userId, { test: t.id, plan: t.plan, until: t.endsAt.toISOString() });
  return 'added';
}

/**
 * Adds people to a test, each by address or account id. Throws when the test is not there (404) or over (409).
 * Answers what became of each, in the order given.
 */
export async function addToTest(db: Db, admin: string, testId: string, people: readonly string[], now = new Date()): Promise<{ who: string; result: AddResult }[]> {
  const t = await getTest(db, testId);
  if (!t) throw new AdminError('No such test', 404);
  if (now >= t.endsAt) throw new AdminError('This test has ended. Nobody can be added to it.', 409);
  const out: { who: string; result: AddResult }[] = [];
  for (const raw of people) {
    const who = raw.trim();
    let result: AddResult;
    if (UUID.test(who)) {
      result = await tx(db, (c) => join(c, admin, t, who.toLowerCase(), now));
    } else if (!EMAIL.test(who) || who.length > 254) {
      result = 'invalid';
    } else {
      const account = await findAccountByEmail(db, who);
      if (account?.deleted_at) result = 'no_account';
      else if (account) result = await tx(db, (c) => join(c, admin, t, account.id, now));
      else {
        result = await tx(db, async (c) => {
          await c.query(`select pg_advisory_xact_lock(hashtext('named-test:' || $1))`, [t.id]);
          const n = await c.query<{ n: number }>(
            `select (select count(*) from test_members where test_id = $1 and removed_at is null)::int + (select count(*) from test_invites where test_id = $1)::int as n`, [t.id]);
          if (n.rows[0].n >= MAX_TEST_PEOPLE) return 'full' as const;
          await c.query('insert into test_invites (test_id, email, added_by) values ($1, $2, $3) on conflict do nothing', [t.id, who.toLowerCase(), admin]);
          return 'invited' as const;
        });
      }
    }
    out.push({ who, result });
  }
  return out;
}

/**
 * A sign-in: an address the owner added before it had an account joins its test now (a test that is still running;
 * the end date is the test's, not later). Answers how many tests were joined (0 or 1).
 */
export async function joinInvitedTests(db: Db, user: { id: string; email: string }, now = new Date()): Promise<number> {
  const inv = await db.query<TestRow & { added_by: string }>(
    `select t.id, t.name, t.days, t.plan, t.starts_at, t.ends_at, i.added_by::text as added_by from test_invites i join tests t on t.id = i.test_id
     where person_address(i.email::text) = person_address($1) order by t.ends_at`, [user.email]);
  let joined = 0;
  for (const row of inv.rows) {
    const t = shape(row);
    if (now < t.endsAt && !joined) {
      const r = await tx(db, (c) => join(c, row.added_by, t, user.id, now));
      if (r === 'added') joined += 1;
    }
    // used, or too late, or refused (the person pays): the address does not wait any more
    await db.query('delete from test_invites where test_id = $1 and person_address(email::text) = person_address($2)', [t.id, user.email]);
  }
  return joined;
}

/** Takes a person out of a test: their grant ends at this moment. */
export async function removeFromTest(db: Db, admin: string, testId: string, userId: string, now = new Date()): Promise<boolean> {
  if (!UUID.test(testId) || !UUID.test(userId)) return false;
  return tx(db, async (c) => {
    const r = await c.query<{ joined_at: Date }>('update test_members set removed_at = $3 where test_id = $1 and user_id = $2 and removed_at is null returning joined_at', [testId, userId, now]);
    if (!r.rowCount) return false;
    await c.query('delete from plan_overrides where user_id = $1 and test_id = $2', [userId, testId]);
    // taken out within UNDO_MS of being added (a mistake of the owner's): the test was never this person's free time,
    // so the note that their address had its trial, written at the join, is taken back. A trial of their own stays
    const joined = r.rows[0].joined_at;
    if (now.getTime() - joined.getTime() < UNDO_MS) await unnoteTrial(c, userId, joined);
    await audit(c, admin, 'test_remove', userId, { test: testId });
    return true;
  });
}

/** Takes a waiting address off a test's list. */
export async function removeInvite(db: Queryable, testId: string, email: string): Promise<boolean> {
  if (!UUID.test(testId)) return false;
  return Boolean((await db.query('delete from test_invites where test_id = $1 and lower(email::text) = lower($2)', [testId, email.trim()])).rowCount);
}

/** What the app shows a member (the billing status's `test`). */
export interface TestNote { name: string; endsAt: Date; ask: boolean; plan: TestPlan }

/**
 * The test this account is in, for the app: its name and end (the banner), and whether the ask shows now. Null for
 * anyone outside a test, for a member who pays, and from ASK_AFTER_MS after the end. `paying`: the caller knows
 * already whether the account has a real subscription (else it is read here).
 */
export async function testFor(db: Queryable, userId: string, now = new Date(), paying?: boolean): Promise<TestNote | null> {
  const r = await db.query<{ name: string; ends_at: Date; back_to_free_at: Date | null; plan: string }>(
    `select t.name, t.ends_at, t.plan, m.back_to_free_at from test_members m join tests t on t.id = m.test_id
     where m.user_id = $1 and m.removed_at is null order by t.ends_at desc limit 1`, [userId]);
  const row = r.rows[0];
  if (!row) return null;
  const end = row.ends_at.getTime();
  if (now.getTime() >= end + ASK_AFTER_MS) return null;
  if (paying ?? subscriptionPlan(await readSubscription(db, userId), now) !== 'free') return null;
  return { name: row.name, endsAt: row.ends_at, plan: planOf(row.plan), ask: now.getTime() >= end - ASK_BEFORE_MS && !row.back_to_free_at };
}

export const TEST_EVENTS = ['ask_seen', 'keep_pro', 'back_to_free'] as const;
export type TestEvent = typeof TEST_EVENTS[number];
const EVENT_COLUMN: Record<TestEvent, string> = { ask_seen: 'ask_seen_at', keep_pro: 'keep_pro_at', back_to_free: 'back_to_free_at' };

/**
 * What a member did at the ask: stored once each (the first time stays), and only in the ask's own days. True when
 * this call stored it. Nothing here changes a plan or a charge.
 */
export async function recordTestEvent(db: Queryable, userId: string, event: TestEvent, now = new Date()): Promise<boolean> {
  const col = EVENT_COLUMN[event];
  const r = await db.query(
    `update test_members m set ${col} = $2 from tests t
     where t.id = m.test_id and m.user_id = $1 and m.removed_at is null and m.${col} is null
       and $2 >= t.ends_at - make_interval(secs => $3::double precision / 1000) and $2 < t.ends_at + make_interval(secs => $4::double precision / 1000)`,
    [userId, now, ASK_BEFORE_MS, ASK_AFTER_MS]);
  return Boolean(r.rowCount);
}

/** Whether this account is a member inside its ask's days now (a tap from anyone else is refused). */
export async function inAskDays(db: Queryable, userId: string, now = new Date()): Promise<boolean> {
  const r = await db.query(
    `select 1 from test_members m join tests t on t.id = m.test_id
     where m.user_id = $1 and m.removed_at is null
       and $2 >= t.ends_at - make_interval(secs => $3::double precision / 1000) and $2 < t.ends_at + make_interval(secs => $4::double precision / 1000)`,
    [userId, now, ASK_BEFORE_MS, ASK_AFTER_MS]);
  return Boolean(r.rowCount);
}

// ---- the numbers ---------------------------------------------------------------------------------------------------

export interface TestMember {
  userId: string;
  email: string;
  joinedAt: string;
  /** Worked (a request, a saved version or a new track) in hours 0 to 168 after joining. */
  week1: boolean;
  week2: boolean;
  /** The member's hours 168 to 336 are over. */
  week2Done: boolean;
  sawAsk: boolean;
  keepPro: boolean;
  /** Has a paid subscription now (not a trial). */
  paid: boolean;
  /** `tapped`: chose "Go back to Free"; `ended`: the test is over and the member does not pay; null otherwise. */
  backToFree: 'tapped' | 'ended' | null;
}

export interface TestTotals {
  members: number; week1: number; week2: number; week2Done: number; sawAsk: number; keepPro: number; paid: number; backToFree: number;
  /** How many members pass the test's two lines: 4 of 10 back in week 2, 2 of 10 pay (rounded up for this many members). */
  week2Need: number; paidNeed: number;
  /** People the owner took out (not counted above). */
  removed: number;
}

export interface TestReport {
  id: string; name: string; days: number; startsAt: string; endsAt: string; ended: boolean;
  /** The plan the test gives its members. */
  plan: TestPlan;
  members: TestMember[];
  /** Addresses that have no account yet. */
  invites: string[];
  totals: TestTotals;
  /**
   * The test's own daily AI pool (billing/spend.ts): what its members spent today (UTC), and the day's amount.
   * `backstop`: the day's budget for everyone not paying, which stays over the test, and what counts against it for
   * a member (everyone's unpaid spend with every test's).
   */
  ai: { todayUsd: number; capUsd: number; backstop?: { budgetUsd: number; spentUsd: number } };
}

const ACT = `(
  select p.owner_id as user_id, c.created_at as at from chat_entries c join projects p on p.id = c.project_id where c.role = 'user'
  union all select p.owner_id, v.created_at from versions v join projects p on p.id = v.project_id
  union all select owner_id, created_at from projects)`;

/** One test with its members and totals at `now`; null when there is no such test. Reads only. */
export async function testReport(db: Queryable, testId: string, now = new Date(), limits?: SpendLimits): Promise<TestReport | null> {
  const t = await getTest(db, testId);
  if (!t) return null;
  const hours = (h: number) => `m.joined_at + interval '${h} hours'`;
  const rows = await db.query<{ user_id: string; email: string; joined_at: Date; week1: boolean; week2: boolean; ask_seen_at: Date | null; keep_pro_at: Date | null; back_to_free_at: Date | null; paid: boolean }>(
    `with act as ${ACT}
     select m.user_id, u.email::text as email, m.joined_at, m.ask_seen_at, m.keep_pro_at, m.back_to_free_at,
       exists (select 1 from act a where a.user_id = m.user_id and a.at <= $2 and a.at >= ${hours(WEEK1_HOURS[0])} and a.at < ${hours(WEEK1_HOURS[1])}) as week1,
       exists (select 1 from act a where a.user_id = m.user_id and a.at <= $2 and a.at >= ${hours(WEEK2_HOURS[0])} and a.at < ${hours(WEEK2_HOURS[1])}) as week2,
       exists (select 1 from subscriptions s where s.user_id = m.user_id and s.plan in ('pro', 'studio') and s.status = 'active') as paid
     from test_members m join users u on u.id = m.user_id
     where m.test_id = $1 and m.removed_at is null and u.deleted_at is null
     order by m.joined_at, u.email`, [t.id, now]);
  const ended = now >= t.endsAt;
  const by = (d: Date | null) => Boolean(d && d <= now);
  const members: TestMember[] = rows.rows.map((r) => ({
    userId: r.user_id, email: r.email, joinedAt: r.joined_at.toISOString(), week1: r.week1, week2: r.week2,
    week2Done: now.getTime() >= r.joined_at.getTime() + WEEK2_HOURS[1] * HOUR,
    sawAsk: by(r.ask_seen_at), keepPro: by(r.keep_pro_at), paid: r.paid,
    backToFree: r.paid ? null : by(r.back_to_free_at) ? 'tapped' : ended ? 'ended' : null,
  }));
  const invites = (await db.query<{ email: string }>('select email::text as email from test_invites where test_id = $1 order by created_at, email', [t.id])).rows.map((r) => r.email);
  const removed = (await db.query<{ n: number }>('select count(*)::int as n from test_members where test_id = $1 and removed_at is not null', [t.id])).rows[0].n;
  const count = (f: (m: TestMember) => unknown) => members.filter(f).length;
  const todayUsd = (await testSpendTodayUtc(db, now)).byTest.get(t.id) ?? 0;
  const capUsd = limits?.testCapUsd ?? resolveTestDailyCap();
  return {
    ai: { todayUsd, capUsd, ...(limits ? { backstop: await testBackstopToday(db, limits, now) } : {}) },
    id: t.id, name: t.name, days: t.days, plan: t.plan, startsAt: t.startsAt.toISOString(), endsAt: t.endsAt.toISOString(), ended, members, invites,
    totals: {
      members: members.length, week1: count((m) => m.week1), week2: count((m) => m.week2), week2Done: count((m) => m.week2Done),
      sawAsk: count((m) => m.sawAsk), keepPro: count((m) => m.keepPro), paid: count((m) => m.paid), backToFree: count((m) => m.backToFree),
      week2Need: Math.ceil(members.length * PASS.week2), paidNeed: Math.ceil(members.length * PASS.paid), removed,
    },
  };
}

/**
 * For the Tests tab before a test starts: a test's own daily AI pool and today's budget for everyone not paying, which
 * stays over every test. The tab warns when the second is the lower one.
 */
export async function testsBudget(db: Queryable, limits: SpendLimits, now = new Date()): Promise<{ capUsd: number; budgetUsd: number }> {
  return { capUsd: limits.testCapUsd ?? resolveTestDailyCap(), budgetUsd: (await testBackstopToday(db, limits, now)).budgetUsd };
}

/** Every test, newest first, each with its totals (at most 50). */
export async function listTests(db: Queryable, now = new Date(), limits?: SpendLimits): Promise<Omit<TestReport, 'members'>[]> {
  const ids = await db.query<{ id: string }>('select id from tests order by created_at desc limit 50');
  const out: Omit<TestReport, 'members'>[] = [];
  for (const { id } of ids.rows) {
    const r = await testReport(db, id, now, limits);
    if (r) { const { members: _members, ...rest } = r; out.push(rest); }
  }
  return out;
}
