// What we remember about an email address after its account is gone (migrations/009_email_history.sql,
// 010, 023): only a one-way fingerprint of the address, whether it was welcomed, whether it had a free trial,
// and how many of the free replies it used. So someone who deletes their account and signs up again is
// not welcomed twice, does not get the free replies again, and is told up front that Pro starts at once
// (Polar refuses a second trial) instead of being promised a trial.
//
// The history belongs to the inbox, not the exact address: a +tag is dropped, and for Gmail the dots too, so new
// accounts made with such variants of one address share its free replies and its trial (personAddress).
import { createHash } from 'node:crypto';
import type { Queryable } from '../db';

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

/** SHA-256 of the exact address, trimmed and lower-cased: what a sign-in code is bound to (auth/emailCode.ts). */
export const emailFingerprint = (email: string) => sha256(email.trim().toLowerCase());

const GMAIL = new Set(['gmail.com', 'googlemail.com']);

/** The inbox an address delivers to: trimmed, lower-cased, without a +tag; for Gmail without dots, at gmail.com. */
export function personAddress(email: string): string {
  const e = email.trim().toLowerCase();
  const at = e.indexOf('@');
  if (at < 0) return e;
  const local = e.slice(0, at).replace(/^([^+]+)\+.*$/, '$1');
  const domain = e.slice(at + 1);
  return GMAIL.has(domain) ? `${local.replaceAll('.', '')}@gmail.com` : `${local}@${domain}`;
}

/** The history's key: SHA-256 of personAddress (migration 023 moved the rows there were onto it). */
export const personFingerprint = (email: string) => sha256(personAddress(email));

/** personFingerprint in SQL, of the address in column `col` (the same steps; tested against the TypeScript). */
export const fingerprintSql = (col: string) => {
  const e = `lower(trim(${col}))`;
  const local = `regexp_replace(split_part(${e}, '@', 1), '^([^+]+)\\+.*$', '\\1')`;
  const domain = `split_part(${e}, '@', 2)`;
  return `encode(sha256(convert_to(case when ${domain} in ('gmail.com', 'googlemail.com') then replace(${local}, '.', '') || '@gmail.com'
    else ${local} || '@' || ${domain} end, 'UTF8')), 'hex')`;
};

/** Marks the address welcomed; true when it had not been (so the welcome email goes out now). */
export async function claimWelcome(db: Queryable, email: string, at: Date): Promise<boolean> {
  const r = await db.query(
    `insert into email_history (email_hash, welcomed_at) values ($1, $2)
     on conflict (email_hash) do update set welcomed_at = $2 where email_history.welcomed_at is null
     returning 1`,
    [personFingerprint(email), at],
  );
  return (r.rowCount ?? 0) > 0;
}

/** Records that this person's address has had Pro's free trial. */
export async function noteTrial(db: Queryable, userId: string, at: Date): Promise<void> {
  await db.query(
    `insert into email_history (email_hash, trial_at)
     select ${fingerprintSql('email')}, $2 from users where id = $1
     on conflict (email_hash) do update set trial_at = coalesce(email_history.trial_at, $2)`,
    [userId, at],
  );
}

/**
 * Takes back a note that was written at exactly `at` (a named test's join, operator/namedTests.ts): the person was
 * added by mistake and taken out again at once, so the test was never their free time. A note from any other moment
 * (their own trial, an earlier account) stays. True when a note was taken back.
 */
export async function unnoteTrial(db: Queryable, userId: string, at: Date): Promise<boolean> {
  const r = await db.query(
    `update email_history h set trial_at = null from users u
      where u.id = $1 and h.email_hash = ${fingerprintSql('u.email')} and h.trial_at = $2`,
    [userId, at],
  );
  return (r.rowCount ?? 0) > 0;
}

/** Whether this person (this account, or an earlier one with the same address) has had a free trial. */
export async function trialUsed(db: Queryable, userId: string): Promise<boolean> {
  const r = await db.query<{ used: boolean }>(
    `select exists (select 1 from funnel_events where user_id = $1 and kind = 'trial_started')
         or exists (select 1 from users u join email_history h on h.email_hash = ${fingerprintSql('u.email')}
                    where u.id = $1 and h.trial_at is not null) as used`,
    [userId],
  );
  return r.rows[0]?.used ?? false;
}
