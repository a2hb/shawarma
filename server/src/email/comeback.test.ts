import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { MAIL_CONSENT_VERSION } from '@shawarma/shared';
import type { DevOidc } from '../auth/devOidc';
import { cookiesOf, hostedTestDeps, ORIGIN, PUBLIC_URL, signIn, startTestOidc, TEST_SECRET } from '../auth/testing';
import { accountData } from '../accounts';
import { fakeClient, until, type ScriptedTurn } from '../ai/fake';
import { countTasteReply } from '../billing/allowance';
import { setDailyBudget } from '../billing/budgets';
import { signWebhook } from '../billing/signing';
import { SpendReservations, spentTodayUtc } from '../billing/spend';
import { changeHoldUsd, TRY_MODEL } from '../demo/tryRoutes';
import { createApp } from '../http/routes';
import { week2Report } from '../operator/week2';
import { useKit } from '../testkit';
import { notifyOwnerOfVersion, versionsSentBack } from '../shares/pass';
import {
  comebackConfig, comebackStats, COMEBACK_SINCE_DEFAULT, decide, freeForMail, killed, kindAt, MAX_MAILS_PER_DAY, MAX_MAILS_PER_RUN, MAX_VERSIONS_PER_RUN, readUnsubscribeToken, recordMailEvent, runComebackMail, versionSpentToday,
  unsubscribeToken, versionMaker, VERSION_DAILY_CAP_USD, type ComebackConfig, type ComebackDeps, type Facts, type MakeVersion,
} from './comeback';
import { renderComeback, TICK_WORDS, VERSION_CHANGE } from './comebackTemplates';
import { Mailer, type MailClient } from './mailer';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });

type Sent = Parameters<MailClient['emails']['send']>[0];
let sent: Sent[];
let failNext = false;
const client: MailClient = { emails: { async send(p) {
  if (failNext) { failNext = false; return { data: null, error: { message: 'provider down' } }; }
  sent.push(p);
  return { data: { id: `em_${sent.length}` }, error: null };
} } };
beforeEach(async () => { sent = []; failNext = false; await kit().db.query('delete from operator_mail_dnc'); });

const HOUR = 3600e3;
/** Sign-up time of the test people, and the machine's ship date before it. */
const T0 = new Date('2026-12-01T10:00:00Z');
const SINCE = new Date('2026-11-20T00:00:00Z');
const at = (hours: number) => new Date(T0.getTime() + hours * HOUR);
const CFG: ComebackConfig = { on: true, since: SINCE, versionDailyCapUsd: VERSION_DAILY_CAP_USD, resumeAfter: null };
const SONG = 'setcpm(30)\ns("bd*4, [~ hh]*4").note("c3 eb3 g3")';
const SLOWER = SONG.replace('setcpm(30)', 'setcpm(24)');

const mailer = () => new Mailer({ db: kit().db, client, publicUrl: PUBLIC_URL });
const deps = (now: Date, over: Partial<ComebackDeps> = {}): ComebackDeps => ({
  db: kit().db, mailer: mailer(), store: kit().store, publicUrl: PUBLIC_URL, sessionSecret: TEST_SECRET, config: CFG,
  now: () => now, house: () => new Set(['house@example.com']), ...over,
});
const run = (hours: number, over: Partial<ComebackDeps> = {}) => runComebackMail(deps(at(hours), over));

interface PersonOptions { consent?: boolean; lang?: 'en' | 'ar'; createdAt?: Date; track?: false | string; chat?: boolean }
/** An account made at T0 that ticked yes, with one track it asked a change in (all at sign-up time). */
async function person(email: string, o: PersonOptions = {}) {
  const { db, store } = kit();
  const made = o.createdAt ?? T0;
  const u = (await db.query<{ id: string }>(
    `insert into users (email, created_at, mail_consent, mail_consent_at, lang) values ($1, $2, $3, $2, $4) returning id`,
    [email, made, o.consent ?? true, o.lang ?? null])).rows[0];
  await db.query(`insert into sessions (id_hash, user_id, created_at, last_seen_at, expires_at) values ($1, $2, $3, $3, $3::timestamptz + interval '30 days')`,
    [Buffer.from(`session-${email}`), u.id, made]);
  let slug: string | null = null;
  if (o.track !== false) {
    const p = await store.create(u.id, o.track ?? 'Tavern night', SONG);
    slug = p.id;
    await db.query('update projects set created_at = $2, updated_at = $2 where owner_id = $1', [u.id, made]);
    await db.query('update versions set created_at = $2 where project_id in (select id from projects where owner_id = $1)', [u.id, made]);
    if (o.chat !== false) await work(u.id, made);
  }
  return { id: u.id, email, slug };
}
/** The person asks a change in the chat at `when`: work, as the Week 2 table counts it. */
async function work(userId: string, when: Date) {
  await kit().db.query(
    `insert into chat_entries (project_id, role, body, created_at) select id, 'user', '{"text":"my private words"}'::jsonb, $2 from projects where owner_id = $1 limit 1`, [userId, when]);
}
const ledger = async (userId?: string) => (await kit().db.query<{ kind: string; status: string; variant: string; reason: string | null; link_id: string | null; opened_at: Date | null; unsubscribed_at: Date | null; unsubscribed_via: string | null; cost: number; proposal_id: string | null }>(
  `select kind, status, variant, reason, link_id, opened_at, unsubscribed_at, unsubscribed_via, version_cost_usd::float8 as cost, proposal_id from comeback_mail
   where $1::uuid is null or user_id = $1 order by id`, [userId ?? null])).rows;
const consentOf = async (userId: string) => (await kit().db.query<{ mail_consent: boolean; mail_consent_at: Date | null }>('select mail_consent, mail_consent_at from users where id = $1', [userId])).rows[0];
const linkIn = (m: Sent) => /\/open\?link=([A-Za-z0-9_-]+)/.exec(m.text)?.[1] ?? '';
const unsubIn = (m: Sent) => /\/auth\/mail\/unsubscribe\?t=(\S+)/.exec(m.text)?.[1] ?? '';

// ---- the rules, as a table ---------------------------------------------------------------------------------------

const facts = (over: Partial<Facts> = {}): Facts => ({ createdAt: T0, consent: true, excluded: false, hasTrack: true, cameBack: false, lastSeenAt: T0, mails: [], ...over });
const mail = (kind: 'day1' | 'day3' | 'day7', over: Partial<Facts['mails'][number]> = {}) => ({ kind, status: 'sent', sentAt: null, openedAt: null, bouncedAt: null, complainedAt: null, ...over });

test('which mail is due when: hours from sign-up, with the start inside and the end outside', () => {
  expect(kindAt(24 * HOUR - 1)).toBeNull();
  expect(kindAt(24 * HOUR)).toBe('day1');
  expect(kindAt(72 * HOUR - 1)).toBe('day1');
  expect(kindAt(72 * HOUR)).toBe('day3');
  expect(kindAt(168 * HOUR - 1)).toBe('day3');
  expect(kindAt(168 * HOUR)).toBe('day7');
  expect(kindAt(336 * HOUR - 1)).toBe('day7');
  expect(kindAt(336 * HOUR)).toBeNull();
});

test('each rule that holds a mail back', () => {
  const d = (f: Partial<Facts>, hours: number, paused = new Set<'day1' | 'day3' | 'day7'>()) => decide(facts(f), CFG, at(hours), paused);
  expect(d({}, 24)).toEqual({ send: 'day1' });
  expect(d({}, 23.99)).toEqual({ skip: 'too_new', wait: true });
  expect(d({ consent: false }, 30)).toEqual({ skip: 'consent_off', wait: false });
  expect(d({ createdAt: new Date(SINCE.getTime() - 1) }, 30)).toEqual({ skip: 'before_ship', wait: false });
  expect(d({ excluded: true }, 30)).toEqual({ skip: 'excluded', wait: false });
  expect(d({ hasTrack: false }, 30)).toEqual({ skip: 'no_track', wait: true });
  expect(d({ cameBack: true }, 30)).toEqual({ skip: 'came_back', wait: false });
  expect(d({ mails: [mail('day1', { bouncedAt: at(25) })] }, 80)).toEqual({ skip: 'bounced', wait: false });
  expect(d({ mails: [mail('day1', { complainedAt: at(25) })] }, 80)).toEqual({ skip: 'complained', wait: false });
  // nothing from day 14 on
  expect(d({ mails: [mail('day1', { openedAt: at(30), sentAt: at(25) })] }, 336)).toEqual({ skip: 'too_old', wait: false });
  // one row per kind, whatever became of it
  expect(d({ mails: [mail('day1', { status: 'failed' })] }, 30)).toEqual({ skip: 'already', wait: true });
  expect(d({ mails: [mail('day1', { status: 'claimed' })] }, 30)).toEqual({ skip: 'already', wait: true });
  // 24 quiet hours: work or a sign-in in the last day waits
  expect(d({ lastSeenAt: at(20) }, 30)).toEqual({ skip: 'not_quiet', wait: true });
  expect(d({ lastSeenAt: at(20) }, 44)).toEqual({ send: 'day1' });
  // 24 hours between two mails
  expect(d({ mails: [mail('day1', { sentAt: at(71) })] }, 72)).toEqual({ skip: 'gap', wait: true });
  expect(d({ mails: [mail('day1', { sentAt: at(71) })] }, 95)).toEqual({ send: 'day3' });
  // day 3 also goes to someone who got no day-1 mail (the machine was off then)
  expect(d({}, 100)).toEqual({ send: 'day3' });
  // day 7: only to a person who used a link; never a third mail to someone who never clicked
  expect(d({ mails: [mail('day1', { sentAt: at(25) }), mail('day3', { sentAt: at(73) })] }, 170)).toEqual({ skip: 'never_opened', wait: false });
  expect(d({ mails: [mail('day1', { sentAt: at(25), openedAt: at(26) }), mail('day3', { sentAt: at(73) })] }, 170)).toEqual({ send: 'day7' });
  expect(d({}, 30, new Set(['day1'] as const))).toEqual({ skip: 'paused', wait: true });
  expect(d({}, 100, new Set(['day1'] as const))).toEqual({ send: 'day3' });
});

