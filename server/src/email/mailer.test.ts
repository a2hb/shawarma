// Email: off without a key, once per (person, kind, period), Resend's `error` field and thrown errors
// both count as failures (retried up to MAX_ATTEMPTS, then 'gave_up'), the queued job and the hourly scan.
import { expect, test } from 'vitest';
import { addUsage, createUser, setSubscription } from '../billing/testing';
import { enqueue, runOnce } from '../jobs/queue';
import { useKit } from '../testkit';
import { OPERATOR_HOURLY_JOB, operatorHourlyHandler, SEND_EMAIL_JOB, sendAllowanceEmails, sendEmailHandler, sendTrialEndingEmails } from './jobs';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_MAIL_FROM, devMailFile, Mailer, mailerFromEnv, MAX_ATTEMPTS, type MailClient } from './mailer';
import { EMAIL_KINDS, renderEmail } from './templates';
import { tempDir } from '../testing/tmp';

const kit = useKit();
const URL_ = 'https://shawarma.example';

type Sent = Parameters<MailClient['emails']['send']>;
function fakeResend(results: ('ok' | 'error' | 'throw')[] = []) {
  const sent: Sent[] = [];
  const client: MailClient = {
    emails: {
      async send(...a) {
        sent.push(a);
        const r = results.shift() ?? 'ok';
        if (r === 'throw') throw new Error('network down');
        if (r === 'error') return { data: null, error: { name: 'validation_error', message: 'bad from' } };
        return { data: { id: `em_${sent.length}` }, error: null };
      },
    },
  };
  return { client, sent };
}
const logRow = async (uid: string, kind: string) =>
  (await kit().db.query('select status, attempts, error, provider_id from email_log where user_id = $1 and kind = $2', [uid, kind])).rows[0];

test('sends once per person, kind and period; text and HTML; default sender', async () => {
  const uid = await createUser(kit().db, 'a@example.com');
  const { client, sent } = fakeResend();
  const m = new Mailer({ db: kit().db, client, publicUrl: URL_ });
  expect(await m.send(uid, 'trial_started', 'sub_1', { trialEnd: '2026-10-23T10:00:00Z', interval: 'month' })).toBe('sent');
  expect(await m.send(uid, 'trial_started', 'sub_1', { trialEnd: '2026-10-23T10:00:00Z', interval: 'month' })).toBe('duplicate');
  expect(sent).toHaveLength(1);
  const [payload, opts] = sent[0];
  expect(payload).toMatchObject({ from: DEFAULT_MAIL_FROM, to: 'a@example.com', subject: 'Your Shawarma Pro trial has started' });
  expect(payload.text).toContain('Friday, October 23');
  expect(payload.text).toContain('$12 a month');
  expect(payload.text).toContain(`Manage billing: ${URL_}/billing/manage`);
  expect(payload.html).toContain(`href="${URL_}/billing/manage"`);
  expect(opts?.idempotencyKey).toBe(`trial_started/${uid}/sub_1`);
  expect(await logRow(uid, 'trial_started')).toMatchObject({ status: 'sent', attempts: 1, provider_id: 'em_1' });
  // another period is another email
  expect(await m.send(uid, 'trial_started', 'sub_2')).toBe('sent');
});

test("Resend's error field (it does not throw) and thrown errors are failures, retried up to the limit", async () => {
  const uid = await createUser(kit().db, 'b@example.com');
  const { client, sent } = fakeResend(['error', 'throw', 'error', 'ok']);
  const m = new Mailer({ db: kit().db, client, publicUrl: URL_ });
  expect(await m.send(uid, 'payment_failed', 'k')).toBe('failed');
  expect(await logRow(uid, 'payment_failed')).toMatchObject({ status: 'failed', attempts: 1, error: 'validation_error: bad from' });
  expect(await m.send(uid, 'payment_failed', 'k')).toBe('failed');
  expect(await logRow(uid, 'payment_failed')).toMatchObject({ status: 'failed', attempts: 2, error: 'network down' });
  expect(await m.send(uid, 'payment_failed', 'k')).toBe('failed');
  expect(await m.send(uid, 'payment_failed', 'k')).toBe('sent');
  expect(sent).toHaveLength(4);
  // used up: the mailer gives up (not 'duplicate', so the job keeps the error)
  const v = await createUser(kit().db, 'b2@example.com');
  const m2 = new Mailer({ db: kit().db, client: fakeResend(Array(MAX_ATTEMPTS).fill('error')).client, publicUrl: URL_ });
  for (let i = 0; i < MAX_ATTEMPTS; i++) expect(await m2.send(v, 'payment_failed', 'k')).toBe('failed');
  expect(await m2.send(v, 'payment_failed', 'k')).toBe('gave_up');
});

