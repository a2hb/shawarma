// Google sign-in end to end against the local fake provider (devOidc.ts), through the real openid-client
// code: state, nonce, PKCE, email_verified, account linking, sessions, sign-out.
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { createApp } from '../http/routes';
import { useKit } from '../testkit';
import type { DevOidc } from './devOidc';
import { readClaims, safeReturnPath, SIGN_IN_COOKIE } from './google';
import { hashToken, SESSION_MS } from './sessions';
import { cookiesOf, hostedTestDeps, ORIGIN, signIn, startTestOidc } from './testing';

const kit = useKit();
let oidc: DevOidc;
let app: ReturnType<typeof createApp>;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });
beforeEach(() => { app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null })); });

const me = (cookie: string) => app.request('/api/me', { headers: { cookie } });

test('signing in creates the user and a session; /api/me answers for it', async () => {
  expect((await app.request('/api/me')).status).toBe(401);
  const { res, cookie, location } = await signIn(app, { email: 'new@example.com', name: 'New Person' });
  expect(res.status).toBe(302);
  expect(location).toBe('/');
  expect(res.headers.getSetCookie().find((c) => c.startsWith('shawarma_session='))).toMatch(/HttpOnly/i);
  expect(res.headers.getSetCookie().find((c) => c.startsWith('shawarma_session='))).toMatch(/SameSite=Lax/i);
  const body = await (await me(cookie)).json();
  expect(body).toMatchObject({ mode: 'hosted', plan: 'free', user: { email: 'new@example.com', name: 'New Person' }, billing: { plan: 'free', ok: true, freeReplies: { total: 5, left: 5 }, canUpgrade: true } });
  // only the hash of the cookie value is stored
  const token = cookie.split('=')[1];
  const rows = (await kit().db.query('select id_hash from sessions')).rows;
  expect(rows).toHaveLength(1);
  expect(Buffer.compare(rows[0].id_hash, hashToken(token))).toBe(0);
});

test('a returning person gets the same account; an importer-made account is linked by email', async () => {
  const first = await signIn(app, { email: 'back@example.com' });
  const second = await signIn(app, { email: 'back@example.com' });
  expect((await (await me(first.cookie)).json()).user.id).toBe((await (await me(second.cookie)).json()).user.id);

  const imported = (await kit().db.query(`insert into users (email) values ('Imported@Example.com') returning id`)).rows[0].id;
  const linked = await signIn(app, { email: 'imported@example.com', name: 'Imp' });
  const u = (await (await me(linked.cookie)).json()).user;
  expect(u.id).toBe(imported);
  expect(u.name).toBe('Imp');
  expect((await kit().db.query('select google_sub from users where id = $1', [imported])).rows[0].google_sub).toMatch(/^\d+$/);
});

test('an email already linked to another Google account is refused', async () => {
  await signIn(app, { email: 'taken@example.com', sub: '111' });
  const r = await signIn(app, { email: 'taken@example.com', sub: '222' });
  expect(r.location).toBe('/?error=failed');
  expect(r.cookie).not.toMatch(/shawarma_session=/);
});

test('an unverified email is refused', async () => {
  const r = await signIn(app, { email: 'unverified@example.com', verified: false });
  expect(r.location).toBe('/?error=unverified_email');
  expect((await kit().db.query(`select 1 from users where email = 'unverified@example.com'`)).rowCount).toBe(0);
});

test('cancelling at the provider comes back as access_denied', async () => {
  const r = await signIn(app, { cancel: true });
  expect(r.location).toBe('/?error=access_denied');
});

test('the callback without the sign-in cookie (expired, other browser) is refused as expired', async () => {
  const start = await app.request('/auth/google');
  const page = await fetch(start.headers.get('location')!);
  const action = /action="([^"]+)"/.exec(await page.text())![1];
  const back = await fetch(new URL(action, oidc.url), { method: 'POST', body: new URLSearchParams({ email: 'x@example.com', email_verified: '1', action: 'allow' }), redirect: 'manual' });
  const cb = new URL(back.headers.get('location')!);
  const r = await app.request(cb.pathname + cb.search);
  expect(r.headers.get('location')).toBe('/?error=expired');
});

