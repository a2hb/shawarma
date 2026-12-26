// The admin API: who may use it (the critical part: signed out 401, everyone not in SHAWARMA_ADMIN_EMAILS
// 403, on every route), its actions (comp, suspend, reset allowance) with their audit log and effects,
// the spend and funnel reports, and the funnel hooks on sign-in, projects and chat.
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, ORIGIN, signIn, startTestOidc } from '../auth/testing';
import { addUsage, setSubscription } from '../billing/testing';
import { SEND_EMAIL_JOB } from '../email/jobs';
import { useKit } from '../testkit';
import { MemoryKeyStore } from '../ai/keystore';
import { createApp } from '../http/routes';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });

const ADMIN = 'boss@example.com';
let app: ReturnType<typeof createApp>;
beforeEach(() => { app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, adminEmails: [' Boss@Example.com '] })); });

type Init = RequestInit & { json?: unknown };
const req = (cookie: string) => (url: string, init: Init = {}) => {
  const { json, ...rest } = init;
  const method = (rest.method ?? 'GET').toUpperCase();
  return app.request(url, {
    ...rest,
    headers: { cookie, ...(method === 'GET' ? {} : ORIGIN), ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...(rest.headers as object) },
    ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
  });
};
const idOf = async (email: string) => (await kit().db.query('select id from users where email = $1', [email])).rows[0].id as string;

const someId = '00000000-0000-4000-8000-000000000001';
const ADMIN_CALLS: [string, string, unknown?][] = [
  ['GET', '/api/admin/users'],
  ['GET', '/api/admin/users?q=x'],
  ['GET', `/api/admin/users/${someId}`],
  ['POST', `/api/admin/users/${someId}/comp`, { until: '2099-01-01' }],
  ['POST', `/api/admin/users/${someId}/suspend`, {}],
  ['POST', `/api/admin/users/${someId}/unsuspend`, {}],
  ['POST', `/api/admin/users/${someId}/reset-allowance`, {}],
  ['GET', '/api/admin/spend'],
  ['GET', '/api/admin/money'],
  ['PUT', '/api/admin/budgets/visitor', { dailyUsd: 2 }],
  ['POST', '/api/admin/budgets/boosts', { pool: 'visitor', extraUsd: 5, days: 1 }],
  ['POST', '/api/admin/budgets/boosts/1/cancel', {}],
  ['GET', '/api/admin/funnel'],
  ['GET', '/api/admin/week2'],
  ['GET', '/api/admin'],
  ['GET', '/api/admin/anything-else'],
];

test('signed out: 401 on every admin API', async () => {
  for (const [method, url, json] of ADMIN_CALLS) {
    const r = await req('')(url, { method, ...(json !== undefined ? { json } : {}) });
    expect(r.status, `${method} ${url}`).toBe(401);
  }
});

test('signed in but not an admin: 403 on every admin API, and nothing changes', async () => {
  const { cookie } = await signIn(app, { email: 'someone@example.com' });
  const victim = await idOf('someone@example.com');
  for (const [method, url, json] of ADMIN_CALLS) {
    const r = await req(cookie)(url.replace(someId, victim), { method, ...(json !== undefined ? { json } : {}) });
    expect(r.status, `${method} ${url}`).toBe(403);
    expect(await r.json()).toMatchObject({ code: 'forbidden' });
  }
  expect((await kit().db.query('select count(*)::int as n from admin_audit')).rows[0].n).toBe(0);
  expect((await kit().db.query('select suspended_at from users where id = $1', [victim])).rows[0].suspended_at).toBeNull();
  expect((await (await req(cookie)('/api/me')).json()).admin).toBeUndefined();
});

test('nobody is an admin when SHAWARMA_ADMIN_EMAILS is empty', async () => {
  app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null }));
  const { cookie } = await signIn(app, { email: ADMIN });
  expect((await req(cookie)('/api/admin/users')).status).toBe(403);
});

