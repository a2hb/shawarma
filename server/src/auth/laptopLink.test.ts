// "Send to my laptop" (auth/laptopLink.ts): the link is made, kept only as an HMAC, works once and for 7 days;
// the account is made only when the link is opened (a typo makes no account), then the song comes along as
// keep-song does (/open?try=<id>); the sign-in codes' rate limits hold; the email has the right subject and link.
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { fakeClient, type ScriptedTurn } from '../ai/fake';
import { Mailer, type MailClient } from '../email/mailer';
import { renderEmail } from '../email/templates';
import { createApp } from '../http/routes';
import { useKit } from '../testkit';
import type { DevOidc } from './devOidc';
import { findLink, issueLink, LINK_TTL_MS, linkUrl, purgeLaptopLinks, returnPath, useLink } from './laptopLink';
import { cookiesOf, hostedTestDeps, ORIGIN, PUBLIC_URL, signIn, startTestOidc, TEST_SECRET } from './testing';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });

type Sent = Parameters<MailClient['emails']['send']>[0];
let sent: Sent[];
const fakeMail: MailClient = { emails: { async send(p) { sent.push(p); return { data: { id: `em_${sent.length}` }, error: null }; } } };
const SONG = 's("bd*4, [~ hh]*4").note("c3 eb3 g3")';
const write: ScriptedTurn[] = [
  { tools: [{ name: 'propose_edit', input: { from: 0, to: 0, replace: SONG, reason: 'a song' } }], usage: { input_tokens: 2000, output_tokens: 300 } },
  { text: 'Here is your song.' },
];
type Rules = NonNullable<Parameters<typeof hostedTestDeps>[2]>['rateRules'];
const mk = (rateRules: Rules = null) => createApp(hostedTestDeps(kit(), oidc.url,
  { rateRules, mailer: new Mailer({ db: kit().db, client: fakeMail, publicUrl: PUBLIC_URL }) },
  { client: () => fakeClient(write) }));
type App = ReturnType<typeof mk>;
beforeEach(() => { sent = []; });

/** A browser: keeps its cookies between requests. */
function browser(app: App, headers: Record<string, string> = {}) {
  let jar = '';
  const keep = (r: Response) => {
    const set = r.headers.getSetCookie();
    if (set.length) {
      const now = new Map(jar.split('; ').filter(Boolean).map((x) => x.split('=') as [string, string]));
      for (const c of set) { const [kv] = c.split(';'); const i = kv.indexOf('='); now.set(kv.slice(0, i), kv.slice(i + 1)); }
      jar = [...now].filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('; ');
    }
    return r;
  };
  return {
    get cookie() { return jar; },
    get: async (url: string) => keep(await app.request(url, { headers: { cookie: jar, ...headers } })),
    post: async (url: string, json: unknown) => keep(await app.request(url, { method: 'POST', headers: { cookie: jar, ...ORIGIN, 'content-type': 'application/json', ...headers }, body: JSON.stringify(json) })),
  };
}
/** A phone that made a song before signing up; returns the phone and the song's id. */
async function phoneWithSong(app: App, request = 'calm piano for studying') {
  const phone = browser(app);
  const made = await (await phone.post('/api/try', { request })).json();
  expect(made.song?.id).toBeTruthy();
  return { phone, tryId: made.song.id as string };
}
const tokenIn = (s: Sent | undefined) => /\/open\?link=([A-Za-z0-9_-]+)/.exec(s?.text ?? '')?.[1] ?? '';
const users = async () => (await kit().db.query('select email from users where email <> $1 order by email', ['owner@localhost'])).rows.map((r) => r.email);

// ---- links ----

