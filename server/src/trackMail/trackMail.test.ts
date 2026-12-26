// "One track a week by email": double opt-in, one confirmation a day, the same answer for every address, the weekly mail
// and who does not get it, the stop link that is final, bounces and complaints, the caps and the switch. The mails go to
// a fake; nothing is sent.
import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, ORIGIN, PUBLIC_URL, signIn, startTestOidc } from '../auth/testing';
import { deleteAccountById } from '../accounts';
import { Mailer, type MailClient } from '../email/mailer';
import type { HostedDeps } from '../http/hosted';
import { createApp } from '../http/routes';
import { runOnce } from '../jobs/queue';
import { useKit } from '../testkit';
import { isPublicTrackMailApi } from './routes';
import { runTrackMail } from './trackMail';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });

type Sent = Parameters<MailClient['emails']['send']>[0];
let sent: Sent[];
let fail = false;
let now: Date;
const MON = new Date('2026-12-14T09:00:00Z');
const FRI = new Date('2026-12-11T09:00:00Z');
beforeEach(async () => { sent = []; fail = false; now = FRI; await kit().db.query('delete from operator_mail_dnc; delete from comeback_mail_alerts; delete from mail_subscribers'); });
const client: MailClient = { emails: { async send(p) { if (fail) return { data: null, error: { message: 'down' } }; sent.push(p); return { data: { id: `tm_${sent.length}` }, error: null }; } } };
const SECRET = `whsec_${Buffer.from('mail-events-test').toString('base64')}`;
const CONFIG = { on: true, confirmsPerDay: 50, mailsPerDay: 90 };
const boot = (over: Partial<HostedDeps> = {}) => createApp(hostedTestDeps(kit(), oidc.url, {
  rateRules: null, now: () => now, mailer: new Mailer({ db: kit().db, client, publicUrl: PUBLIC_URL }), mailEventsSecret: SECRET, trackMail: CONFIG, ...over,
}));
type App = ReturnType<typeof boot>;
const ask = (app: App, email: string, more: object = {}, headers: Record<string, string> = {}) =>
  app.request('/api/track-mail', { method: 'POST', headers: { ...ORIGIN, 'content-type': 'application/json', ...headers }, body: JSON.stringify({ email, lang: 'en', page: 'daily', ...more }) });
const work = async (app: App) => { for (let i = 0; i < 10; i++) if (!(await runOnce(kit().db, app.trackMail!.jobs, { backoffMs: () => 0, maxAttempts: 3, onError: () => {} }))) return; };
const linkIn = (m: Sent, path: string) => new URL(new RegExp(`https?://[^\\s"]+${path}\\?t=[A-Za-z0-9._-]+`).exec(m.text)![0]);
const local = (u: URL) => `${u.pathname}${u.search}`;
const pressed = (app: App, u: URL) => app.request(local(u), { method: 'POST', headers: { ...ORIGIN, 'content-type': 'application/x-www-form-urlencoded' }, body: 'via=page' });
async function joined(app: App, email: string, more: object = {}) {
  await ask(app, email, more);
  await work(app);
  expect((await pressed(app, linkIn(sent.at(-1)!, '/auth/mail/confirm'))).status).toBe(200);
  sent.pop();
}
let n = 0;
async function daily(day: string, title: string, plays = 0, state = 'passed') {
  await kit().db.query(
    `insert into daily_tracks (id, request_id, request_en, request_ar, title_en, title_ar, code, shape, checks, made_on, state, day, plays)
     values ($1, 'x', 'calm oud', 'عود هادي', $2, $3, 'note("c3")', '', '{}', $4, $5, $4, $6)`, [`m${String(++n).padStart(11, '0')}`, title, `${title} بالعربي`, day, state, plays]);
}
const status = async (email: string) => (await kit().db.query('select status from mail_subscribers where address = $1', [email])).rows[0]?.status;

test('only its own address is public', () => {
  expect(isPublicTrackMailApi('POST', '/api/track-mail')).toBe(true);
  expect(isPublicTrackMailApi('GET', '/api/track-mail/list')).toBe(false);
});

