// The Week 2 table over HTTP: the admin report (403 for everyone else is in admin.routes.test.ts), the moments the
// app sends, and an ask for a voice logged from a real chat request.
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, ORIGIN, signIn, startTestOidc } from '../auth/testing';
import { LIMITS } from '../auth/limits';
import { createApp } from '../http/routes';
import { useKit } from '../testkit';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });

const ADMIN = 'boss@example.com';
let app: ReturnType<typeof createApp>;
beforeEach(() => { app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, adminEmails: [ADMIN] })); });

const req = (cookie: string) => (url: string, json?: unknown) => app.request(url, json === undefined
  ? { headers: { cookie } }
  : { method: 'POST', headers: { cookie, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(json) });
const idOf = async (email: string) => (await kit().db.query('select id from users where email = $1', [email])).rows[0].id as string;

test('POST /api/me/moments: the three kinds the app may send, signed in only; first sound once', async () => {
  expect((await req('')('/api/me/moments', { kind: 'first_sound' })).status).toBe(401);
  const { cookie } = await signIn(app, { email: 'p@example.com' });
  const uid = await idOf('p@example.com');
  for (const kind of ['first_sound', 'first_sound', 'limit_shown', 'limit_shown', 'upgrade_tapped']) {
    const r = await req(cookie)('/api/me/moments', { kind });
    expect(r.status, kind).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
  }
  // the server's own kind, unknown kinds and extra fields are refused
  for (const body of [{ kind: 'limit_reached' }, { kind: 'x' }, { kind: 'first_sound', text: 'hello' }, {}, 'first_sound']) {
    expect((await req(cookie)('/api/me/moments', body)).status, JSON.stringify(body)).toBe(400);
  }
  const rows = await kit().db.query('select kind from account_moments where user_id = $1 order by id', [uid]);
  expect(rows.rows.map((r) => r.kind)).toEqual(['first_sound', 'limit_shown', 'upgrade_tapped']);
});

test('GET /api/admin/week2: a real request that asks for a voice is logged from the chat and shows in the report', async () => {
  // the test kit's local owner is not a hosted account
  await kit().db.query(`delete from users where email = 'owner@localhost'`);
  const { cookie: admin } = await signIn(app, { email: ADMIN });
  const { cookie } = await signIn(app, { email: 'p@example.com' });
  const uid = await idOf('p@example.com');
  await req(cookie)('/api/projects', { name: 'Track', code: 's("bd")' });
  await req(cookie)('/api/me/moments', { kind: 'first_sound' });
  const chat = await req(cookie)('/api/projects/track/chat', { code: 's("bd")', message: 'add a woman singing the chorus' });
  expect(chat.status).toBe(200);
  await chat.text();
  // logged when the request was taken, before anybody opened the admin view (the chat does not wait for the log:
  // it is written a moment later)
  const logged = async () => (await kit().db.query('select kind, user_id from voice_asks')).rows;
  await expect.poll(logged).toEqual([{ kind: 'singing', user_id: uid }]);

  const res = await req(admin)('/api/admin/week2');
  expect(res.status).toBe(200);
  const r = await res.json();
  // the admin's own account is the house's: one sign-up, in the newest row
  const mine = r.rows.filter((x: { signups: number }) => x.signups > 0);
  expect(mine).toHaveLength(1);
  expect(mine[0]).toMatchObject({ signups: 1, firstRequest: 1, firstSound: 1, voiceAsks: 1, turnEnds: { turns: 1 }, cameBack: { people: 0, open: 1 }, week2: { full: 0, started: 0 } });
  expect(r.asks).toHaveLength(1);
  expect(r.asks[0]).toMatchObject({ userId: uid, kind: 'singing', week: mine[0].key });
  expect(r.cards).toMatchObject({ signups4w: 1, voiceAsks4w: 1 });
  // no chat text anywhere in the answer
  expect(JSON.stringify(r)).not.toMatch(/woman|chorus/);
});

test('a chat request never waits for the voice log: with the log\'s lock held, the reply still comes; the ask is logged once the lock is free', async () => {
  const { cookie } = await signIn(app, { email: 'p@example.com' });
  const uid = await idOf('p@example.com');
  await req(cookie)('/api/projects', { name: 'Track', code: 's("bd")' });
  // another reader holds the log's row (a long first read of the whole history, say)
  const holder = await kit().db.connect();
  await holder.query('begin');
  await holder.query('select chat_scanned_id from week2_state for update');
  let released = false;
  const free = async () => { if (!released) { released = true; await holder.query('rollback'); holder.release(); } };
  try {
    const late = Symbol('late');
    const ask = (message: string) => Promise.race([
      (async () => { const r = await req(cookie)('/api/projects/track/chat', { code: 's("bd")', message }); await r.text(); return r.status; })(),
      // the lock is held until the end of the test, so a reply that waited for it would never come: the bound only
      // has to be past what a slow CI runner takes for a reply (4 s was close to it), not tight
      new Promise<typeof late>((r) => setTimeout(() => r(late), 12_000)),
    ]);
    expect(await ask('add a woman singing the chorus')).toBe(200);
    // a second request while the first read still waits: it starts no second read, and does not wait either
    expect(await ask('and a man humming')).toBe(200);
    expect((await kit().db.query('select 1 from voice_asks')).rows).toHaveLength(0);
    // one reader waits for the row, not one per request
    const waiting = await kit().db.query(`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query like '%week2_state%for update%'`);
    expect(waiting.rows[0].n).toBe(1);
  } finally {
    await free();
  }
  await expect.poll(async () => (await kit().db.query('select kind, user_id from voice_asks order by id')).rows, { timeout: 10_000 })
    .toEqual([{ kind: 'singing', user_id: uid }, { kind: 'humming', user_id: uid }]);
}, 60_000);

test('POST /api/me/moments is rate limited per account (the app sends a few; a script cannot fill the table)', async () => {
  const limited = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: { moments: { limit: 3, windowSec: 600 } }, adminEmails: [ADMIN] }));
  const { cookie } = await signIn(limited, { email: 'p@example.com' });
  const post = () => limited.request('/api/me/moments', { method: 'POST', headers: { cookie, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'upgrade_tapped' }) });
  for (let i = 0; i < 3; i++) expect((await post()).status).toBe(200);
  const over = await post();
  expect(over.status).toBe(429);
  expect(await over.json()).toMatchObject({ code: 'rate_limited' });
  expect(over.headers.get('retry-after')).toBeTruthy();
  // the limit has a default
  expect(LIMITS.rate.moments.limit).toBeGreaterThan(0);
});