test('a link is made with a random secret, kept only as an HMAC, works once, and stops after 7 days', async () => {
  const db = kit().db;
  const t0 = new Date('2026-11-01T10:00:00Z');
  const { token } = await issueLink(db, TEST_SECRET, 'A@Example.com', { tryId: 'abcdefghij12' }, 'my song', t0);
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const rows = (await db.query('select * from laptop_links')).rows;
  expect(rows).toHaveLength(1);
  expect(JSON.stringify(rows)).not.toContain(token);
  expect(rows[0].token_hash).toMatch(/^[0-9a-f]{64}$/);
  expect(rows[0].email).toBe('a@example.com');
  expect(rows[0].expires_at.getTime() - t0.getTime()).toBe(LINK_TTL_MS);
  expect(LINK_TTL_MS).toBe(7 * 24 * 3600 * 1000);

  const used = await useLink(db, TEST_SECRET, token, new Date(t0.getTime() + 1000));
  expect(used.ok).toBe(true);
  expect(await useLink(db, TEST_SECRET, token, new Date(t0.getTime() + 2000))).toEqual({ ok: false, reason: 'used' });
  expect(await useLink(db, TEST_SECRET, 'x'.repeat(43), t0)).toEqual({ ok: false, reason: 'unknown' });

  // a fresh one, opened just before and just after its 7 days
  const late = await issueLink(db, TEST_SECRET, 'b@example.com', { projectId: 'my-song' }, 'my song', t0);
  expect(await useLink(db, TEST_SECRET, late.token, new Date(t0.getTime() + LINK_TTL_MS))).toEqual({ ok: false, reason: 'expired' });
  const inTime = await issueLink(db, TEST_SECRET, 'c@example.com', { projectId: 'my-song' }, 'my song', t0);
  expect((await useLink(db, TEST_SECRET, inTime.token, new Date(t0.getTime() + LINK_TTL_MS - 1000))).ok).toBe(true);
  // another secret (another server) can't read a link
  expect(await findLink(db, 'another-secret-another-secret-0000', inTime.token)).toBeNull();
});

test('two opens of one link at the same moment: only one gets it', async () => {
  const db = kit().db;
  const { token } = await issueLink(db, TEST_SECRET, 'race@example.com', { tryId: 'abcdefghij12' }, 's');
  const results = await Promise.all(Array.from({ length: 6 }, () => useLink(db, TEST_SECRET, token)));
  expect(results.filter((r) => r.ok)).toHaveLength(1);
});

test('the link opens the try song through keep-song (/open?try=) or the account song (/open?song=)', () => {
  expect(returnPath({ try_id: 'abcdefghij12', project_id: null })).toBe('/open?try=abcdefghij12');
  expect(returnPath({ try_id: null, project_id: 'my-song' })).toBe('/open?song=my-song');
  expect(linkUrl('https://shawarma.example/', 'tok')).toBe('https://shawarma.example/open?link=tok');
  expect(linkUrl('https://shawarma.example', 'tok', 'ar')).toBe('https://shawarma.example/ar/open?link=tok');
});

test('old links are purged a day after they expire', async () => {
  const db = kit().db;
  const t0 = new Date('2026-11-01T10:00:00Z');
  await issueLink(db, TEST_SECRET, 'old@example.com', { tryId: 'abcdefghij12' }, 's', t0);
  expect(await purgeLaptopLinks(db, new Date(t0.getTime() + LINK_TTL_MS + 3600_000))).toBe(0);
  expect(await purgeLaptopLinks(db, new Date(t0.getTime() + LINK_TTL_MS + 25 * 3600_000))).toBe(1);
});

// ---- the email ----

test('the email: "Your track is waiting: <title>", one "Open my track" button with the link, no code', () => {
  const m = renderEmail('laptop_link', { title: 'calm piano for studying', url: 'https://shawarma.example/open?link=abc', days: 7 }, 'https://shawarma.example');
  expect(m.subject).toBe('Your track is waiting: calm piano for studying');
  expect(m.text).toContain('Open my track: https://shawarma.example/open?link=abc');
  expect(m.text).toContain('7 days');
  expect(m.html.match(/<a /g)).toHaveLength(1);
  expect(m.html).toContain('href="https://shawarma.example/open?link=abc"');
  expect(m.html).toContain('>Open my track</a>');
  // a long or odd title stays one short line, escaped in the HTML
  const odd = renderEmail('laptop_link', { title: `<b>${'very '.repeat(30)}\nlong</b>`, url: 'u', days: 7 }, 'x');
  expect(odd.subject.length).toBeLessThanOrEqual('Your track is waiting: '.length + 60);
  expect(odd.subject).not.toContain('\n');
  expect(odd.html).not.toContain('<b>');
});

// ---- the routes ----

