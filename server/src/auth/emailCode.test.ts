// Sign-in with an emailed code: issuing and checking codes (one use, 10 minutes, 5 wrong tries, stored as an
// HMAC), the two routes (same answer with or without an account, rate limits, the Origin guard), and the
// account rules shared with Google (linking by address in any case, suspended and deleted accounts, the
// sign-up's side effects, the free replies following the address).
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { LEGAL_VERSIONS } from '@shawarma/shared';
import { countTasteReply, tasteRepliesUsed } from '../billing/allowance';
import { Mailer, type MailClient } from '../email/mailer';
import { createApp } from '../http/routes';
import { SOURCE_COOKIE } from '../operator/sources';
import { useKit } from '../testkit';
import type { DevOidc } from './devOidc';
import { accountForEmail, checkCode, CODE_MAX_TRIES, CODE_TTL_MS, issueCode, purgeSignInCodes, wrongCodeMessage } from './emailCode';
import { cookiesOf, hostedTestDeps, ORIGIN, signIn, startTestOidc, TEST_SECRET } from './testing';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });

type Sent = Parameters<MailClient['emails']['send']>[0];
let sent: Sent[];
let failNext: boolean;
let app: ReturnType<typeof createApp>;
const fakeClient: MailClient = {
  emails: {
    async send(p) {
      if (failNext) { failNext = false; return { data: null, error: { message: 'down' } }; }
      sent.push(p);
      return { data: { id: `em_${sent.length}` }, error: null };
    },
  },
};
const mailer = () => new Mailer({ db: kit().db, client: fakeClient, publicUrl: 'http://localhost:5173' });
const makeApp = (over: Parameters<typeof hostedTestDeps>[2] = {}) => createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, mailer: mailer(), ...over }));
beforeEach(() => { sent = []; failNext = false; app = makeApp(); });

const JSON_ORIGIN = { ...ORIGIN, 'content-type': 'application/json' };
const post = (a: typeof app, path: string, body: unknown, headers: Record<string, string> = {}) =>
  a.request(path, { method: 'POST', headers: { ...JSON_ORIGIN, ...headers }, body: JSON.stringify(body) });
const lastCode = () => /Your Shawarma code: (\d{6})/.exec(sent.at(-1)?.subject ?? '')?.[1] ?? '';
const me = async (cookie: string) => (await app.request('/api/me', { headers: { cookie } })).json();

/** Asks for a code and enters it; returns the verify response and its session cookie. */
async function codeSignIn(email: string, o: { typed?: string; headers?: Record<string, string>; return?: string } = {}) {
  expect((await post(app, '/auth/email/start', { email: o.typed ?? email }, o.headers)).status).toBe(200);
  const res = await post(app, '/auth/email/verify', { email: o.typed ?? email, code: lastCode(), ...(o.return ? { return: o.return } : {}) }, o.headers);
  return { res, cookie: cookiesOf(res), body: await res.clone().json() };
}

// ---- codes ----

test('a code works once; the table keeps neither the code nor the address', async () => {
  const db = kit().db;
  const { code } = await issueCode(db, TEST_SECRET, 'a@example.com');
  expect(code).toMatch(/^\d{6}$/);
  const rows = (await db.query('select * from sign_in_codes')).rows;
  expect(rows).toHaveLength(1);
  expect(JSON.stringify(rows)).not.toContain(code);
  expect(JSON.stringify(rows)).not.toContain('a@example.com');
  expect(await checkCode(db, TEST_SECRET, 'a@example.com', code)).toEqual({ ok: true });
  expect(await checkCode(db, TEST_SECRET, 'a@example.com', code)).toEqual({ ok: false, reason: 'expired' });
});

test('wrong tries count down; after 5 even the right code is refused', async () => {
  const db = kit().db;
  const { code } = await issueCode(db, TEST_SECRET, 'b@example.com');
  const wrong = code === '000000' ? '111111' : '000000';
  for (let left = CODE_MAX_TRIES - 1; left >= 0; left--) {
    expect(await checkCode(db, TEST_SECRET, 'b@example.com', wrong)).toEqual({ ok: false, reason: 'wrong', triesLeft: left });
  }
  expect(await checkCode(db, TEST_SECRET, 'b@example.com', code)).toEqual({ ok: false, reason: 'used_up' });
  expect(wrongCodeMessage(3)).toBe('That code is wrong. 3 tries left.');
  expect(wrongCodeMessage(1)).toBe('That code is wrong. 1 try left.');
  expect(wrongCodeMessage(0)).toBe('That code is wrong, and that was the last try. Send a new code.');
});

