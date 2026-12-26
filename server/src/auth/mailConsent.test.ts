// "Email me about my track": the yes-tick of the sign-up sheet. Stored on the account with when and which wording,
// only for a NEW account whose person ticked; false for every account that exists and for everyone who does not
// tick. By email code and by Google (the tick survives the trip to Google and back in the signed sign-in cookie). A
// switch in Settings turns it off or on later; the data export carries it. No mail is sent on it in this release.
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { MAIL_CONSENT_VERSION, MAIL_CONSENT_VERSION_BEFORE, WEEKLY_MAIL_CONSENT_VERSION } from '@shawarma/shared';
import { accountData } from '../accounts';
import { Mailer, type MailClient } from '../email/mailer';
import { createApp } from '../http/routes';
import { useKit } from '../testkit';
import type { DevOidc } from './devOidc';
import { cookiesOf, hostedTestDeps, ORIGIN, signIn, startTestOidc } from './testing';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });

type Sent = Parameters<MailClient['emails']['send']>[0];
let sent: Sent[];
let app: ReturnType<typeof createApp>;
const client: MailClient = { emails: { async send(p) { sent.push(p); return { data: { id: `em_${sent.length}` }, error: null }; } } };
beforeEach(() => {
  sent = [];
  app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, mailer: new Mailer({ db: kit().db, client, publicUrl: 'http://localhost:5173' }) }));
});
const JSON_ORIGIN = { ...ORIGIN, 'content-type': 'application/json' };
const post = (path: string, body: unknown, headers: Record<string, string> = {}) => app.request(path, { method: 'POST', headers: { ...JSON_ORIGIN, ...headers }, body: JSON.stringify(body) });
const lastCode = () => /Your Shawarma code: (\d{6})/.exec(sent.at(-1)?.subject ?? '')?.[1] ?? '';
/** Signs in by email code; `mail`: what the verify request says about the tick (a query value, or none). */
async function codeSignIn(email: string, mail?: string, shown: string | null = MAIL_CONSENT_VERSION) {
  expect((await post('/auth/email/start', { email })).status).toBe(200);
  // `shown`: the version of the tick's words the page says it showed (today's page sends it; null: a page from before)
  const res = await post(`/auth/email/verify${mail === undefined ? '' : `?mail=${mail}${shown === null ? '' : `&mv=${encodeURIComponent(shown)}`}`}`, { email, code: lastCode() });
  expect(res.status).toBe(200);
  return cookiesOf(res);
}
const consent = async (email: string) => (await kit().db.query<{ mail_consent: boolean; mail_consent_at: Date | null; mail_consent_version: string | null }>(
  'select mail_consent, mail_consent_at, mail_consent_version from users where email = $1', [email])).rows[0];
const NO = { mail_consent: false, mail_consent_at: null, mail_consent_version: null };

test('the wording has a version, a date', () => {
  expect(MAIL_CONSENT_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}$/);
});

test('email code: a new account with the tick has the yes, when, and the wording; without the tick it is no', async () => {
  const before = Date.now();
  await codeSignIn('yes@example.com', '1');
  const yes = await consent('yes@example.com');
  expect(yes.mail_consent).toBe(true);
  expect(yes.mail_consent_version).toBe(MAIL_CONSENT_VERSION);
  expect(yes.mail_consent_at!.getTime()).toBeGreaterThanOrEqual(before - 1000);
  await codeSignIn('no@example.com');
  expect(await consent('no@example.com')).toEqual(NO);
  // only "1" is a yes: anything else a script sends is a no
  for (const [i, v] of ['0', 'true', 'yes', ''].entries()) {
    await codeSignIn(`odd${i}@example.com`, v);
    expect(await consent(`odd${i}@example.com`)).toEqual(NO);
  }
});

test('Google: the tick goes to Google and back, and a new account has the yes; without it, no', async () => {
  await signIn(app, { email: 'gyes@example.com', mail: true, returnTo: '/open?try=abc123def456' });
  const yes = await consent('gyes@example.com');
  expect(yes).toMatchObject({ mail_consent: true, mail_consent_version: MAIL_CONSENT_VERSION });
  expect(yes.mail_consent_at).toBeInstanceOf(Date);
  await signIn(app, { email: 'gno@example.com' });
  expect(await consent('gno@example.com')).toEqual(NO);
});

test('Google: the tick is in the signed sign-in cookie, not in the address Google sends back', async () => {
  // a callback address with ?mail=1 added by hand, for a sign-in that was started without the tick
  const start = await app.request('/auth/google');
  const authorize = start.headers.get('location')!;
  const page = await fetch(authorize);
  const action = /action="([^"]+)"/.exec(await page.text())![1];
  const back = await fetch(new URL(action, authorize), { method: 'POST', body: new URLSearchParams({ email: 'sneak@example.com', name: 'S', action: 'allow', email_verified: '1' }), redirect: 'manual' });
  const callback = new URL(back.headers.get('location')!);
  const res = await app.request(`${callback.pathname}${callback.search}&mail=1`, { headers: { cookie: cookiesOf(start) } });
  expect(res.status).toBe(302);
  expect(await consent('sneak@example.com')).toEqual(NO);
});