test('local mode has no admin API', async () => {
  const local = createApp({ ...kit().deps(), client: () => { throw new Error('no'); }, keys: new MemoryKeyStore(), verifyKey: async () => {} });
  expect((await local.request('/api/admin/users')).status).toBe(404);
});

test("a suspended admin's session ends like anyone's", async () => {
  const admins = ['boss@example.com'];
  app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, adminEmails: admins }));
  const { cookie } = await signIn(app, { email: ADMIN });
  expect((await req(cookie)('/api/admin/users')).status).toBe(200);
  // a deleted (or suspended) admin's session no longer works at all
  await kit().db.query('update users set suspended_at = now() where email = $1', [ADMIN]);
  expect((await req(cookie)('/api/admin/users')).status).toBe(401);
});

test('admin POSTs keep the CSRF rule: no Origin or another site is refused', async () => {
  const { cookie } = await signIn(app, { email: ADMIN });
  await signIn(app, { email: 'u@example.com' });
  const uid = await idOf('u@example.com');
  const post = (headers: Record<string, string>) => app.request(`/api/admin/users/${uid}/suspend`, { method: 'POST', headers: { cookie, 'content-type': 'application/json', ...headers }, body: '{}' });
  expect((await post({})).status).toBe(403);
  expect((await post({ origin: 'https://evil.example' })).status).toBe(403);
  expect((await kit().db.query('select suspended_at from users where id = $1', [uid])).rows[0].suspended_at).toBeNull();
});

test('users: search, detail with plan, spend and storage; /api/me says admin', async () => {
  const { cookie } = await signIn(app, { email: ADMIN });
  const r = req(cookie);
  expect((await (await r('/api/me')).json()).admin).toBe(true);
  await signIn(app, { email: 'alice@example.com' });
  await signIn(app, { email: 'bob@example.com' });
  const alice = await idOf('alice@example.com');
  const now = new Date();
  await setSubscription(kit().db, alice, { plan: 'pro', status: 'active', start: new Date(now.getTime() - 864e5), end: new Date(now.getTime() + 29 * 864e5) });
  await addUsage(kit().db, alice, 2, now);
  await addUsage(kit().db, alice, 1, new Date(now.getTime() - 40 * 864e5));

  const all = await (await r('/api/admin/users')).json();
  expect(all.users.map((u: { email: string }) => u.email).sort()).toEqual(['alice@example.com', 'bob@example.com', ADMIN, 'owner@localhost']);
  const found = await (await r('/api/admin/users?q=ALICE')).json();
  expect(found.users).toHaveLength(1);
  expect(found.users[0]).toMatchObject({ email: 'alice@example.com', plan: 'pro', status: 'active', spentPeriodUsd: 2, spentAllTimeUsd: 3, allowanceUsd: 6, storageBytes: 0 });
  expect(found.users[0].lastActiveAt).not.toBeNull();
  // LIKE wildcards in the search are literal
  expect((await (await r('/api/admin/users?q=%25')).json()).users).toHaveLength(0);
  // filters, counts, sort and page come from the query; values it does not know are ignored
  expect(all).toMatchObject({ total: 4, page: 1, pageSize: 100, counts: { plan: { all: 4, pro: 1, free: 3 }, source: { all: 4, direct: 4 } } });
  const pro = await (await r('/api/admin/users?plan=pro&activity=active7&sort=ai_all&dir=asc&page=1')).json();
  expect(pro.users.map((u: { email: string }) => u.email)).toEqual(['alice@example.com']);
  expect(pro.counts.plan).toMatchObject({ all: 3, pro: 1, free: 2 });   // the three signed in this week
  const odd = await (await r('/api/admin/users?plan=gold&signed=12&sort=height&page=-3')).json();
  expect(odd).toMatchObject({ total: 4, page: 1 });

  const detail = await (await r(`/api/admin/users/${alice}`)).json();
  expect(detail).toMatchObject({ id: alice, plan: 'pro', projects: [], audit: [], shares: [] });
  expect(detail.logHash).toMatch(/^[0-9a-f]{16}$/);
  expect((await r('/api/admin/users/not-a-uuid')).status).toBe(404);
  expect((await r(`/api/admin/users/${someId}`)).status).toBe(404);
});

