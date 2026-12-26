// A named test's last-day mail. The rule it goes by is the trial-ending mail's: a service notice about the end of
// something the person has, sent to every member whatever their "Email me about my track" answer and whatever the
// come-back switch says, but never to an address on the do-not-contact list, a member who pays, one the owner took
// out, or one who already answered. Once per person, through the come-back mails' ledger and daily room. Only the
// fake mail client is used; nothing is sent.
import { expect, test } from 'vitest';
import { createUser, setSubscription } from '../billing/testing';
import { addToTest, createTest, recordTestEvent, removeFromTest } from '../operator/namedTests';
import { useKit } from '../testkit';
import { MAX_MAILS_PER_DAY, readUnsubscribeToken } from './comeback';
import { Mailer, type MailClient } from './mailer';
import { renderTestEnd, runTestEndMail, TEST_END_WINDOW_MS } from './testEnd';

const kit = useKit();
const URL_ = 'https://shawarma.example';
const SECRET = 'test-end-mail-secret-0123456789abcdef';
const ADMIN = 'maker@example.com';
const HOUR = 3600e3;
const NOW = new Date('2026-11-16T09:00:00Z');
const END = new Date('2026-11-30T20:59:59.999Z');   // the end of the owner's day, 14 days on

function fakeResend() {
  const sent: { to: string; subject: string; text: string; html: string; headers?: Record<string, string> }[] = [];
  const client: MailClient = { emails: { async send(p) { sent.push(p); return { data: { id: `em_${sent.length}` }, error: null }; } } };
  return { client, sent };
}
const deps = (client: MailClient | null, now: Date) => ({ db: kit().db, mailer: new Mailer({ db: kit().db, client, publicUrl: URL_ }), publicUrl: URL_, sessionSecret: SECRET, now: () => now });
async function seed(emails: string[]) {
  const db = kit().db;
  const t = await createTest(db, ADMIN, { name: 'Game night test', days: 14, endsAt: END }, NOW);
  const ids: string[] = [];
  for (const e of emails) ids.push(await createUser(db, e));
  await addToTest(db, ADMIN, t.id, ids, NOW);
  return { t, ids };
}
const track = async (owner: string, name: string, created: Date) => (await kit().db.query<{ id: string }>(
  `insert into projects (owner_id, slug, name, code, created_at, updated_at) values ($1, $2, $3, 's("bd")', $4, $4) returning id`,
  [owner, name.toLowerCase().replace(/\W+/g, '-'), name, created])).rows[0].id;