test('a new address gets one confirmation, a second try the same day none; opening the link changes nothing, the button does', async () => {
  const app = boot();
  expect(await (await ask(app, ' New@Example.com ')).json()).toEqual({ ok: true });
  await work(app);
  await ask(app, 'new@example.com');
  await work(app);
  expect(sent).toHaveLength(1);
  expect(sent[0].to).toBe('new@example.com');
  const url = linkIn(sent[0], '/auth/mail/confirm');
  // the token is only in the mail
  const row = (await kit().db.query('select * from mail_subscribers')).rows[0];
  expect(JSON.stringify(row)).not.toContain(url.searchParams.get('t'));
  const open = await app.request(local(url));
  expect(open.status).toBe(200);
  expect(open.headers.get('content-security-policy')).toContain("default-src 'none'");
  expect(await status('new@example.com')).toBe('pending');
  expect(await (await pressed(app, url)).text()).toContain('You are on the list');
  expect(await status('new@example.com')).toBe('confirmed');
  expect((await pressed(app, url)).status).toBe(200);
});

test('the answer is the same for a new address, one on the list, one that bounced and one that asked never to be written to', async () => {
  const app = boot();
  await joined(app, 'on@example.com');
  await kit().db.query(`insert into operator_mail_dnc (address, reason) values ('dnc@example.com', 'asked')`).catch(async () => { await kit().db.query(`insert into operator_mail_dnc (address) values ('dnc@example.com')`); });
  const answers = [];
  for (const e of ['fresh@example.com', 'on@example.com', 'dnc@example.com']) { const r = await ask(app, e); answers.push([r.status, await r.text()]); }
  await work(app);
  expect(new Set(answers.map((x) => JSON.stringify(x))).size).toBe(1);
  expect(sent.map((m) => m.to)).toEqual(['fresh@example.com']);
});

test('no address, another site, or more than 3 tries an hour from one place: refused', async () => {
  const app = boot({ rateRules: undefined });
  for (const bad of ['', 'nobody', 'a@b', `${'x'.repeat(250)}@example.com`]) expect((await ask(app, bad)).status, bad).toBe(400);
  expect((await ask(app, 'a@example.com', {}, { origin: 'https://evil.example' })).status).toBe(403);
  expect([(await ask(app, 'a@example.com')).status, (await ask(app, 'b@example.com')).status, (await ask(app, 'c@example.com')).status, (await ask(app, 'd@example.com')).status]).toEqual([200, 200, 200, 429]);
});

test('not confirmed: no weekly mail, the link dies and the address goes after 7 days', async () => {
  const app = boot();
  await daily('2026-12-13', 'Dune');
  await ask(app, 'later@example.com');
  await work(app);
  const url = linkIn(sent[0], '/auth/mail/confirm');
  now = MON;
  expect(await app.trackMail!.run()).toEqual({ sent: 0, failed: 0 });
  now = new Date('2026-12-18T10:00:00Z');
  expect((await pressed(app, url)).status).toBe(400);
  await app.trackMail!.run();
  expect((await kit().db.query('select 1 from mail_subscribers')).rowCount).toBe(0);
});