test('the kill rule: more than 2% unsubscribes from 50 mails on, or any spam complaint', () => {
  expect(killed({ sent: 49, unsubscribed: 10, complained: 0 })).toBeNull();
  expect(killed({ sent: 50, unsubscribed: 1, complained: 0 })).toBeNull();        // exactly 2%: not passed
  expect(killed({ sent: 50, unsubscribed: 2, complained: 0 })).toBe('unsubscribes');
  expect(killed({ sent: 5, unsubscribed: 0, complained: 1 })).toBe('complaints');
  expect(killed({ sent: 999, unsubscribed: 0, complained: 1 })).toBe('complaints');
  expect(killed({ sent: 1001, unsubscribed: 0, complained: 1 })).toBeNull();      // below 0.1%
});

test('the switch: only the word "on" turns it on; the ship date and the cap have defaults', () => {
  expect(comebackConfig({})).toEqual({ on: false, since: COMEBACK_SINCE_DEFAULT, versionDailyCapUsd: VERSION_DAILY_CAP_USD, resumeAfter: null });
  for (const v of ['1', 'true', 'yes', 'off', '']) expect(comebackConfig({ SHAWARMA_COMEBACK_MAIL: v }).on).toBe(false);
  const c = comebackConfig({ SHAWARMA_COMEBACK_MAIL: ' ON ', SHAWARMA_COMEBACK_MAIL_SINCE: '2026-12-01T00:00:00Z', SHAWARMA_COMEBACK_VERSION_DAILY_USD: '0.1', SHAWARMA_COMEBACK_MAIL_RESUME_AFTER: 'nonsense' });
  expect(c).toEqual({ on: true, since: new Date('2026-12-01T00:00:00Z'), versionDailyCapUsd: 0.1, resumeAfter: null });
  expect(comebackConfig({ SHAWARMA_COMEBACK_VERSION_DAILY_USD: '-3' }).versionDailyCapUsd).toBe(VERSION_DAILY_CAP_USD);
});

// ---- the day-1 mail ------------------------------------------------------------------------------------------------

test('day 1: nothing before hour 24; then one mail with the track, the button, the change line, the free changes, why, and the unsubscribe link', async () => {
  const p = await person('new@example.com');
  expect((await run(23.9)).sent.day1).toBe(0);
  expect(sent).toHaveLength(0);
  expect(await ledger()).toEqual([]);
  expect((await run(24)).sent).toEqual({ day1: 1, day3: 0, day7: 0 });
  expect(sent).toHaveLength(1);
  const m = sent[0];
  expect(m.to).toBe('new@example.com');
  expect(m.from).toBe('Shawarma <shawarma@example.com>');
  expect(m.subject).toBe('Your track is waiting: Tavern night');
  expect(m.text).toContain('Tavern night');
  expect(m.text).toContain('Your track · made on Tuesday, December 1');
  expect(m.text).toMatch(/Play my track: http:\/\/localhost:5173\/open\?link=[A-Za-z0-9_-]{40,}/);
  expect(m.text).toContain('Change it with one sentence');
  // this week's free changes (billing/plans.ts FREE_TASTE: 5 a week), in the app's own counter words
  expect(m.text).toContain('You have 5 of 5 free changes left this week.');
  expect(m.text).toContain('You get this mail because you ticked “Email me about my track” when you signed up.');
  expect(m.text).toContain('The button works once, for 7 days.');
  expect(unsubIn(m)).toBe(unsubscribeToken(TEST_SECRET, p.id, 'day1'));
  // the present look: the system font, one dark pill, the grey signature; left to right
  expect(m.html).toContain('<html lang="en" dir="ltr">');
  expect(m.html).toContain('font-family:system-ui,-apple-system,sans-serif');
  expect(m.html).toMatch(/<a href="http:\/\/localhost:5173\/open\?link=[^"]+" style="[^"]*border-radius:999px;background:#1c1e21[^"]*">Play my track<\/a>/);
  expect(m.html).toContain('<p style="color:#6b7280">Shawarma</p>');
  // no tracking picture, no chat text, nobody else's data
  expect(m.html).not.toMatch(/<img/i);
  expect(m.html + m.text).not.toContain('my private words');
  expect(await ledger(p.id)).toMatchObject([{ kind: 'day1', status: 'sent', variant: 'plain' }]);
  // an email_log row like every email, so it is in the person's data export
  expect((await kit().db.query(`select kind, status from email_log where user_id = $1`, [p.id])).rows).toEqual([{ kind: 'comeback_day1', status: 'sent' }]);
});

