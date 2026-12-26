import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { MAIL_CONSENT_VERSION, WEEKLY_MAIL_CONSENT_VERSION } from '@shawarma/shared';
import type { DevOidc } from '../auth/devOidc';
import { cookiesOf, hostedTestDeps, ORIGIN, PUBLIC_URL, signIn, startTestOidc, TEST_SECRET } from '../auth/testing';
import { createApp } from '../http/routes';
import { useKit } from '../testkit';
import { comebackStats, decide, readUnsubscribeToken, runComebackMail, unsubscribeToken, VERSION_DAILY_CAP_USD, type ComebackConfig, type Facts, type MailRow } from './comeback';
import { TICK_WORDS } from './comebackTemplates';
import { Mailer, type MailClient } from './mailer';
import {
  decideWeekly, isMailDay, runWeeklyMail, weeklyConfig, weeklyKind, weeklyStats, WEEKLY_FIRST_DAYS, WEEKLY_FROM_HOUR_UTC, WEEKLY_MAX_PER_DAY, WEEKLY_UNANSWERED_MAX,
  type WeeklyDeps, type WeeklyFacts,
} from './weekly';
import { renderWeekly, type WeeklyData } from './weeklyTemplates';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });

type Sent = Parameters<MailClient['emails']['send']>[0];
let sent: Sent[];
const client: MailClient = { emails: { async send(p) { sent.push(p); return { data: { id: `em_${sent.length}` }, error: null }; } } };
beforeEach(async () => { sent = []; await kit().db.query('delete from operator_mail_dnc; delete from week_ideas'); });

const HOUR = 3600e3;
const DAY = 24 * HOUR;
/** Sign-up time of the test people: a Tuesday. The Mondays after it: December 7 (day 6), 14 (day 13), 21 (day 20). */
const T0 = new Date('2026-12-01T10:00:00Z');
const SINCE = new Date('2026-11-20T00:00:00Z');
const at = (hours: number) => new Date(T0.getTime() + hours * HOUR);
const MON1 = new Date('2026-12-07T09:00:00Z');
const MON2 = new Date('2026-12-14T09:00:00Z');
const MON3 = new Date('2026-12-21T09:00:00Z');
const CFG: ComebackConfig = { on: true, since: SINCE, versionDailyCapUsd: VERSION_DAILY_CAP_USD, resumeAfter: null };
const SONG = 'setcpm(30)\ns("bd*4, [~ hh]*4").note("c3 eb3 g3")';

const mailer = () => new Mailer({ db: kit().db, client, publicUrl: PUBLIC_URL });
const deps = (now: Date, over: Partial<WeeklyDeps> = {}): WeeklyDeps => ({
  db: kit().db, mailer: mailer(), store: kit().store, publicUrl: PUBLIC_URL, sessionSecret: TEST_SECRET, config: CFG, weekly: { on: true },
  now: () => now, house: () => new Set(['house@example.com']), ...over,
});
const run = (now: Date, over: Partial<WeeklyDeps> = {}) => runWeeklyMail(deps(now, over));

interface PersonOptions { consent?: boolean; lang?: 'en' | 'ar'; createdAt?: Date; track?: false | string; back?: boolean; /** The version of the tick's words the person said yes to (default: today's). */ words?: string | null }
/**
 * An account made at T0 that ticked yes, with one track it asked a change in, and that came back and worked two
 * days later (`back: false`: never came back).
 */
async function person(email: string, o: PersonOptions = {}) {
  const { db, store } = kit();
  const made = o.createdAt ?? T0;
  const u = (await db.query<{ id: string }>(
    `insert into users (email, created_at, mail_consent, mail_consent_at, lang, mail_consent_version) values ($1, $2, $3, $2, $4, $5) returning id`,
    [email, made, o.consent ?? true, o.lang ?? null, o.words === undefined ? MAIL_CONSENT_VERSION : o.words])).rows[0];
  await db.query(`insert into sessions (id_hash, user_id, created_at, last_seen_at, expires_at) values ($1, $2, $3, $3, $3::timestamptz + interval '30 days')`,
    [Buffer.from(`session-${email}`), u.id, made]);
  let slug: string | null = null;
  if (o.track !== false) {
    const p = await store.create(u.id, o.track ?? 'Desert night drive', SONG);
    slug = p.id;
    await db.query('update projects set created_at = $2, updated_at = $2 where owner_id = $1', [u.id, made]);
    await db.query('update versions set created_at = $2 where project_id in (select id from projects where owner_id = $1)', [u.id, made]);
    await work(u.id, made);
    if (o.back !== false) await work(u.id, new Date(made.getTime() + 48 * HOUR));
  }
  return { id: u.id, email, slug };
}
async function work(userId: string, when: Date) {
  await kit().db.query(
    `insert into chat_entries (project_id, role, body, created_at) select id, 'user', '{"text":"my private words"}'::jsonb, $2 from projects where owner_id = $1 limit 1`, [userId, when]);
}
/** A come-back mail in the ledger, as the machine leaves it. */
async function comeback(userId: string, kind: 'day1' | 'day3' | 'day7', sentAt: Date, openedAt: Date | null = null) {
  await kit().db.query(`insert into comeback_mail (user_id, kind, status, created_at, sent_at, opened_at) values ($1, $2, 'sent', $3, $3, $4)`, [userId, kind, sentAt, openedAt]);
}
const ledger = async (userId?: string) => (await kit().db.query<{ kind: string; status: string; reason: string | null; link_id: string | null; link2_id: string | null; opened_at: Date | null; unsubscribed_at: Date | null; news: string | null }>(
  `select kind, status, reason, link_id, link2_id, opened_at, unsubscribed_at, news from comeback_mail where $1::uuid is null or user_id = $1 order by id`, [userId ?? null])).rows;