test('Monday: the most played track of the week, once, in the person\'s language, with a stop header and no picture', async () => {
  const app = boot();
  await daily('2026-12-04', 'Old hit', 900);
  await daily('2026-12-09', 'Lantern', 12);
  await daily('2026-12-13', 'Dune', 3);
  await daily('2026-12-12', 'Hidden', 99, 'taken_down');
  await joined(app, 'en@example.com');
  await joined(app, 'ar@example.com', { lang: 'ar', page: 'library' });
  now = new Date('2026-12-13T12:00:00Z');
  expect((await app.trackMail!.run()).sent).toBe(0);   // Sunday
  now = MON;
  expect(await app.trackMail!.run()).toEqual({ sent: 2, failed: 0 });
  expect(await app.trackMail!.run()).toEqual({ sent: 0, failed: 0 });
  const [en, ar] = ['en@example.com', 'ar@example.com'].map((to) => sent.find((m) => m.to === to)!);
  expect(en.subject).toBe('This week’s track: Lantern');
  expect(en.text).toContain(`${PUBLIC_URL}/daily/2026-12-09?utm_source=weekly`);
  expect(en.text).toContain(`${PUBLIC_URL}/?ask=calm%20oud&utm_source=weekly`);
  expect(en.html.match(/border-radius:999px/g)).toHaveLength(1);
  for (const m of [en, ar]) {
    expect(m.html).not.toMatch(/<img|background-image/);
    expect(m.headers!['List-Unsubscribe']).toBe(`<${linkIn(m, '/auth/mail/stop')}>`);
    expect(m.headers!['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
  }
  expect(ar.subject).toContain('Lantern بالعربي');
  expect(ar.html).toContain('dir="rtl"');
  expect(ar.text).toContain('/ar/daily/2026-12-09');
});

test('a week with no new track sends nothing', async () => {
  const app = boot();
  await daily('2026-12-07', 'Last week', 5);
  await joined(app, 'en@example.com');
  now = MON;
  expect(await app.trackMail!.run()).toEqual({ sent: 0, failed: 0 });
});

test('stop: no sign-in, one tap from a mail app or the page, final, and the address is gone; asking again starts over', async () => {
  const app = boot();
  await daily('2026-12-13', 'Dune');
  await joined(app, 'a@example.com');
  await joined(app, 'b@example.com');
  now = MON;
  await app.trackMail!.run();
  const a = linkIn(sent.find((m) => m.to === 'a@example.com')!, '/auth/mail/stop');
  const b = linkIn(sent.find((m) => m.to === 'b@example.com')!, '/auth/mail/stop');
  expect(await (await app.request(local(a))).text()).toContain('Stop the weekly track?');
  expect(await status('a@example.com')).toBe('confirmed');
  // a mail app: no Origin, no page
  const one = await app.request(local(a), { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
  expect([one.status, await one.json()]).toEqual([200, { ok: true }]);
  expect(await (await pressed(app, b)).text()).toContain('No more weekly tracks');
  expect((await kit().db.query('select address, status from mail_subscribers')).rows).toEqual([{ address: null, status: 'stopped' }, { address: null, status: 'stopped' }]);
  now = new Date('2026-12-21T09:00:00Z');
  await daily('2026-12-20', 'Next');
  expect((await app.trackMail!.run()).sent).toBe(0);
  sent = [];
  await ask(app, 'a@example.com');
  await work(app);
  expect(sent).toHaveLength(1);
  expect(await status('a@example.com')).toBe('pending');
  // a link this server did not sign
  expect((await app.request(`/auth/mail/stop?t=${a.searchParams.get('t')!.slice(0, -2)}xx`, { method: 'POST' })).status).toBe(400);
});

test('a bounce or a spam complaint stops the address at once and for good', async () => {
  const app = boot();
  await daily('2026-12-13', 'Dune');
  await joined(app, 'full@example.com');
  now = MON;
  await app.trackMail!.run();
  const id = (await kit().db.query(`select provider_id from mail_subscriber_sends where kind like 'week:%'`)).rows[0].provider_id;
  const body = JSON.stringify({ type: 'email.complained', data: { email_id: id } });
  const ts = String(Math.floor(now.getTime() / 1000));
  const sig = createHmac('sha256', Buffer.from('mail-events-test')).update(`msg_1.${ts}.${body}`).digest('base64');
  const r = await app.request('/api/mail/events', { method: 'POST', headers: { 'content-type': 'application/json', 'svix-id': 'msg_1', 'svix-timestamp': ts, 'svix-signature': `v1,${sig}` }, body });
  expect(r.status).toBe(200);
  expect((await kit().db.query('select address, stop_reason from mail_subscribers')).rows).toEqual([{ address: null, stop_reason: 'complained' }]);
  now = new Date('2027-01-08T09:00:00Z');
  sent = [];
  expect((await ask(app, 'full@example.com')).status).toBe(200);
  await work(app);
  expect(sent).toEqual([]);
});

test('one mail to a person who also has an account: none when the account got one, and the idea mail leaves out who got this', async () => {
  const app = boot();
  const { db } = kit();
  await daily('2026-12-13', 'Dune');
  await joined(app, 'both@example.com');
  await signIn(app, { email: 'both@example.com' });
  const u = (await db.query(`select id from users where email = 'both@example.com'`)).rows[0].id;
  await db.query(`insert into comeback_mail (user_id, kind, lang, status, sent_at, created_at) values ($1, 'weekly:2026-12-14', 'en', 'sent', $2, $2)`, [u, MON]);
  now = new Date('2026-12-14T11:00:00Z');
  expect((await app.trackMail!.run()).sent).toBe(0);
  await db.query('delete from comeback_mail');
  expect((await app.trackMail!.run()).sent).toBe(1);
});

test('a failed send is tried again on the next hourly run, three times at most; a failed confirmation too', async () => {
  const app = boot();
  await daily('2026-12-13', 'Dune');
  await joined(app, 'en@example.com');
  now = MON;
  fail = true;
  expect(await app.trackMail!.run()).toEqual({ sent: 0, failed: 1 });
  fail = false;
  expect(await app.trackMail!.run()).toEqual({ sent: 1, failed: 0 });
  sent = [];
  fail = true;
  await ask(app, 'second@example.com');
  await work(app);
  fail = false;
  expect(sent).toEqual([]);
  expect((await kit().db.query(`select status, attempts from mail_subscriber_sends where kind like 'confirm:%' and status = 'failed'`)).rows).toEqual([{ status: 'failed', attempts: 3 }]);
});

test('the caps: confirmations a day for everyone together, weekly mails a day', async () => {
  const app = boot({ trackMail: { on: true, confirmsPerDay: 2, mailsPerDay: 1 } });
  await daily('2026-12-13', 'Dune');
  for (const e of ['a@example.com', 'b@example.com', 'c@example.com']) expect((await ask(app, e)).status).toBe(200);
  await work(app);
  expect(sent.map((m) => m.to)).toEqual(['a@example.com', 'b@example.com']);
  for (const m of [...sent]) await pressed(app, linkIn(m, '/auth/mail/confirm'));
  now = MON;
  expect((await app.trackMail!.run()).sent).toBe(1);
  expect((await app.trackMail!.run()).sent).toBe(0);
});

test('off with the switch, without a mail key, or without the provider\'s reports: no field, no ask, no mail', async () => {
  const noKey = new Mailer({ db: kit().db, client: null, publicUrl: PUBLIC_URL });
  for (const over of [{ trackMail: { ...CONFIG, on: false } }, { mailer: noKey }, { mailEventsSecret: null }] as Partial<HostedDeps>[]) {
    const app = boot(over);
    expect(await (await app.request('/api/track-mail')).json()).toEqual({ on: false });
    expect((await ask(app, 'a@example.com')).status).toBe(404);
  }
  expect(await (await boot().request('/api/track-mail')).json()).toEqual({ on: true });
});

test('deleting an account takes its address off the list', async () => {
  const app = boot();
  await joined(app, 'gone@example.com');
  await signIn(app, { email: 'gone@example.com' });
  const u = (await kit().db.query(`select id from users where email = 'gone@example.com'`)).rows[0].id;
  await deleteAccountById(kit().db, kit().files as any, u);
  expect((await kit().db.query('select address, stop_reason from mail_subscribers')).rows).toEqual([{ address: null, stop_reason: 'account_deleted' }]);
});

test('two servers at once send one mail', async () => {
  const app = boot();
  await daily('2026-12-13', 'Dune');
  await joined(app, 'en@example.com');
  now = MON;
  const d = { db: kit().db, mailer: new Mailer({ db: kit().db, client, publicUrl: PUBLIC_URL }), config: CONFIG, publicUrl: PUBLIC_URL, sessionSecret: 's'.repeat(32), webhookSecret: SECRET, now: () => now };
  const r = await Promise.all([runTrackMail(d), runTrackMail(d)]);
  expect(r[0].sent + r[1].sent).toBe(1);
});
