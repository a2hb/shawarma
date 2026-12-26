// 7 days before a comped Pro grant ends, the status carries the end date (for the in-app note) and one email goes to
// people who were told about the grant by email (and are not on the do-not-contact list). Only the fake mail client
// is used; nothing is sent.
import { Hono } from 'hono';
import { expect, test } from 'vitest';
import type { AppEnv } from '../auth/context';
import { FakePolarApi } from '../billing/polar';
import { registerBilling, type BillingStatus } from '../billing/routes';
import { createUser, setSubscription } from '../billing/testing';
import { useKit } from '../testkit';
import { COMP_ENDING_NOTICE_MS, sendCompEndingEmails } from './jobs';
import { Mailer, type MailClient } from './mailer';
import { EMAIL_KINDS, renderEmail } from './templates';

const kit = useKit();
const URL_ = 'https://shawarma.example';
const DAY = 864e5;

function fakeResend() {
  const sent: { to: string; subject: string; text: string }[] = [];
  const client: MailClient = { emails: { async send(p) { sent.push(p); return { data: { id: `em_${sent.length}` }, error: null }; } } };
  return { client, sent };
}
async function comp(email: string, until: Date, told = true) {
  const db = kit().db;
  const u = await createUser(db, email);
  await db.query(`insert into plan_overrides (user_id, until, created_by) values ($1, $2, 'maker@example.com')`, [u, until]);
  if (told) await db.query(`insert into email_log (user_id, kind, period_key, status, attempts) values ($1, 'comp_pro', $2, 'sent', 1)`, [u, until.toISOString().slice(0, 10)]);
  return u;
}

test('one grant-end email 7 days before, with the end date, only to people told about the grant', async () => {
  const db = kit().db;
  const now = new Date('2026-11-20T12:00:00Z');
  const until = new Date('2026-11-24T23:59:59.999Z');
  await comp('maker@example.com', until);
  await comp('maker+later@example.com', new Date(now.getTime() + COMP_ENDING_NOTICE_MS + DAY));
  await comp('maker+silent@example.com', until, false);
  const optedOut = await comp('maker+stop@example.com', until);
  await db.query(`insert into operator_mail_dnc (address, reason, source, added_at) values ('maker+stop@example.com', 'asked', 'opt-out', now())`);
  // now paying: no email about the comp ending
  const payer = await comp('maker+payer@example.com', until);
  await setSubscription(db, payer, { plan: 'pro', status: 'active', start: new Date('2026-11-10T00:00:00Z'), end: new Date('2026-12-10T00:00:00Z') });

  const { client, sent } = fakeResend();
  const m = new Mailer({ db, client, publicUrl: URL_ });
  expect(await sendCompEndingEmails(db, m, now)).toBe(1);
  expect(await sendCompEndingEmails(db, m, new Date(now.getTime() + 3600_000))).toBe(0);
  expect(sent.map((s) => s.to)).toEqual(['maker@example.com']);
  expect(sent[0].subject).toContain('November 24');
  expect(sent[0].text).toContain('Tuesday, November 24');
  expect(sent[0].text).not.toMatch(/song|discount|%/i);
  expect(optedOut).toBeTruthy();
});

test('the email reads in plain English and in Saudi Arabic, with no price offer', () => {
  expect(EMAIL_KINDS).toContain('comp_ending');
  const en = renderEmail('comp_ending', { compUntil: '2026-11-24T23:59:59Z' }, URL_, 'en');
  expect(en.subject).toBe('Your free Shawarma Pro ends on November 24');
  expect(en.text).toContain('your account goes back to Free');
  const ar = renderEmail('comp_ending', { compUntil: '2026-11-24T23:59:59Z' }, URL_, 'ar');
  expect(ar.html).toContain('dir="rtl"');
  expect(ar.text).not.toContain('أغنية');
  expect(ar.text).toContain('المجاني');
});

test('the billing status gives the comp end date for the in-app note', async () => {
  const db = kit().db;
  const until = new Date(Date.now() + 5 * DAY);
  const u = await comp('maker+note@example.com', until);
  const app = new Hono<AppEnv>();
  app.use('/api/*', async (c, next) => { c.set('user', { id: u, email: 'maker+note@example.com', name: 'T', avatarUrl: null }); await next(); });
  registerBilling(app, { db, polar: new FakePolarApi(), webhookSecret: 'whsec_dGVzdA==', products: { month: 'm', year: 'y' }, publicUrl: URL_ });
  const s = (await (await app.request('/api/billing/status')).json()) as BillingStatus;
  expect(s).toMatchObject({ plan: 'pro', comp: true, compEndsAt: until.toISOString() });
});