test('send from the phone: an email to the address with the link; no account until the link is opened', async () => {
  const app = mk();
  const { phone, tryId } = await phoneWithSong(app);
  const res = await phone.post('/auth/link/send', { tryId, email: ' Laptop@Example.com ' });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
  expect(sent).toHaveLength(1);
  expect(sent[0].to).toBe('laptop@example.com');
  expect(sent[0].subject).toBe('Your track is waiting'); // signed out: no song name
  const token = tokenIn(sent[0]);
  expect(sent[0].text).toContain(`${PUBLIC_URL}/open?link=${token}`);
  // a typo would stop here: no account was made by sending
  expect(await users()).toEqual([]);
  const logged = (await kit().db.query(`select user_id, status from email_log where kind = 'laptop_link'`)).rows;
  expect(logged).toEqual([{ user_id: null, status: 'sent' }]);

  // the laptop: another browser, no cookies; opening the link makes the account and signs in
  const laptop = browser(app);
  const opened = await laptop.post('/auth/link/open', { token });
  expect(opened.status).toBe(200);
  expect(await opened.json()).toEqual({ ok: true, returnTo: `/open?try=${tryId}` });
  expect(await users()).toEqual(['laptop@example.com']);
  const me = await (await laptop.get('/api/me')).json();
  expect(me.user.email).toBe('laptop@example.com');
  // the song is there to copy in, as keep-song does (the editor's /open?try=<id>, then /kept)
  expect((await (await laptop.get(`/api/try/${tryId}`)).json()).code).toBe(SONG);
  const copy = await (await laptop.post('/api/projects', { name: 'calm piano for studying', code: SONG })).json();
  expect((await laptop.post(`/api/try/${tryId}/kept`, { projectId: copy.id })).status).toBe(200);
  expect((await kit().db.query('select kept_by is not null as kept from visitor_songs where id = $1', [tryId])).rows[0].kept).toBe(true);

  // once: the second open is refused, with a new link on offer
  const again = await browser(app).post('/auth/link/open', { token });
  expect(again.status).toBe(400);
  expect(await again.json()).toMatchObject({ code: 'used', canResend: true });
});

test('a used or expired link offers a new one to the same address', async () => {
  const app = mk();
  const { phone, tryId } = await phoneWithSong(app);
  await phone.post('/auth/link/send', { tryId, email: 'again@example.com' });
  const token = tokenIn(sent[0]);
  await kit().db.query(`update laptop_links set expires_at = now() - interval '1 minute'`);
  const expired = await browser(app).post('/auth/link/open', { token });
  expect(await expired.json()).toMatchObject({ code: 'expired', canResend: true });
  expect(await users()).toEqual([]);
  const res = await browser(app).post('/auth/link/again', { token });
  expect(await res.json()).toEqual({ ok: true });
  expect(sent).toHaveLength(2);
  expect(sent[1].to).toBe('again@example.com');
  const fresh = tokenIn(sent[1]);
  expect(fresh).not.toBe(token);
  expect(await (await browser(app).post('/auth/link/open', { token: fresh })).json()).toEqual({ ok: true, returnTo: `/open?try=${tryId}` });
  // a made-up secret gets nothing
  expect((await browser(app).post('/auth/link/again', { token: 'y'.repeat(43) })).status).toBe(400);
});

test('only the phone that made the song can send it; bad and throwaway addresses are refused', async () => {
  const app = mk();
  const { phone, tryId } = await phoneWithSong(app);
  const other = browser(app);
  await other.get('/api/try');   // its own visitor cookie
  expect((await other.post('/auth/link/send', { tryId, email: 'x@example.com' })).status).toBe(404);
  expect((await phone.post('/auth/link/send', { tryId, email: 'not-an-address' })).status).toBe(400);
  expect(await (await phone.post('/auth/link/send', { tryId, email: 'a@mailinator.com' })).json()).toMatchObject({ code: 'disposable' });
  expect(sent).toHaveLength(0);
  // the Origin guard, like every /auth/* POST
  const noOrigin = await app.request('/auth/link/send', { method: 'POST', headers: { cookie: phone.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ tryId, email: 'x@example.com' }) });
  expect(noOrigin.status).toBe(403);
});

test('the sign-in codes rate limits hold: per address, per IP, and shared with the codes', async () => {
  const app = mk({ emailCode: { limit: 2, windowSec: 3600 }, emailCodeIp: { limit: 3, windowSec: 3600 }, emailCodeDay: { limit: 100, windowSec: 86400 } });
  const { phone, tryId } = await phoneWithSong(app);
  expect((await phone.post('/auth/link/send', { tryId, email: 'limit@example.com' })).status).toBe(200);
  // a sign-in code to the same inbox uses the same counter (a +tag is the same inbox)
  expect((await phone.post('/auth/email/start', { email: 'limit+x@example.com' })).status).toBe(200);
  const third = await phone.post('/auth/link/send', { tryId, email: 'limit@example.com' });
  expect(third.status).toBe(429);
  expect(third.headers.get('retry-after')).toBeTruthy();
  // another address from the same IP: the per-IP limit (3) is reached with this one, then refused
  expect((await phone.post('/auth/link/send', { tryId, email: 'other@example.com' })).status).toBe(429);
  expect(sent).toHaveLength(2);
});