const linksIn = (m: Sent) => [...m.text.matchAll(/\/open\?link=([A-Za-z0-9_-]+)(&week=(\d{4}-\d{2}-\d{2}))?/g)].map((x) => ({ secret: x[1], week: x[3] ?? null }));
const unsubIn = (m: Sent) => /\/auth\/mail\/unsubscribe\?t=(\S+)/.exec(m.text)?.[1] ?? '';

// ---- the rules, as a table ---------------------------------------------------------------------------------------

const facts = (over: Partial<WeeklyFacts> = {}): WeeklyFacts => ({
  createdAt: T0, consent: true, consentVersion: WEEKLY_MAIL_CONSENT_VERSION, excluded: false, hasTrack: true, cameBack: true, lastWorkAt: at(48), lastSeenAt: at(48), mails: [], ...over,
});
const row = (kind: string, over: Partial<MailRow> = {}): MailRow => ({ kind, status: 'sent', sentAt: null, openedAt: null, bouncedAt: null, complainedAt: null, ...over });

test('the two switches: only the word "on" turns the weekly mail on, and it is off by default', () => {
  expect(weeklyConfig({})).toEqual({ on: false });
  for (const v of ['1', 'true', 'yes', 'off', '']) expect(weeklyConfig({ SHAWARMA_WEEKLY_MAIL: v }).on).toBe(false);
  expect(weeklyConfig({ SHAWARMA_WEEKLY_MAIL: ' On ' }).on).toBe(true);
  // the come-back switch does not turn it on
  expect(weeklyConfig({ SHAWARMA_COMEBACK_MAIL: 'on' }).on).toBe(false);
});

test('the day: Mondays only, in UTC, from the morning hour on (the free changes came back at 00:00)', () => {
  expect(WEEKLY_FROM_HOUR_UTC).toBe(5);
  expect(isMailDay(new Date('2026-12-13T23:59:59.999Z'))).toBe(false);          // Sunday's last moment
  expect(isMailDay(new Date('2026-12-14T00:00:00Z'))).toBe(false);              // Monday, before the hour
  expect(isMailDay(new Date('2026-12-14T04:59:59Z'))).toBe(false);
  expect(isMailDay(new Date('2026-12-14T05:00:00Z'))).toBe(true);
  expect(isMailDay(new Date('2026-12-14T23:59:59.999Z'))).toBe(true);          // Monday's last moment
  expect(isMailDay(new Date('2026-12-15T00:00:00Z'))).toBe(false);              // Tuesday
  // a Monday evening in Los Angeles is Tuesday in UTC: no mail; a Sunday evening there is Monday in UTC: mail
  expect(isMailDay(new Date('2026-12-15T03:00:00Z'))).toBe(false);
  expect(isMailDay(new Date('2026-12-14T06:00:00Z'))).toBe(true);
  expect(decideWeekly(facts(), CFG, new Date('2026-12-13T23:59:59Z'))).toEqual({ skip: 'not_monday' });
  expect(decideWeekly(facts(), CFG, new Date('2026-12-14T04:00:00Z'))).toEqual({ skip: 'too_early' });
  expect(decideWeekly(facts(), CFG, new Date('2026-12-14T05:00:00Z'))).toEqual({ send: '2026-12-14' });
  expect(decideWeekly(facts(), CFG, new Date('2026-12-15T00:00:00Z'))).toEqual({ skip: 'not_monday' });
});

