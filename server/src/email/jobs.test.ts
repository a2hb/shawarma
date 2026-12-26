// The hourly email scan: the trial-ending price follows the current billing interval.
import { expect, test } from 'vitest';
import { createUser, setSubscription } from '../billing/testing';
import { useKit } from '../testkit';
import { sendTrialEndingEmails } from './jobs';
import { Mailer, type MailClient } from './mailer';

const kit = useKit();
const URL_ = 'https://shawarma.example';

function fakeResend() {
  const sent: { to: string; text: string }[] = [];
  const client: MailClient = { emails: { async send(p) { sent.push(p); return { data: { id: `em_${sent.length}` }, error: null }; } } };
  return { client, sent };
}

test('trial ending quotes the interval the person is on now, not the one the trial started on', async () => {
  const db = kit().db;
  const now = new Date('2026-10-20T12:00:00Z');
  const uid = await createUser(db, 'maker+p053@example.com');
  const end = new Date('2026-10-22T06:00:00Z');
  await setSubscription(db, uid, { plan: 'pro', status: 'trialing', start: new Date('2026-10-15T06:00:00Z'), end, trialEnd: end });
  // started monthly, switched to yearly during the trial
  await db.query(`insert into funnel_events (user_id, kind, ref, meta) values ($1, 'trial_started', 's', '{"interval":"month"}')`, [uid]);
  await db.query(`update subscriptions set billing_interval = 'year' where user_id = $1`, [uid]);
  const { client, sent } = fakeResend();
  expect(await sendTrialEndingEmails(db, new Mailer({ db, client, publicUrl: URL_ }), now)).toBe(1);
  expect(sent[0].text).toContain('$120 a year');
  expect(sent[0].text).not.toContain('$12 a month');
});

test('a trial that started on the riyal price: trial ending says SAR 49 with VAT inside; after a switch to yearly, the yearly dollar price', async () => {
  const db = kit().db;
  const now = new Date('2026-11-20T12:00:00Z');
  const end = new Date('2026-11-22T06:00:00Z');
  const sar = await createUser(db, 'maker+sar@example.com');
  const moved = await createUser(db, 'maker+sar-year@example.com');
  for (const uid of [sar, moved]) {
    await setSubscription(db, uid, { plan: 'pro', status: 'trialing', start: new Date('2026-11-15T06:00:00Z'), end, trialEnd: end });
    await db.query(`insert into funnel_events (user_id, kind, ref, meta) values ($1, 'trial_started', 's', '{"interval":"month","currency":"sar","amount":4900}')`, [uid]);
    await db.query(`update subscriptions set billing_interval = $2 where user_id = $1`, [uid, uid === sar ? 'month' : 'year']);
  }
  const { client, sent } = fakeResend();
  expect(await sendTrialEndingEmails(db, new Mailer({ db, client, publicUrl: URL_ }), now)).toBe(2);
  const text = (to: string) => sent.find((m) => m.to === to)!.text;
  expect(text('maker+sar@example.com')).toContain('SAR 49 a month, VAT included');
  expect(text('maker+sar@example.com')).not.toContain('$');
  expect(text('maker+sar-year@example.com')).toContain('$120 a year');
});