test('one mail on the end day, to every member the rule allows, once; it holds the tracks made in the test, the price and what happens with no action', async () => {
  const db = kit().db;
  const { t, ids } = await seed(['maker+gm@example.com', 'maker+payer@example.com', 'maker+stop@example.com',
    'maker+gone@example.com', 'maker+answered@example.com', 'maker+noconsent@example.com']);
  const [gm, payer, , gone, answered, noConsent] = ids;
  // the come-back tick is OFF for everyone here (createUser never ticks it): the notice does not go by it
  expect((await db.query('select count(*)::int as n from users where mail_consent')).rows[0].n).toBe(0);
  await track(gm, 'Old track', new Date('2026-10-01T00:00:00Z'));   // made before the test: not listed
  await track(gm, 'Tavern night', new Date('2026-11-17T10:00:00Z'));
  await track(gm, 'Forest <road>', new Date('2026-11-20T10:00:00Z'));
  await setSubscription(db, payer, { plan: 'pro', status: 'active', start: new Date('2026-11-29T00:00:00Z'), end: new Date('2026-12-29T00:00:00Z') });
  await db.query(`insert into operator_mail_dnc (address, reason, source, added_at) values ('maker+stop@example.com', 'asked', 'opt-out', now())`);
  await removeFromTest(db, ADMIN, t.id, gone, NOW);
  await recordTestEvent(db, answered, 'back_to_free', new Date(END.getTime() - 20 * HOUR));

  // the day before the end day: nothing
  const { client, sent } = fakeResend();
  expect(await runTestEndMail(deps(client, new Date(END.getTime() - TEST_END_WINDOW_MS - HOUR)))).toEqual({ sent: 0, failed: 0 });
  expect((await db.query('select 1 from comeback_mail')).rowCount).toBe(0);

  const onDay = new Date('2026-11-30T06:00:00Z');
  expect(await runTestEndMail(deps(client, onDay))).toEqual({ sent: 2, failed: 0 });
  expect(sent.map((m) => m.to).sort()).toEqual(['maker+gm@example.com', 'maker+noconsent@example.com']);
  // the hourly job runs again, and a second server runs at the same time: nobody gets a second one
  expect(await runTestEndMail(deps(client, new Date(onDay.getTime() + HOUR)))).toEqual({ sent: 0, failed: 0 });
  await Promise.all([runTestEndMail(deps(client, onDay)), runTestEndMail(deps(client, onDay))]);
  expect(sent).toHaveLength(2);
  const ledger = await db.query(`select user_id, kind, status, link_id from comeback_mail order by id`);
  expect(ledger.rows.map((r) => [r.kind, r.status])).toEqual([['test_end', 'sent'], ['test_end', 'sent']]);
  expect(new Set(ledger.rows.map((r) => r.user_id))).toEqual(new Set([gm, noConsent]));

  const m = sent.find((x) => x.to === 'maker+gm@example.com')!;
  expect(m.subject).toBe('Your free Pro test ends today');
  expect(m.text).toContain('Game night test: the last day');
  expect(m.text).toContain('14 days of free Pro · ends today, Monday, November 30');
  expect(m.text).toContain('You made 2 tracks in the test. They are yours and they stay.');
  expect(m.text).toContain('Tavern night');
  expect(m.text).not.toContain('Old track');
  expect(m.html).toContain('Forest &lt;road&gt;');
  expect(m.text).toContain('Keep Pro, $12 a month');
  expect(m.text).toContain('If you do nothing, you pay nothing. Your account goes back to Free, with 5 free changes a week.');
  expect(m.text).toContain('You get this mail because you joined Game night test. It is the only mail about the end of the test.');
  expect(m.text).not.toMatch(/\bsongs?\b(?!=)|royalty|discount|%/i);   // "?song=" is the app's own address for a track
  // sign-in link rules unchanged: one-time links of this server, to the person's own newest track
  const links = await db.query(`select email, project_id, used_at from laptop_links order by id`);
  expect(links.rows.filter((l) => l.email === 'maker+gm@example.com').map((l) => l.project_id)).toEqual(['forest-road-', 'forest-road-']);
  expect(m.text).toMatch(/https:\/\/shawarma\.example\/open\?link=[\w-]{20,}/);
  // the come-back mails' header: the one-click unsubscribe, signed for this person and this kind
  expect(m.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
  const tok = /\?t=([^>]+)>/.exec(m.headers!['List-Unsubscribe'])![1];
  expect(readUnsubscribeToken(SECRET, tok)).toEqual({ userId: gm, kind: 'test_end' });
  // a member with no track gets the mail too, with no list and plain links to the app
  const none = sent.find((x) => x.to === 'maker+noconsent@example.com')!;
  expect(none.text).toContain('Your tracks are yours and they stay.');
  expect(none.text).not.toContain('link=');
  expect(payer && answered).toBeTruthy();
});

test('after the end no mail goes ("ends today" would be untrue); with email off nothing is written, so the mail can still go later', async () => {
  const db = kit().db;
  await seed(['maker+gm@example.com']);
  const onDay = new Date('2026-11-30T06:00:00Z');
  expect(await runTestEndMail(deps(null, onDay))).toEqual({ sent: 0, failed: 0 });
  expect((await db.query('select 1 from comeback_mail')).rowCount).toBe(0);
  const { client, sent } = fakeResend();
  expect(await runTestEndMail(deps(client, new Date(END.getTime() + 1)))).toEqual({ sent: 0, failed: 0 });
  expect(await runTestEndMail(deps(client, onDay))).toEqual({ sent: 1, failed: 0 });
  expect(sent).toHaveLength(1);
});

test('the day before the end by the calendar, the mail says the date, not "today"', async () => {
  await seed(['maker+gm@example.com']);
  const { client, sent } = fakeResend();
  expect(await runTestEndMail(deps(client, new Date('2026-11-29T22:00:00Z')))).toEqual({ sent: 1, failed: 0 });
  expect(sent[0].subject).toBe('Your free Pro test ends on Monday, November 30');
  expect(sent[0].text).toContain('ends on Monday, November 30');
  expect(sent[0].text).not.toContain('today');
});

test('the caps: the mail shares the come-back mails\' daily room, and a failed send is not tried again', async () => {
  const db = kit().db;
  const { ids } = await seed(['maker+a@example.com', 'maker+b@example.com']);
  const onDay = new Date('2026-11-30T06:00:00Z');
  // the day is full but for one place
  const filler = await createUser(db, 'maker+filler@example.com');
  for (let i = 0; i < MAX_MAILS_PER_DAY - 1; i++) {
    const u = i === 0 ? filler : await createUser(db, `maker+f${i}@example.com`);
    await db.query(`insert into comeback_mail (user_id, kind, status, created_at) values ($1, 'day1', 'sent', $2)`, [u, new Date(onDay.getTime() - HOUR)]);
  }
  const { client, sent } = fakeResend();
  expect(await runTestEndMail(deps(client, onDay))).toEqual({ sent: 1, failed: 0 });
  expect(sent).toHaveLength(1);
  // the other member's turn comes when there is room (here: the rows are gone), still on the end day
  await db.query(`delete from comeback_mail where kind = 'day1'`);
  const failing: MailClient = { emails: { async send() { return { data: null, error: { message: 'boom' } }; } } };
  expect(await runTestEndMail(deps(failing, new Date(onDay.getTime() + HOUR)))).toEqual({ sent: 0, failed: 1 });
  expect(await runTestEndMail(deps(client, new Date(onDay.getTime() + 2 * HOUR)))).toEqual({ sent: 0, failed: 0 });
  expect(sent).toHaveLength(1);
  expect((await db.query(`select status from comeback_mail where kind = 'test_end' order by id`)).rows.map((r) => r.status)).toEqual(['sent', 'failed']);
  expect(ids).toHaveLength(2);
});

test('the words: plain English and Saudi Arabic (right-to-left), the price from the one price list, no track word that is banned', () => {
  const data = {
    name: 'Game night test', days: 14, endsAt: END.toISOString(), today: true, total: 1,
    tracks: [{ name: 'Tavern night', url: `${URL_}/open?song=tavern-night` }], openUrl: `${URL_}/open?link=abc`, keepUrl: `${URL_}/open?link=def`,
    unsubscribeUrl: `${URL_}/auth/mail/unsubscribe?t=x`,
  };
  const en = renderTestEnd(data, 'en');
  expect(en.text).toContain('You made 1 track in the test. It is yours and it stays.');
  expect(en.html).toContain(`<a href="${URL_}/open?song=tavern-night"`);
  expect(en.html).toContain('dir="ltr"');
  const ar = renderTestEnd(data, 'ar');
  expect(ar.html).toContain('dir="rtl"');
  expect(ar.subject).toBe('فترة Pro المجانية تخلص اليوم');
  expect(ar.text).toContain('كمّل على Pro بـ12$ بالشهر');
  expect(ar.text).toContain('5 تعديلات مجانية كل أسبوع');
  expect(ar.text).not.toMatch(/أغنية|أغاني/);
  // no picture that reports an open, in either language
  expect(en.html + ar.html).not.toContain('<img');
});

test('the ledger takes a weekly mail and a test\'s last-day mail for one person: migration 068 keeps 064\'s weekly kinds', async () => {
  const db = kit().db;
  const id = await createUser(db, 'both-kinds@example.com');
  await db.query(`insert into comeback_mail (user_id, kind, status) values ($1, 'weekly:2026-11-16', 'sent'), ($1, 'test_end', 'sent'), ($1, 'day1', 'sent')`, [id]);
  expect((await db.query('select kind from comeback_mail where user_id = $1 order by kind', [id])).rows.map((r) => r.kind)).toEqual(['day1', 'test_end', 'weekly:2026-11-16']);
  // and still nothing else
  await expect(db.query(`insert into comeback_mail (user_id, kind, status) values ($1, 'weekly:soon', 'sent')`, [id])).rejects.toThrow(/comeback_mail_kind_check/);
  await expect(db.query(`insert into comeback_mail (user_id, kind, status) values ($1, 'day9', 'sent')`, [id])).rejects.toThrow(/comeback_mail_kind_check/);
});

test('review 7: the mail has a visible unsubscribe link in its body, in both languages, beside the header', () => {
  const data = {
    name: 'Game night test', days: 14, endsAt: END.toISOString(), today: true, total: 0, tracks: [],
    openUrl: `${URL_}/open?link=abc`, keepUrl: `${URL_}/open?link=def`, unsubscribeUrl: `${URL_}/auth/mail/unsubscribe?t=tok123`,
  };
  const en = renderTestEnd(data, 'en');
  expect(en.text).toContain(`Don't want emails about your tracks? Unsubscribe with one tap. ${URL_}/auth/mail/unsubscribe?t=tok123`);
  expect(en.html).toContain(`<a href="${URL_}/auth/mail/unsubscribe?t=tok123" style="color:#6b7280">Unsubscribe</a>`);
  // after the reason for the mail, at its foot
  expect(en.text.indexOf('It is the only mail about the end of the test.')).toBeLessThan(en.text.indexOf('Unsubscribe'));
  expect(en.headers['List-Unsubscribe']).toBe(`<${URL_}/auth/mail/unsubscribe?t=tok123>`);
  const ar = renderTestEnd(data, 'ar');
  expect(ar.text).toContain(`${URL_}/auth/mail/unsubscribe?t=tok123`);
  expect(ar.html).toMatch(new RegExp(`<a href="${URL_}/auth/mail/unsubscribe\\?t=tok123" style="color:#6b7280">وقّف الإيميلات</a>`));
  expect(ar.text).not.toMatch(/[٠-٩]|أغني/);
});

test('a test that gives Studio: the mail names Studio and its price, in both languages; never Pro', async () => {
  const db = kit().db;
  const t = await createTest(db, ADMIN, { name: 'Studios', days: 14, endsAt: END, plan: 'studio' }, NOW);
  const id = await createUser(db, 'maker+studio@example.com');
  await addToTest(db, ADMIN, t.id, [id], NOW);
  const { client, sent } = fakeResend();
  expect(await runTestEndMail(deps(client, new Date('2026-11-30T06:00:00Z')))).toEqual({ sent: 1, failed: 0 });
  expect(sent[0].subject).toBe('Your free Studio test ends today');
  expect(sent[0].text).toContain('Keep Studio, $29');
  expect(sent[0].text).not.toMatch(/\bPro\b/);
  const base = { name: 'Studios', days: 14, endsAt: END.toISOString(), today: true, total: 0, tracks: [], openUrl: URL_, keepUrl: URL_, unsubscribeUrl: URL_ };
  const ar = renderTestEnd({ ...base, plan: 'studio' }, 'ar');
  expect(ar.subject).toContain('Studio');
  expect(ar.text).not.toMatch(/\bPro\b/);
  // a Pro test, as before
  expect(renderTestEnd(base, 'en').subject).toBe('Your free Pro test ends today');
});