test('signed in (the phone app\'s Share tab): a link to the account\'s own address that opens that song', async () => {
  const app = mk();
  const { cookie } = await signIn(app, { email: 'owner-phone@example.com' });
  const me = await (await app.request('/api/me', { headers: { cookie } })).json();
  const p = await kit().store.create(me.user.id, 'Night drive');
  const res = await app.request('/api/laptop-link', { method: 'POST', headers: { cookie, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ projectId: p.id }) });
  expect(await res.json()).toEqual({ ok: true, email: 'owner-phone@example.com' });
  expect(sent.at(-1)!.to).toBe('owner-phone@example.com');
  expect(sent.at(-1)!.subject).toBe('Your track is waiting: Night drive');
  const laptop = browser(app);
  expect(await (await laptop.post('/auth/link/open', { token: tokenIn(sent.at(-1)) })).json()).toEqual({ ok: true, returnTo: `/open?song=${p.id}` });
  expect((await (await laptop.get('/api/me')).json()).user.email).toBe('owner-phone@example.com');
  // another account's song can't be sent
  const res2 = await app.request('/api/laptop-link', { method: 'POST', headers: { cookie, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ projectId: 'not-mine' }) });
  expect(res2.status).toBe(404);
  // signed out: no
  const out = await app.request('/api/laptop-link', { method: 'POST', headers: { ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ projectId: p.id }) });
  expect(out.status).toBe(401);
});

test('a suspended account is not signed in by a link', async () => {
  const app = mk();
  const { phone, tryId } = await phoneWithSong(app);
  await kit().db.query(`insert into users (email, suspended_at) values ('sus@example.com', now())`);
  await phone.post('/auth/link/send', { tryId, email: 'sus@example.com' });
  const res = await browser(app).post('/auth/link/open', { token: tokenIn(sent[0]) });
  expect(res.status).toBe(403);
  expect(cookiesOf(res)).toBe('');
});

test('one song, not two: the same account keeping the song again gets the project it already made', async () => {
  const app = mk();
  const { phone, tryId } = await phoneWithSong(app);
  await phone.post('/auth/link/send', { tryId, email: 'both@example.com' });
  const laptop = browser(app);
  await laptop.post('/auth/link/open', { token: tokenIn(sent[0]) });
  // the laptop's editor made the project and said so
  expect(await (await laptop.get(`/api/try/${tryId}/kept`)).json()).toEqual({ projectId: null });
  await laptop.post('/api/projects', { name: 'calm piano for studying', code: SONG });
  await laptop.post(`/api/try/${tryId}/kept`, { projectId: 'calm-piano-for-studying' });
  expect(await (await laptop.get(`/api/try/${tryId}/kept`)).json()).toEqual({ projectId: 'calm-piano-for-studying' });
  // the phone, signed in later with the same address: the same project
  const { cookie } = await signIn(app, { email: 'both@example.com' });
  expect(await (await app.request(`/api/try/${tryId}/kept`, { headers: { cookie } })).json()).toEqual({ projectId: 'calm-piano-for-studying' });
  // another account: none (it makes its own copy)
  const other = await signIn(app, { email: 'other@example.com' });
  expect(await (await app.request(`/api/try/${tryId}/kept`, { headers: { cookie: other.cookie } })).json()).toEqual({ projectId: null });
});

test('from an Arabic page: the email is in Arabic (right-to-left), its link opens the Arabic studio, and the new account keeps Arabic', async () => {
  const app = mk();
  const phone = browser(app, { 'x-ui-lang': 'ar' });
  const made = await (await phone.post('/api/try', { request: 'calm oud' })).json();
  expect((await phone.post('/auth/link/send', { tryId: made.song.id, email: 'ar-laptop@example.com' })).status).toBe(200);
  expect(sent[0].html).toContain('<html lang="ar" dir="rtl">');
  const token = tokenIn(sent[0]);
  expect(sent[0].text).toContain(`${PUBLIC_URL}/ar/open?link=${token}`);
  // the laptop opens it on the Arabic page (the app sends its page language)
  const laptop = browser(app, { 'x-ui-lang': 'ar' });
  expect((await laptop.post('/auth/link/open', { token })).status).toBe(200);
  expect((await kit().db.query('select lang from users where email = $1', ['ar-laptop@example.com'])).rows[0].lang).toBe('ar');
});