test('tries at the same moment cannot get past the limit', async () => {
  const db = kit().db;
  await issueCode(db, TEST_SECRET, 'race@example.com');
  const results = await Promise.all(Array.from({ length: 12 }, () => checkCode(db, TEST_SECRET, 'race@example.com', 'nope00'.replace(/\D/g, '9'))));
  expect(results.filter((r) => !r.ok && r.reason === 'wrong')).toHaveLength(CODE_MAX_TRIES);
  expect((await db.query('select attempts from sign_in_codes')).rows[0].attempts).toBe(CODE_MAX_TRIES);
});

test('a code expires after 10 minutes; a new code ends the old one; another address or secret never matches', async () => {
  const db = kit().db;
  const t0 = new Date('2026-10-23T10:00:00Z');
  const first = await issueCode(db, TEST_SECRET, 'c@example.com', t0);
  expect(await checkCode(db, TEST_SECRET, 'c@example.com', first.code, new Date(t0.getTime() + CODE_TTL_MS))).toEqual({ ok: false, reason: 'expired' });
  const t1 = new Date(t0.getTime() + 60_000);
  const second = await issueCode(db, TEST_SECRET, 'c@example.com', t1);
  const third = await issueCode(db, TEST_SECRET, 'c@example.com', t1);
  if (second.code !== third.code) expect((await checkCode(db, TEST_SECRET, 'c@example.com', second.code, t1)).ok).toBe(false);
  expect(await checkCode(db, TEST_SECRET, 'd@example.com', third.code, t1)).toEqual({ ok: false, reason: 'expired' });
  expect((await checkCode(db, 'another-secret-of-at-least-32-characters!!', 'c@example.com', third.code, t1)).ok).toBe(false);
  // purged a day after expiry
  expect(await purgeSignInCodes(db, new Date(t1.getTime() + 2 * 24 * 3600_000))).toBe(3);
});

test('the account for an address: any case finds it; a new one accepts the current Terms and Privacy', async () => {
  const db = kit().db;
  const made = (await db.query(`insert into users (email) values ('Mixed@Example.com') returning id`)).rows[0].id;
  expect((await accountForEmail(db, 'mixed@example.com'))!.id).toBe(made);
  const fresh = (await accountForEmail(db, 'New@Example.com'))!;
  const row = (await db.query('select email, terms_version, privacy_version, google_sub from users where id = $1', [fresh.id])).rows[0];
  expect(row).toEqual({ email: 'new@example.com', terms_version: LEGAL_VERSIONS.terms, privacy_version: LEGAL_VERSIONS.privacy, google_sub: null });
  await db.query(`insert into users (email, deleted_at) values ('gone@example.com', now())`);
  expect(await accountForEmail(db, 'gone@example.com')).toBeNull();
});

// ---- routes ----

test('asking for a code: the same answer with or without an account, and a short plain email', async () => {
  await kit().db.query(`insert into users (email) values ('known@example.com')`);
  const known = await post(app, '/auth/email/start', { email: 'Known@Example.com' });
  const unknown = await post(app, '/auth/email/start', { email: 'unknown@example.com' });
  expect(known.status).toBe(200);
  expect(unknown.status).toBe(200);
  expect(await known.json()).toEqual(await unknown.json());
  expect(sent.map((s) => s.to)).toEqual(['known@example.com', 'unknown@example.com']);
  const mail = sent[1];
  expect(mail.subject).toMatch(/^Your Shawarma code: \d{6}$/);
  expect(mail.text).toContain(`Your code to sign in to Shawarma is ${lastCode()}.`);
  expect(mail.text).toContain('10 minutes');
  expect(mail.text).toContain("If you didn't ask for it, ignore this email");
  expect(mail.html).toContain(lastCode());
  // both in the email log (the Resend cap counts them), the account's own under its id
  const log = (await kit().db.query(`select user_id is not null as has_user, status from email_log where kind = 'sign_in_code' order by id`)).rows;
  expect(log).toEqual([{ has_user: true, status: 'sent' }, { has_user: false, status: 'sent' }]);
});