test('an account that exists is never changed by the tick: signing in again with it ticked stays no', async () => {
  await codeSignIn('old@example.com');
  await codeSignIn('old@example.com', '1');
  expect(await consent('old@example.com')).toEqual(NO);
  await signIn(app, { email: 'old@example.com', mail: true });
  expect(await consent('old@example.com')).toEqual(NO);
  // and the other way: a yes stays a yes when the person signs in again without the tick
  await codeSignIn('kept@example.com', '1');
  await codeSignIn('kept@example.com');
  await signIn(app, { email: 'kept@example.com' });
  expect((await consent('kept@example.com')).mail_consent).toBe(true);
});

test('accounts made any other way are no: the local owner, a laptop link', async () => {
  expect(await consent('owner@localhost')).toEqual(NO);
  await kit().db.query(`insert into users (email) values ('plain@example.com')`);
  expect(await consent('plain@example.com')).toEqual(NO);
});

test('Settings: the switch reads the answer, turns it off and on again, with the time and the wording', async () => {
  const cookie = await codeSignIn('switch@example.com', '1');
  const get = async () => (await app.request('/api/account/mail', { headers: { cookie } })).json();
  const put = (body: unknown) => app.request('/api/account/mail', { method: 'PUT', headers: { cookie, ...JSON_ORIGIN }, body: JSON.stringify(body) });
  expect(await get()).toEqual({ trackMail: true });
  const first = (await consent('switch@example.com')).mail_consent_at!;
  await new Promise((r) => setTimeout(r, 5));
  expect(await (await put({ trackMail: false })).json()).toEqual({ trackMail: false });
  const off = await consent('switch@example.com');
  expect(off.mail_consent).toBe(false);
  expect(off.mail_consent_at!.getTime()).toBeGreaterThan(first.getTime());
  expect(await get()).toEqual({ trackMail: false });
  expect(await (await put({ trackMail: true, version: MAIL_CONSENT_VERSION })).json()).toEqual({ trackMail: true });
  expect(await consent('switch@example.com')).toMatchObject({ mail_consent: true, mail_consent_version: MAIL_CONSENT_VERSION });
  // bad bodies change nothing; signed out there is no switch
  for (const bad of [{}, { trackMail: 'yes' }, { trackMail: true, userId: 'x' }]) expect((await put(bad)).status).toBe(400);
  expect((await consent('switch@example.com')).mail_consent).toBe(true);
  expect((await app.request('/api/account/mail')).status).toBe(401);
  expect((await app.request('/api/account/mail', { method: 'PUT', headers: JSON_ORIGIN, body: JSON.stringify({ trackMail: true }) })).status).toBe(401);
  // one person's switch is theirs only
  await codeSignIn('other@example.com');
  expect(await consent('other@example.com')).toEqual(NO);
});

test('the data export carries the answer; deleting the account removes it with the account', async () => {
  const cookie = await codeSignIn('export@example.com', '1');
  const id = (await kit().db.query<{ id: string }>('select id from users where email = $1', ['export@example.com'])).rows[0].id;
  const data = await accountData(kit().db, id);
  expect(data.account).toMatchObject({ mail_consent: true, mail_consent_version: MAIL_CONSENT_VERSION });
  expect((data.account as { mail_consent_at: Date }).mail_consent_at).toBeInstanceOf(Date);
  const res = await post('/api/account/delete', { confirm: 'export@example.com' }, { cookie });
  expect(res.status).toBe(200);
  expect(await consent('export@example.com')).toBeUndefined();
});

test('no mail is sent on the yes in this release: only the sign-in code went out', async () => {
  await codeSignIn('quiet@example.com', '1');
  expect(sent).toHaveLength(1);
  expect(sent[0].subject).toMatch(/Your Shawarma code/);
  // the welcome email is the one every new account gets (a job), nothing about the track
  expect((await kit().db.query(`select payload->>'kind' as kind from jobs where kind = 'send_email'`)).rows).toEqual([{ kind: 'welcome' }]);
});