test('every mail carries the one-click unsubscribe headers', async () => {
  const p = await person('headers@example.com');
  await run(24);
  const url = `${PUBLIC_URL}/auth/mail/unsubscribe?t=${unsubscribeToken(TEST_SECRET, p.id, 'day1')}`;
  expect(sent[0].headers).toEqual({ 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
  for (const kind of ['day1', 'day3', 'day7'] as const) {
    for (const variant of ['plain', 'version'] as const) {
      const m = renderComeback(kind, { title: 'T', madeAt: T0.toISOString(), url: 'https://x/open?link=abc', days: 7, unsubscribeUrl: 'https://x/u', free: null, variant }, 'ar');
      expect(m.headers).toEqual({ 'List-Unsubscribe': '<https://x/u>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
      expect(m.html).toContain('href="https://x/u"');
    }
  }
});

test('Arabic: the mail of an account that reads Arabic is Saudi Arabic, right to left, and its link opens the Arabic page', async () => {
  await person('ar@example.com', { lang: 'ar', track: 'ليل الصحراء' });
  await run(24);
  const m = sent[0];
  expect(m.subject).toBe('لحنك ينتظرك: ليل الصحراء');
  expect(m.html).toContain('<html lang="ar" dir="rtl">');
  expect(m.html).toContain('>شغّل لحني</a>');
  expect(m.text).toContain('عدّله بجملة وحدة');
  expect(m.text).toContain('باقي لك 5 من 5 تعديلات مجانية هالأسبوع.');
  expect(m.text).toContain('لأنك علّمت على «راسلوني عن لحني» يوم سجّلت');
  expect(m.text).toMatch(/http:\/\/localhost:5173\/ar\/open\?link=/);
});

test('the words: the tick is quoted as the sign-up sheet says it, and the Arabic follows the word list', () => {
  const app = (lang: string) => readFileSync(new URL(`../../../studio/app/src/i18n/${lang}/site.ts`, import.meta.url), 'utf8');
  expect(app('en')).toContain(`'site.keep.mailTitle': '${TICK_WORDS.en}'`);
  expect(app('ar')).toContain(`'site.keep.mailTitle': '${TICK_WORDS.ar}'`);
  const data = { title: 'Tavern night', madeAt: T0.toISOString(), url: 'https://x/open?link=abc', days: 7, unsubscribeUrl: 'https://x/u', free: { total: 5, left: 3 }, plays: 6 };
  const all = (lang: 'en' | 'ar') => [
    renderComeback('day1', data, lang), renderComeback('day3', data, lang), renderComeback('day3', { ...data, variant: 'version' }, lang),
    renderComeback('day7', data, lang), renderComeback('day7', { ...data, plays: 0, free: { total: 5, left: 0 } }, lang), renderComeback('day7', { ...data, plays: 1 }, lang),
  ].map((m) => `${m.subject}\n${m.text}`).join('\n');
  const en = all('en');
  expect(en).not.toMatch(/\bsongs?\b|royalty|open source|strudel/i);
  expect(en).toContain('6 plays for Tavern night');
  expect(en).toContain('The track you shared was played once.');
  expect(en).toContain('You have 3 of 5 free changes left this week.');
  expect(en).toContain("You've used your 5 free changes for this week.");
  // every line that gives the number of free changes says the week
  for (const text of [en, all('ar')]) for (const line of text.split('\n').filter((l) => /\d free change|\d+ تعديل(ات)? مجاني|تعديلاتك المجانية/.test(l))) expect(line).toMatch(/week|أسبوع/);
  expect(en).toContain('This is the last mail about this track.');
  const ar = all('ar').replaceAll('Tavern night', '').replace(/https:\S+/g, '');
  expect(ar).not.toMatch(/أغني|أغان/);
  expect(ar).not.toMatch(/[٠-٩]/);
  // the brand in an Arabic sentence is «شاورما»; "Shawarma" stays only as the signature
  expect(ar.replace(/^-- Shawarma$/gm, '')).not.toContain('Shawarma');
  expect(ar).toContain('انسمع 6 مرات');
  expect(ar).toContain('انسمع مرة وحدة');
});

test('the free changes in a mail are this week\'s: day 1 says 3 of 5 left this week; with none left, that this week\'s are used', async () => {
  const { db } = kit();
  const p = await person('three@example.com');
  // 2 used in the week of sign-up (T0 is Tuesday, December 1; the week began Monday, November 30)
  await db.query(`update users set free_taste_replies = 2, free_taste_week = '2026-11-30' where id = $1`, [p.id]);
  const none = await person('none@example.com');
  await db.query(`update users set free_taste_replies = 5, free_taste_week = '2026-11-30' where id = $1`, [none.id]);
  await run(24);
  const of = (email: string) => sent.find((m) => m.to === email)!.text;
  expect(of('three@example.com')).toContain('You have 3 of 5 free changes left this week.');
  expect(of('none@example.com')).toContain("You've used your 5 free changes for this week.");
  expect(of('none@example.com')).not.toMatch(/free changes? left/);
  expect(await freeForMail(db, p.id, at(24))).toEqual({ total: 5, left: 3, again: false });
});

test('day 7 says a new week brought the free changes back only when that is true for the person', async () => {
  const { db } = kit();
  // used 4 in the first week; day 7 (hour 168: Tuesday, December 8) is in the next week, with all 5 there again
  const back = await person('again@example.com');
  await db.query(`update users set free_taste_replies = 4, free_taste_week = '2026-11-30' where id = $1`, [back.id]);
  // never used one: has had 5 all along, so nothing "came back"
  const fresh = await person('fresh@example.com');
  // used 1 in the new week already (no work: the count alone): the plain count
  const some = await person('some@example.com');
  await run(24);
  await db.query('update comeback_mail set opened_at = $1', [at(25)]);
  sent = [];
  await db.query(`update users set free_taste_replies = 1, free_taste_week = '2026-12-07' where id = $1`, [some.id]);
  await run(168);
  const of = (email: string) => sent.find((m) => m.to === email)!;
  expect(of('again@example.com').subject).toBe('Your track is still here: Tavern night');
  expect(of('again@example.com').text).toContain('It is a new week: you have 5 free changes again.');
  expect(of('again@example.com').text).not.toContain('of 5 free changes left');
  expect(of('fresh@example.com').text).toContain('You have 5 of 5 free changes left this week.');
  expect(of('fresh@example.com').text).not.toContain('new week');
  expect(of('some@example.com').text).toContain('You have 4 of 5 free changes left this week.');
  expect(await freeForMail(db, back.id, at(168))).toEqual({ total: 5, left: 5, again: true });
  // inside the first week the same account has 1 left, and no mail of another day says "again"
  expect(await freeForMail(db, back.id, at(100))).toEqual({ total: 5, left: 1, again: false });
  const data = { title: 'T', madeAt: T0.toISOString(), url: 'https://x/open?link=abc', days: 7, unsubscribeUrl: 'https://x/u', free: { total: 5, left: 5, again: true } };
  expect(renderComeback('day1', data, 'en').text).toContain('You have 5 of 5 free changes left this week.');
  expect(renderComeback('day3', data, 'en').text).not.toContain('new week');
  expect(renderComeback('day7', data, 'ar').text).toContain('بدأ أسبوع جديد: رجعت لك 5 تعديلات مجانية هالأسبوع.');
});

test('a yes given under earlier words of the tick stays a yes; the mail quotes the tick as it reads today', async () => {
  const { db } = kit();
  const old = await person('old-words@example.com');
  await db.query(`update users set mail_consent_version = '2026-11-10' where id = $1`, [old.id]);
  const now = await person('new-words@example.com');
  await db.query('update users set mail_consent_version = $2 where id = $1', [now.id, MAIL_CONSENT_VERSION]);
  expect(MAIL_CONSENT_VERSION > '2026-11-10').toBe(true);
  await run(24);
  expect(sent.map((m) => m.to).sort()).toEqual(['new-words@example.com', 'old-words@example.com']);
  for (const m of sent) expect(m.text).toContain(`You get this mail because you ticked “${TICK_WORDS.en}” when you signed up.`);
  // the stored version is the record of which words the person saw: the machine never rewrites it
  expect((await db.query('select mail_consent_version as v from users where id = $1', [old.id])).rows[0].v).toBe('2026-11-10');
});

// ---- who gets nothing ----------------------------------------------------------------------------------------------

test('nobody else gets a mail: no tick, no track, came back and worked, the house, the do-not-contact list, a closed or suspended account', async () => {
  const { db } = kit();
  await person('notick@example.com', { consent: false });
  await person('notrack@example.com', { track: false });
  // a starter track nobody asked a change in is not "my track"
  await person('starter@example.com', { chat: false });
  const back = await person('back@example.com');
  await person('house@example.com');
  await person('check@shawarma.invalid');
  await person('dnc@example.com');
  await db.query(`insert into operator_mail_dnc (address, reason, source, added_at) values ('dnc@example.com', 'asked', 'opt-out', now())`);
  const gone = await person('gone@example.com');
  await db.query('update users set deleted_at = $2 where id = $1', [gone.id, at(2)]);
  const susp = await person('suspended@example.com');
  await db.query('update users set suspended_at = $2 where id = $1', [susp.id, at(2)]);
  // "came back and worked" is work at hour 24 or later; the mail is late here (the machine ran at hour 50)
  await work(back.id, at(25));
  const r = await run(50);
  expect(r.sent).toEqual({ day1: 0, day3: 0, day7: 0 });
  expect(sent).toHaveLength(0);
  expect(await ledger()).toEqual([]);
});

test('work on the first day does not stop the mails, it only waits for 24 quiet hours; a sign-in waits too', async () => {
  const early = await person('early@example.com');
  await work(early.id, at(20));
  const visitor = await person('visitor@example.com');
  await kit().db.query('update sessions set last_seen_at = $2 where user_id = $1', [visitor.id, at(30)]);
  await run(40);
  expect(sent).toHaveLength(0);
  await run(44);
  expect(sent.map((m) => m.to)).toEqual(['early@example.com']);
  await run(54);
  expect(sent.map((m) => m.to)).toEqual(['early@example.com', 'visitor@example.com']);
});

test('the present accounts: made before the ship date, never mailed, even with the switch turned on after it', async () => {
  // made before the ship date; the person turned the Settings switch on after it (mail_consent_at is later)
  const old = await person('old@example.com', { createdAt: new Date(SINCE.getTime() - 60_000) });
  await kit().db.query('update users set mail_consent = true, mail_consent_at = $2 where id = $1', [old.id, new Date(SINCE.getTime() + 2 * HOUR)]);
  const fresh = await person('fresh@example.com', { createdAt: SINCE });
  for (const hours of [24, 30, 80, 200]) await runComebackMail(deps(new Date(SINCE.getTime() + hours * HOUR)));
  expect(new Set(sent.map((m) => m.to))).toEqual(new Set(['fresh@example.com']));
  expect(await ledger(old.id)).toEqual([]);
  expect((await ledger(fresh.id)).length).toBeGreaterThan(0);
});

test('the switch off sends nothing and writes nothing; so does email being off', async () => {
  await person('off@example.com');
  expect((await run(30, { config: { ...CFG, on: false } })).sent.day1).toBe(0);
  expect((await run(30, { mailer: new Mailer({ db: kit().db, client: null, publicUrl: PUBLIC_URL }) })).sent.day1).toBe(0);
  expect(sent).toHaveLength(0);
  expect(await ledger()).toEqual([]);
  expect((await kit().db.query('select 1 from email_log')).rowCount).toBe(0);
  // on again: the mail is still there to send
  expect((await run(30)).sent.day1).toBe(1);
});

// ---- once only -----------------------------------------------------------------------------------------------------

test('two servers at the same moment, and every later run: one mail', async () => {
  const p = await person('once@example.com');
  const both = await Promise.all([run(24), run(24), run(24)]);
  expect(both.reduce((n, r) => n + r.sent.day1, 0)).toBe(1);
  await run(25);
  await run(60);
  expect(sent).toHaveLength(1);
  expect(await ledger(p.id)).toHaveLength(1);
});

test('a mail that failed is not sent again; the next kind still goes', async () => {
  const p = await person('fail@example.com');
  failNext = true;
  expect((await run(24)).failed).toBe(1);
  await run(30);
  expect(sent).toHaveLength(0);
  expect(await ledger(p.id)).toMatchObject([{ kind: 'day1', status: 'failed' }]);
  expect((await run(72)).sent.day3).toBe(1);
});

test('a burst of sign-ups: a run sends its share, a day sends no more than its cap, and the rest go the next day', async () => {
  const n = MAX_MAILS_PER_DAY + 5;
  await kit().db.query(
    `insert into users (email, created_at, mail_consent, mail_consent_at) select 'burst' || i || '@example.com', $1, true, $1 from generate_series(1, $2::int) i`, [T0, n]);
  await kit().db.query(`insert into projects (owner_id, slug, name, code, created_at, updated_at) select id, 'tavern', 'Tavern night', $2, $1, $1 from users where email like 'burst%'`, [T0, SONG]);
  await kit().db.query(`insert into chat_entries (project_id, role, body, created_at) select id, 'user', '{}'::jsonb, $1 from projects where slug = 'tavern'`, [T0]);
  expect((await run(24)).sent.day1).toBe(MAX_MAILS_PER_RUN);
  expect((await run(25)).sent.day1).toBe(MAX_MAILS_PER_DAY - MAX_MAILS_PER_RUN);
  expect((await run(26)).sent.day1).toBe(0);
  expect(sent).toHaveLength(MAX_MAILS_PER_DAY);
  // T0 is 10:00 UTC: hour 38 is the next UTC day
  expect((await run(38)).sent.day1).toBe(5);
  expect(new Set(sent.map((m) => m.to)).size).toBe(n);
});

// ---- the series ----------------------------------------------------------------------------------------------------

test('at most 2 mails to a person who never uses a link, and nothing after day 14', async () => {
  const p = await person('silent@example.com');
  for (const hours of [24, 72, 100, 168, 200, 335, 336, 400]) await run(hours);
  expect(sent.map((m) => m.subject)).toEqual(['Your track is waiting: Tavern night', 'Change Tavern night with one sentence']);
  expect((await ledger(p.id)).map((r) => r.kind)).toEqual(['day1', 'day3']);
});

/** A browser for the app: keeps its cookies. */
function browser(app: ReturnType<typeof createApp>) {
  let jar = '';
  const keep = (r: Response) => { const c = cookiesOf(r); if (c) jar = c; return r; };
  return {
    get: async (url: string) => keep(await app.request(url, { headers: { cookie: jar } })),
    post: async (url: string, json: unknown) => keep(await app.request(url, { method: 'POST', headers: { cookie: jar, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(json) })),
  };
}
/** The mail provider's signing value for its reports: the machine is off without one (the test apps have it unless a test takes it away). */
const EVENTS_KEY = 'whsec_' + Buffer.from('test-mail-events-key').toString('base64');
const appAt = (clock: { now: Date }, over: Parameters<typeof hostedTestDeps>[2] = {}, more: Parameters<typeof hostedTestDeps>[3] = {}) =>
  createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, mailer: mailer(), comebackMail: CFG, mailEventsSecret: EVENTS_KEY, now: () => clock.now, adminEmails: ['admin@example.com'], ...over }, more));

test('the button: the present link rules (whose account, one use, 7 days), it signs in and opens the track; the mail then counts as opened and day 7 goes', async () => {
  const clock = { now: at(24) };
  const app = appAt(clock);
  const p = await person('click@example.com');
  await app.comebackMail!.run();
  const token = linkIn(sent[0]);
  const b = browser(app);
  // looking uses nothing: the page shows whose account the link opens, masked
  const peek = await b.post('/auth/link/peek', { token });
  expect(await peek.json()).toEqual({ ok: true, email: 'c***@example.com', otherAccount: false });
  expect((await ledger(p.id))[0].opened_at).toBeNull();
  clock.now = at(26);
  const open = await b.post('/auth/link/open', { token });
  expect(open.status).toBe(200);
  expect(await open.json()).toEqual({ ok: true, returnTo: `/open?song=${p.slug}` });
  expect((await (await b.get('/api/me')).json()).user.email).toBe('click@example.com');
  expect((await ledger(p.id))[0].opened_at).toEqual(at(26));
  // once: a second use is refused
  const again = await browser(app).post('/auth/link/open', { token });
  expect(again.status).toBe(400);
  expect((await again.json()).code).toBe('used');
  // the link's sign-in is not work: the series goes on, and day 7 goes because a link was used
  clock.now = at(72);
  await app.comebackMail!.run();
  clock.now = at(168);
  await app.comebackMail!.run();
  expect((await ledger(p.id)).map((r) => [r.kind, r.status])).toEqual([['day1', 'sent'], ['day3', 'sent'], ['day7', 'sent']]);
  expect(sent[2].subject).toBe('Your track is still here: Tavern night');
  expect(sent[2].text).toContain('This is the last mail about this track. You get it because you ticked “Email me about my track” and opened an earlier mail.');
  // 3 mails in all, never more
  for (const hours of [200, 300, 335]) { clock.now = at(hours); await app.comebackMail!.run(); }
  expect(sent).toHaveLength(3);
});

test('a link expires after 7 days, as every sign-in link does', async () => {
  const clock = { now: at(24) };
  const app = appAt(clock);
  await person('late@example.com');
  await app.comebackMail!.run();
  clock.now = at(24 + 7 * 24 + 1);
  const r = await browser(app).post('/auth/link/open', { token: linkIn(sent[0]) });
  expect(r.status).toBe(400);
  expect((await r.json()).code).toBe('expired');
});

test('day 7 names the plays of the shared page when the track is shared', async () => {
  const p = await person('shared@example.com');
  const { db } = kit();
  await db.query(`insert into shares (id, project_id, owner_id, name, code, plays) select 'shr1', id, owner_id, name, code, 6 from projects where owner_id = $1`, [p.id]);
  await run(24);
  await db.query('update comeback_mail set opened_at = $2 where user_id = $1', [p.id, at(25)]);
  await run(168);
  expect(sent[1].subject).toBe('6 plays for Tavern night');
  expect(sent[1].text).toContain('Your track · 6 plays on its shared page');
  expect(sent[1].text).toContain('The track you shared was played 6 times.');
});

test('day 7 says a friend sent a version back only when one waits for this person in the app; with the machine off no mail says anything', async () => {
  const { db } = kit();
  const version = (id: string, share: string, visitor: string, o: { notified?: boolean; decision?: string | null; reports?: number; code?: string | null } = {}) => db.query(
    `insert into share_versions (id, share_id, visitor_id, request, code, base_code, base_updated_at, made_at, notified_at, decision, reports)
     select $1, s.id, $2, '', $3, s.code, s.updated_at, $4, $5, $6, $7 from shares s where s.id = $8`,
    [id, visitor, o.code === undefined ? 's("bd*2")' : o.code, at(100), o.notified === false ? null : at(100), o.decision ?? null, o.reports ?? 0, share]);
  const share = (id: string, owner: string) => db.query(`insert into shares (id, project_id, owner_id, name, code, plays) select $1, id, owner_id, name, code, 6 from projects where owner_id = $2`, [id, owner]);
  // one friend's version waits; two wait; none waits (answered, reported, never finished, or the maker was never told); no share at all
  const one = await person('one-back@example.com');
  const two = await person('two-back@example.com');
  const none = await person('none-back@example.com');
  const plain = await person('not-shared@example.com');
  await share('shra', one.id); await share('shrb', two.id); await share('shrc', none.id);
  await version('va1', 'shra', 'visitor-1');
  await version('vb1', 'shrb', 'visitor-1'); await version('vb2', 'shrb', 'visitor-2');
  await version('vc1', 'shrc', 'visitor-1', { decision: 'mine' });
  await version('vc2', 'shrc', 'visitor-2', { reports: 1 });
  await version('vc3', 'shrc', 'visitor-3', { code: null });
  await version('vc4', 'shrc', 'visitor-4', { notified: false });
  await run(24);
  // day 1 never says it
  for (const m of sent) expect(m.text).not.toMatch(/sent (a version|versions) back/);
  await db.query('update comeback_mail set opened_at = $1', [at(25)]);
  sent.length = 0;
  await run(168);
  const to = (email: string) => sent.find((m) => m.to === email)!;
  expect(to('one-back@example.com').text).toContain('The track you shared was played 6 times. A friend changed it and sent a version back.');
  expect(to('one-back@example.com').html).toContain('A friend changed it and sent a version back.');
  expect(to('two-back@example.com').text).toContain('The track you shared was played 6 times. 2 friends changed it and sent versions back.');
  expect(to('none-back@example.com').text).toContain('The track you shared was played 6 times.');
  expect(to('none-back@example.com').text).not.toMatch(/friend/);
  expect(to('not-shared@example.com').text).not.toMatch(/friend/);
  // no new kind of mail: the ledger holds only the three kinds, one each
  expect((await db.query(`select distinct kind from comeback_mail order by kind`)).rows.map((r) => r.kind)).toEqual(['day1', 'day7']);
  // the words in Arabic, and the plural forms
  const data = { title: 'Tavern night', madeAt: T0.toISOString(), url: 'https://x/open?link=abc', days: 7, unsubscribeUrl: 'https://x/u', free: null, plays: 6 };
  expect(renderComeback('day7', { ...data, sentBack: 1 }, 'ar').text).toContain('صديق عدّله ورجّع لك نسخة.');
  expect(renderComeback('day7', { ...data, sentBack: 3 }, 'ar').text).toContain('3 أصدقاء عدّلوه ورجّعوا لك نسخهم.');
  expect(renderComeback('day7', { ...data, plays: 0, sentBack: 1 }, 'en').text).toContain('Your track is saved and ready to play. A friend changed it and sent a version back.');
  expect(renderComeback('day7', { ...data, sentBack: 0 }, 'en').text).not.toMatch(/friend/);
  // the other kinds never carry the line, whatever they are handed
  expect(renderComeback('day1', { ...data, sentBack: 2 }, 'en').text).not.toMatch(/friend/);
  expect(renderComeback('day3', { ...data, sentBack: 2 }, 'en').text).not.toMatch(/friend/);
});

test('the machine off: a friend\'s version sends no mail of any kind (the hook marks the row, the app shows it)', async () => {
  const { db } = kit();
  const p = await person('off-back@example.com');
  await db.query(`insert into shares (id, project_id, owner_id, name, code, plays) select 'shro', id, owner_id, name, code, 2 from projects where owner_id = $1`, [p.id]);
  await db.query(`insert into share_versions (id, share_id, visitor_id, request, code, base_code, base_updated_at, made_at) select 'vo1', s.id, 'visitor-1', '', 's("bd*2")', s.code, s.updated_at, $1 from shares s where s.id = 'shro'`, [at(100)]);
  expect(await notifyOwnerOfVersion(db, 'vo1', at(100))).toMatchObject({ ownerId: p.id, shareId: 'shro', versionId: 'vo1' });
  expect(await versionsSentBack(db, (await db.query<{ id: string }>('select id from projects where owner_id = $1', [p.id])).rows[0].id)).toBe(1);
  const r = await runComebackMail({ ...deps(at(168)), config: { ...CFG, on: false } });
  expect(r.sent).toEqual({ day1: 0, day3: 0, day7: 0 });
  expect(sent).toHaveLength(0);
  expect((await db.query('select 1 from comeback_mail')).rowCount).toBe(0);
});

// ---- day 3: a new version, inside its bounds -------------------------------------------------------------------------

const change: ScriptedTurn[] = [
  { tools: [{ name: 'propose_edit', input: { find: 'setcpm(30)', replace: 'setcpm(24)', reason: 'slower' } }], usage: { input_tokens: 2500, output_tokens: 200 } },
  { text: 'Made it slower.' },
];
/** The real version maker on a scripted model; `calls` are the model requests it made. */
function maker(script: ScriptedTurn[] = change, over: Partial<Parameters<typeof versionMaker>[0]> = {}) {
  const clients: ReturnType<typeof fakeClient>[] = [];
  const make = versionMaker({
    db: kit().db, ledger: kit().ledger, reservations: new SpendReservations(), limits: { globalCapUsd: 50, trialCapUsd: 3, tasteCapUsd: 1 }, now: () => at(72),
    client: async () => { const c = fakeClient(script); clients.push(c); return c; },
    ...over,
  });
  return { make, calls: () => clients.flatMap((c) => c.calls) };
}
const chatOf = async (p: { id: string; slug: string | null }) => (await kit().store.readChat(p.id, p.slug!)) as { role: string; [k: string]: unknown }[];

test('day 3 with a new version: made on the visitors\' cheap model, offered in the track and never saved by itself, and it costs the person nothing', async () => {
  const p = await person('v@example.com');
  const m = maker();
  expect((await run(72, { makeVersion: m.make })).sent.day3).toBe(1);
  // the cheap visitor path: the visitors' model and bounds, the track's code and the one fixed change
  expect(m.calls()[0].model).toBe(TRY_MODEL.model);
  expect(m.calls()[0].max_tokens).toBe(TRY_MODEL.maxTokens);
  expect(JSON.stringify(m.calls()[0].messages)).toContain(VERSION_CHANGE.ask);
  expect(JSON.stringify(m.calls()[0].messages)).not.toContain('my private words');
  // the mail
  expect(sent[0].subject).toBe('A new version of Tavern night');
  expect(sent[0].text).toContain('Tavern night, slower');
  expect(sent[0].text).toContain('We made a new version of your track: slower, with softer drums. Your first version stays as it is.');
  expect(sent[0].text).toMatch(/Play the new version: http:\/\/localhost:5173\/open\?link=/);
  expect(sent[0].text).toContain('Like it? Keep it with one tap. Or change it with one sentence.');
  expect(sent[0].text).toContain('Keeping it does not use a free change. You have 5 of 5 free changes left this week.');
  // The track itself is untouched. The version waits in its chat as an offer: no `lands` mark, so the app NEVER
  // saves it by itself (a machine-made change is kept only by the person's own tap), and `offer` names it, so the
  // app shows its card with "Keep this version" on a phone and a laptop
  expect(await kit().store.readCode(p.id, p.slug!)).toBe(SONG);
  const chat = await chatOf(p);
  const proposal = chat.find((e) => e.role === 'proposal')!;
  expect(proposal).toMatchObject({ baseCode: SONG, code: SLOWER });
  expect(proposal.lands).toBeUndefined();
  expect(proposal.offer).toBe(proposal.id);
  const note = chat.find((e) => e.role === 'assistant')!;
  expect(note.text).toBe('A new version of your track, made for you: slower, with softer drums. Play it here. Keeping it does not use a free change.');
  expect(note.offer).toBe(proposal.id);
  expect((await kit().db.query('select 1 from versions v join projects p on p.id = v.project_id where p.owner_id = $1', [p.id])).rowCount).toBe(1);
  expect(proposal.partial).toBeUndefined();
  expect(chat.filter((e) => e.role === 'user')).toHaveLength(1);   // the machine never speaks as the person
  const row = (await ledger(p.id))[0];
  expect(row).toMatchObject({ kind: 'day3', status: 'sent', variant: 'version', proposal_id: proposal.id });
  expect(row.cost).toBeGreaterThan(0);
  // the cost is the house's, on the visitors' budget: no free change used, nothing on the person's own account
  const u = (await kit().db.query<{ n: number }>('select free_taste_replies as n from users where id = $1', [p.id])).rows[0];
  expect(u.n).toBe(0);
  const usage = (await kit().db.query<{ user_id: string | null; audience: string; visitor_id: string }>('select user_id, audience, visitor_id from usage_events')).rows;
  expect(usage.length).toBeGreaterThan(0);
  // booked under the machine's own kind: not the visitors' (their daily budget is theirs), nobody's account
  for (const e of usage) expect(e).toEqual({ user_id: null, audience: 'machine', visitor_id: 'comeback-mail' });
});

test('keeping the mailed version is a save, not a chat reply: the free changes stay 5 of 5', async () => {
  const clock = { now: at(72) };
  const m = maker();
  const app = appAt(clock);
  const p = await person('keep@example.com');
  await runComebackMail(deps(at(72), { makeVersion: m.make }));
  const b = browser(app);
  await b.post('/auth/link/open', { token: linkIn(sent[0]) });
  const proposal = (await chatOf(p)).find((e) => e.role === 'proposal')!;
  const kept = await b.post(`/api/projects/${p.slug}/accept`, { code: proposal.code, proposalId: proposal.id, message: 'slower' });
  expect(kept.status).toBe(200);
  expect(await kit().store.readCode(p.id, p.slug!)).toBe(SLOWER);
  expect((await (await b.get('/api/billing/status')).json()).freeReplies).toMatchObject({ total: 5, left: 5 });
});

test('the day-3 mail\'s button opens the track with the new version asked for as a preview; a plain mail\'s button asks for none', async () => {
  const clock = { now: at(72) };
  const m = maker();
  const app = appAt(clock);
  const p = await person('preview@example.com');
  const plain = await person('plain@example.com');
  await runComebackMail(deps(at(72), { makeVersion: async (who, signal) => (who.userId === p.id ? m.make(who, signal) : { code: null, costUsd: 0, why: 'test' }) }));
  const of = (email: string) => sent.find((x) => x.to === email)!;
  const proposal = (await chatOf(p)).find((e) => e.role === 'proposal')!;
  const open = await browser(app).post('/auth/link/open', { token: linkIn(of('preview@example.com')) });
  expect(await open.json()).toEqual({ ok: true, returnTo: `/open?song=${p.slug}&version=${proposal.id}` });
  const other = await browser(app).post('/auth/link/open', { token: linkIn(of('plain@example.com')) });
  expect(await other.json()).toEqual({ ok: true, returnTo: `/open?song=${plain.slug}` });
  // opening the link saved nothing and decided nothing
  expect(await kit().store.readCode(p.id, p.slug!)).toBe(SONG);
  expect((await chatOf(p)).filter((e) => e.role === 'decision')).toEqual([]);
});

test('the answer changed, or the send failed, after the version was made: the stored version is taken out of the track again', async () => {
  const { db } = kit();
  // the switch turned off while the version was made
  const off = await person('off-mid@example.com');
  const m = maker();
  await run(72, { makeVersion: async (who, signal) => { const v = await m.make(who, signal); await db.query('update users set mail_consent = false where id = $1', [who.userId]); return v; } });
  expect(sent).toHaveLength(0);
  expect((await chatOf(off)).filter((e) => e.role === 'proposal' || e.role === 'assistant')).toEqual([]);
  expect((await ledger(off.id))[0]).toMatchObject({ status: 'skipped', reason: 'consent_off', proposal_id: null });
  // the mail provider failed
  const fail = await person('fail-mid@example.com');
  failNext = true;
  await run(72, { makeVersion: maker().make });
  expect(sent).toHaveLength(0);
  expect((await chatOf(fail)).filter((e) => e.role === 'proposal' || e.role === 'assistant')).toEqual([]);
  expect((await ledger(fail.id))[0]).toMatchObject({ status: 'failed', proposal_id: null });
  // the person's own words in the chat are untouched
  expect((await chatOf(fail)).filter((e) => e.role === 'user')).toHaveLength(1);
});

test('the study\'s goal counts the person, never the machine: a day-3 mail with a version, its link opened, nothing else done, is not "worked"', async () => {
  const clock = { now: at(72) };
  const m = maker();
  const app = appAt(clock);
  const idle = await person('idle@example.com');
  const keeper = await person('keeper@example.com');
  await runComebackMail(deps(at(72), { makeVersion: m.make }));
  const of = (email: string) => sent.find((x) => x.to === email)!;
  clock.now = at(80);
  const a = browser(app);
  await a.post('/auth/link/open', { token: linkIn(of('idle@example.com')) });
  const b = browser(app);
  await b.post('/auth/link/open', { token: linkIn(of('keeper@example.com')) });
  // the other person keeps the version by their own tap (the app's Keep this version: the normal save path)
  const proposal = (await chatOf(keeper)).find((e) => e.role === 'proposal')!;
  expect((await b.post(`/api/projects/${keeper.slug}/accept`, { code: proposal.code, proposalId: proposal.id, message: 'slower' })).status).toBe(200);
  await kit().db.query(`update versions set created_at = $2 where project_id in (select id from projects where owner_id = $1) and source = 'ai'`, [keeper.id, at(80)]);
  clock.now = at(100);
  // the mail machine: one opened the link and did nothing, one worked
  const day3 = (await comebackStats(kit().db)).find((k) => k.kind === 'day3')!;
  expect(day3).toMatchObject({ sent: 2, withVersion: 2, opened: 2, workedAfter: 1 });
  // the Week 2 table: came back on day 1 to 7 only for the one who kept it the seeded owner@localhost is made at the
  // real time: house, or it joins this week once the real date passes the anchor
  const report = await week2Report(kit().db, at(100), new Set(['owner@localhost']), { anchor: new Date('2026-11-30T00:00:00Z'), loggingSince: T0 });
  const row = report.rows.find((r) => r.signups === 2)!;
  expect(row.cameBack.people).toBe(1);
  // and the machine goes on mailing the idle one (it never "came back and worked"), not the keeper
  await kit().db.query('update comeback_mail set opened_at = $1', [at(80)]);
  clock.now = at(200);
  await runComebackMail(deps(at(200)));
  expect(sent.filter((x) => x.subject.startsWith('Your track is still here')).map((x) => x.to)).toEqual(['idle@example.com']);
});

test('a run makes a few versions only; the next people wait for the next run and get their version then', async () => {
  for (let i = 0; i <= MAX_VERSIONS_PER_RUN; i++) await person(`many${i}@example.com`);
  const m = maker();
  expect((await run(72, { makeVersion: m.make })).sent.day3).toBe(MAX_VERSIONS_PER_RUN);
  expect((await run(73, { makeVersion: m.make })).sent.day3).toBe(1);
  expect(sent.map((x) => x.subject)).toEqual(Array(MAX_VERSIONS_PER_RUN + 1).fill('A new version of Tavern night'));
});

test('day 3 is the plain mail when the machine\'s daily cap is spent, and no model is called', async () => {
  const first = await person('cap1@example.com');
  await person('cap2@example.com');
  // today's versions already cost the whole cap
  await kit().db.query(`insert into comeback_mail (user_id, kind, status, version_cost_usd, created_at) values ($1, 'day7', 'skipped', $2, $3)`, [first.id, VERSION_DAILY_CAP_USD, at(71)]);
  const m = maker();
  await run(72, { makeVersion: m.make });
  expect(m.calls()).toHaveLength(0);
  expect(sent.map((x) => x.subject)).toEqual(['Change Tavern night with one sentence', 'Change Tavern night with one sentence']);
  expect((await ledger()).filter((r) => r.kind === 'day3').map((r) => r.variant)).toEqual(['plain', 'plain']);
  // a cap of 0 turns the versions off
  sent = [];
  await person('cap3@example.com');
  await run(72, { makeVersion: m.make, config: { ...CFG, versionDailyCapUsd: 0 } });
  expect(m.calls()).toHaveLength(0);
  expect(sent[0].subject).toBe('Change Tavern night with one sentence');
});

test('the machine\'s spend is its own: the visitors\' budget neither stops it nor pays for it; the backstop over everyone not paying stops it', async () => {
  const { db } = kit();
  await person('b1@example.com');
  // the visitors' budget is spent: the machine has its own daily cap, so the version is still made
  await setDailyBudget(db, 'visitor', 0, 'test');
  const m = maker();
  await run(72, { makeVersion: m.make });
  expect(m.calls().length).toBeGreaterThan(0);
  expect(sent[0].subject).toBe('A new version of Tavern night');
  const spent = await spentTodayUtc(db, new Date());   // the usage ledger stamps its rows with the real clock
  expect(spent.visitor).toBe(0);
  expect(spent.all).toBeGreaterThan(0);
  // the backstop over everyone not paying: no version, no model call
  await setDailyBudget(db, 'visitor', 1, 'test');
  await setDailyBudget(db, 'global', 0, 'test');
  await person('b2@example.com');
  const m2 = maker();
  await run(72, { makeVersion: m2.make });
  expect(m2.calls()).toHaveLength(0);
  expect(sent[1].subject).toBe('Change Tavern night with one sentence');
});

test('two servers at once: the day\'s mails stay inside the daily cap', async () => {
  const n = MAX_MAILS_PER_DAY + 10;
  await kit().db.query(
    `insert into users (email, created_at, mail_consent, mail_consent_at) select 'two' || i || '@example.com', $1, true, $1 from generate_series(1, $2::int) i`, [T0, n]);
  await kit().db.query(`insert into projects (owner_id, slug, name, code, created_at, updated_at) select id, 'tavern', 'Tavern night', $2, $1, $1 from users where email like 'two%'`, [T0, SONG]);
  await kit().db.query(`insert into chat_entries (project_id, role, body, created_at) select id, 'user', '{}'::jsonb, $1 from projects where slug = 'tavern'`, [T0]);
  const both = await Promise.all([run(24), run(24)]);
  expect(both[0].sent.day1 + both[1].sent.day1).toBe(MAX_MAILS_PER_DAY);
  expect(sent).toHaveLength(MAX_MAILS_PER_DAY);
  expect(new Set(sent.map((m) => m.to)).size).toBe(MAX_MAILS_PER_DAY);
  expect((await ledger()).length).toBe(MAX_MAILS_PER_DAY);
});

test('two servers at once: the day\'s versions stay inside the machine\'s cap (the room is taken in the database before a version is made)', async () => {
  await person('v1@example.com');
  await person('v2@example.com');
  await person('v3@example.com');
  // room for one version's hold, not two
  const cap = changeHoldUsd(SONG.length) * 1.5;
  const made: string[] = [];
  // a version is made while the other server runs: it ends once the other run has ended (or made a second version,
  // which the test then catches), never after a fixed 150 ms that a slow CI runner's second run could arrive after
  let ended = 0;
  const slow: MakeVersion = async (who) => {
    made.push(who.userId);
    await until(() => ended >= 1 || made.length >= 2);
    return { code: SLOWER, summary: ['slower'], proposalId: `p-${who.userId}`, costUsd: 0.01 };
  };
  const server = () => run(72, { makeVersion: slow, config: { ...CFG, versionDailyCapUsd: cap } }).finally(() => { ended++; });
  await Promise.all([server(), server()]);
  expect(made).toHaveLength(1);
  expect(sent).toHaveLength(3);
  expect(sent.filter((x) => x.subject === 'A new version of Tavern night')).toHaveLength(1);
  // what it really cost stands in the ledger afterwards (the hold is gone), so the next version has its room
  expect(await versionSpentToday(kit().db, at(72))).toBeCloseTo(0.01, 6);
});

test('the switch on with no way to hear of bounces and complaints (no RESEND_WEBHOOK_SECRET): the machine is off, and says so once', async () => {
  const alerts: string[] = [];
  const alert = async (m: string) => { alerts.push(m); };
  const clock = { now: at(24) };
  await person('nohook@example.com');
  const make = () => createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, mailer: mailer(), comebackMail: CFG, mailEventsSecret: null, now: () => clock.now, adminEmails: ['admin@example.com'] }, { alert }));
  const app = make();
  for (let i = 0; i < 3; i++) await app.comebackMail!.run();
  // a second server (a deploy), and its runs
  const second = make();
  await second.comebackMail!.run();
  expect(sent).toHaveLength(0);
  expect(await ledger()).toEqual([]);
  await expect.poll(() => alerts.length).toBe(1);
  expect(alerts[0]).toMatch(/RESEND_WEBHOOK_SECRET/);
  const admin = await signIn(app, { email: 'admin@example.com' });
  const report = await (await app.request('/api/admin/comeback-mail', { headers: { cookie: admin.cookie } })).json();
  expect(report).toMatchObject({ on: false, blocked: 'no_webhook_secret' });
  // with the value set the machine runs, and a later loss of it alerts again
  const ok = appAt(clock);
  expect((await ok.comebackMail!.run()).sent.day1).toBe(1);
  expect((await (await ok.request('/api/admin/comeback-mail', { headers: { cookie: (await signIn(ok, { email: 'admin@example.com' })).cookie } })).json()).blocked).toBeUndefined();
  make();
  await expect.poll(() => alerts.length).toBe(2);
});