test('each rule that holds the weekly mail back', () => {
  const d = (f: Partial<WeeklyFacts>, now = MON2, paused = false) => decideWeekly(facts(f), CFG, now, paused);
  expect(d({})).toEqual({ send: '2026-12-14' });
  // the come-back machine's own rules
  expect(d({ consent: false })).toEqual({ skip: 'consent_off' });
  // only a yes given under the words that say "one idea a week" (or later ones)
  expect(d({ consentVersion: '2026-11-11' })).toEqual({ skip: 'old_words' });
  expect(d({ consentVersion: '2026-11-10' })).toEqual({ skip: 'old_words' });
  expect(d({ consentVersion: null })).toEqual({ skip: 'old_words' });
  expect(d({ consentVersion: '2027-01-01' })).toEqual({ send: '2026-12-14' });
  expect(d({ createdAt: new Date(SINCE.getTime() - 1) })).toEqual({ skip: 'before_ship' });
  expect(d({ excluded: true })).toEqual({ skip: 'excluded' });
  expect(d({ mails: [row('day1', { bouncedAt: at(30) })] })).toEqual({ skip: 'bounced' });
  expect(d({ mails: [row('day1', { complainedAt: at(30) })] })).toEqual({ skip: 'complained' });
  expect(d({ hasTrack: false })).toEqual({ skip: 'no_track' });
  // the first 7 days belong to the come-back series
  expect(WEEKLY_FIRST_DAYS).toBe(7);
  expect(d({}, MON1)).toEqual({ skip: 'first_week' });
  expect(d({ createdAt: new Date(MON2.getTime() - 7 * DAY + 1) })).toEqual({ skip: 'first_week' });
  expect(d({ createdAt: new Date(MON2.getTime() - 7 * DAY) })).toEqual({ send: '2026-12-14' });
  // never to a person who never engaged: no link of a mail used, and never came back
  expect(d({ cameBack: false })).toEqual({ skip: 'never_engaged' });
  expect(d({ cameBack: false, mails: [row('day1', { sentAt: at(25) }), row('day3', { sentAt: at(73) })] })).toEqual({ skip: 'never_engaged' });
  expect(d({ cameBack: false, mails: [row('day1', { sentAt: at(25), openedAt: at(26) })] })).toEqual({ send: '2026-12-14' });
  expect(d({ cameBack: true, mails: [row('day1', { sentAt: at(25) })] })).toEqual({ send: '2026-12-14' });
  // one a week: a row for this week, whatever became of it
  expect(d({ mails: [row(weeklyKind('2026-12-14'), { status: 'failed' })] })).toEqual({ skip: 'already' });
  expect(d({ mails: [row(weeklyKind('2026-12-14'), { status: 'claimed' })] })).toEqual({ skip: 'already' });
  expect(d({ mails: [row(weeklyKind('2026-12-07'), { sentAt: MON1, openedAt: MON1 })] })).toEqual({ send: '2026-12-14' });
  // never two mails in one day: 24 hours after any mail
  expect(d({ mails: [row('day7', { sentAt: new Date(MON2.getTime() - 23 * HOUR), openedAt: at(30) })] })).toEqual({ skip: 'gap' });
  expect(d({ mails: [row('day7', { sentAt: new Date(MON2.getTime() - 24 * HOUR), openedAt: at(30) })] })).toEqual({ send: '2026-12-14' });
  // a person at work now needs no mail
  expect(d({ lastSeenAt: new Date(MON2.getTime() - 2 * HOUR) })).toEqual({ skip: 'not_quiet' });
  expect(d({}, MON2, true)).toEqual({ skip: 'paused' });
  // a person who let 4 weekly mails in a row go by (no link used, no work since) gets no more
  expect(WEEKLY_UNANSWERED_MAX).toBe(4);
  const weeks = (n: number, over: Partial<MailRow> = {}) => Array.from({ length: n }, (_, i) => row(weeklyKind(`w${i}`), { sentAt: new Date(MON2.getTime() - (i + 1) * 7 * DAY), ...over }));
  const longAgo = new Date(MON2.getTime() - 40 * DAY);   // the last work, before any of the weekly mails
  expect(d({ lastWorkAt: longAgo, mails: weeks(3) })).toEqual({ send: '2026-12-14' });
  expect(d({ lastWorkAt: longAgo, mails: weeks(4) })).toEqual({ skip: 'gone_quiet' });
  expect(d({ lastWorkAt: longAgo, mails: weeks(6) })).toEqual({ skip: 'gone_quiet' });
  // work after the newest of them, or its link used: an answer, so the mails go on
  expect(d({ lastWorkAt: new Date(MON2.getTime() - 3 * DAY), mails: weeks(4) })).toEqual({ send: '2026-12-14' });
  expect(d({ lastWorkAt: longAgo, mails: [...weeks(4).slice(0, 1).map((m) => ({ ...m, openedAt: MON1 })), ...weeks(4).slice(1)] })).toEqual({ send: '2026-12-14' });
});

test('the come-back series steps aside: no come-back mail in the 7 days after a weekly mail', () => {
  const f: Facts = { createdAt: T0, consent: true, excluded: false, hasTrack: true, cameBack: false, lastSeenAt: T0,
    mails: [row('day1', { sentAt: at(25), openedAt: at(26) }), row(weeklyKind('2026-12-14'), { sentAt: MON2 })] };
  // day 7's hours (168 to 336) hold December 8 to 15: due on Monday the 14th, but the weekly mail went
  expect(decide(f, CFG, new Date(MON2.getTime() + HOUR))).toEqual({ skip: 'gap', wait: true });
  expect(decide(f, CFG, new Date(MON2.getTime() + 24.5 * HOUR))).toEqual({ skip: 'weekly', wait: true });
  // with no weekly mail, day 7 goes
  expect(decide({ ...f, mails: f.mails.slice(0, 1) }, CFG, new Date(MON2.getTime() + 24.5 * HOUR))).toEqual({ send: 'day7' });
});

// ---- the run -------------------------------------------------------------------------------------------------------

test('nothing is sent and nothing is written with either switch off, or with email off', async () => {
  await person('a@example.com');
  const off = { ...CFG, on: false };
  expect(await run(MON2, { config: off, weekly: { on: true } })).toEqual({ sent: 0, failed: 0 });
  expect(await run(MON2, { config: CFG, weekly: { on: false } })).toEqual({ sent: 0, failed: 0 });
  expect(await run(MON2, { config: off, weekly: { on: false } })).toEqual({ sent: 0, failed: 0 });
  // no weekly switch given at all: off
  const { weekly: _w, ...none } = deps(MON2);
  expect(await runWeeklyMail(none)).toEqual({ sent: 0, failed: 0 });
  expect(await run(MON2, { mailer: new Mailer({ db: kit().db, client: null, publicUrl: PUBLIC_URL }) })).toEqual({ sent: 0, failed: 0 });
  expect(sent).toHaveLength(0);
  expect(await ledger()).toEqual([]);
  expect((await kit().db.query('select 1 from laptop_links')).rowCount).toBe(0);
  // both on: it goes
  expect(await run(MON2)).toEqual({ sent: 1, failed: 0 });
  expect(sent).toHaveLength(1);
});