test('a state that does not match the sign-in cookie is refused', async () => {
  const a = await app.request('/auth/google');
  const b = await app.request('/auth/google');
  // finish b's sign-in at the provider, but come back with a's cookie
  const page = await fetch(b.headers.get('location')!);
  const action = /action="([^"]+)"/.exec(await page.text())![1];
  const back = await fetch(new URL(action, oidc.url), { method: 'POST', body: new URLSearchParams({ email: 'x@example.com', email_verified: '1', action: 'allow' }), redirect: 'manual' });
  const cb = new URL(back.headers.get('location')!);
  const r = await app.request(cb.pathname + cb.search, { headers: { cookie: cookiesOf(a) } });
  expect(r.headers.get('location')).toBe('/?error=failed');
  expect(cookiesOf(r)).not.toMatch(/shawarma_session=/);
});

test('a tampered sign-in cookie is refused', async () => {
  const start = await app.request('/auth/google');
  const cookie = cookiesOf(start).replace(/\.([A-Za-z0-9_-]+)$/, '.AAAA');
  const page = await fetch(start.headers.get('location')!);
  const action = /action="([^"]+)"/.exec(await page.text())![1];
  const back = await fetch(new URL(action, oidc.url), { method: 'POST', body: new URLSearchParams({ email: 'x@example.com', email_verified: '1', action: 'allow' }), redirect: 'manual' });
  const cb = new URL(back.headers.get('location')!);
  const r = await app.request(cb.pathname + cb.search, { headers: { cookie } });
  expect(r.headers.get('location')).toBe('/?error=expired');
});

test('the sign-in request asks for openid email profile with PKCE S256, state and nonce', async () => {
  const r = await app.request('/auth/google');
  const u = new URL(r.headers.get('location')!);
  expect(u.origin).toBe(oidc.url);
  expect(u.searchParams.get('scope')).toBe('openid email profile');
  expect(u.searchParams.get('code_challenge_method')).toBe('S256');
  expect(u.searchParams.get('redirect_uri')).toBe('http://localhost:5173/auth/google/callback');
  for (const k of ['state', 'nonce', 'code_challenge']) expect(u.searchParams.get(k)).toBeTruthy();
  const set = r.headers.getSetCookie().find((c) => c.startsWith(`${SIGN_IN_COOKIE}=`))!;
  expect(set).toMatch(/HttpOnly/i);
  expect(set).toMatch(/Max-Age=600/);
});

test('return goes back to a relative path only', async () => {
  expect((await signIn(app, { returnTo: '/billing/success?checkout_id=1' })).location).toBe('/billing/success?checkout_id=1');
  expect((await signIn(app, { returnTo: 'https://evil.example/' })).location).toBe('/');
  expect(safeReturnPath('//evil.example')).toBe('/');
  expect(safeReturnPath('/\\evil.example')).toBe('/');
  expect(safeReturnPath('/auth/google')).toBe('/');
  expect(safeReturnPath('/privacy')).toBe('/privacy');
});

test('sign-out ends the session; it needs the app origin', async () => {
  const { cookie } = await signIn(app);
  expect((await app.request('/auth/sign-out', { method: 'POST', headers: { cookie, 'content-type': 'application/json' } })).status).toBe(403);
  const out = await app.request('/auth/sign-out', { method: 'POST', headers: { cookie, ...ORIGIN, 'content-type': 'application/json' } });
  expect(out.status).toBe(200);
  expect(out.headers.getSetCookie().join()).toMatch(/shawarma_session=;/);
  expect((await me(cookie)).status).toBe(401);
});