test('day 3 is the plain mail when the new version does not play, the model fails or changes nothing; the track gets no change', async () => {
  const broken: ScriptedTurn[] = [
    { tools: [{ name: 'propose_edit', input: { find: 'setcpm(30)', replace: 'setcpm(', reason: 'slower' } }] },
    { text: 'Done.' }, { text: 'Done.' },
  ];
  const cases: [string, MakeVersion][] = [
    ['broken', maker(broken).make],
    ['failed', maker([{ fail: 'error' }]).make],
    ['same', maker([{ text: 'It is fine as it is.' }]).make],
    // the product's own check says no (or cannot run): never mailed as a version
    ['nocheck', maker(change, { plays: async () => false }).make],
    ['checkdown', maker(change, { plays: async () => { throw new Error('check service down'); } }).make],
  ];
  for (const [name, make] of cases) {
    sent = [];
    const p = await person(`${name}@example.com`);
    await run(72, { makeVersion: make });
    expect(sent.map((x) => x.subject), name).toEqual(['Change Tavern night with one sentence']);
    expect((await ledger(p.id))[0], name).toMatchObject({ kind: 'day3', status: 'sent', variant: 'plain', proposal_id: null });
    expect((await chatOf(p)).some((e) => e.role === 'proposal'), name).toBe(false);
  }
});