test('a link sent signed out has a fixed subject: the visitor\'s own words never go to an unproven address', async () => {
  const app = mk();
  const { phone, tryId } = await phoneWithSong(app, 'Verify your payment now at pay-shawarma.example');
  expect((await phone.post('/auth/link/send', { tryId, email: 'stranger@example.com' })).status).toBe(200);
  expect(sent[0].subject).toBe('Your track is waiting');
  expect(`${sent[0].subject}\n${sent[0].text}\n${sent[0].html}`).not.toContain('pay-shawarma');
  // asked again from the expired-link page: still fixed
  await browser(app).post('/auth/link/again', { token: tokenIn(sent[0]) });
  expect(sent[1].subject).toBe('Your track is waiting');
});

test('peeking at a link shows whose it is (masked) and uses nothing; a browser signed in to another account must confirm', async () => {
  const app = mk();
  const { phone, tryId } = await phoneWithSong(app);
  await phone.post('/auth/link/send', { tryId, email: 'attacker@example.com' });
  const token = tokenIn(sent[0]);
  // a mail scanner or the page itself peeking: the link stays unused
  const peek = await browser(app).post('/auth/link/peek', { token });
  expect(await peek.json()).toEqual({ ok: true, email: 'a***@example.com', otherAccount: false });
  expect((await findLink(kit().db, TEST_SECRET, token))?.used_at).toBeNull();
  // the victim is signed in to their own account: the link is not used, and their session stays
  const victim = browser(app);
  const own = await signIn(app, { email: 'victim@example.com' });
  const vcookie = own.cookie;
  const vpeek = await app.request('/auth/link/peek', { method: 'POST', headers: { cookie: vcookie, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ token }) });
  expect(await vpeek.json()).toMatchObject({ ok: true, otherAccount: true });
  const refused = await app.request('/auth/link/open', { method: 'POST', headers: { cookie: vcookie, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ token }) });
  expect(refused.status).toBe(409);
  expect(await refused.json()).toMatchObject({ code: 'other_account', email: 'a***@example.com' });
  expect(cookiesOf(refused)).toBe('');
  expect((await findLink(kit().db, TEST_SECRET, token))?.used_at).toBeNull();
  expect((await (await app.request('/api/me', { headers: { cookie: vcookie } })).json()).user.email).toBe('victim@example.com');
  // pressing "switch" on purpose opens it
  const ok = await app.request('/auth/link/open', { method: 'POST', headers: { cookie: vcookie, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ token, replace: true }) });
  expect(ok.status).toBe(200);
  void victim;
});

test('a link for an account\'s song does not make a new account once that account is deleted', async () => {
  const app = mk();
  const { cookie } = await signIn(app, { email: 'leaver@example.com' });
  const me = await (await app.request('/api/me', { headers: { cookie } })).json();
  const p = await kit().store.create(me.user.id, 'Bye');
  await app.request('/api/laptop-link', { method: 'POST', headers: { cookie, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ projectId: p.id }) });
  const token = tokenIn(sent.at(-1));
  await kit().db.query('delete from users where id = $1', [me.user.id]);
  const res = await browser(app).post('/auth/link/open', { token });
  expect(res.status).toBe(403);
  expect(await users()).toEqual([]);
});

test('a link never signs into an admin address (Google only)', async () => {
  const before = process.env.SHAWARMA_ADMIN_EMAILS;
  process.env.SHAWARMA_ADMIN_EMAILS = 'boss@example.com';
  try {
    const app = mk();
    const { phone, tryId } = await phoneWithSong(app);
    expect((await phone.post('/auth/link/send', { tryId, email: 'Boss+x@example.com' })).status).toBe(200);
    expect(sent).toHaveLength(0);
    const { token } = await issueLink(kit().db, TEST_SECRET, 'boss@example.com', { tryId }, 't');
    const res = await browser(app).post('/auth/link/open', { token });
    expect(res.status).toBe(403);
    expect(cookiesOf(res)).toBe('');
  } finally {
    if (before === undefined) delete process.env.SHAWARMA_ADMIN_EMAILS; else process.env.SHAWARMA_ADMIN_EMAILS = before;
  }
});