test('off without RESEND_API_KEY: nothing sent, logged as skipped (and not tried again)', async () => {
  const uid = await createUser(kit().db, 'c@example.com');
  const m = mailerFromEnv(kit().db, URL_, {});
  expect(m.enabled).toBe(false);
  expect(await m.send(uid, 'welcome')).toBe('skipped');
  expect(await m.send(uid, 'welcome')).toBe('duplicate');
  expect(await logRow(uid, 'welcome')).toMatchObject({ status: 'skipped' });
  expect(mailerFromEnv(kit().db, URL_, { RESEND_API_KEY: 're_test_123' }).enabled).toBe(true);
});

test('suspended or deleted accounts get no email', async () => {
  const uid = await createUser(kit().db, 'd@example.com');
  await kit().db.query('update users set suspended_at = now() where id = $1', [uid]);
  const { client, sent } = fakeResend();
  expect(await new Mailer({ db: kit().db, client, publicUrl: URL_ }).send(uid, 'welcome')).toBe('skipped');
  // removed after the email was queued (Delete my account): skipped, not a failure retried
  const gone = await createUser(kit().db, 'gone@example.com');
  await kit().db.query('delete from users where id = $1', [gone]);
  expect(await new Mailer({ db: kit().db, client, publicUrl: URL_ }).send(gone, 'canceled')).toBe('skipped');
  expect(sent).toHaveLength(0);
});

test('every template has text and HTML, escapes, and carries no song content', () => {
  for (const kind of EMAIL_KINDS) {
    const r = renderEmail(kind, { trialEnd: '2026-10-23T00:00:00Z', resetsAt: '2026-11-01T00:00:00Z', graceUntil: '2026-11-08T00:00:00Z', interval: 'year' }, URL_);
    expect(r.subject.length, kind).toBeGreaterThan(5);
    // a sign-in code carries no link at all (nothing to click in an email that looks like a sign-in)
    if (kind === 'sign_in_code') expect(r.html, kind).not.toContain('<a ');
    else expect(r.text, kind).toContain(URL_);
    expect(r.html, kind).toMatch(/^<!doctype html>/);
  }
  expect(renderEmail('trial_ending', { interval: 'year' }, URL_).text).toContain('$120 a year');
  expect(renderEmail('welcome', {}, 'https://x.example/"><script>').html).not.toContain('<script>');
});

test('the send_email job sends a queued email; a failure queues the next try a minute later', async () => {
  const uid = await createUser(kit().db, 'e@example.com');
  const { client, sent } = fakeResend(['error', 'ok']);
  const handlers = { [SEND_EMAIL_JOB]: sendEmailHandler(new Mailer({ db: kit().db, client, publicUrl: URL_ })) };
  await enqueue(kit().db, SEND_EMAIL_JOB, { userId: uid, kind: 'welcome' });
  const quiet = { onError: () => {}, backoffMs: () => 0 };
  await runOnce(kit().db, handlers, quiet);
  const jobs = (await kit().db.query(`select done_at, run_after > now() + interval '50 seconds' as later from jobs order by id`)).rows;
  expect(jobs).toHaveLength(2);
  expect(jobs[1]).toMatchObject({ done_at: null, later: true });
  await kit().db.query('update jobs set run_after = now() where done_at is null');
  await runOnce(kit().db, handlers, quiet);
  expect((await kit().db.query('select count(*)::int as n from jobs where done_at is null')).rows[0].n).toBe(0);
  expect(sent).toHaveLength(2);
  expect(await logRow(uid, 'welcome')).toMatchObject({ status: 'sent', attempts: 2 });
});