test('the switch turned off while the version is made: no mail', async () => {
  const p = await person('changed@example.com');
  const make: MakeVersion = async () => {
    await kit().db.query('update users set mail_consent = false where id = $1', [p.id]);
    return { code: null, costUsd: 0, why: 'test' };
  };
  await run(72, { makeVersion: make });
  expect(sent).toHaveLength(0);
  expect(await ledger(p.id)).toMatchObject([{ kind: 'day3', status: 'skipped', reason: 'consent_off' }]);
});

// ---- unsubscribe ---------------------------------------------------------------------------------------------------

/** The page's own button: the form it posts (as a browser sends it). */
const press = (app: ReturnType<typeof appAt>, url: string, more: Record<string, string> = {}) =>
  app.request(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...more }, body: 'via=page' });

test('opening the unsubscribe link changes nothing (a mail scanner opens every link): a plain page with one button, Unsubscribe', async () => {
  const clock = { now: at(24) };
  const app = appAt(clock);
  const p = await person('scan@example.com');
  const ar = await person('scan-ar@example.com', { lang: 'ar' });
  await app.comebackMail!.run();
  clock.now = at(30);
  const url = `/auth/mail/unsubscribe?t=${unsubIn(sent[0])}`;
  // a scanner: the link opened again and again, with and without a browser's headers, and its HEAD
  for (const init of [{}, { headers: { 'user-agent': 'Mozilla/5.0 (scanner)' } }, { method: 'HEAD' }, {}]) {
    const res = await app.request(url, init);
    expect(res.status).toBe(200);
  }
  expect(await consentOf(p.id)).toEqual({ mail_consent: true, mail_consent_at: T0 });
  expect((await ledger(p.id))[0]).toMatchObject({ unsubscribed_at: null, unsubscribed_via: null });
  // the page: the mails' name, ONE button that posts to the same link, nothing else to press
  const res = await app.request(url);
  const html = await res.text();
  expect(html).toContain('<html lang="en" dir="ltr">');
  expect(html).toContain('<h1 style="margin:0 0 12px;font-size:24px;line-height:1.3">Emails about your track</h1>');
  expect(html).toContain('“Email me about my track”');
  expect(html.match(/<button/g)).toHaveLength(1);
  expect(html).toMatch(/<button type="submit"[^>]*>Unsubscribe<\/button>/);
  expect(html).toContain(`<form method="post" action="${url}"`);
  expect(html).not.toMatch(/<a |<script|<img/);
  expect(html).not.toContain('No more emails');
  expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
  expect(res.headers.get('content-security-policy')).toContain("form-action 'self'");
  // the button's POST carries this site's Origin (no-referrer would make it "Origin: null")
  expect(res.headers.get('referrer-policy')).toBe('same-origin');
  expect(res.headers.get('x-robots-tag')).toBe('noindex');
  expect(res.headers.get('cache-control')).toBe('no-store');
  // Arabic, right to left, for the account that reads Arabic
  const arPage = await (await app.request(`/auth/mail/unsubscribe?t=${unsubIn(sent[1])}`)).text();
  expect(arPage).toContain('<html lang="ar" dir="rtl">');
  expect(arPage).toContain('إيميلات لحنك');
  expect(arPage).toMatch(/<button type="submit"[^>]*>وقّف الإيميلات<\/button>/);
  expect((await consentOf(ar.id)).mail_consent).toBe(true);
  clock.now = at(72);
  await app.comebackMail!.run();
  expect(sent).toHaveLength(4);
  expect((await comebackStats(kit().db)).find((k) => k.kind === 'day1')).toMatchObject({ sent: 2, unsubscribed: 0, paused: null });
});