test('the mail: this week\'s idea, one button that makes the track, the person\'s own track, the free changes, why, and the unsubscribe link', async () => {
  const p = await person('me@example.com');
  expect(await run(MON2)).toEqual({ sent: 1, failed: 0 });
  const m = sent[0];
  expect(m.to).toBe('me@example.com');
  // the list's idea of the week of December 14 (the owner wrote none)
  expect(m.subject).toBe('This week: ney over soft drums');
  expect(m.text).toContain('This week’s idea');
  expect(m.text).toContain('Ney over soft drums');
  expect(m.text).toContain('One tap makes your own track from this idea: no code and no password.');
  const links = linksIn(m);
  expect(links).toHaveLength(2);
  expect(links[0].week).toBe('2026-12-14');
  expect(links[1].week).toBeNull();
  expect(links[0].secret).not.toBe(links[1].secret);
  expect(m.text).toMatch(/Make this week’s track: http:\/\/localhost:5173\/open\?link=[A-Za-z0-9_-]{40,}&week=2026-12-14/);
  expect(m.text).toMatch(/Or go on with your own track, Desert night drive: http:\/\/localhost:5173\/open\?link=/);
  expect(m.text).toContain('Your 5 free changes are back for this week.');
  expect(m.text).toContain('You get this mail once a week because you ticked “Email me about my track” when you signed up.');
  expect(m.text).not.toContain('New in Shawarma');
  expect(unsubIn(m)).toBe(unsubscribeToken(TEST_SECRET, p.id, 'weekly'));
  const url = `${PUBLIC_URL}/auth/mail/unsubscribe?t=${unsubscribeToken(TEST_SECRET, p.id, 'weekly')}`;
  expect(m.headers).toEqual({ 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
  // the come-back mails' look: the system font, one dark pill, the grey signature
  expect(m.html).toContain('<html lang="en" dir="ltr">');
  expect(m.html).toContain('font-family:system-ui,-apple-system,sans-serif');
  expect(m.html).toMatch(/<a href="http:\/\/localhost:5173\/open\?link=[^"]+&amp;week=2026-12-14" style="[^"]*border-radius:999px;background:#1c1e21[^"]*">Make this week’s track<\/a>/);
  expect(m.html).toMatch(/Or go on with your own track, Desert night drive: <a href="http:\/\/localhost:5173\/open\?link=[^"&]+" style="color:#1c1e21">play it<\/a>\./);
  expect(m.html.match(/border-radius:999px/g)).toHaveLength(1);
  expect(m.html).not.toMatch(/<img/i);
  expect(m.html + m.text).not.toContain('my private words');
  // the same ledger: one row for the person and the week, and an email_log row like every email
  expect(await ledger(p.id)).toMatchObject([{ kind: 'weekly:2026-12-14', status: 'sent', news: null }]);
  const l = (await ledger(p.id))[0];
  expect(l.link_id).not.toBeNull();
  expect(l.link2_id).not.toBeNull();
  expect((await kit().db.query(`select kind, period_key, status from email_log where user_id = $1`, [p.id])).rows).toEqual([{ kind: 'comeback_weekly', period_key: '2026-12-14', status: 'sent' }]);
});

test('the idea is the owner\'s when he wrote one for the week, in the reader\'s language', async () => {
  await kit().db.query(`insert into week_ideas (week, en, ar) values ('2026-12-14', 'a beat for a sandstorm', 'إيقاع لعاصفة رمل')`);
  await person('en@example.com');
  await person('ar@example.com', { lang: 'ar', track: 'ليل الصحراء' });
  await run(MON2);
  const of = (email: string) => sent.find((m) => m.to === email)!;
  expect(of('en@example.com').subject).toBe('This week: a beat for a sandstorm');
  expect(of('en@example.com').text).toContain('A beat for a sandstorm');
  const ar = of('ar@example.com');
  expect(ar.subject).toBe('هالأسبوع: إيقاع لعاصفة رمل');
  expect(ar.html).toContain('<html lang="ar" dir="rtl">');
  expect(ar.html).toContain('>سوّ لحن هالأسبوع</a>');
  expect(ar.text).toContain('فكرة هالأسبوع');
  expect(ar.text).toContain('أو كمّل على لحنك ليل الصحراء');
  expect(ar.text).toContain('رجعت لك تعديلاتك المجانية الـ 5 لهالأسبوع.');
  expect(ar.text).toContain('يوصلك هذا الإيميل مرة بالأسبوع لأنك علّمت على «راسلوني عن لحني» يوم سجّلت');
  expect(ar.text).toMatch(/http:\/\/localhost:5173\/ar\/open\?link=[A-Za-z0-9_-]+&week=2026-12-14/);
});

test('the words follow the word list, in both languages; the free line says only what is true', () => {
  const data: WeeklyData = { idea: { en: 'a beat for rain', ar: 'إيقاع للمطر' }, week: '2026-11-09', makeUrl: 'https://x/open?link=abc&week=2026-11-09', track: { title: 'Desert night drive', url: 'https://x/open?link=def' },
    days: 7, unsubscribeUrl: 'https://x/u', free: { total: 5, left: 5 }, news: 'qanun' };
  const en = renderWeekly(data, 'en');
  expect(en.subject).toBe('This week: a beat for rain');
  expect(en.text).toContain('New in Shawarma: you asked for “qanun”, and you can now use it.');
  expect(en.text).toContain('Each link works once, for 7 days.');
  expect(`${en.subject}\n${en.text}`).not.toMatch(/\bsongs?\b|royalty|open source|strudel/i);
  const ar = renderWeekly(data, 'ar');
  const arText = `${ar.subject}\n${ar.text}`.replaceAll('Desert night drive', '').replace(/https:\S+/g, '').replace('qanun', '');
  expect(arText).not.toMatch(/أغني|أغان/);
  expect(arText).not.toMatch(/[٠-٩]/);
  expect(arText.replace(/^-- Shawarma$/gm, '')).not.toMatch(/[A-Za-z]/);
  expect(ar.text).toContain('جديد شاورما: طلبت صوت «qanun»، والحين تقدر تستخدمه.');
  // the tick's words are the come-back mails' (and the sign-up sheet's)
  const app = (lang: string) => readFileSync(new URL(`../../../studio/app/src/i18n/${lang}/site.ts`, import.meta.url), 'utf8');
  expect(app('en')).toContain(`'site.keep.mailTitle': '${TICK_WORDS.en}'`);
  expect(en.text).toContain(`“${TICK_WORDS.en}”`);
  expect(ar.text).toContain(`«${TICK_WORDS.ar}»`);
  // some of this week's changes are used already: the count, not "are back"; none left: that they are used
  expect(renderWeekly({ ...data, free: { total: 5, left: 3 } }, 'en').text).toContain('You have 3 of 5 free changes left this week.');
  expect(renderWeekly({ ...data, free: { total: 5, left: 3 } }, 'en').text).not.toContain('are back');
  expect(renderWeekly({ ...data, free: { total: 5, left: 0 } }, 'en').text).toContain("You've used your 5 free changes for this week.");
  // a paid plan: no line about free changes; no track and no news: no such lines
  const bare = renderWeekly({ ...data, free: null, track: null, news: null }, 'en');
  expect(bare.text).not.toMatch(/free change|go on with|New in Shawarma/);
  // a title or a sound name can never bring HTML into the mail
  const odd = renderWeekly({ ...data, track: { title: '<b>x</b>', url: 'https://x/open?link=def' }, news: '<i>y</i>' }, 'en');
  expect(odd.html).not.toMatch(/<b>|<i>/);
});

test('one a week: a second run on the same Monday sends nothing; the next Monday sends the next one', async () => {
  const p = await person('weekly@example.com');
  expect((await run(MON2)).sent).toBe(1);
  expect((await run(new Date(MON2.getTime() + 3 * HOUR))).sent).toBe(0);
  // two servers at the same moment: one mail
  const both = await Promise.all([run(MON3), run(MON3)]);
  expect(both[0].sent + both[1].sent).toBe(1);
  expect(sent).toHaveLength(2);
  expect((await ledger(p.id)).map((r) => r.kind)).toEqual(['weekly:2026-12-14', 'weekly:2026-12-21']);
  // and no day but Monday
  for (let d = 1; d < 7; d++) expect((await run(new Date(MON3.getTime() + d * DAY))).sent).toBe(0);
  expect(sent).toHaveLength(2);
});

test('who never gets it: never engaged, no tick, before the ship date, the house, a test account, do-not-contact, closed, suspended, bounced, complained, no track', async () => {
  const { db } = kit();
  await person('never@example.com', { back: false });
  const sentTo = await person('ignored@example.com', { back: false });
  await comeback(sentTo.id, 'day1', at(25));
  await comeback(sentTo.id, 'day3', at(73));
  await person('notick@example.com', { consent: false });
  await person('old@example.com', { createdAt: new Date(SINCE.getTime() - DAY) });
  await person('house@example.com');
  await person('check@shawarma.invalid');
  await person('dnc@example.com');
  await db.query(`insert into operator_mail_dnc (address, reason, source, added_at) values ('dnc@example.com', 'asked', 'opt-out', now())`);
  const gone = await person('gone@example.com');
  await db.query('update users set deleted_at = $2 where id = $1', [gone.id, at(60)]);
  const susp = await person('suspended@example.com');
  await db.query('update users set suspended_at = $2 where id = $1', [susp.id, at(60)]);
  const bounced = await person('bounced@example.com');
  await comeback(bounced.id, 'day1', at(25));
  await db.query('update comeback_mail set bounced_at = $2 where user_id = $1', [bounced.id, at(26)]);
  const spam = await person('spam@example.com');
  await comeback(spam.id, 'day1', at(25));
  await db.query('update comeback_mail set complained_at = $2 where user_id = $1', [spam.id, at(26)]);
  const trashed = await person('trashed@example.com');
  await db.query('update projects set trashed_at = $2 where owner_id = $1', [trashed.id, at(60)]);
  const before = (await ledger()).length;
  expect(await run(MON2)).toEqual({ sent: 0, failed: 0 });
  expect(sent).toHaveLength(0);
  expect(await ledger()).toHaveLength(before);
});

test('who gets it: a person who came back and worked, and a person who used the link of an earlier mail', async () => {
  await person('back@example.com');
  const opened = await person('opened@example.com', { back: false });
  await comeback(opened.id, 'day1', at(25), at(26));
  expect((await run(MON2)).sent).toBe(2);
  expect(sent.map((m) => m.to).sort()).toEqual(['back@example.com', 'opened@example.com']);
});

test('a named test\'s last-day mail is a service notice: its link used does not make a person one who answered the mails', async () => {
  const only = await person('test-end-only@example.com', { back: false });
  await kit().db.query(`insert into comeback_mail (user_id, kind, status, created_at, sent_at, opened_at) values ($1, 'test_end', 'sent', $2, $2, $3)`, [only.id, at(25), at(26)]);
  expect((await run(MON2)).sent).toBe(0);
  expect(sent).toHaveLength(0);
  expect(decideWeekly(facts({ cameBack: false, mails: [{ kind: 'test_end', status: 'sent', sentAt: at(25), openedAt: at(26), bouncedAt: null, complainedAt: null }] }), CFG, MON2)).toEqual({ skip: 'never_engaged' });
});

test('the words of the yes: a person who ticked under the older words gets the come-back series and never the weekly mail; under the new words, both', async () => {
  const { db } = kit();
  // the version that goes with "…and one idea a week." is today's, a plain date later than the one before
  expect(WEEKLY_MAIL_CONSENT_VERSION).toBe('2026-11-12');
  expect(MAIL_CONSENT_VERSION >= WEEKLY_MAIL_CONSENT_VERSION).toBe(true);
  const app = (lang: string) => readFileSync(new URL(`../../../studio/app/src/i18n/${lang}/site.ts`, import.meta.url), 'utf8');
  expect(app('en')).toContain(`'site.keep.mailLine': 'A link to play it, a note when your free changes are back, and one idea a week. Stop any time.'`);
  expect(app('ar')).toContain('وفكرة وحدة كل أسبوع');
  const old = await person('old-words@example.com', { words: '2026-11-11', back: false });
  const none = await person('no-version@example.com', { words: null, back: false });
  const now = await person('new-words@example.com', { back: false });
  // the come-back series is the same for all three: day 1 goes to each
  const d1 = deps(at(24));
  expect((await runComebackMail(d1)).sent).toEqual({ day1: 3, day3: 0, day7: 0 });
  expect(sent.map((m) => m.to).sort()).toEqual(['new-words@example.com', 'no-version@example.com', 'old-words@example.com']);
  for (const m of sent) expect(m.text).toContain(`You get this mail because you ticked “${TICK_WORDS.en}” when you signed up.`);
  // each used its link: engaged, so only the words decide
  await db.query('update comeback_mail set opened_at = $1', [at(26)]);
  sent = [];
  expect(await run(MON3)).toEqual({ sent: 1, failed: 0 });
  expect(sent.map((m) => m.to)).toEqual(['new-words@example.com']);
  expect((await ledger(old.id)).map((r) => r.kind)).toEqual(['day1']);
  expect((await ledger(none.id)).map((r) => r.kind)).toEqual(['day1']);
  expect((await ledger(now.id)).map((r) => r.kind)).toEqual(['day1', 'weekly:2026-12-21']);
  // the stored version is never rewritten by the machine
  expect((await db.query('select mail_consent_version as v from users where id = $1', [old.id])).rows[0].v).toBe('2026-11-11');
  // the person turns the Settings switch off and on again (its words are the new ones): the yes is under the new words now
  await db.query('update users set mail_consent_version = $2 where id = $1', [old.id, MAIL_CONSENT_VERSION]);
  sent = [];
  await run(new Date(MON3.getTime() + HOUR));
  expect(sent.map((m) => m.to)).toEqual(['old-words@example.com']);
});

test('the first 7 days belong to the come-back series: no weekly mail on a Monday inside them', async () => {
  // signed up on Tuesday, December 1: Monday the 7th is day 6
  const p = await person('firstweek@example.com');
  expect((await run(MON1)).sent).toBe(0);
  expect(await ledger(p.id)).toEqual([]);
  expect((await run(MON2)).sent).toBe(1);
});

test('never two mails in one day: on a Monday the weekly mail goes in the place of the come-back mail that is due, and that mail does not follow', async () => {
  // used the day-1 mail's link and never worked again: day 7 is due from December 8 to 15
  const p = await person('due@example.com', { back: false });
  await comeback(p.id, 'day1', at(25), at(26));
  const d = deps(MON2);
  // the hourly scan: the weekly mail first, then the come-back machine
  expect((await runWeeklyMail(d)).sent).toBe(1);
  expect((await runComebackMail(d)).sent).toEqual({ day1: 0, day3: 0, day7: 0 });
  expect(sent).toHaveLength(1);
  expect(sent[0].subject).toMatch(/^This week: /);
  // the next day (still inside day 7's hours): the come-back mail does not come after it
  expect((await runComebackMail(deps(new Date(MON2.getTime() + 20 * HOUR)))).sent.day7).toBe(0);
  expect(sent).toHaveLength(1);
  // a come-back mail that went less than 24 hours before: the weekly mail waits, and Monday ends without it
  const q = await person('late@example.com', { back: false });
  await comeback(q.id, 'day1', at(25), at(26));
  await comeback(q.id, 'day7', new Date(MON3.getTime() - 5 * HOUR));
  await kit().db.query(`update comeback_mail set created_at = sent_at where user_id = $1`, [q.id]);
  sent = [];
  await run(MON3);
  expect(sent.map((m) => m.to)).toEqual(['due@example.com']);
});

test('a person at work in the last 24 hours gets it later that Monday, or not that week', async () => {
  const p = await person('busy@example.com');
  await work(p.id, new Date(MON2.getTime() - 20 * HOUR));
  expect((await run(MON2)).sent).toBe(0);
  expect((await run(new Date(MON2.getTime() + 5 * HOUR))).sent).toBe(1);
});

test('the news line: only a sound this person asked for that the library now has, and only once', async () => {
  const { db } = kit();
  const p = await person('news@example.com');
  const other = await person('nonews@example.com');
  await db.query(`insert into sound_gaps (user_id, sound, kind, created_at) values ($1, 'qanun', 'sound', $2), ($1, 'theremin', 'sound', $2)`, [p.id, at(10)]);
  const library = async () => new Set(['gm_piano', 'oud', 'qanun']);
  await run(MON2, { library });
  const of = (email: string) => sent.find((m) => m.to === email)!;
  expect(of('news@example.com').text).toContain('New in Shawarma: you asked for “qanun”, and you can now use it.');
  expect(of('nonews@example.com').text).not.toContain('New in Shawarma');
  expect((await ledger(p.id))[0].news).toBe('qanun');
  expect((await ledger(other.id))[0].news).toBeNull();
  // the next week: told already, and the theremin is still missing
  sent = [];
  await run(MON3, { library });
  expect(of('news@example.com').text).not.toContain('New in Shawarma');
  // with no library to ask (the check service is down): no news line, the mail still goes
  expect(sent).toHaveLength(2);
});

test('the free changes line: "are back" only with all of this week\'s there; a paid plan has no such line', async () => {
  const { db } = kit();
  const used = await person('used@example.com');
  await db.query(`update users set free_taste_replies = 2, free_taste_week = '2026-12-14' where id = $1`, [used.id]);
  const last = await person('lastweek@example.com');
  await db.query(`update users set free_taste_replies = 5, free_taste_week = '2026-12-07' where id = $1`, [last.id]);
  const pro = await person('pro@example.com');
  await db.query(`insert into subscriptions (user_id, plan, status, current_period_start, current_period_end) values ($1, 'pro', 'active', $2, $3)`, [pro.id, new Date(MON2.getTime() - DAY), new Date(MON2.getTime() + 20 * DAY)]);
  await run(MON2);
  const of = (email: string) => sent.find((m) => m.to === email)!.text;
  expect(of('used@example.com')).toContain('You have 3 of 5 free changes left this week.');
  expect(of('lastweek@example.com')).toContain('Your 5 free changes are back for this week.');
  expect(of('pro@example.com')).not.toMatch(/free change/);
});

test('a day sends no more weekly mails than its cap, and leaves room for the come-back series', async () => {
  for (let i = 0; i < WEEKLY_MAX_PER_DAY + 3; i++) await person(`p${i}@example.com`);
  expect((await run(MON2)).sent).toBe(WEEKLY_MAX_PER_DAY);
  expect((await run(new Date(MON2.getTime() + HOUR))).sent).toBe(0);
  expect(sent).toHaveLength(WEEKLY_MAX_PER_DAY);
  // the people it did not reach are first the next Monday
  sent = [];
  await run(MON3);
  const firstThree = sent.slice(0, 3).map((m) => m.to).sort();
  expect(firstThree).toEqual([`p${WEEKLY_MAX_PER_DAY}@example.com`, `p${WEEKLY_MAX_PER_DAY + 1}@example.com`, `p${WEEKLY_MAX_PER_DAY + 2}@example.com`].sort());
}, 60_000); // makes WEEKLY_MAX_PER_DAY + 3 people one by one: slow on a slow database

test('the switch turned off between the scan and the send: no mail', async () => {
  const p = await person('changed@example.com');
  // the person turns the mails off while the mail is being made
  const { db } = kit();
  const q = db.query.bind(db);
  let done = false;
  (db as { query: unknown }).query = async (text: string, values?: unknown[]) => {
    // (the row is taken by then: the machine reads the answer once more just before the send)
    if (!done && /select 1 from users where id = \$1 and mail_consent/.test(text)) { done = true; await q('update users set mail_consent = false where id = $1', [p.id]); }
    return q(text, values as never);
  };
  try { await run(MON2); } finally { (db as { query: unknown }).query = q; }
  expect(sent).toHaveLength(0);
  expect(await ledger(p.id)).toMatchObject([{ kind: 'weekly:2026-12-14', status: 'skipped', reason: 'consent_off' }]);
});

// ---- the links, the unsubscribe link, the reports ---------------------------------------------------------------------

function browser(app: ReturnType<typeof createApp>) {
  let jar = '';
  const keep = (r: Response) => { const c = cookiesOf(r); if (c) jar = jar ? `${jar}; ${c}` : c; return r; };
  return {
    get: async (url: string) => keep(await app.request(url, { headers: { cookie: jar } })),
    post: async (url: string, json: unknown) => keep(await app.request(url, { method: 'POST', headers: { cookie: jar, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(json) })),
  };
}
/** The mail provider's signing value for bounces and complaints: without one the machine is held off. */
const EVENTS_KEY = 'whsec_' + Buffer.from('weekly-test-events-key').toString('base64');
const appAt = (clock: { now: Date }, over: Parameters<typeof hostedTestDeps>[2] = {}) =>
  createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, mailer: mailer(), comebackMail: CFG, weeklyMail: { on: true }, mailEventsSecret: EVENTS_KEY, now: () => clock.now, adminEmails: ['admin@example.com'], ...over }));