test('sessions expire after 30 days and slide when used after a day', async () => {
  const { cookie } = await signIn(app);
  const token = cookie.split('=')[1];
  // last used two days ago: the next request refreshes it and sends the cookie again
  await kit().db.query(`update sessions set last_seen_at = now() - interval '2 days', expires_at = now() + interval '28 days'`);
  const r = await me(cookie);
  expect(r.status).toBe(200);
  expect(r.headers.getSetCookie().join()).toMatch(/shawarma_session=/);
  const row = (await kit().db.query('select expires_at from sessions where id_hash = $1', [hashToken(token)])).rows[0];
  expect(row.expires_at.getTime()).toBeGreaterThan(Date.now() + SESSION_MS - 60_000);
  // used again right away: no refresh, no cookie
  expect((await me(cookie)).headers.getSetCookie()).toEqual([]);
  // expired
  await kit().db.query(`update sessions set expires_at = now() - interval '1 second'`);
  expect((await me(cookie)).status).toBe(401);
});

test('a deleted account cannot sign in or keep its session', async () => {
  const { cookie } = await signIn(app, { email: 'gone@example.com' });
  await kit().db.query(`update users set deleted_at = now() where email = 'gone@example.com'`);
  expect((await me(cookie)).status).toBe(401);
  expect((await signIn(app, { email: 'gone@example.com' })).location).toBe('/?error=failed');
});

test('claims: email_verified is required, pictures must be https', () => {
  const base = { iss: 'x', aud: 'y', iat: 0, exp: 0, sub: '1', email: 'a@b.c' };
  expect(readClaims({ ...base, email_verified: false })).toBe('unverified_email');
  expect(readClaims({ ...base })).toBe('unverified_email');
  expect(readClaims({ ...base, email_verified: 'true', picture: 'http://x/y.png' })).toMatchObject({ picture: null });
  expect(readClaims({ ...base, email_verified: true, picture: 'https://x/y.png', name: ' A ' })).toEqual({ sub: '1', email: 'a@b.c', name: 'A', picture: 'https://x/y.png' });
  expect(readClaims(undefined)).toBe('failed');
});

test('sign-in attempts are rate limited per IP', async () => {
  const limited = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: { signIn: { limit: 2, windowSec: 600 } } }));
  expect((await limited.request('/auth/google')).status).toBe(302);
  expect((await limited.request('/auth/google')).headers.get('location')).not.toMatch(/error/);
  expect((await limited.request('/auth/google')).headers.get('location')).toBe('/?error=rate_limited');
});

test("TikTok's and Instagram's browsers are sent back to the page (Google refuses them), with the sheet on", async () => {
  const app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null }));
  const tiktok = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 musical_ly_33.1.0';
  const r = await app.request('/auth/google?return=/go/tiktok', { headers: { 'user-agent': tiktok } });
  expect(r.status).toBe(302);
  expect(r.headers.get('location')).toBe('/go/tiktok?inapp=1');
  const ig = await app.request('/auth/google', { headers: { 'user-agent': 'Mozilla/5.0 (iPhone) Mobile/15E148 Instagram 305.0' } });
  expect(ig.headers.get('location')).toBe('/?inapp=1');
  // a normal browser goes on to Google as before
  const safari = await app.request('/auth/google', { headers: { 'user-agent': 'Mozilla/5.0 (iPhone) Version/17.0 Mobile/15E148 Safari/604.1' } });
  expect(safari.headers.get('location')).not.toContain('inapp');
});


test('a return that becomes //host after the URL is normalised goes home', async () => {
  for (const raw of ['/.//evil.example', '/a/..//evil.example', '/%2e//evil.example', '/./\\evil.example', '/%2E%2E//evil.example', '/x/../\\evil.example']) {
    expect(safeReturnPath(raw), raw).toBe('/');
  }
  expect(safeReturnPath('/a/../privacy?x=1#y')).toBe('/privacy?x=1#y');
  const tiktok = 'Mozilla/5.0 (iPhone) Mobile/15E148 musical_ly_37.0';
  const r = await app.request('/auth/google?return=/.//example.com', { headers: { 'user-agent': tiktok } });
  expect(r.headers.get('location')).toBe('/?inapp=1');
});