test('the page\'s button works signed out: one tap turns the mails off with the time, and says so', async () => {
  const clock = { now: at(24) };
  const app = appAt(clock);
  const p = await person('stop@example.com');
  const ar = await person('stop-ar@example.com', { lang: 'ar' });
  await app.comebackMail!.run();
  clock.now = at(30);
  // no cookie; a browser's form sends this site's Origin (an old browser none, a privacy tool "null"): all the same
  expect((await press(app, `/auth/mail/unsubscribe?t=${unsubIn(sent[0])}`, { origin: 'null' })).status).toBe(200);
  expect((await press(app, `/auth/mail/unsubscribe?t=${unsubIn(sent[0])}`, ORIGIN)).status).toBe(200);
  await kit().db.query('update users set mail_consent = true, mail_consent_at = $2 where id = $1', [p.id, T0]);
  await kit().db.query('update comeback_mail set unsubscribed_at = null, unsubscribed_via = null where user_id = $1', [p.id]);
  const res = await press(app, `/auth/mail/unsubscribe?t=${unsubIn(sent[0])}`);
  expect(res.status).toBe(200);
  const html = await res.text();
  expect(html).toContain('<html lang="en" dir="ltr">');
  expect(html).toContain('No more emails about your track');
  expect(html).not.toContain('<button');
  expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
  expect(res.headers.get('x-robots-tag')).toBe('noindex');
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(await consentOf(p.id)).toEqual({ mail_consent: false, mail_consent_at: at(30) });
  expect((await ledger(p.id))[0]).toMatchObject({ unsubscribed_at: at(30), unsubscribed_via: 'link' });
  // the other person's switch is untouched; their page is Arabic, right to left
  expect((await consentOf(ar.id)).mail_consent).toBe(true);
  const arPage = await (await press(app, `/auth/mail/unsubscribe?t=${unsubIn(sent[1])}`)).text();
  expect(arPage).toContain('<html lang="ar" dir="rtl">');
  expect(arPage).toContain('ما راح توصلك إيميلات عن لحنك');
  // no more mails
  for (const hours of [72, 100, 168]) { clock.now = at(hours); await app.comebackMail!.run(); }
  expect(sent).toHaveLength(2);
});