test('the hourly scan sends the weekly mail through the same run; an app made without the weekly switch sends none', async () => {
  await person('scan@example.com');
  const clock = { now: MON2 };
  const off = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, mailer: mailer(), comebackMail: CFG, mailEventsSecret: EVENTS_KEY, now: () => clock.now }));
  await off.comebackMail!.run();
  expect(sent).toHaveLength(0);
  // both switches on, but no way to hear of bounces and spam complaints: the machine is held off, the weekly mail with it
  const blind = appAt(clock, { mailEventsSecret: null });
  expect((await blind.comebackMail!.run()).weekly).toBe(0);
  expect(sent).toHaveLength(0);
  expect(await ledger()).toEqual([]);
  const held = await (await blind.request('/api/admin/comeback-mail', { headers: { cookie: (await signIn(blind, { email: 'admin@example.com' })).cookie } })).json();
  expect(held).toMatchObject({ on: false, blocked: 'no_webhook_secret', weekly: { on: false, ownSwitch: true } });
  const app = appAt(clock);
  const r = await app.comebackMail!.run();
  expect(r.weekly).toBe(1);
  expect(sent).toHaveLength(1);
});

test('both links sign in by the present link rules; either one used counts the mail as opened', async () => {
  const clock = { now: MON2 };
  const app = appAt(clock);
  const p = await person('click@example.com');
  const q = await person('click2@example.com');
  await app.comebackMail!.run();
  const of = (email: string) => linksIn(sent.find((m) => m.to === email)!);
  // the button's link
  const b = browser(app);
  expect(await (await b.post('/auth/link/peek', { token: of('click@example.com')[0].secret })).json()).toEqual({ ok: true, email: 'c***@example.com', otherAccount: false });
  expect((await ledger(p.id))[0].opened_at).toBeNull();
  clock.now = new Date(MON2.getTime() + HOUR);
  const open = await b.post('/auth/link/open', { token: of('click@example.com')[0].secret });
  expect(await open.json()).toEqual({ ok: true, returnTo: `/open?song=${p.slug}` });
  expect((await (await b.get('/api/me')).json()).user.email).toBe('click@example.com');
  expect((await ledger(p.id))[0].opened_at).toEqual(clock.now);
  // once
  expect((await browser(app).post('/auth/link/open', { token: of('click@example.com')[0].secret })).status).toBe(400);
  // the "play it" link of the other person's mail
  const b2 = browser(app);
  expect((await b2.post('/auth/link/open', { token: of('click2@example.com')[1].secret })).status).toBe(200);
  expect((await ledger(q.id))[0].opened_at).toEqual(clock.now);
});