test('a bad address, email off and a failed send are said plainly', async () => {
  expect(await (await post(app, '/auth/email/start', { email: 'not-an-address' })).json()).toMatchObject({ code: 'invalid_email' });
  failNext = true;
  const failed = await post(app, '/auth/email/start', { email: 'x@example.com' });
  expect(failed.status).toBe(503);
  expect(await failed.json()).toMatchObject({ code: 'send_failed' });
  const off = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null }));
  const r = await post(off, '/auth/email/start', { email: 'x@example.com' });
  expect(r.status).toBe(503);
  expect(await r.json()).toMatchObject({ code: 'unavailable' });
});

test('a new address gets an account and a session, with the sign-up side effects of Google', async () => {
  const { res, cookie, body } = await codeSignIn('fresh@example.com', { headers: { cookie: `${SOURCE_COOKIE}=tiktok` }, return: '/open?demo=a' });
  expect(res.status).toBe(200);
  expect(body).toEqual({ ok: true, returnTo: '/open?demo=a' });
  expect(res.headers.getSetCookie().find((c) => c.startsWith('shawarma_session='))).toMatch(/HttpOnly/);
  const m = await me(cookie);
  expect(m).toMatchObject({ mode: 'hosted', plan: 'free', user: { email: 'fresh@example.com', name: null }, billing: { freeReplies: { left: 5 } } });
  const db = kit().db;
  const u = (await db.query('select id, signup_source, terms_version, privacy_version from users where email = $1', ['fresh@example.com'])).rows[0];
  expect(u).toMatchObject({ signup_source: 'tiktok', terms_version: LEGAL_VERSIONS.terms, privacy_version: LEGAL_VERSIONS.privacy });
  expect((await db.query(`select 1 from funnel_events where user_id = $1 and kind = 'signup'`, [u.id])).rowCount).toBe(1);
  expect((await db.query(`select payload from jobs where kind = 'send_email'`)).rows.map((r) => r.payload)).toEqual([{ userId: u.id, kind: 'welcome' }]);
});

test('an address with a Google account signs into that account, in any case; Google still works after', async () => {
  const google = await signIn(app, { email: 'back@example.com', name: 'Back Person' });
  const id = (await me(google.cookie)).user.id;
  const { cookie } = await codeSignIn('back@example.com', { typed: '  Back@EXAMPLE.com ' });
  expect((await me(cookie)).user).toMatchObject({ id, email: 'back@example.com', name: 'Back Person' });
  expect((await kit().db.query('select count(*)::int as n from users where email = $1', ['back@example.com'])).rows[0].n).toBe(1);
  // only one sign-up step and one welcome for the person
  expect((await kit().db.query(`select count(*)::int as n from funnel_events where kind = 'signup'`)).rows[0].n).toBe(1);
  const again = await signIn(app, { email: 'back@example.com' });
  expect((await me(again.cookie)).user.id).toBe(id);
});

test('a code-made account signs in with Google later (linked by address)', async () => {
  const { cookie } = await codeSignIn('later@example.com');
  const id = (await me(cookie)).user.id;
  const google = await signIn(app, { email: 'later@example.com', name: 'Later' });
  expect((await me(google.cookie)).user).toMatchObject({ id, name: 'Later' });
});

test('a suspended account is told so after the right code, with no session; a deleted one fails', async () => {
  const db = kit().db;
  await db.query(`insert into users (email, suspended_at) values ('banned@example.com', now())`);
  const s = await codeSignIn('banned@example.com');
  expect(s.res.status).toBe(403);
  expect(s.body).toMatchObject({ code: 'suspended' });
  expect(s.cookie).not.toMatch(/shawarma_session/);
  await db.query(`insert into users (email, deleted_at) values ('old@example.com', now())`);
  const d = await codeSignIn('old@example.com');
  expect(d.res.status).toBe(403);
  expect(d.body).toMatchObject({ code: 'failed' });
});

test('the free replies follow the address: a new account by code after deleting the old one has none left', async () => {
  const db = kit().db;
  const google = await signIn(app, { email: 'taster@example.com' });
  const old = (await me(google.cookie)).user.id;
  for (let i = 0; i < 5; i++) await countTasteReply(db, old);
  await db.query('delete from users where id = $1', [old]);
  const { cookie } = await codeSignIn('Taster@example.com');
  const m = await me(cookie);
  expect(m.user.id).not.toBe(old);
  expect(await tasteRepliesUsed(db, m.user.id)).toBe(5);
  expect(m.billing.freeReplies).toMatchObject({ left: 0 });
});