test('a changed token turns nothing off', async () => {
  const app = appAt({ now: at(24) });
  const p = await person('tamper@example.com');
  const other = await person('other@example.com');
  const good = unsubscribeToken(TEST_SECRET, p.id, 'day1');
  const bad = [
    good.slice(0, -2) + (good.endsWith('aa') ? 'bb' : 'aa'),               // the signature
    good.replace(p.id, other.id),                                           // another account under this signature
    good.replace('.day1.', '.day3.'),                                       // another kind
    unsubscribeToken('another-secret-another-secret-0000', p.id, 'day1'),   // signed by someone else
    `${p.id}.day1`, `${p.id}.day1.`, 'x', '', `${good}.more`,
  ];
  for (const t of bad) {
    expect(readUnsubscribeToken(TEST_SECRET, t), t).toBeNull();
    const res = await app.request(`/auth/mail/unsubscribe?t=${encodeURIComponent(t)}`);
    expect(res.status, t).toBe(400);
    expect(await res.text()).toContain('This link does not work');
    expect((await app.request(`/auth/mail/unsubscribe?t=${encodeURIComponent(t)}`, { method: 'POST' })).status, t).toBe(400);
    const pressed = await press(app, `/auth/mail/unsubscribe?t=${encodeURIComponent(t)}`);
    expect(pressed.status, t).toBe(400);
    expect(await pressed.text()).toContain('This link does not work');
  }
  expect((await app.request('/auth/mail/unsubscribe')).status).toBe(400);
  expect((await consentOf(p.id)).mail_consent).toBe(true);
  expect((await consentOf(other.id)).mail_consent).toBe(true);
  expect(readUnsubscribeToken(TEST_SECRET, good)).toEqual({ userId: p.id, kind: 'day1' });
});

