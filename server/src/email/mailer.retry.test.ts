// Email retries that last through a real outage and a 'sending' row left by a crash. Test addresses only; the fake
// client never sends anything.
import { expect, test } from 'vitest';
import { createUser } from '../billing/testing';
import { enqueue, runOnce } from '../jobs/queue';
import { useKit } from '../testkit';
import { SEND_EMAIL_JOB, sendEmailHandler } from './jobs';
import { Mailer, MAX_ATTEMPTS, type MailClient } from './mailer';

const kit = useKit();
const URL_ = 'https://shawarma.example';

function fakeResend(results: ('ok' | 'error')[] = []) {
  const sent: string[] = [];
  const client: MailClient = {
    emails: {
      async send(p) {
        sent.push(p.to);
        const r = results.shift() ?? 'ok';
        if (r === 'error') return { data: null, error: { name: 'rate_limit_exceeded', message: 'slow down' } };
        return { data: { id: `em_${sent.length}` }, error: null };
      },
    },
  };
  return { client, sent };
}

test('a failed send_email job is tried again minutes and hours later, not used up in seconds', async () => {
  const db = kit().db;
  const uid = await createUser(db, 'maker+p049@example.com');
  // Resend is down for the first five tries
  const { client, sent } = fakeResend(['error', 'error', 'error', 'error', 'error', 'ok']);
  const handlers = { [SEND_EMAIL_JOB]: sendEmailHandler(new Mailer({ db, client, publicUrl: URL_ })) };
  await enqueue(db, SEND_EMAIL_JOB, { userId: uid, kind: 'payment_failed', key: 'sub_1/x', data: { graceUntil: '2026-11-20T00:00:00Z' } });
  const quiet = { onError: () => {}, backoffMs: () => 0 };
  const delays: number[] = [];
  for (let i = 0; i < 12 && sent.length < 6; i++) {
    // whatever is waiting is made due now (the test does not wait for real minutes)
    const due = await db.query<{ wait: number }>(
      `select extract(epoch from (run_after - now()))::float8 as wait from jobs where kind = $1 and done_at is null order by id desc limit 1`, [SEND_EMAIL_JOB]);
    if (due.rows[0]) delays.push(due.rows[0].wait);
    await db.query(`update jobs set run_after = now() where kind = $1 and done_at is null`, [SEND_EMAIL_JOB]);
    await runOnce(db, handlers, quiet);
  }
  expect(sent).toHaveLength(6);
  expect(MAX_ATTEMPTS).toBeGreaterThanOrEqual(6);
  // after the first failure the next try waits at least a minute; the waits grow
  expect(delays.slice(1).every((d) => d >= 50)).toBe(true);
  expect(Math.max(...delays)).toBeGreaterThanOrEqual(3600 - 10);
  const row = (await db.query('select status from email_log where user_id = $1', [uid])).rows[0];
  expect(row.status).toBe('sent');
});

test('when the mailer gives up for good the job keeps an error (it is not marked done as a duplicate)', async () => {
  const db = kit().db;
  const uid = await createUser(db, 'maker+b049b@example.com');
  await db.query(`insert into email_log (user_id, kind, period_key, status, attempts, error) values ($1, 'canceled', 'k', 'failed', $2, 'down')`, [uid, MAX_ATTEMPTS]);
  const { client, sent } = fakeResend();
  const m = new Mailer({ db, client, publicUrl: URL_ });
  expect(await m.send(uid, 'canceled', 'k')).toBe('gave_up');
  const handlers = { [SEND_EMAIL_JOB]: sendEmailHandler(m) };
  await enqueue(db, SEND_EMAIL_JOB, { userId: uid, kind: 'canceled', key: 'k' });
  await runOnce(db, handlers, { onError: () => {}, backoffMs: () => 0 });
  const job = (await db.query('select done_at, last_error from jobs where kind = $1', [SEND_EMAIL_JOB])).rows[0];
  expect(job.done_at).toBeNull();
  expect(job.last_error).toMatch(/gave up/);
  expect(sent).toHaveLength(0);
});

test("a 'sending' row left by a crash is taken over once it is stale; a fresh one is not", async () => {
  const db = kit().db;
  const uid = await createUser(db, 'maker+p125@example.com');
  const { client, sent } = fakeResend();
  const m = new Mailer({ db, client, publicUrl: URL_ });
  // a send in progress right now (another worker): not taken over
  await db.query(`insert into email_log (user_id, kind, period_key, status, attempts, claimed_at) values ($1, 'comp_pro', 'fresh', 'sending', 1, now())`, [uid]);
  expect(await m.send(uid, 'comp_pro', 'fresh')).toBe('duplicate');
  // killed 20 minutes ago mid-send: sent now
  await db.query(`insert into email_log (user_id, kind, period_key, status, attempts, claimed_at) values ($1, 'comp_pro', 'stale', 'sending', 1, now() - interval '20 minutes')`, [uid]);
  expect(await m.send(uid, 'comp_pro', 'stale', { compUntil: '2026-11-30T00:00:00Z' })).toBe('sent');
  // a row from before the claimed_at column: its created_at counts
  await db.query(`insert into email_log (user_id, kind, period_key, status, attempts, created_at) values ($1, 'comp_pro', 'old', 'sending', 1, now() - interval '1 hour')`, [uid]);
  expect(await m.send(uid, 'comp_pro', 'old', { compUntil: '2026-11-30T00:00:00Z' })).toBe('sent');
  expect(sent).toHaveLength(2);
});