test('wrong and expired codes say what to do; an unsafe return goes home', async () => {
  await post(app, '/auth/email/start', { email: 'w@example.com' });
  const wrong = lastCode() === '123456' ? '654321' : '123456';
  const r = await post(app, '/auth/email/verify', { email: 'w@example.com', code: wrong });
  expect(r.status).toBe(400);
  expect(await r.json()).toEqual({ error: 'That code is wrong. 4 tries left.', code: 'wrong_code', triesLeft: 4 });
  expect(await (await post(app, '/auth/email/verify', { email: 'w@example.com', code: '12' })).json()).toMatchObject({ code: 'invalid_code' });
  expect(await (await post(app, '/auth/email/verify', { email: 'nobody@example.com', code: '123456' })).json())
    .toEqual({ error: 'That code expired. Send a new one.', code: 'expired' });
  // copied with a space; a return off the site is dropped
  const ok = await post(app, '/auth/email/verify', { email: 'w@example.com', code: `${lastCode().slice(0, 3)} ${lastCode().slice(3)}`, return: '//evil.example/x' });
  expect(await ok.json()).toEqual({ ok: true, returnTo: '/' });
});

test('rate limits: codes per address and per IP, entries per IP', async () => {
  const limited = makeApp({ rateRules: { emailCode: { limit: 2, windowSec: 3600 }, emailCodeIp: { limit: 3, windowSec: 3600 }, emailVerify: { limit: 2, windowSec: 600 } } });
  expect((await post(limited, '/auth/email/start', { email: 'r@example.com' })).status).toBe(200);
  expect((await post(limited, '/auth/email/start', { email: 'R@example.com' })).status).toBe(200);
  const third = await post(limited, '/auth/email/start', { email: 'r@example.com' });
  expect(third.status).toBe(429);
  expect(third.headers.get('retry-after')).toMatch(/^\d+$/);
  expect((await third.json()).error).toMatch(/^Too many sign-in codes for this address/);
  // the IP's own limit, whatever the address
  expect((await post(limited, '/auth/email/start', { email: 'other@example.com' })).status).toBe(429);
  expect(sent).toHaveLength(2);
  expect((await post(limited, '/auth/email/verify', { email: 'r@example.com', code: '000001' })).status).toBe(400);
  expect((await post(limited, '/auth/email/verify', { email: 'r@example.com', code: '000002' })).status).toBe(400);
  expect((await post(limited, '/auth/email/verify', { email: 'r@example.com', code: lastCode() })).status).toBe(429);
});

test('codes per inbox: a +tag or Gmail dots share the limit', async () => {
  const limited = makeApp({ rateRules: { emailCode: { limit: 2, windowSec: 3600 } } });
  expect((await post(limited, '/auth/email/start', { email: 'sam@gmail.com' })).status).toBe(200);
  expect((await post(limited, '/auth/email/start', { email: 's.am+1@gmail.com' })).status).toBe(200);
  expect((await post(limited, '/auth/email/start', { email: 'sa.m+2@googlemail.com' })).status).toBe(429);
  expect((await post(limited, '/auth/email/start', { email: 'someone@gmail.com' })).status).toBe(200);
});

test('codes per day for everyone: past the cap nobody gets one, and is told what to do instead', async () => {
  const limited = makeApp({ rateRules: { emailCodeDay: { limit: 2, windowSec: 86400 } } });
  for (const email of ['d1@example.com', 'd2@example.com']) expect((await post(limited, '/auth/email/start', { email })).status).toBe(200);
  const r = await post(limited, '/auth/email/start', { email: 'd3@example.com' }, { 'x-forwarded-for': '203.0.113.9' });
  expect(r.status).toBe(429);
  expect((await r.json()).error).toMatch(/^Email sign-in has sent all its codes for today\. Try again in \d+ hours?, or open Shawarma in your browser and sign in with Google\.$/);
  expect(sent).toHaveLength(2);
});