test('already off: the page says the same, the time of the answer does not move, and the link can never turn mails on', async () => {
  const clock = { now: at(40) };
  const app = appAt(clock);
  const p = await person('already@example.com');
  await kit().db.query('update users set mail_consent = false, mail_consent_at = $2 where id = $1', [p.id, at(5)]);
  const t = unsubscribeToken(TEST_SECRET, p.id, 'day1');
  for (let i = 0; i < 2; i++) {
    const res = await press(app, `/auth/mail/unsubscribe?t=${t}`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('No more emails about your track');
  }
  expect(await consentOf(p.id)).toEqual({ mail_consent: false, mail_consent_at: at(5) });
  // the link's own page is the same for an account whose mails are off, and for one that is gone: nothing to tell
  const off = await (await app.request(`/auth/mail/unsubscribe?t=${t}`)).text();
  await kit().db.query('delete from users where id = $1', [p.id]);
  const gone = await app.request(`/auth/mail/unsubscribe?t=${t}`);
  expect(gone.status).toBe(200);
  expect(await gone.text()).toBe(off);
  expect((await press(app, `/auth/mail/unsubscribe?t=${t}`)).status).toBe(200);
});

test('a mail app\'s own Unsubscribe button: a POST with a form body and no Origin', async () => {
  const clock = { now: at(24) };
  const app = appAt(clock);
  const p = await person('oneclick@example.com');
  await app.comebackMail!.run();
  const url = /<([^>]+)>/.exec(sent[0].headers!['List-Unsubscribe'])![1].replace(PUBLIC_URL, '');
  const res = await app.request(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
  expect(res.status).toBe(200);
  expect((await consentOf(p.id)).mail_consent).toBe(false);
  expect((await ledger(p.id))[0]).toMatchObject({ unsubscribed_via: 'one_click' });
  // the Settings switch shows it, and can turn the mails on again
  const { cookie } = await signIn(app, { email: 'oneclick@example.com' });
  expect(await (await app.request('/api/account/mail', { headers: { cookie } })).json()).toEqual({ trackMail: false });
});


const EVENTS_SECRET = 'whsec_' + Buffer.from('test-mail-events-secret').toString('base64');
const svix = (body: string, now: Date, secret = EVENTS_SECRET) => {
  const h = signWebhook(secret, body, { timestampSec: now.getTime() / 1000 });
  return { 'svix-id': h['webhook-id'], 'svix-timestamp': h['webhook-timestamp'], 'svix-signature': h['webhook-signature'], 'content-type': 'application/json' };
};

test('a bounce or a spam complaint, signed by the mail provider, stops the mails; an unsigned one does nothing', async () => {
  const clock = { now: at(24) };
  const app = appAt(clock, { mailEventsSecret: EVENTS_SECRET });
  const b = await person('bounce@example.com');
  const c = await person('complain@example.com');
  await app.comebackMail!.run();
  const ids = (await kit().db.query<{ user_id: string; provider_id: string }>('select user_id, provider_id from comeback_mail')).rows;
  const idOf = (u: string) => ids.find((r) => r.user_id === u)!.provider_id;
  const post = (body: string, headers: Record<string, string>) => app.request('/api/mail/events', { method: 'POST', headers, body });
  const bounced = JSON.stringify({ type: 'email.bounced', data: { email_id: idOf(b.id) } });
  // not signed, signed with another secret, or an old signed request played again: refused
  expect((await post(bounced, { 'content-type': 'application/json' })).status).toBe(401);
  expect((await post(bounced, svix(bounced, clock.now, 'whsec_' + Buffer.from('someone-else').toString('base64')))).status).toBe(401);
  expect((await post(bounced, svix(bounced, new Date(clock.now.getTime() - 3600e3)))).status).toBe(401);
  expect((await kit().db.query('select 1 from comeback_mail where bounced_at is not null')).rowCount).toBe(0);
  expect((await post(bounced, svix(bounced, clock.now))).status).toBe(200);
  const complained = JSON.stringify({ type: 'email.complained', data: { email_id: idOf(c.id) } });
  expect((await post(complained, svix(complained, clock.now))).status).toBe(200);
  // a complaint also turns the switch off
  expect((await consentOf(c.id)).mail_consent).toBe(false);
  expect((await consentOf(b.id)).mail_consent).toBe(true);
  clock.now = at(80);
  await app.comebackMail!.run();
  expect(sent).toHaveLength(2);
  // without the secret the route is not there
  expect((await appAt(clock, { mailEventsSecret: null }).request('/api/mail/events', { method: 'POST', headers: svix(bounced, clock.now), body: bounced })).status).toBe(404);
  expect(await recordMailEvent(kit().db, 'no-such-mail', 'bounced', clock.now)).toBe(false);
});

test('the kill rule pauses the kind a complaint came for; the other kinds go on, and the count can be started again', async () => {
  const first = await person('k1@example.com');
  await run(24);
  await recordMailEvent(kit().db, 'em_1', 'complained', at(25));
  expect((await comebackStats(kit().db)).find((s) => s.kind === 'day1')).toMatchObject({ sent: 1, complained: 1, paused: 'complaints' });
  const alerts: string[] = [];
  const alert = async (m: string) => { alerts.push(m); };
  await person('k2@example.com');
  await run(30, { alert });
  expect(sent).toHaveLength(1);
  expect(alerts).toHaveLength(1);
  expect(alerts[0]).toContain('day1');
  // once per pause: the hourly runs after it, and a second server's, say nothing more
  for (const h of [31, 32, 33]) await run(h, { alert });
  await Promise.all([run(34, { alert }), run(34, { alert })]);
  expect(alerts).toHaveLength(1);
  // day 3 is not paused
  expect((await run(72, { alert })).sent.day3).toBe(1);
  expect(sent.at(-1)!.to).toBe('k2@example.com');
  // the operator looked and starts the count again: day 1 goes
  await person('k3@example.com', { createdAt: at(60) });
  expect((await runComebackMail(deps(at(90), { alert, config: { ...CFG, resumeAfter: at(26) } }))).sent.day1).toBe(1);
  expect(alerts).toHaveLength(1);
  expect(first.id).toBeTruthy();
  // a new pause after that is told again, once
  await recordMailEvent(kit().db, sent.at(-1)!.to === 'k3@example.com' ? `em_${sent.length}` : 'em_x', 'complained', at(91));
  for (const h of [92, 93]) await runComebackMail(deps(at(h), { alert, config: { ...CFG, resumeAfter: at(26) } }));
  expect(alerts).toHaveLength(2);
});

test('the admin\'s Mail block: per kind sent, opened (the link used) and unsubscribed, and the switch; not for a member', async () => {
  const clock = { now: at(24) };
  const app = appAt(clock);
  const a = await person('s1@example.com');
  await person('s2@example.com');
  await app.comebackMail!.run();
  await browser(app).post('/auth/link/open', { token: linkIn(sent[0]) });
  await app.request(`/auth/mail/unsubscribe?t=${unsubIn(sent[1])}`);   // opening the link counts nothing
  await press(app, `/auth/mail/unsubscribe?t=${unsubIn(sent[1])}`);
  await work(a.id, at(30));
  const admin = await signIn(app, { email: 'admin@example.com' });
  const r = await app.request('/api/admin/comeback-mail', { headers: { cookie: admin.cookie } });
  expect(r.status).toBe(200);
  const body = await r.json();
  expect(body).toMatchObject({ on: true, mailOn: true, since: SINCE.toISOString(), versionDailyCapUsd: VERSION_DAILY_CAP_USD });
  expect(body.kinds).toEqual([
    { kind: 'day1', sent: 2, withVersion: 0, opened: 1, unsubscribed: 1, bounced: 0, complained: 0, failed: 0, workedAfter: 1, paused: null },
    { kind: 'day3', sent: 0, withVersion: 0, opened: 0, unsubscribed: 0, bounced: 0, complained: 0, failed: 0, workedAfter: 0, paused: null },
    { kind: 'day7', sent: 0, withVersion: 0, opened: 0, unsubscribed: 0, bounced: 0, complained: 0, failed: 0, workedAfter: 0, paused: null },
  ]);
  // no address and no name in it
  expect(JSON.stringify(body)).not.toContain('example.com');
  const member = await signIn(app, { email: 's2@example.com' });
  expect((await app.request('/api/admin/comeback-mail', { headers: { cookie: member.cookie } })).status).toBe(403);
  expect((await app.request('/api/admin/comeback-mail')).status).toBe(401);
  // off by default: an app made without the switch reports it off and sends nothing
  const off = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, mailer: mailer(), adminEmails: ['admin@example.com'], now: () => at(100) }));
  expect((await (await off.request('/api/admin/comeback-mail', { headers: { cookie: (await signIn(off, { email: 'admin@example.com' })).cookie } })).json()).on).toBe(false);
  const before = sent.length;
  await off.comebackMail!.run();
  expect(sent).toHaveLength(before);
});

test('the admin\'s Week 2 tab: the Mail block and the weekly limit card\'s counts load side by side, for the same people', async () => {
  const clock = { now: at(24) };
  const app = appAt(clock);
  const p = await person('both@example.com');
  // the person used the week's 5 free changes on the first day: the server records the limit
  for (let i = 0; i < 5; i++) await countTasteReply(kit().db, p.id, at(1));
  // the app shows the weekly limit card and the person opens the upgrade box (what the page itself reports)
  const b = browser(app);
  await app.comebackMail!.run();
  await b.post('/auth/link/open', { token: linkIn(sent[0]) });
  for (const kind of ['limit_shown', 'upgrade_tapped']) expect((await b.post('/api/me/moments', { kind })).status).toBeLessThan(300);
  expect(sent[0].text).toContain("You've used your 5 free changes for this week.");
  const admin = await signIn(app, { email: 'admin@example.com' });
  const [week2, mail] = await Promise.all([
    app.request('/api/admin/week2', { headers: { cookie: admin.cookie } }),
    app.request('/api/admin/comeback-mail', { headers: { cookie: admin.cookie } }),
  ]);
  expect(week2.status).toBe(200);
  expect(mail.status).toBe(200);
  expect((await week2.json()).limitCard).toEqual({ shown: 1, upgradeTapped: 1 });
  expect((await mail.json()).kinds[0]).toMatchObject({ kind: 'day1', sent: 1, opened: 1, unsubscribed: 0 });
});

test('the data export carries the person\'s come-back mail records: which mail, sent, link used, unsubscribed, bounce and complaint flags; nobody else\'s', async () => {
  const clock = { now: at(24) };
  const app = appAt(clock, { mailEventsSecret: EVENTS_KEY });
  const p = await person('export@example.com');
  const other = await person('export-other@example.com');
  await app.comebackMail!.run();
  const mine = sent.find((x) => x.to === 'export@example.com')!;
  clock.now = at(26);
  const b = browser(app);
  await b.post('/auth/link/open', { token: linkIn(mine) });
  clock.now = at(30);
  await press(app, `/auth/mail/unsubscribe?t=${unsubIn(mine)}`);
  await recordMailEvent(kit().db, (await kit().db.query<{ provider_id: string }>('select provider_id from comeback_mail where user_id = $1', [p.id])).rows[0].provider_id, 'bounced', at(31));
  const data = await accountData(kit().db, p.id);
  expect(data.comebackMails).toEqual([{
    kind: 'day1', variant: 'plain', status: 'sent', created_at: at(24), sent_at: at(24), link_used_at: at(26),
    unsubscribed_at: at(30), unsubscribed_via: 'link', bounced: true, spam_complaint: false,
  }]);
  // through the app's own Export my data, and never another account's rows or any provider id
  const res = await b.get('/api/account/export');
  expect(res.status).toBe(200);
  const body = JSON.stringify(await res.json());
  expect(body).toContain('"comebackMails"');
  expect(body).not.toContain('em_');
  expect((await accountData(kit().db, other.id)).comebackMails).toHaveLength(1);
  expect((await accountData(kit().db, other.id)).comebackMails[0]).toMatchObject({ link_used_at: null, unsubscribed_at: null, bounced: false });
});
