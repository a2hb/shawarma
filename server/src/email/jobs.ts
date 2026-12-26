// Email through the jobs queue: `send_email` jobs (queued by the sign-in callback and the plan sync, so a
// slow or failing Resend never holds up a webhook) and the hourly `operator_hourly` scan for the emails
// that depend on time or spend: trial ending (2 days before, once per trial), allowance at 80% and
// 100% (once per allowance period), and a comped Pro grant ending (7 days before, once per grant).
import { enqueueMachineRuns, type MachineName } from '../machines/jobs';
import type { Db, Queryable } from '../db';
import { enqueue, type JobHandler } from '../jobs/queue';
import { checkAllowance } from '../billing/allowance';
import { log } from '../log';
import { MAX_ATTEMPTS, type Mailer } from './mailer';
import type { EmailData, EmailKind } from './templates';

export const SEND_EMAIL_JOB = 'send_email';
export const OPERATOR_HOURLY_JOB = 'operator_hourly';
export const TRIAL_ENDING_NOTICE_MS = 2 * 24 * 60 * 60 * 1000;
/** The grant-end reminder goes this long before a comped Pro grant ends. */
export const COMP_ENDING_NOTICE_MS = 7 * 24 * 60 * 60 * 1000;

export interface SendEmailPayload { userId: string; kind: EmailKind; key?: string; data?: EmailData }

/** Queues an email (inside the caller's transaction when given a client). */
export const queueEmail = (db: Queryable, p: SendEmailPayload) => enqueue(db, SEND_EMAIL_JOB, p);

/**
 * Waits before the next try of an email that failed, by the tries made so far (1-based): a Resend outage of
 * minutes or hours is outlasted (the job queue's own backoff is seconds). MAX_ATTEMPTS tries in all.
 */
export const RETRY_DELAYS_MS = [60_000, 10 * 60_000, 60 * 60_000, 6 * 60 * 60_000, 24 * 60 * 60_000];

export function sendEmailHandler(mailer: Mailer): JobHandler {
  return async (p: SendEmailPayload) => {
    const r = await mailer.send(p.userId, p.kind, p.key ?? '', p.data ?? {});
    // the mailer stopped trying: the job keeps the error (the queue reports it), so it is not lost silently
    if (r === 'gave_up') throw new Error(`email ${p.kind} gave up after ${MAX_ATTEMPTS} tries`);
    if (r !== 'failed') return;
    const q = mailer.db;
    const row = await q.query<{ attempts: number }>(
      'select attempts from email_log where user_id = $1 and kind = $2 and period_key = $3', [p.userId, p.kind, p.key ?? '']);
    const tries = row.rows[0]?.attempts ?? 1;
    if (tries >= MAX_ATTEMPTS) throw new Error(`email ${p.kind} gave up after ${MAX_ATTEMPTS} tries`);
    // a new job for the next try, later; this one is done
    const wait = RETRY_DELAYS_MS[Math.min(tries, RETRY_DELAYS_MS.length) - 1];
    await enqueue(q, SEND_EMAIL_JOB, p, new Date(Date.now() + wait));
    log.warn('email not sent; tried again later', { kind: p.kind, tries, waitMs: wait });
  };
}

/** Trial-ending emails for trials that end within two days. Returns how many were sent. */
export async function sendTrialEndingEmails(db: Db, mailer: Mailer, now = new Date()): Promise<number> {
  const r = await db.query<{ user_id: string; trial_end: Date; interval: string | null; started: { interval?: string; currency?: string; amount?: number } | null }>(
    `select s.user_id, s.trial_end,
       -- the trial's start: its interval, and the charge when Polar said it is not in US dollars (billing/sync.ts)
       (select f.meta from funnel_events f where f.user_id = s.user_id and f.kind = 'trial_started' order by f.id desc limit 1) as started,
       -- the interval the person is on now (a switch during the trial changes it); the trial's start as a fallback
       coalesce(s.billing_interval,
         (select f.meta->>'interval' from funnel_events f where f.user_id = s.user_id and f.kind = 'trial_started' order by f.id desc limit 1)) as interval
     from subscriptions s
     where s.plan = 'pro' and s.status = 'trialing' and not s.cancel_at_period_end
       and s.trial_end > $1 and s.trial_end <= $2`,
    [now, new Date(now.getTime() + TRIAL_ENDING_NOTICE_MS)],
  );
  let sent = 0;
  for (const row of r.rows) {
    const interval = row.interval === 'month' || row.interval === 'year' ? row.interval : undefined;
    // the charge noted at the trial's start holds only while the person is still on that interval
    const st = row.started;
    const charge = st && interval && st.interval === interval && typeof st.currency === 'string' && typeof st.amount === 'number'
      ? { currency: st.currency, amount: st.amount } : undefined;
    const res = await mailer.send(row.user_id, 'trial_ending', row.trial_end.toISOString(), { trialEnd: row.trial_end.toISOString(), ...(interval ? { interval } : {}), ...(charge ? { charge } : {}) });
    if (res === 'sent') sent++;
  }
  return sent;
}