test('entries per address per day, from any IP: past it even the right code waits', async () => {
  const limited = makeApp({ rateRules: { emailVerifyAddress: { limit: 3, windowSec: 86400 } } });
  await post(limited, '/auth/email/start', { email: 'g@example.com' });
  const wrong = lastCode() === '000001' ? '000002' : '000001';
  for (let i = 0; i < 3; i++) {
    const r = await post(limited, '/auth/email/verify', { email: 'g@example.com', code: wrong }, { 'x-forwarded-for': `198.51.100.${i}` });
    expect(r.status).toBe(400);
  }
  const blocked = await post(limited, '/auth/email/verify', { email: 'G@example.com', code: lastCode() });
  expect(blocked.status).toBe(429);
  expect((await blocked.json()).error).toMatch(/^Too many code entries for this address/);
  // another address is not affected
  await post(limited, '/auth/email/start', { email: 'h@example.com' });
  expect((await post(limited, '/auth/email/verify', { email: 'h@example.com', code: lastCode() })).status).toBe(200);
});

test('a temporary inbox is refused plainly, before any email is sent', async () => {
  const r = await post(app, '/auth/email/start', { email: 'someone@mailinator.com' });
  expect(r.status).toBe(400);
  expect(await r.json()).toEqual({ error: "Temporary inboxes can't sign in. Use the email address you use every day.", code: 'disposable' });
  expect(sent).toHaveLength(0);
});

test('the Origin and JSON rules of every POST apply', async () => {
  const noOrigin = await app.request('/auth/email/start', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'o@example.com' }) });
  expect(noOrigin.status).toBe(403);
  const otherSite = await post(app, '/auth/email/start', { email: 'o@example.com' }, { origin: 'https://evil.example' });
  expect(otherSite.status).toBe(403);
  const form = await app.request('/auth/email/start', { method: 'POST', headers: { ...ORIGIN, 'content-type': 'application/x-www-form-urlencoded' }, body: 'email=o%40example.com' });
  expect(form.status).toBe(415);
  expect(sent).toHaveLength(0);
});


test('a code for another spelling of a Gmail inbox signs into the account that inbox already has', async () => {
  const g = await signIn(app, { email: 'first.last@gmail.com', sub: 'g-135' });
  const id = (await me(g.cookie)).user.id;
  for (const typed of ['firstlast@gmail.com', 'FirstLast+tiktok@googlemail.com']) {
    const { res, cookie } = await codeSignIn(typed);
    expect(res.status).toBe(200);
    expect((await me(cookie)).user.id).toBe(id);
  }
  expect((await kit().db.query(`select count(*)::int as n from users where email ilike '%mail.com'`)).rows[0].n).toBe(1);
});

test('the daily cap only stops new addresses; people with an account still get their code', async () => {
  const limited = makeApp({ rateRules: { emailCodeDay: { limit: 2, windowSec: 86400 } } });
  await signIn(app, { email: 'member@example.com' });
  for (const email of ['n1@example.com', 'n2@example.com']) expect((await post(limited, '/auth/email/start', { email })).status).toBe(200);
  // codes to an existing account do not use up the room for new sign-ups
  expect((await post(limited, '/auth/email/start', { email: 'member@example.com' })).status).toBe(200);
  expect((await post(limited, '/auth/email/start', { email: 'n3@example.com' }, { 'x-forwarded-for': '203.0.113.9' })).status).toBe(429);
  expect((await post(limited, '/auth/email/start', { email: 'member@example.com' }, { 'x-forwarded-for': '203.0.113.9' })).status).toBe(200);
});

test('the operator is told when half the day\'s room for new addresses is used, and when it is full', async () => {
  const { emailSendLimits } = await import('./emailCode');
  const alerts: string[] = [];
  const db = kit().db;
  const rules = { emailCodeDay: { limit: 4, windowSec: 86400 } };
  const limits = emailSendLimits({ db, rate: rules, now: () => new Date(), alert: async (m) => { alerts.push(m); } });
  const ctx = (ip: string) => ({ req: { header: (n: string) => (n === 'x-forwarded-for' ? ip : undefined) }, header() {}, json: (b: unknown, s: number) => new Response(JSON.stringify(b), { status: s }) });
  const results = [];
  for (let i = 0; i < 5; i++) results.push(await limits.send(ctx(`198.51.100.${i}`) as never, `x${i}@example.com`));
  expect(results.map((r) => r?.status ?? 200)).toEqual([200, 200, 200, 200, 429]);
  expect(alerts).toHaveLength(2);
  expect(alerts[0]).toMatch(/2 of 4/);
  expect(alerts[1]).toMatch(/4 of 4/);
});