test('comp Pro until a date: effectivePlan honours it, audit-logged, removable', async () => {
  const { cookie } = await signIn(app, { email: ADMIN });
  const { cookie: uc } = await signIn(app, { email: 'friend@example.com' });
  const uid = await idOf('friend@example.com');
  expect((await (await req(uc)('/api/me')).json()).plan).toBe('free');

  expect((await req(cookie)(`/api/admin/users/${uid}/comp`, { method: 'POST', json: { until: '2001-01-01' } })).status).toBe(400);
  expect((await req(cookie)(`/api/admin/users/${uid}/comp`, { method: 'POST', json: { until: 'soon' } })).status).toBe(400);
  const res = await req(cookie)(`/api/admin/users/${uid}/comp`, { method: 'POST', json: { until: '2099-06-30' } });
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ plan: 'pro', compUntil: '2099-06-30T23:59:59.999Z', audit: [{ adminEmail: ADMIN, action: 'comp_pro', detail: { until: '2099-06-30T23:59:59.999Z' } }] });
  const me = await (await req(uc)('/api/me')).json();
  expect(me).toMatchObject({ plan: 'pro', limits: { maxProjects: 200, thinkDeeper: true }, billing: { ok: true } });
  // chat works on the comp
  await req(uc)('/api/projects', { method: 'POST', json: { name: 'Song', code: 's("bd")' } });
  const chat = await req(uc)('/api/projects/song/chat', { method: 'POST', json: { code: 's("bd")', message: 'hi' } });
  expect(chat.status).toBe(200);
  await chat.text();

  // the person is emailed that Pro is on, once per end date, with the operator's note
  const queued = async () => (await kit().db.query(`select payload from jobs where kind = 'send_email' and payload->>'kind' = 'comp_pro' and payload->>'userId' = $1`, [uid])).rows.map((r) => r.payload);
  expect(await queued()).toEqual([{ userId: uid, kind: 'comp_pro', key: '2099-06-30', data: { compUntil: '2099-06-30T23:59:59.999Z' } }]);
  await req(cookie)(`/api/admin/users/${uid}/comp`, { method: 'POST', json: { until: '2099-07-31', note: 'Thanks for the feedback!' } });
  expect((await queued()).at(-1)).toMatchObject({ key: '2099-07-31', data: { note: 'Thanks for the feedback!' } });
  // notify: false sends nothing
  await req(cookie)(`/api/admin/users/${uid}/comp`, { method: 'POST', json: { until: '2099-08-31', notify: false } });
  expect(await queued()).toHaveLength(2);

  const off = await req(cookie)(`/api/admin/users/${uid}/comp`, { method: 'POST', json: { until: null } });
  expect(await off.json()).toMatchObject({ plan: 'free', compUntil: null });
  expect((await (await req(uc)('/api/me')).json()).plan).toBe('free');
});

test('suspend: sessions end, sign-in is refused with its own message; unsuspend lets them back', async () => {
  const { cookie } = await signIn(app, { email: ADMIN });
  const { cookie: uc } = await signIn(app, { email: 'spammer@example.com' });
  const uid = await idOf('spammer@example.com');
  const res = await req(cookie)(`/api/admin/users/${uid}/suspend`, { method: 'POST', json: { reason: 'abuse' } });
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ suspendedReason: 'abuse', audit: [{ action: 'suspend', detail: { reason: 'abuse', sessionsEnded: 1 } }] });
  expect((await req(uc)('/api/projects')).status).toBe(401);
  const again = await signIn(app, { email: 'spammer@example.com' });
  expect(again.location).toBe('/?error=suspended');
  expect(again.cookie).not.toMatch(/shawarma_session=/);

  // an admin cannot lock themselves out
  const self = await idOf(ADMIN);
  expect((await req(cookie)(`/api/admin/users/${self}/suspend`, { method: 'POST', json: {} })).status).toBe(409);

  const un = await req(cookie)(`/api/admin/users/${uid}/unsuspend`, { method: 'POST', json: {} });
  expect(await un.json()).toMatchObject({ suspendedAt: null });
  const back = await signIn(app, { email: 'spammer@example.com' });
  expect(back.location).toBe('/');
  expect((await req(back.cookie)('/api/projects')).status).toBe(200);
});

