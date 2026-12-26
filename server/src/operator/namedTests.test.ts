// The named test: free Pro by hand with an end date told on day 1 and one ask on the end day. Money and safety
// first: only the owner makes a test or adds people, a person who pays is left alone, the end is enforced at the
// edge, removing ends the grant at once, a test cannot extend itself, and the ask never shows to people outside a
// test.
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, ORIGIN, signIn, startTestOidc } from '../auth/testing';
import { checkAllowance } from '../billing/allowance';
import { FakePolarApi } from '../billing/polar';
import type { BillingStatus } from '../billing/routes';
import { createUser, setSubscription } from '../billing/testing';
import { createApp } from '../http/routes';
import { useKit } from '../testkit';
import { compPro } from './admin';
import { addToTest, ASK_AFTER_MS, ASK_BEFORE_MS, createTest, PASS, recordTestEvent, removeFromTest, testFor, testReport } from './namedTests';
import { WEEK2_HOURS } from './week2';
import { noteTrial, trialUsed } from './emailHistory';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });

const ADMIN = 'boss@example.com';
const HOUR = 3600e3;
const DAY = 24 * HOUR;
let app: ReturnType<typeof createApp>;
let polar: FakePolarApi;
beforeEach(() => {
  polar = new FakePolarApi();
  app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, adminEmails: [ADMIN], polar }));
});