test('hourly: trial ending 2 days before, once per trial; skipped once canceled', async () => {
  const db = kit().db;
  const now = new Date('2026-10-20T12:00:00Z');
  const soon = await createUser(db, 'soon@example.com');
  const later = await createUser(db, 'later@example.com');
  const canceled = await createUser(db, 'canceled@example.com');
  const end = new Date('2026-10-22T06:00:00Z');
  await setSubscription(db, soon, { plan: 'pro', status: 'trialing', start: new Date('2026-10-15T06:00:00Z'), end, trialEnd: end });
  await db.query(`insert into funnel_events (user_id, kind, ref, meta) values ($1, 'trial_started', 's', '{"interval":"year"}')`, [soon]);
  await setSubscription(db, later, { plan: 'pro', status: 'trialing', end: new Date('2026-10-25T00:00:00Z'), trialEnd: new Date('2026-10-25T00:00:00Z') });
  await setSubscription(db, canceled, { plan: 'pro', status: 'trialing', end, trialEnd: end, cancelAtPeriodEnd: true });
  const { client, sent } = fakeResend();
  const m = new Mailer({ db, client, publicUrl: URL_ });
  expect(await sendTrialEndingEmails(db, m, now)).toBe(1);
  expect(await sendTrialEndingEmails(db, m, new Date(now.getTime() + 3600_000))).toBe(0);
  expect(sent.map(([p]) => p.to)).toEqual(['soon@example.com']);
  expect(sent[0][0].text).toContain('$120 a year');
});

test('hourly: allowance at 80% and 100%, once per period each', async () => {
  const db = kit().db;
  const now = new Date();
  const uid = await createUser(db, 'spender@example.com');
  const free = await createUser(db, 'free@example.com');
  await setSubscription(db, uid, { plan: 'pro', status: 'active', start: new Date(now.getTime() - 864e5), end: new Date(now.getTime() + 29 * 864e5) });
  await addUsage(db, free, 0.5, now);
  const { client, sent } = fakeResend();
  const m = new Mailer({ db, client, publicUrl: URL_ });
  await addUsage(db, uid, 4, new Date(now.getTime() - 60_000));
  expect(await sendAllowanceEmails(db, m, now)).toBe(0);
  await addUsage(db, uid, 1, new Date(now.getTime() - 30_000));
  expect(await sendAllowanceEmails(db, m, now)).toBe(1);
  expect(await sendAllowanceEmails(db, m, now)).toBe(0);
  await addUsage(db, uid, 1.5, new Date(now.getTime() - 10_000));
  expect(await sendAllowanceEmails(db, m, now)).toBe(1);
  expect(await sendAllowanceEmails(db, m, now)).toBe(0);
  expect(sent.map(([p]) => p.subject)).toEqual(["You've used 80% of this month's chat use", "You've used all of this month's chat use"]);
});

test('the hourly job schedules its next run', async () => {
  const db = kit().db;
  const t = new Date('2026-10-20T12:00:00Z');
  await operatorHourlyHandler(db, mailerFromEnv(db, URL_, {}), () => t)({});
  const r = await db.query('select run_after from jobs where kind = $1', [OPERATOR_HOURLY_JOB]);
  expect(r.rows.map((x) => x.run_after.toISOString())).toEqual(['2026-10-20T13:00:00.000Z']);
});

test('a sign-in code goes out now, to an address with or without an account, each code its own log row', async () => {
  const uid = await createUser(kit().db, 'has@example.com');
  const { client, sent } = fakeResend(['ok', 'ok', 'error']);
  const m = new Mailer({ db: kit().db, client, publicUrl: URL_ });
  expect(await m.sendCode('has@example.com', uid, '1', { code: '012345', minutes: 10 })).toBe('sent');
  expect(await m.sendCode('new@example.com', null, '2', { code: '999999', minutes: 10 })).toBe('sent');
  expect(await m.sendCode('new@example.com', null, '3', { code: '111111', minutes: 10 })).toBe('failed');
  expect(sent.map(([p, o]) => [p.to, p.subject, o?.idempotencyKey])).toEqual([
    ['has@example.com', 'Your Shawarma code: 012345', 'sign_in_code/1'],
    ['new@example.com', 'Your Shawarma code: 999999', 'sign_in_code/2'],
    ['new@example.com', 'Your Shawarma code: 111111', 'sign_in_code/3'],
  ]);
  expect(sent[0][0].text).toBe("Your code to sign in to Shawarma is 012345.\n\nIt works for 10 minutes. If you didn't ask for it, ignore this email: nobody can sign in without the code.\n\n-- Shawarma");
  const rows = (await kit().db.query(`select user_id, period_key, status from email_log where kind = 'sign_in_code' order by id`)).rows;
  expect(rows).toEqual([{ user_id: uid, period_key: '1', status: 'sent' }, { user_id: null, period_key: '2', status: 'sent' }, { user_id: null, period_key: '3', status: 'failed' }]);
  // email off: logged as skipped, nothing sent
  expect(await new Mailer({ db: kit().db, client: null, publicUrl: URL_ }).sendCode('x@example.com', null, '4', { code: '000000' })).toBe('skipped');
});