/**
 * Grant-end reminders: one email per grant end date, 7 days before a comped Pro grant ends, to people who opted in
 * to hearing about it: the operator told them about the grant by email (comp_pro, sent for the same end date), and
 * they are not on the do-not-contact list. Not to anyone who is paying (or on a trial, or past due) by then. Returns
 * how many were sent.
 */
export async function sendCompEndingEmails(db: Db, mailer: Mailer, now = new Date()): Promise<number> {
  const r = await db.query<{ user_id: string; until: Date }>(
    `select o.user_id, o.until from plan_overrides o join users u on u.id = o.user_id
     left join subscriptions s on s.user_id = o.user_id
     where o.until > $1 and o.until <= $2 and u.deleted_at is null
       -- a named test's grant has its own notice: the banner from day 1 and the last-day mail (email/testEnd.ts)
       and o.test_id is null
       and not (coalesce(s.plan, 'free') = 'pro' and s.status in ('active', 'trialing', 'past_due'))
       and exists (select 1 from email_log l where l.user_id = o.user_id and l.kind = 'comp_pro' and l.status = 'sent'
                   and l.period_key = to_char(o.until at time zone 'utc', 'YYYY-MM-DD'))
       and not exists (select 1 from operator_mail_dnc d where d.address = lower(u.email::text))`,
    [now, new Date(now.getTime() + COMP_ENDING_NOTICE_MS)],
  );
  let sent = 0;
  for (const row of r.rows) {
    const res = await mailer.send(row.user_id, 'comp_ending', row.until.toISOString().slice(0, 10), { compUntil: row.until.toISOString() });
    if (res === 'sent') sent++;
  }
  return sent;
}

/** Allowance emails (80%, 100%) for people who used AI in the last two hours. Returns how many were sent. */
export async function sendAllowanceEmails(db: Db, mailer: Mailer, now = new Date()): Promise<number> {
  const r = await db.query<{ user_id: string }>(
    'select distinct user_id from usage_events where created_at >= $1 and created_at <= $2',
    [new Date(now.getTime() - 2 * 60 * 60 * 1000), now],
  );
  let sent = 0;
  for (const { user_id } of r.rows) {
    const a = await checkAllowance(db, user_id, now);
    if (a.allowanceUsd <= 0) continue;
    const key = a.periodStart.toISOString();
    const data: EmailData = { resetsAt: a.resetsAt.toISOString(), trial: a.trial, ...(a.trialEndsAt ? { trialEnd: a.trialEndsAt.toISOString() } : {}) };
    const used = a.spentUsd / a.allowanceUsd;
    if (used >= 1) {
      if ((await mailer.send(user_id, 'allowance_100', key, data)) === 'sent') sent++;
    } else if (used >= 0.8) {
      if ((await mailer.send(user_id, 'allowance_80', key, data)) === 'sent') sent++;
    }
  }
  return sent;
}

/**
 * The hourly scan; schedules its next run an hour later. `comeback`: the come-back mail machine (email/comeback.ts),
 * run last and on its own, so a fault in it never holds back the emails above. `testEnd`: a named test's last-day
 * mail, also on its own.
 */
export function operatorHourlyHandler(db: Db, mailer: Mailer, now: () => Date = () => new Date(), comeback?: (o: { signal?: AbortSignal }) => Promise<unknown>,
  testEnd?: (o: { signal?: AbortSignal }) => Promise<unknown>, machinesOn?: () => readonly MachineName[]): JobHandler {
  return async (_payload, ctx) => {
    const t = now();
    try {
      await sendTrialEndingEmails(db, mailer, t);
      await sendAllowanceEmails(db, mailer, t);
      await sendCompEndingEmails(db, mailer, t);
    } catch (e) {
      log.warn('hourly email scan failed', { err: e });
    }
    // a named test's last-day mail (email/testEnd.ts): before the come-back mails, so the day's shared room goes to it first
    if (testEnd) {
      try { await testEnd({ signal: ctx?.signal }); } catch (e) { log.warn('test-end mail run failed', { err: e }); }
    }
    if (comeback) {
      try { await comeback({ signal: ctx?.signal }); } catch (e) { log.warn('come-back mail run failed', { err: e }); }
    }
    // the machines that are on (daily track, library, loop pack): only their runs are added here; each runs as its
    // own job in the machines' worker, with its own lock and time budget (machines/jobs.ts), never inside this scan
    const on = machinesOn?.() ?? [];
    if (on.length) {
      try { await enqueueMachineRuns(db, on); } catch (e) { log.warn('could not add the machines\' runs', { err: e }); }
    }
    await enqueue(db, OPERATOR_HOURLY_JOB, {}, new Date(t.getTime() + 60 * 60 * 1000));
  };
}