test('reset allowance: earlier spend in the period stops counting; audit-logged', async () => {
  const { cookie } = await signIn(app, { email: ADMIN });
  const { cookie: uc } = await signIn(app, { email: 'heavy@example.com' });
  const uid = await idOf('heavy@example.com');
  const now = new Date();
  await setSubscription(kit().db, uid, { plan: 'pro', status: 'active', start: new Date(now.getTime() - 864e5), end: new Date(now.getTime() + 29 * 864e5) });
  await addUsage(kit().db, uid, 6, new Date(now.getTime() - 60_000));
  expect((await (await req(uc)('/api/me')).json()).billing).toMatchObject({ ok: false, code: 'allowance' });
  const res = await req(cookie)(`/api/admin/users/${uid}/reset-allowance`, { method: 'POST', json: {} });
  expect(await res.json()).toMatchObject({ spentPeriodUsd: 0, spentAllTimeUsd: 6, audit: [{ action: 'reset_allowance', detail: { spentBeforeUsd: 6 } }] });
  expect((await (await req(uc)('/api/me')).json()).billing).toMatchObject({ ok: true, usedPercent: 0 });
});

test('spend: totals, top spenders and cap hits; funnel from the hooks', async () => {
  const { cookie } = await signIn(app, { email: ADMIN });
  const { cookie: uc } = await signIn(app, { email: 'new@example.com' });
  const uid = await idOf('new@example.com');
  const r = req(uc);
  // first project (once), then a chat refused on Free (its free replies used)
  expect((await r('/api/projects', { method: 'POST', json: { name: 'A', code: 's("bd")' } })).status).toBe(200);
  await r('/api/projects', { method: 'POST', json: { name: 'B', code: 's("bd")' } });
  await kit().db.query('update users set free_taste_replies = 5 where id = $1', [uid]);
  expect((await r('/api/projects/a/chat', { method: 'POST', json: { code: 's("bd")', message: 'x' } })).status).toBe(402);
  // on Pro with the allowance used: a cap hit
  const now = new Date();
  await setSubscription(kit().db, uid, { plan: 'pro', status: 'active', start: new Date(now.getTime() - 864e5), end: new Date(now.getTime() + 29 * 864e5) });
  await addUsage(kit().db, uid, 6.5, now);
  expect((await r('/api/projects/a/chat', { method: 'POST', json: { code: 's("bd")', message: 'x' } })).status).toBe(402);

  const spend = await (await req(cookie)('/api/admin/spend')).json();
  expect(spend.totals).toEqual({ todayUsd: 6.5, last7dUsd: 6.5, last30dUsd: 6.5 });
  expect(spend.top).toEqual([{ id: uid, email: 'new@example.com', spentUsd: 6.5 }]);
  expect(spend.month).toMatchObject({ spentUsd: 6.5, limitUsd: 200 });
  process.env.SHAWARMA_ANTHROPIC_LIMIT_USD = '320';
  try { expect((await (await req(cookie)('/api/admin/spend')).json()).month.limitUsd).toBe(320); } finally { delete process.env.SHAWARMA_ANTHROPIC_LIMIT_USD; }
  expect(spend.capHits).toEqual([{ kind: 'allowance', today: 1, last7d: 1, last30d: 1 }]);

  const f = await (await req(cookie)('/api/admin/funnel?days=7')).json();
  expect(f.days).toBe(7);
  // the admin's own sign-up is the house's, left out
  expect(f.counts).toMatchObject({ signup: 1, first_project: 1, first_chat_refused_free: 1, trial_started: 0 });
  expect(f.rates[0]).toMatchObject({ from: 'signup', to: 'first_project', rate: 1 });
  const rows = await kit().db.query('select kind from funnel_events where user_id = $1 order by id', [uid]);
  expect(rows.rows.map((x) => x.kind)).toEqual(['signup', 'first_project', 'first_chat_refused_free']);
});