test('SHAWARMA_DEV_MAIL_DIR files each email under its address instead of sending it', async () => {
  const dir = await tempDir('shawarma-mail-');
  const m = mailerFromEnv(kit().db, URL_, { SHAWARMA_DEV_MAIL_DIR: dir });
  expect(m.enabled).toBe(true);
  expect(await m.sendCode('Dev@Example.com', null, '9', { code: '424242', minutes: 10 })).toBe('sent');
  const mail = JSON.parse(await readFile(path.join(dir, devMailFile('Dev@Example.com')), 'utf8'));
  expect(mail).toMatchObject({ to: 'Dev@Example.com', subject: 'Your Shawarma code: 424242' });
  expect(devMailFile('../../etc/x@y.z')).toBe('.._.._etc_x@y.z.json');
});

test('comp_pro: says until when, adds the note as its own paragraph (escaped), and needs no card', () => {
  const r = renderEmail('comp_pro', { compUntil: '2026-11-24T23:59:59.999Z', note: 'Thanks for <b>testing</b>!' }, URL_);
  expect(r.subject).toBe('Shawarma Pro is on us');
  expect(r.text).toContain('free until Tuesday, November 24');
  expect(r.text).toContain('Thanks for <b>testing</b>!');
  expect(r.html).not.toContain('<b>testing');
  expect(r.text).toContain('no card is needed');
  expect(renderEmail('comp_pro', { compUntil: '2026-11-24T00:00:00Z' }, URL_).text).not.toContain('undefined');
});

// Arabic: emails without a request to answer go in the person's stored language (users.lang).
test("an email goes in the person's stored language: Arabic is right-to-left and links to the /ar pages", async () => {
  const uid = await createUser(kit().db, 'ar@example.com');
  await kit().db.query(`update users set lang = 'ar' where id = $1`, [uid]);
  const { client, sent } = fakeResend();
  const m = new Mailer({ db: kit().db, client, publicUrl: URL_ });
  expect(await m.send(uid, 'trial_started', 'sub_ar', { trialEnd: '2026-10-23T10:00:00Z', interval: 'month' })).toBe('sent');
  const [payload] = sent[0];
  expect(payload.html).toMatch(/^<!doctype html><html lang="ar" dir="rtl"><body dir="rtl"/);
  expect(payload.html).toContain(`href="${URL_}/ar/billing/manage"`);
  expect(payload.text).toContain(`${URL_}/ar/billing/manage`);
  // never chosen: English, left-to-right, the English pages
  const en = await createUser(kit().db, 'en@example.com');
  expect(await m.send(en, 'welcome')).toBe('sent');
  expect(sent[1][0].html).toMatch(/^<!doctype html><html lang="en" dir="ltr">/);
  expect(sent[1][0].text).toContain(`Open Shawarma: ${URL_}/\n`);
});

test('a sign-in code goes in the language of the page that asked for it', async () => {
  const { client, sent } = fakeResend();
  const m = new Mailer({ db: kit().db, client, publicUrl: URL_ });
  expect(await m.sendCode('code-ar@example.com', null, 'c1', { code: '123456', minutes: 10 }, 'ar')).toBe('sent');
  expect(sent[0][0].html).toContain('<html lang="ar" dir="rtl">');
  expect(sent[0][0].text).toContain('123456');
  expect(await m.sendCode('code-en@example.com', null, 'c2', { code: '654321', minutes: 10 })).toBe('sent');
  expect(sent[1][0].html).toContain('<html lang="en" dir="ltr">');
});

test('no email says "song" in English', () => {
  for (const kind of EMAIL_KINDS) {
    for (const trial of [false, true]) {
      const m = renderEmail(kind, { trial, title: 'x', url: 'u', code: '1', note: '' }, URL_);
      expect(`${m.subject}\n${m.text}`, kind).not.toMatch(/\bsongs?\b/i);
    }
  }
});