test('the unsubscribe link of a weekly mail: its page changes nothing, its button turns every mail off and marks that mail', async () => {
  const clock = { now: MON2 };
  const app = appAt(clock);
  const p = await person('stop@example.com');
  await app.comebackMail!.run();
  const signed = unsubIn(sent[0]);
  expect(readUnsubscribeToken(TEST_SECRET, signed)).toEqual({ userId: p.id, kind: 'weekly' });
  const page = await app.request(`/auth/mail/unsubscribe?t=${signed}`);
  expect(page.status).toBe(200);
  expect((await kit().db.query('select mail_consent from users where id = $1', [p.id])).rows[0].mail_consent).toBe(true);
  const post = await app.request(`/auth/mail/unsubscribe?t=${signed}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
  expect(post.status).toBe(200);
  expect((await kit().db.query('select mail_consent from users where id = $1', [p.id])).rows[0].mail_consent).toBe(false);
  expect((await ledger(p.id))[0].unsubscribed_at).not.toBeNull();
  // no weekly mail the next Monday, and no come-back mail either
  sent = [];
  clock.now = MON3;
  await app.comebackMail!.run();
  expect(sent).toHaveLength(0);
});

test('the kill rule: a spam complaint about a weekly mail pauses the weekly mail, not the come-back kinds', async () => {
  const { db } = kit();
  const p = await person('complain@example.com');
  await person('other@example.com');
  await run(MON2);
  await db.query(`update comeback_mail set complained_at = $2 where user_id = $1`, [p.id, MON2]);
  expect((await weeklyStats(db)).paused).toBe('complaints');
  expect((await comebackStats(db)).every((k) => k.paused === null)).toBe(true);
  const alerts: string[] = [];
  sent = [];
  expect(await run(MON3, { alert: async (m) => { alerts.push(m); } })).toEqual({ sent: 0, failed: 0 });
  expect(sent).toHaveLength(0);
  expect(alerts.join(' ')).toContain('weekly');
  // told once per pause, not at every run
  await run(new Date(MON3.getTime() + HOUR), { alert: async (m) => { alerts.push(m); } });
  expect(alerts).toHaveLength(1);
  // the operator looked: the count starts again
  expect((await run(MON3, { config: { ...CFG, resumeAfter: new Date(MON2.getTime() + DAY) } })).sent).toBe(1);
});

test('the admin\'s Mail block: the weekly mail as one more kind, its switch, and how many made this week\'s track', async () => {
  const { db, store } = kit();
  const clock = { now: MON2 };
  const app = appAt(clock);
  const p = await person('made@example.com');
  await person('notmade@example.com');
  await app.comebackMail!.run();
  // one of them made this week's track, and its first change was kept (a second version)
  const made = await store.create(p.id, 'This week ney', SONG);
  const uuid = (await db.query<{ id: string }>('select id from projects where owner_id = $1 and slug = $2', [p.id, made.id])).rows[0].id;
  await db.query(`insert into week_tracks (user_id, week, project_id, created_at) values ($1, '2026-12-14', $2, $3)`, [p.id, uuid, MON2]);
  await store.saveVersion(p.id, made.id, `${SONG}\n// changed`, 'ai', 'the first change');
  const admin = await signIn(app, { email: 'admin@example.com' });
  const r = await (await app.request('/api/admin/comeback-mail', { headers: { cookie: admin.cookie } })).json();
  expect(r.kinds.map((k: { kind: string }) => k.kind)).toEqual(['day1', 'day3', 'day7']);
  expect(r.weekly).toMatchObject({ on: true, ownSwitch: true, kind: 'weekly', sent: 2, opened: 0, unsubscribed: 0, bounced: 0, complained: 0, failed: 0, paused: null, week: '2026-12-14', madeThisWeek: 1 });
  // without the weekly switch: reported off
  const off = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, mailer: mailer(), comebackMail: CFG, mailEventsSecret: EVENTS_KEY, adminEmails: ['admin@example.com'], now: () => clock.now }));
  const r2 = await (await off.request('/api/admin/comeback-mail', { headers: { cookie: (await signIn(off, { email: 'admin@example.com' })).cookie } })).json();
  expect(r2.weekly).toMatchObject({ on: false, ownSwitch: false });
});