test('first sign-in queues the welcome email once; signing in again does not', async () => {
  await signIn(app, { email: 'hello@example.com' });
  await signIn(app, { email: 'hello@example.com' });
  const uid = await idOf('hello@example.com');
  const jobs = await kit().db.query(`select payload from jobs where kind = $1`, [SEND_EMAIL_JOB]);
  expect(jobs.rows.map((j) => j.payload)).toEqual([{ userId: uid, kind: 'welcome' }]);
  // an account that existed long before its first recorded sign-in is not welcomed
  await kit().db.query(`insert into users (email, created_at) values ('old@example.com', now() - interval '90 days')`);
  await signIn(app, { email: 'old@example.com' });
  expect((await kit().db.query(`select count(*)::int as n from jobs where kind = $1`, [SEND_EMAIL_JOB])).rows[0].n).toBe(1);
});

test('an address is welcomed once in its life: deleting the account and signing up again sends no second welcome', async () => {
  await signIn(app, { email: 'Again@Example.com' });
  await kit().db.query('delete from users where id = $1', [await idOf('Again@Example.com')]);
  // the same person, a new account (the address as Google sends it may differ in case)
  await signIn(app, { email: 'again@example.com' });
  const jobs = await kit().db.query(`select payload from jobs where kind = $1`, [SEND_EMAIL_JOB]);
  expect(jobs.rows).toHaveLength(1);
  // only a fingerprint of the address is kept, never the address
  const kept = await kit().db.query('select * from email_history');
  expect(kept.rows).toHaveLength(1);
  expect(JSON.stringify(kept.rows)).not.toMatch(/again/i);
});

test('admin requests are rate-limited', async () => {
  app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: { admin: { limit: 2, windowSec: 600 } }, adminEmails: [ADMIN] }));
  const { cookie } = await signIn(app, { email: ADMIN });
  expect((await req(cookie)('/api/admin/spend')).status).toBe(200);
  expect((await req(cookie)('/api/admin/spend')).status).toBe(200);
  expect((await req(cookie)('/api/admin/spend')).status).toBe(429);
});

test('the Issues tab leaves out sound gaps the library now fills (the check service names every sound)', async () => {
  const db = kit().db;
  await db.query(`insert into sound_gaps (sound, kind, used_instead) values ('oud', 'sound', 'gm_sitar'), ('bongos', 'sound', ''), ('theremin', 'sound', ''), ('glide', 'effect', '')`);
  const withNames = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, adminEmails: [ADMIN] }, { soundNames: async () => ['oud', 'bongo_high', 'sawtooth'] }));
  const { cookie } = await signIn(withNames, { email: ADMIN });
  const r = await withNames.request('/api/admin/issues', { headers: { cookie } });
  expect(r.status).toBe(200);
  expect((await r.json()).soundGaps.map((g: { sound: string }) => g.sound)).toEqual(['theremin']);
  // the check service down: every gap shows
  const down = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, adminEmails: [ADMIN] }, { soundNames: async () => { throw new Error('down'); } }));
  const r2 = await down.request('/api/admin/issues', { headers: { cookie: (await signIn(down, { email: ADMIN })).cookie } });
  expect((await r2.json()).soundGaps).toHaveLength(4);
});