test('one IPv6 /64 is one client for the per-IP limits, by the hour and by the day', async () => {
  const trust = process.env.TRUST_PROXY;
  process.env.TRUST_PROXY = '1';
  try { await ipv6Limits(); } finally { if (trust === undefined) delete process.env.TRUST_PROXY; else process.env.TRUST_PROXY = trust; }
});

async function ipv6Limits() {
  const limited = makeApp({ rateRules: { emailCodeIp: { limit: 2, windowSec: 3600 } } });
  const from = (n: number) => ({ 'x-forwarded-for': `2001:db8:aa:bb::${n}` });
  expect((await post(limited, '/auth/email/start', { email: 'v1@example.com' }, from(1))).status).toBe(200);
  expect((await post(limited, '/auth/email/start', { email: 'v2@example.com' }, from(2))).status).toBe(200);
  expect((await post(limited, '/auth/email/start', { email: 'v3@example.com' }, from(3))).status).toBe(429);
  const daily = makeApp({ rateRules: { emailCodeIpDay: { limit: 1, windowSec: 86400 } } });
  expect((await post(daily, '/auth/email/start', { email: 'w1@example.com' }, { 'x-forwarded-for': '2001:db8:cc:dd::1' })).status).toBe(200);
  const r = await post(daily, '/auth/email/start', { email: 'w2@example.com' }, { 'x-forwarded-for': '2001:db8:cc:dd::2' });
  expect(r.status).toBe(429);
  expect((await r.json()).error).toMatch(/^Too many sign-in codes from here/);
  // another network is not affected
  expect((await post(daily, '/auth/email/start', { email: 'w3@example.com' }, { 'x-forwarded-for': '2001:db8:cc:de::1' })).status).toBe(200);
}

test('the per-IP limit is checked before the body is read', async () => {
  const limited = makeApp({ rateRules: { emailCodeIp: { limit: 1, windowSec: 3600 } } });
  expect((await post(limited, '/auth/email/start', { email: 'b1@example.com' })).status).toBe(200);
  const r = await limited.request('/auth/email/start', { method: 'POST', headers: JSON_ORIGIN, body: '{"email": "b2@example.com", "pad": "' });
  expect(r.status).toBe(429);
});

test('entries with no live code do not use the address\'s daily budget, so strangers cannot lock the owner out', async () => {
  const limited = makeApp({ rateRules: { emailVerifyAddress: { limit: 3, windowSec: 86400 } } });
  for (let i = 0; i < 10; i++) {
    const r = await post(limited, '/auth/email/verify', { email: 'owner@example.com', code: '000000' }, { 'x-forwarded-for': `198.51.100.${i}` });
    expect(r.status).toBe(400);
    expect((await r.json()).code).toBe('expired');
  }
  await post(limited, '/auth/email/start', { email: 'owner@example.com' });
  const ok = await post(limited, '/auth/email/verify', { email: 'owner@example.com', code: lastCode() });
  expect(ok.status).toBe(200);
});

test('an admin address can only sign in with Google: no code is sent and none is accepted, in any spelling', async () => {
  const before = process.env.SHAWARMA_ADMIN_EMAILS;
  process.env.SHAWARMA_ADMIN_EMAILS = 'boss@gmail.com';
  try {
    const adminApp = makeApp();
    for (const email of ['boss@gmail.com', 'b.oss+x@googlemail.com']) {
      const r = await post(adminApp, '/auth/email/start', { email });
      expect(r.status).toBe(200); // the same answer as for anyone (nothing is revealed)
    }
    expect(sent).toHaveLength(0);
    // a code made some other way is still refused
    const { issueCode: issue } = await import('./emailCode');
    const { code } = await issue(kit().db, TEST_SECRET, 'boss@gmail.com');
    const v = await post(adminApp, '/auth/email/verify', { email: 'boss@gmail.com', code });
    expect(v.status).toBe(400);
    expect(cookiesOf(v)).not.toMatch(/shawarma_session=/);
  } finally {
    if (before === undefined) delete process.env.SHAWARMA_ADMIN_EMAILS; else process.env.SHAWARMA_ADMIN_EMAILS = before;
  }
});