// The yes now counts only when the browser says the request came from the site's own page.
test('Google: a link from elsewhere with mail=1 records no yes; only the site\'s own page can carry the tick', async () => {
  const OWN = 'http://localhost:5173';
  const cases: [string, Record<string, string>, boolean][] = [
    ['typed, a bookmark, or a link in an email (no sender)', { 'sec-fetch-site': 'none' }, false],
    ['a link on another site', { 'sec-fetch-site': 'cross-site', referer: 'https://elsewhere.example/post' }, false],
    ['a link on another site that hides where it is', { 'sec-fetch-site': 'cross-site' }, false],
    ['another site that claims our page as its referrer', { 'sec-fetch-site': 'cross-site', referer: `${OWN}/` }, false],
    ['a sister address of the same site', { 'sec-fetch-site': 'same-site', referer: 'http://other.localhost:5173/' }, false],
    ['no word from the browser at all', {}, false],
    ['an old browser, from another page', { referer: 'https://elsewhere.example/' }, false],
    ['an old browser, a look-alike address', { referer: `${OWN}.elsewhere.example/` }, false],
    ['an old browser, a referrer that is no address', { referer: 'nonsense' }, false],
    ['the site\'s own sign-up sheet', { 'sec-fetch-site': 'same-origin' }, true],
    ['an old browser, from the site\'s own page', { referer: `${OWN}/ar` }, true],
  ];
  for (const [i, [what, startHeaders, yes]] of cases.entries()) {
    const email = `forged${i}@example.com`;
    const { res } = await signIn(app, { email, mail: true, startHeaders });
    expect(res.status, what).toBe(302);
    const got = await consent(email);
    expect(got.mail_consent, what).toBe(yes);
    if (!yes) expect(got, what).toEqual(NO);
  }
});

// A tab opened before a deploy shows the older words ("...when your free changes are back.") and would be recorded
// as a yes to the newer ones ("...and one idea a week."), which is what lets the weekly mail go. Now the page says
// which words it showed, the server stores the OLDER of that and its own, and a page that says nothing showed the
// words before.
test('the stored version is the words the PAGE showed: an old tab\'s yes is a yes to the old words, by code, by Google and by the Settings switch', async () => {
  expect(MAIL_CONSENT_VERSION_BEFORE < MAIL_CONSENT_VERSION).toBe(true);
  expect(MAIL_CONSENT_VERSION_BEFORE < WEEKLY_MAIL_CONSENT_VERSION).toBe(true);
  const version = async (email: string) => (await consent(email)).mail_consent_version;
  // ---- by code ----
  await codeSignIn('old-tab@example.com', '1', null);
  expect(await consent('old-tab@example.com')).toMatchObject({ mail_consent: true, mail_consent_version: MAIL_CONSENT_VERSION_BEFORE });
  await codeSignIn('new-tab@example.com', '1', MAIL_CONSENT_VERSION);
  expect(await version('new-tab@example.com')).toBe(MAIL_CONSENT_VERSION);
  await codeSignIn('older-tab@example.com', '1', '2026-11-10');
  expect(await version('older-tab@example.com')).toBe('2026-11-10');
  // a page cannot claim words newer than the server's, and nonsense is "the words before"
  await codeSignIn('future@example.com', '1', '2099-01-01');
  expect(await version('future@example.com')).toBe(MAIL_CONSENT_VERSION);
  for (const [i, junk] of ['yes', '2026-11-12; drop', '', '20261112'].entries()) {
    await codeSignIn(`junk${i}@example.com`, '1', junk);
    expect(await version(`junk${i}@example.com`), junk).toBe(MAIL_CONSENT_VERSION_BEFORE);
  }
  // no tick: no version, whatever the page says
  await codeSignIn('no-tick@example.com', '0', MAIL_CONSENT_VERSION);
  expect(await consent('no-tick@example.com')).toEqual(NO);
  // ---- by Google: the version rides in the signed sign-in cookie with the tick ----
  await signIn(app, { email: 'g-old@example.com', mail: true, mailVersion: null });
  expect(await consent('g-old@example.com')).toMatchObject({ mail_consent: true, mail_consent_version: MAIL_CONSENT_VERSION_BEFORE });
  await signIn(app, { email: 'g-new@example.com', mail: true });
  expect(await version('g-new@example.com')).toBe(MAIL_CONSENT_VERSION);
  await signIn(app, { email: 'g-future@example.com', mail: true, mailVersion: '2099-01-01' });
  expect(await version('g-future@example.com')).toBe(MAIL_CONSENT_VERSION);
  // ---- by the Settings switch ----
  const cookie = await codeSignIn('switch-old@example.com');
  const put = (body: unknown) => app.request('/api/account/mail', { method: 'PUT', headers: { cookie, ...JSON_ORIGIN }, body: JSON.stringify(body) });
  expect((await put({ trackMail: true })).status).toBe(200);   // a Settings page from before: no version in the body
  expect(await consent('switch-old@example.com')).toMatchObject({ mail_consent: true, mail_consent_version: MAIL_CONSENT_VERSION_BEFORE });
  await put({ trackMail: false });
  expect((await put({ trackMail: true, version: MAIL_CONSENT_VERSION })).status).toBe(200);
  expect(await version('switch-old@example.com')).toBe(MAIL_CONSENT_VERSION);
  await put({ trackMail: false });
  expect((await put({ trackMail: true, version: '2099-01-01' })).status).toBe(200);
  expect(await version('switch-old@example.com')).toBe(MAIL_CONSENT_VERSION);
  expect((await put({ trackMail: true, version: 12 })).status).toBe(400);
});