test('requests a page makes the browser send (images, prefetch) and callbacks without the sign-in cookie are not counted', async () => {
  const limited = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: { signIn: { limit: 2, windowSec: 600 } } }));
  const image = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' };
  for (let i = 0; i < 5; i++) {
    const r = await limited.request('/auth/google', { headers: image });
    expect(r.status).toBe(403);
    expect(r.headers.get('location')).toBeNull();
  }
  for (let i = 0; i < 5; i++) {
    const r = await limited.request('/auth/google/callback?code=x&state=y');
    expect(r.headers.get('location')).toBe('/?error=expired');
  }
  // a person clicking "Continue with Google" still gets through: nothing above was counted
  const nav = { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
  expect((await limited.request('/auth/google', { headers: nav })).headers.get('location')).not.toMatch(/error/);
  expect((await limited.request('/auth/google', { headers: nav })).headers.get('location')).not.toMatch(/error/);
  expect((await limited.request('/auth/google', { headers: nav })).headers.get('location')).toBe('/?error=rate_limited');
});

test('when Google reports a new verified address for the same account, the account takes it', async () => {
  const first = await signIn(app, { email: 'old@work.example', sub: 'sub-060' });
  const id = (await (await me(first.cookie)).json()).user.id;
  const again = await signIn(app, { email: 'new@home.example', sub: 'sub-060' });
  expect((await (await me(again.cookie)).json()).user).toMatchObject({ id, email: 'new@home.example' });
  expect((await kit().db.query('select email from users where id = $1', [id])).rows[0].email).toBe('new@home.example');
  // the new address already belongs to another account: this one keeps its address (no clash), and still signs in
  await signIn(app, { email: 'other@home.example', sub: 'sub-other' });
  const clash = await signIn(app, { email: 'other@home.example', sub: 'sub-060' });
  expect((await (await me(clash.cookie)).json()).user).toMatchObject({ id, email: 'new@home.example' });
});

test('a Google account made again for the same address (Gmail or the Workspace domain) is linked to the account', async () => {
  const { upsertGoogleUser } = await import('./google');
  const db = kit().db;
  const gmail = await upsertGoogleUser(db, { sub: 'old-g', email: 'person@gmail.com', name: null, picture: null });
  const again = await upsertGoogleUser(db, { sub: 'new-g', email: 'person@gmail.com', name: null, picture: null });
  expect(again?.id).toBe(gmail?.id);
  expect((await db.query('select google_sub from users where id = $1', [gmail!.id])).rows[0].google_sub).toBe('new-g');
  const work = await upsertGoogleUser(db, { sub: 'old-w', email: 'name@company.example', name: null, picture: null, hd: 'company.example' });
  const remade = await upsertGoogleUser(db, { sub: 'new-w', email: 'name@company.example', name: null, picture: null, hd: 'company.example' });
  expect(remade?.id).toBe(work?.id);
  // an address Google does not own (no Workspace domain): still refused, so an old Google account for a reused address can't take it
  await upsertGoogleUser(db, { sub: 'old-x', email: 'me@own.example', name: null, picture: null });
  expect(await upsertGoogleUser(db, { sub: 'new-x', email: 'me@own.example', name: null, picture: null })).toBeNull();
  expect(readClaims({ iss: 'x', aud: 'y', iat: 0, exp: 0, sub: '1', email: 'a@b.c', email_verified: true, hd: 'b.c' })).toMatchObject({ hd: 'b.c' });
});

test('Google finds the account made by code with another spelling of the same Gmail inbox', async () => {
  const db = kit().db;
  const made = (await db.query(`insert into users (email) values ('firstlast@gmail.com') returning id`)).rows[0].id;
  const g = await signIn(app, { email: 'first.last@gmail.com', sub: 'sub-135' });
  expect((await (await me(g.cookie)).json()).user.id).toBe(made);
  expect((await db.query(`select count(*)::int as n from users where email ilike '%gmail.com'`)).rows[0].n).toBe(1);
});