const req = (cookie: string) => (url: string, json?: unknown) => app.request(url, json === undefined
  ? { headers: { cookie } }
  : { method: 'POST', headers: { cookie, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(json) });
const idOf = async (email: string) => (await kit().db.query('select id from users where email = $1', [email])).rows[0].id as string;
const statusOf = async (cookie: string) => (await (await req(cookie)('/api/billing/status')).json()) as BillingStatus;
/** Moves a test's end (and start) in the database, as the e2e does: the product has no way to do it. */
const endAt = (testId: string, at: Date) => kit().db.query(`update tests set ends_at = $2, starts_at = $2::timestamptz - make_interval(days => days) where id = $1`, [testId, at]);

test('only the owner: every test route answers 403 to anyone else and 401 signed out', async () => {
  const { cookie } = await signIn(app, { email: 'p@example.com' });
  const id = '00000000-0000-4000-8000-000000000000';
  const calls: [string, unknown?][] = [
    ['/api/admin/tests'], ['/api/admin/tests', { name: 'Game night test', days: 14 }], [`/api/admin/tests/${id}`],
    [`/api/admin/tests/${id}/members`, { people: ['p@example.com'] }], [`/api/admin/tests/${id}/members/${id}/remove`, {}],
    [`/api/admin/tests/${id}/invites/remove`, { email: 'x@example.com' }],
  ];
  for (const [url, body] of calls) {
    expect((await req(cookie)(url, body)).status, url).toBe(403);
    expect((await req('')(url, body)).status, url).toBe(401);
  }
  expect((await kit().db.query('select 1 from tests')).rowCount).toBe(0);
});

test('a free-Pro grant needs an end date (the plain grant still works with one)', async () => {
  const { cookie } = await signIn(app, { email: ADMIN });
  await signIn(app, { email: 'p@example.com' });
  const p = await idOf('p@example.com');
  for (const body of [{}, { notify: false }, { until: '' }, { until: 'forever' }]) {
    expect((await req(cookie)(`/api/admin/users/${p}/comp`, body)).status, JSON.stringify(body)).toBe(400);
  }
  expect((await kit().db.query('select 1 from plan_overrides')).rowCount).toBe(0);
  // in the past: refused too
  expect((await req(cookie)(`/api/admin/users/${p}/comp`, { until: '2020-01-01', notify: false })).status).toBe(400);
  const until = new Date(Date.now() + 10 * DAY).toISOString();
  expect((await req(cookie)(`/api/admin/users/${p}/comp`, { until, notify: false })).status).toBe(200);
  const row = (await kit().db.query('select until, test_id from plan_overrides where user_id = $1', [p])).rows[0];
  expect(row.until.toISOString()).toBe(until);
  expect(row.test_id).toBeNull();
});

test('a test: the owner makes it, adds people by email or account; each gets Pro until the end date, marked as the test', async () => {
  const boss = await signIn(app, { email: ADMIN });
  const a = await signIn(app, { email: 'a@example.com' });
  await signIn(app, { email: 'b@example.com' });
  const made = await req(boss.cookie)('/api/admin/tests', { name: '  Game night test ', days: 14 });
  expect(made.status).toBe(200);
  const t = (await made.json()) as { id: string; name: string; days: number; endsAt: string };
  expect(t).toMatchObject({ name: 'Game night test', days: 14 });
  // no end given: the end of the UTC day, 14 days on
  const end = new Date(t.endsAt);
  expect(end.toISOString().slice(11)).toBe('23:59:59.999Z');
  expect(Math.round((end.getTime() - Date.now()) / DAY)).toBeGreaterThanOrEqual(14);
  expect(end.getTime() - Date.now()).toBeLessThanOrEqual(15 * DAY);

  const added = await req(boss.cookie)(`/api/admin/tests/${t.id}/members`, { people: ['A@Example.com', await idOf('b@example.com'), 'later@example.com', 'not an address'] });
  expect(added.status).toBe(200);
  const out = (await added.json()) as { results: { who: string; result: string }[]; test: { members: unknown[]; invites: string[] } };
  expect(out.results.map((r) => r.result)).toEqual(['added', 'added', 'invited', 'invalid']);
  expect(out.test.members).toHaveLength(2);
  expect(out.test.invites).toEqual(['later@example.com']);

  const s = await statusOf(a.cookie);
  expect(s).toMatchObject({ plan: 'pro', comp: true, compEndsAt: t.endsAt, test: { name: 'Game night test', endsAt: t.endsAt, ask: false } });
  const grant = (await kit().db.query('select until, test_id, created_by::text as by from plan_overrides where user_id = $1', [await idOf('a@example.com')])).rows[0];
  expect(grant).toMatchObject({ test_id: t.id, by: ADMIN });
  expect(grant.until.toISOString()).toBe(t.endsAt);
  // each add is in the audit log, with no address in it
  const audit = await kit().db.query(`select detail from admin_audit where action = 'test_add'`);
  expect(audit.rowCount).toBe(2);
  expect(JSON.stringify(audit.rows)).not.toContain('example.com');

  // the address added before it had an account joins at its first sign-in, to the SAME end date
  const later = await signIn(app, { email: 'later@example.com' });
  expect(await statusOf(later.cookie)).toMatchObject({ plan: 'pro', comp: true, test: { name: 'Game night test', endsAt: t.endsAt } });
  expect((await kit().db.query('select 1 from test_invites')).rowCount).toBe(0);

  // adding again changes nothing
  const again = (await (await req(boss.cookie)(`/api/admin/tests/${t.id}/members`, { people: ['a@example.com'] })).json()) as { results: { result: string }[] };
  expect(again.results[0].result).toBe('already');
});

test('a test can give Studio: its members are on Studio until the end, the report and the app say so; Pro is the default', async () => {
  const boss = await signIn(app, { email: ADMIN });
  const s = await signIn(app, { email: 's@example.com' });
  const p = await signIn(app, { email: 'p@example.com' });
  const studio = (await (await req(boss.cookie)('/api/admin/tests', { name: 'Studios', days: 30, plan: 'studio' })).json()) as { id: string; plan: string; endsAt: string };
  const pro = (await (await req(boss.cookie)('/api/admin/tests', { name: 'Shows', days: 30 })).json()) as { id: string; plan: string };
  expect(studio.plan).toBe('studio');
  expect(pro.plan).toBe('pro');
  expect((await req(boss.cookie)('/api/admin/tests', { name: 'X', days: 30, plan: 'free' })).status).toBe(400);
  await req(boss.cookie)(`/api/admin/tests/${studio.id}/members`, { people: ['s@example.com'] });
  await req(boss.cookie)(`/api/admin/tests/${pro.id}/members`, { people: ['p@example.com'] });
  const sid = await idOf('s@example.com');
  expect((await checkAllowance(kit().db, sid)).plan).toBe('studio');
  expect((await checkAllowance(kit().db, await idOf('p@example.com'))).plan).toBe('pro');
  expect(await statusOf(s.cookie)).toMatchObject({ plan: 'studio', comp: true, compEndsAt: studio.endsAt, test: { name: 'Studios', plan: 'studio' } });
  expect(await statusOf(p.cookie)).toMatchObject({ plan: 'pro', test: { name: 'Shows', plan: 'pro' } });
  // the grant stops by itself at the end, as Pro's does
  expect((await checkAllowance(kit().db, sid, new Date(Date.parse(studio.endsAt) + 1))).plan).toBe('free');
  // a plain grant given by hand afterwards is Pro, never the test's Studio
  await compPro(kit().db, ADMIN, sid, new Date(Date.now() + 5 * DAY));
  expect((await checkAllowance(kit().db, sid)).plan).toBe('pro');
  const list = (await (await req(boss.cookie)('/api/admin/tests')).json()) as { tests: { name: string; plan: string }[] };
  expect(Object.fromEntries(list.tests.map((x) => [x.name, x.plan]))).toEqual({ Studios: 'studio', Shows: 'pro' });
});

test('bad input: a name, 1 to 60 days, an end that fits the days, at most 50 people a call', async () => {
  const { cookie } = await signIn(app, { email: ADMIN });
  const bad = [{}, { name: '', days: 14 }, { name: 'x'.repeat(61), days: 14 }, { name: 'T', days: 0 }, { name: 'T', days: 61 }, { name: 'T', days: 1.5 },
    { name: 'T', days: 14, endsAt: new Date(Date.now() + 30 * DAY).toISOString() }, { name: 'T', days: 14, endsAt: new Date(Date.now() - DAY).toISOString() },
    { name: 'T', days: 14, extra: 1 }];
  for (const body of bad) expect((await req(cookie)('/api/admin/tests', body)).status, JSON.stringify(body)).toBe(400);
  // the owner's own end of day, within a day of "14 days on"
  const endsAt = new Date(Date.now() + 14 * DAY + 5 * HOUR).toISOString();
  const ok = await req(cookie)('/api/admin/tests', { name: 'T', days: 14, endsAt });
  expect(((await ok.json()) as { endsAt: string }).endsAt).toBe(endsAt);
  const t = (await kit().db.query('select id from tests')).rows[0].id as string;
  expect((await req(cookie)(`/api/admin/tests/${t}/members`, { people: Array.from({ length: 51 }, (_, i) => `p${i}@example.com`) })).status).toBe(400);
  expect((await req(cookie)(`/api/admin/tests/${t}/members`, { people: [] })).status).toBe(400);
  expect((await req(cookie)('/api/admin/tests/00000000-0000-4000-8000-000000000000/members', { people: ['a@example.com'] })).status).toBe(404);
});

test('money: a person who pays, or is on a trial, is left as they are; a plain grant is not replaced; one test per person', async () => {
  const db = kit().db;
  const now = new Date('2026-11-16T09:00:00Z');
  const t = await createTest(db, ADMIN, { name: 'Game night test', days: 14 }, now);
  const payer = await createUser(db, 'payer@example.com');
  await setSubscription(db, payer, { plan: 'pro', status: 'active', start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') });
  const trial = await createUser(db, 'trial@example.com');
  await setSubscription(db, trial, { plan: 'pro', status: 'trialing', start: now, end: new Date(now.getTime() + 7 * DAY), trialEnd: new Date(now.getTime() + 7 * DAY) });
  const gifted = await createUser(db, 'gifted@example.com');
  const giftEnd = new Date('2027-01-01T00:00:00Z');
  await compPro(db, ADMIN, gifted, giftEnd, now);
  const free = await createUser(db, 'free@example.com');
  const res = await addToTest(db, ADMIN, t.id, ['payer@example.com', trial, 'gifted@example.com', 'free@example.com', '00000000-0000-4000-8000-000000000000'], now);
  expect(res.map((r) => r.result)).toEqual(['paying', 'paying', 'has_grant', 'added', 'no_account']);
  // nothing was written for the first three
  expect((await db.query('select user_id from test_members')).rows.map((r) => r.user_id)).toEqual([free]);
  expect((await db.query('select 1 from plan_overrides where user_id = any($1::uuid[])', [[payer, trial]])).rowCount).toBe(0);
  expect((await db.query('select until, test_id from plan_overrides where user_id = $1', [gifted])).rows[0]).toMatchObject({ until: giftEnd, test_id: null });
  expect(await testFor(db, payer, now)).toBeNull();
  // a second test for the same person would be more free time: refused, also after the first one ended
  const second = await createTest(db, ADMIN, { name: 'Round two', days: 14 }, now);
  expect((await addToTest(db, ADMIN, second.id, [free], now))[0].result).toBe('other_test');
  await db.query(`update tests set ends_at = $2, starts_at = $2::timestamptz - interval '14 days' where id = $1`, [t.id, new Date(now.getTime() - 30 * DAY)]);
  expect((await addToTest(db, ADMIN, second.id, [free], now))[0].result).toBe('other_test');
});

test('the end is real: Pro until the end, Free with 5 free changes a week from that moment, with no job in between', async () => {
  const db = kit().db;
  const now = new Date('2026-11-16T09:00:00Z');
  const t = await createTest(db, ADMIN, { name: 'Game night test', days: 14 }, now);
  expect(t.endsAt.toISOString()).toBe('2026-11-30T23:59:59.999Z');
  const u = await createUser(db, 'gm@example.com');
  await addToTest(db, ADMIN, t.id, [u], now);
  const before = await checkAllowance(db, u, new Date(t.endsAt.getTime() - 1));
  expect(before).toMatchObject({ plan: 'pro', freeReplies: null, paying: false });
  const after = await checkAllowance(db, u, t.endsAt);
  expect(after).toMatchObject({ plan: 'free', ok: true, freeReplies: { total: 5, left: 5 } });
  // the test was the free time: no 7-day trial is offered after it
  expect(after.trialUsed).toBe(true);
  // used up: refused like any Free account
  await db.query(`update users set free_taste_replies = 5, free_taste_week = date_trunc('week', $2::timestamptz at time zone 'utc')::date where id = $1`, [u, t.endsAt]);
  expect(await checkAllowance(db, u, t.endsAt)).toMatchObject({ plan: 'free', ok: false, code: 'pro_required' });
});

test('the ask: from 24 hours before the end to 3 days after, only to a member who does not pay and has not answered', async () => {
  const db = kit().db;
  const now = new Date('2026-11-16T09:00:00Z');
  const t = await createTest(db, ADMIN, { name: 'Game night test', days: 14 }, now);
  const u = await createUser(db, 'gm@example.com');
  const outside = await createUser(db, 'outside@example.com');
  await addToTest(db, ADMIN, t.id, [u], now);
  const end = t.endsAt.getTime();
  const at = (ms: number) => new Date(end + ms);
  expect(await testFor(db, u, now)).toEqual({ name: 'Game night test', endsAt: t.endsAt, ask: false, plan: 'pro' });
  expect((await testFor(db, u, at(-ASK_BEFORE_MS - 1)))!.ask).toBe(false);
  expect((await testFor(db, u, at(-ASK_BEFORE_MS)))!.ask).toBe(true);
  expect((await testFor(db, u, at(0)))!.ask).toBe(true);
  expect((await testFor(db, u, at(ASK_AFTER_MS - 1)))!.ask).toBe(true);
  // then it goes quiet
  expect(await testFor(db, u, at(ASK_AFTER_MS))).toBeNull();
  // never to people outside a test, whatever the time; and their taps are not stored
  for (const ms of [-ASK_BEFORE_MS, 0, DAY]) expect(await testFor(db, outside, at(ms))).toBeNull();
  expect(await recordTestEvent(db, outside, 'ask_seen', at(0))).toBe(false);
  // a tap outside the ask's days is not stored either
  expect(await recordTestEvent(db, u, 'keep_pro', now)).toBe(false);
  expect(await recordTestEvent(db, u, 'ask_seen', at(-HOUR))).toBe(true);
  expect(await recordTestEvent(db, u, 'ask_seen', at(HOUR))).toBe(false);   // once: the first time stays
  expect(await recordTestEvent(db, u, 'keep_pro', at(HOUR))).toBe(true);
  expect((await testFor(db, u, at(2 * HOUR)))!.ask).toBe(true);   // Keep Pro tapped but not paid: still asked
  expect(await recordTestEvent(db, u, 'back_to_free', at(3 * HOUR))).toBe(true);
  expect((await testFor(db, u, at(4 * HOUR)))!.ask).toBe(false);
  const row = (await db.query('select ask_seen_at, keep_pro_at, back_to_free_at from test_members where user_id = $1', [u])).rows[0];
  expect([row.ask_seen_at, row.keep_pro_at, row.back_to_free_at].map((d: Date) => d.getTime() - end)).toEqual([-HOUR, HOUR, 3 * HOUR]);
});

test('over HTTP: the banner data from day 1, the ask on the end day, Keep Pro opens a checkout with NO trial, Go back to Free ends the ask', async () => {
  const boss = await signIn(app, { email: ADMIN });
  const gm = await signIn(app, { email: 'gm@example.com' });
  const out = await signIn(app, { email: 'outside@example.com' });
  const t = (await (await req(boss.cookie)('/api/admin/tests', { name: 'Game night test', days: 14 })).json()) as { id: string; endsAt: string };
  await req(boss.cookie)(`/api/admin/tests/${t.id}/members`, { people: ['gm@example.com'] });
  expect((await statusOf(gm.cookie)).test).toEqual({ name: 'Game night test', endsAt: t.endsAt, ask: false, plan: 'pro', freeChanges: 5 });
  expect((await statusOf(out.cookie)).test).toBeUndefined();
  // a tap before the end day is refused; so is anything that is not one of the three words
  expect((await req(gm.cookie)('/api/me/test', { event: 'keep_pro' })).status).toBe(409);
  for (const body of [{}, { event: 'paid' }, { event: 'ask_seen', text: 'x' }]) expect((await req(gm.cookie)('/api/me/test', body)).status).toBe(400);
  expect((await req('')('/api/me/test', { event: 'ask_seen' })).status).toBe(401);

  // the end day
  const end = new Date(Date.now() + 6 * HOUR);
  await endAt(t.id, end);
  await kit().db.query('update plan_overrides set until = $1 where test_id = $2', [end, t.id]);
  const s = await statusOf(gm.cookie);
  expect(s).toMatchObject({ plan: 'pro', comp: true, test: { ask: true } });
  expect((await statusOf(out.cookie)).test).toBeUndefined();
  expect((await req(out.cookie)('/api/me/test', { event: 'ask_seen' })).status).toBe(409);
  expect((await req(gm.cookie)('/api/me/test', { event: 'ask_seen' })).status).toBe(200);
  expect((await req(gm.cookie)('/api/me/test', { event: 'keep_pro' })).status).toBe(200);
  // Keep Pro: the normal checkout, paid from today (the test was the free time)
  const co = await req(gm.cookie)('/api/billing/checkout', { interval: 'month' });
  expect(co.status).toBe(200);
  expect(polar.checkouts).toHaveLength(1);
  expect(polar.checkouts[0]).toMatchObject({ allowTrial: false, productId: 'prod_month', currency: 'usd' });
  // someone outside a test still gets the trial: the rule is the member's only
  await req(out.cookie)('/api/billing/checkout', { interval: 'month' });
  expect(polar.checkouts[1].allowTrial).toBeUndefined();
  // nothing was charged and nothing changed by the taps
  expect((await kit().db.query('select 1 from subscriptions')).rowCount).toBe(0);

  // after the end: Free, the weekly counter, still asked for 3 days
  const past = new Date(Date.now() - HOUR);
  await endAt(t.id, past);
  await kit().db.query('update plan_overrides set until = $1 where test_id = $2', [past, t.id]);
  const after = await statusOf(gm.cookie);
  expect(after).toMatchObject({ plan: 'free', comp: false, compEndsAt: null, freeReplies: { total: 5, left: 5 }, trialUsed: true, test: { ask: true } });
  expect((await req(gm.cookie)('/api/me/test', { event: 'back_to_free' })).status).toBe(200);
  expect((await statusOf(gm.cookie)).test).toMatchObject({ ask: false });
  // 3 days after: quiet
  await endAt(t.id, new Date(Date.now() - 3 * DAY - HOUR));
  expect((await statusOf(gm.cookie)).test).toBeUndefined();
});

test('a member who pays: no ask, no banner data, and the payment is theirs alone', async () => {
  const db = kit().db;
  const now = new Date('2026-11-16T09:00:00Z');
  const t = await createTest(db, ADMIN, { name: 'Game night test', days: 14 }, now);
  const u = await createUser(db, 'gm@example.com');
  await addToTest(db, ADMIN, t.id, [u], now);
  await setSubscription(db, u, { plan: 'pro', status: 'active', start: new Date('2026-11-30T10:00:00Z'), end: new Date('2026-12-30T10:00:00Z') });
  expect(await testFor(db, u, new Date('2026-11-30T12:00:00Z'))).toBeNull();
  expect(await testFor(db, u, new Date('2026-12-01T12:00:00Z'))).toBeNull();
});

test('removing a person ends their grant at once; the owner can put them back while the test runs', async () => {
  const boss = await signIn(app, { email: ADMIN });
  const gm = await signIn(app, { email: 'gm@example.com' });
  const u = await idOf('gm@example.com');
  const t = (await (await req(boss.cookie)('/api/admin/tests', { name: 'Game night test', days: 14 })).json()) as { id: string; endsAt: string };
  await req(boss.cookie)(`/api/admin/tests/${t.id}/members`, { people: [u, 'wait@example.com'] });
  expect((await statusOf(gm.cookie)).plan).toBe('pro');
  const gone = await req(boss.cookie)(`/api/admin/tests/${t.id}/members/${u}/remove`, {});
  expect(gone.status).toBe(200);
  const s = await statusOf(gm.cookie);
  expect(s).toMatchObject({ plan: 'free', comp: false, freeReplies: { total: 5 } });
  expect(s.test).toBeUndefined();
  expect((await kit().db.query('select 1 from plan_overrides where user_id = $1', [u])).rowCount).toBe(0);
  expect((await req(gm.cookie)('/api/me/test', { event: 'ask_seen' })).status).toBe(409);
  // an address that waits can be taken off the list too
  expect((await req(boss.cookie)(`/api/admin/tests/${t.id}/invites/remove`, { email: 'wait@example.com' })).status).toBe(200);
  expect((await kit().db.query('select 1 from test_invites')).rowCount).toBe(0);
  // back in: the same end date as everyone
  const back = (await (await req(boss.cookie)(`/api/admin/tests/${t.id}/members`, { people: [u] })).json()) as { results: { result: string }[] };
  expect(back.results[0].result).toBe('added');
  expect(await statusOf(gm.cookie)).toMatchObject({ plan: 'pro', compEndsAt: t.endsAt });
  // removing through the function is the same thing
  await removeFromTest(kit().db, ADMIN, t.id, u, new Date());
  expect((await statusOf(gm.cookie)).plan).toBe('free');
});

test('a test cannot extend itself: no route changes its end, adding again keeps the end, and nobody joins after it', async () => {
  const boss = await signIn(app, { email: ADMIN });
  const gm = await signIn(app, { email: 'gm@example.com' });
  await signIn(app, { email: 'late@example.com' });
  const t = (await (await req(boss.cookie)('/api/admin/tests', { name: 'Game night test', days: 14 })).json()) as { id: string; endsAt: string };
  await req(boss.cookie)(`/api/admin/tests/${t.id}/members`, { people: ['gm@example.com', 'notyet@example.com'] });
  for (const method of ['PUT', 'PATCH', 'DELETE']) {
    const r = await app.request(`/api/admin/tests/${t.id}`, { method, headers: { cookie: boss.cookie, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ days: 60, endsAt: '2030-01-01T00:00:00Z' }) });
    expect(r.status, method).toBe(404);
  }
  // posting a new end to the test's own address is not a thing either
  expect((await req(boss.cookie)(`/api/admin/tests/${t.id}`, { endsAt: '2030-01-01T00:00:00Z' })).status).toBe(404);
  expect(((await (await req(boss.cookie)(`/api/admin/tests/${t.id}`)).json()) as { endsAt: string }).endsAt).toBe(t.endsAt);
  // over: adding is refused, and an address that waited does not join at its sign-in
  await endAt(t.id, new Date(Date.now() - HOUR));
  const late = await req(boss.cookie)(`/api/admin/tests/${t.id}/members`, { people: ['late@example.com'] });
  expect(late.status).toBe(409);
  const ny = await signIn(app, { email: 'notyet@example.com' });
  expect(await statusOf(ny.cookie)).toMatchObject({ plan: 'free' });
  expect((await statusOf(ny.cookie)).test).toBeUndefined();
  expect((await kit().db.query('select count(*)::int as n from test_members')).rows[0].n).toBe(1);
  expect(gm.cookie).toBeTruthy();
});

test('a plain grant given to a member by hand takes them out of the test (its banner and ask no longer hold)', async () => {
  const db = kit().db;
  const now = new Date('2026-11-16T09:00:00Z');
  const t = await createTest(db, ADMIN, { name: 'Game night test', days: 14 }, now);
  const u = await createUser(db, 'gm@example.com');
  const v = await createUser(db, 'gm2@example.com');
  await addToTest(db, ADMIN, t.id, [u, v], now);
  await compPro(db, ADMIN, u, new Date('2027-01-01T00:00:00Z'), now);
  expect((await db.query('select test_id from plan_overrides where user_id = $1', [u])).rows[0].test_id).toBeNull();
  expect(await testFor(db, u, new Date('2026-11-30T12:00:00Z'))).toBeNull();
  // taking the grant away in the Users tab also takes the person out
  await compPro(db, ADMIN, v, null, now);
  expect(await testFor(db, v, new Date('2026-11-30T12:00:00Z'))).toBeNull();
  expect((await db.query('select count(*)::int as n from test_members where removed_at is not null')).rows[0].n).toBe(2);
});

test('the numbers: per member the week-2 window of the study (hours 168 to 336 from joining), the ask, the payment; totals against the pass numbers', async () => {
  const db = kit().db;
  const now = new Date('2026-11-01T00:00:00Z');
  const t = await createTest(db, ADMIN, { name: 'Game night test', days: 14 }, now);
  const mk = async (n: string) => createUser(db, `${n}@example.com`);
  const ids = { w1: await mk('w1'), edgeIn: await mk('edgein'), edgeOut: await mk('edgeout'), early: await mk('early'), payer: await mk('payer'), quiet: await mk('quiet'), gone: await mk('gone') };
  await addToTest(db, ADMIN, t.id, Object.values(ids), now);
  expect(WEEK2_HOURS).toEqual([168, 336]);
  const at = (h: number) => new Date(now.getTime() + h * HOUR);
  const project = async (owner: string, created: Date) => (await db.query<{ id: string }>(
    `insert into projects (owner_id, slug, name, code, created_at, updated_at) values ($1, $2, 'T', 's("bd")', $3, $3) returning id`, [owner, `s-${Math.random().toString(36).slice(2, 10)}`, created])).rows[0].id;
  const ask = (pid: string, when: Date) => db.query(`insert into chat_entries (project_id, role, body, created_at) values ($1, 'user', '{"role":"user","text":"x"}', $2)`, [pid, when]);
  // work before joining never counts (the track was there already)
  for (const u of Object.values(ids)) await project(u, at(-48));
  await ask(await project(ids.w1, at(30)), at(31));                       // week 1 only
  await ask((await db.query('select id from projects where owner_id = $1', [ids.edgeIn])).rows[0].id, at(168));   // the first moment of day 7
  await ask((await db.query('select id from projects where owner_id = $1', [ids.edgeOut])).rows[0].id, at(336));  // the first moment of day 14: outside
  await project(ids.early, at(167.9));                                    // the last moment of day 6: week 1
  await db.query(`insert into versions (project_id, seq, code, source, created_at) select id, 1, 's("hh")', 'manual', $2 from projects where owner_id = $1`, [ids.payer, at(200)]);
  await setSubscription(db, ids.payer, { plan: 'pro', status: 'active', start: at(335), end: at(335 + 720) });
  await removeFromTest(db, ADMIN, t.id, ids.gone, at(10));
  const end = t.endsAt.getTime();
  await recordTestEvent(db, ids.payer, 'ask_seen', new Date(end - HOUR));
  await recordTestEvent(db, ids.payer, 'keep_pro', new Date(end - HOUR));
  await recordTestEvent(db, ids.quiet, 'ask_seen', new Date(end - HOUR));
  await recordTestEvent(db, ids.w1, 'ask_seen', new Date(end - HOUR));
  await recordTestEvent(db, ids.w1, 'back_to_free', new Date(end - HOUR));

  const r = await testReport(db, t.id, new Date(end + DAY));
  expect(r).toMatchObject({ name: 'Game night test', days: 14, ended: true });
  const by = Object.fromEntries(r!.members.map((m) => [m.email.split('@')[0], m]));
  expect(Object.keys(by).sort()).toEqual(['early', 'edgein', 'edgeout', 'payer', 'quiet', 'w1']);   // the removed one is not counted
  const flags = (m: NonNullable<typeof r>['members'][number]) => [m.week1, m.week2, m.sawAsk, m.keepPro, m.paid, m.backToFree];
  expect(flags(by.w1)).toEqual([true, false, true, false, false, 'tapped']);
  expect(flags(by.edgein)).toEqual([false, true, false, false, false, 'ended']);
  expect(flags(by.edgeout)).toEqual([false, false, false, false, false, 'ended']);
  expect(flags(by.early)).toEqual([true, false, false, false, false, 'ended']);
  expect(flags(by.payer)).toEqual([false, true, true, true, true, null]);
  expect(flags(by.quiet)).toEqual([false, false, true, false, false, 'ended']);
  expect(by.w1.joinedAt).toBe(now.toISOString());
  expect(PASS).toEqual({ week2: 0.4, paid: 0.2 });
  expect(r!.totals).toEqual({ members: 6, week1: 2, week2: 2, week2Done: 6, sawAsk: 3, keepPro: 1, paid: 1, backToFree: 5, week2Need: 3, paidNeed: 2, removed: 1 });
  // no chat text anywhere in the report
  expect(JSON.stringify(r)).not.toContain('"text"');
  // before the end: nobody "went back" yet by the end alone, and week 2 is still open for everyone on day 8
  const mid = await testReport(db, t.id, at(8 * 24));
  expect(mid!.ended).toBe(false);
  expect(mid!.totals).toMatchObject({ week2Done: 0, backToFree: 0 });
});


test('review 4: an invited address joins at its first sign-in however the person writes it: dots, a +tag, capitals (one inbox is one person)', async () => {
  const db = kit().db;
  const now = new Date();
  const t = await createTest(db, ADMIN, { name: 'Game night test', days: 14 }, now);
  const out = await addToTest(db, ADMIN, t.id, ['j.doe@gmail.com', 'Sam.Lee+games@gmail.com', 'plain@example.com'], now);
  expect(out.map((r) => r.result)).toEqual(['invited', 'invited', 'invited']);
  // each signs up with another spelling of the same inbox
  for (const email of ['jdoe@gmail.com', 'samlee@gmail.com', 'Plain@Example.com']) {
    const me = await signIn(app, { email });
    expect(await statusOf(me.cookie), email).toMatchObject({ plan: 'pro', comp: true, test: { name: 'Game night test' } });
  }
  // each took its own place: nobody waits any more, and the test has 3 members, not 6 places
  expect((await db.query('select 1 from test_invites')).rowCount).toBe(0);
  expect((await testReport(db, t.id, now))?.totals.members).toBe(3);
  // a stranger's address that only looks close does not join
  await addToTest(db, ADMIN, t.id, ['j.doe@outlook.example'], now);
  const other = await signIn(app, { email: 'jdoe@outlook.example' });
  expect((await statusOf(other.cookie)).plan).toBe('free');
  expect((await db.query('select 1 from test_invites')).rowCount).toBe(1);
});

test('review 8: a person taken out within 24 hours of being added gets the 7-day trial back; after 24 hours, or with a trial of their own before, not', async () => {
  const db = kit().db;
  const now = new Date('2026-11-16T09:00:00Z');
  const t = await createTest(db, ADMIN, { name: 'Game night test', days: 14 }, now);
  const mistake = await createUser(db, 'mistake@example.com');
  const stayed = await createUser(db, 'stayed@example.com');
  const hadTrial = await createUser(db, 'had-trial@example.com');
  // one of them had Pro's trial long before the test
  await noteTrial(db, hadTrial, new Date('2026-10-01T00:00:00Z'));
  await addToTest(db, ADMIN, t.id, [mistake, stayed, hadTrial], now);
  for (const u of [mistake, stayed, hadTrial]) expect(await trialUsed(db, u)).toBe(true);
  // added by mistake, taken out 3 hours later: as if never added
  expect(await removeFromTest(db, ADMIN, t.id, mistake, new Date(now.getTime() + 3 * HOUR))).toBe(true);
  expect(await trialUsed(db, mistake)).toBe(false);
  expect((await checkAllowance(db, mistake, new Date(now.getTime() + 4 * HOUR))).trialUsed).toBe(false);
  // their own earlier trial stays used, whenever they are taken out
  expect(await removeFromTest(db, ADMIN, t.id, hadTrial, new Date(now.getTime() + 3 * HOUR))).toBe(true);
  expect(await trialUsed(db, hadTrial)).toBe(true);
  // after 24 hours the test was their free time
  expect(await removeFromTest(db, ADMIN, t.id, stayed, new Date(now.getTime() + 25 * HOUR))).toBe(true);
  expect(await trialUsed(db, stayed)).toBe(true);
  // put back and taken out again a week on: the first day's rule does not open a second time
  await addToTest(db, ADMIN, t.id, [mistake], new Date(now.getTime() + 5 * HOUR));
  expect(await trialUsed(db, mistake)).toBe(true);
  expect(await removeFromTest(db, ADMIN, t.id, mistake, new Date(now.getTime() + 8 * DAY))).toBe(true);
  expect(await trialUsed(db, mistake)).toBe(true);
});
