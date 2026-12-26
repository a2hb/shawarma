// Transactional email through Resend (RESEND_API_KEY; MAIL_FROM). Without a key nothing is sent and each
// email is logged as skipped. Every email is at most once per (person, kind, period key): email_log is
// claimed before sending, so a retried job, a second server or the hourly scan never sends it twice.
// Resend's SDK reports failures in its `error` field instead of throwing; both are handled. A failed
// email is tried again up to MAX_ATTEMPTS times in all (the send_email job spreads them over about a day,
// email/jobs.ts RETRY_DELAYS_MS). A row left 'sending' by a crash is taken over once it is STALE_SENDING_MS
// old; Resend's idempotency key keeps that from sending twice.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Resend } from 'resend';
import type { Queryable } from '../db';
import { log } from '../log';
import type { Lang } from '@shawarma/shared';
import { langOf } from '../i18n';
import { renderEmail, type EmailData, type EmailKind, type Rendered } from './templates';

export const DEFAULT_MAIL_FROM = 'Shawarma <shawarma@example.com>';
export const MAX_ATTEMPTS = 6;
/** A 'sending' row older than this was left by a process that died mid-send (the job queue's lock timeout). */
export const STALE_SENDING_MS = 10 * 60_000;

/** The part of Resend's client used here (tests pass a fake). */
export interface MailClient {
  emails: {
    send(
      payload: { from: string; to: string; subject: string; text: string; html: string; headers?: Record<string, string> },
      options?: { idempotencyKey?: string },
    ): Promise<{ data: { id: string } | null; error: { message: string; name?: string } | null }>;
  };
}

/** `gave_up`: the email failed MAX_ATTEMPTS times and is not tried again. */
export type SendResult = 'sent' | 'skipped' | 'duplicate' | 'failed' | 'gave_up';

export interface MailerOptions {
  db: Queryable;
  /** null: email is off (RESEND_API_KEY unset). */
  client: MailClient | null;
  from?: string;
  /** PUBLIC_URL: links in the emails. */
  publicUrl: string;
}

export class Mailer {
  readonly enabled: boolean;
  constructor(private o: MailerOptions) { this.enabled = Boolean(o.client); }

  /** The database the email log is in. */
  get db(): Queryable { return this.o.db; }

  /** Sends `kind` to `userId` unless it was already sent (or skipped) for `periodKey`. */
  send(userId: string, kind: EmailKind, periodKey = '', data: EmailData = {}): Promise<SendResult> {
    return this.deliver(userId, kind, periodKey, (lang) => renderEmail(kind, data, this.o.publicUrl, lang));
  }

  /**
   * Sends an email that is rendered by its own module (the come-back mails, email/comeback.ts: `logKind` is
   * comeback_day1 and so on), with its own headers (List-Unsubscribe). Claimed in email_log like every email: at
   * most once per (person, kind, period key).
   */
  sendRendered(userId: string, logKind: string, periodKey: string, render: (lang: Lang) => Rendered & { headers?: Record<string, string> }): Promise<SendResult> {
    return this.deliver(userId, logKind, periodKey, render);
  }

  private async deliver(userId: string, kind: string, periodKey: string, render: (lang: Lang) => Rendered & { headers?: Record<string, string> }): Promise<SendResult> {
    const { db } = this.o;
    // an account deleted after the email was queued: nothing to send, and no log row can point at it
    if (!(await db.query('select 1 from users where id = $1', [userId])).rowCount) return 'skipped';
    // a new row, or one that failed with tries left, or one left 'sending' by a process that died mid-send
    const claimed = await db.query<{ id: number }>(
      `insert into email_log (user_id, kind, period_key, status, attempts, claimed_at) values ($1, $2, $3, 'sending', 1, now())
       on conflict (user_id, kind, period_key) do update set status = 'sending', attempts = email_log.attempts + 1, error = null, claimed_at = now()
         where email_log.attempts < $4 and (email_log.status = 'failed'
           or (email_log.status = 'sending' and coalesce(email_log.claimed_at, email_log.created_at) < now() - make_interval(secs => $5::double precision / 1000)))
       returning id`,
      [userId, kind, periodKey, MAX_ATTEMPTS, STALE_SENDING_MS],
    );
    const id = claimed.rows[0]?.id;
    if (id === undefined) {
      const prev = await db.query<{ status: string }>('select status from email_log where user_id = $1 and kind = $2 and period_key = $3', [userId, kind, periodKey]);
      return prev.rows[0]?.status === 'failed' ? 'gave_up' : 'duplicate';
    }
    const mark = (status: 'sent' | 'failed' | 'skipped', extra: { error?: string; providerId?: string } = {}) =>
      db.query('update email_log set status = $2, error = $3, provider_id = $4, sent_at = case when $2 = \'sent\' then now() else sent_at end where id = $1',
        [id, status, extra.error?.slice(0, 1000) ?? null, extra.providerId ?? null]);

    // in the person's stored language (users.lang; never chosen: English)
    const u = await db.query<{ email: string; deleted_at: Date | null; suspended_at: Date | null; lang: string | null }>(
      'select email, deleted_at, suspended_at, lang from users where id = $1', [userId]);
    const user = u.rows[0];
    if (!user || user.deleted_at || user.suspended_at) { await mark('skipped', { error: 'account gone or suspended' }); return 'skipped'; }
    if (!this.o.client) {
      await mark('skipped', { error: 'email off (RESEND_API_KEY unset)' });
      log.debug('email skipped (off)', { kind });
      return 'skipped';
    }
    const m = render(langOf(user.lang));
    let error: string | null = null;
    let providerId: string | undefined;
    try {
      const r = await this.o.client.emails.send(
        { from: this.o.from ?? DEFAULT_MAIL_FROM, to: user.email, subject: m.subject, text: m.text, html: m.html, ...(m.headers ? { headers: m.headers } : {}) },
        { idempotencyKey: `${kind}/${userId}/${periodKey}`.slice(0, 256) },
      );
      if (r.error) error = `${r.error.name ? `${r.error.name}: ` : ''}${r.error.message}`;
      else providerId = r.data?.id;
    } catch (e) {
      error = (e as Error).message || String(e);
    }
    if (error !== null) {
      await mark('failed', { error });
      log.warn('email not sent', { kind, error });
      return 'failed';
    }
    await mark('sent', providerId ? { providerId } : {});
    log.info('email sent', { kind });
    return 'sent';
  }

  /**
   * Sends one rendered email to an address that may have no account (trackMail/), which keeps its own ledger: nothing is
   * written here. `key`: the provider sends one mail per key.
   */
  async sendTo(to: string, m: Rendered & { headers?: Record<string, string> }, key: string): Promise<{ id?: string; error?: string }> {
    if (!this.o.client) return { error: 'email off (RESEND_API_KEY unset)' };
    try {
      const r = await this.o.client.emails.send(
        { from: this.o.from ?? DEFAULT_MAIL_FROM, to, subject: m.subject, text: m.text, html: m.html, ...(m.headers ? { headers: m.headers } : {}) },
        { idempotencyKey: key.slice(0, 256) },
      );
      return r.error ? { error: `${r.error.name ? `${r.error.name}: ` : ''}${r.error.message}` } : { id: r.data?.id };
    } catch (e) { return { error: (e as Error).message || String(e) }; }
  }

  /**
   * Sends a sign-in code to `to` now (the person is waiting for it), whether or not the address has an
   * account yet. Logged in email_log like every email (`userId` when there is an account, so it shows in
   * that person's data); `key` is the code's own id, so each code is its own row.
   */
  sendCode(to: string, userId: string | null, key: string, data: Pick<EmailData, 'code' | 'minutes'>, lang: Lang = 'en'): Promise<'sent' | 'skipped' | 'failed'> {
    return this.sendNow('sign_in_code', to, userId, key, data, lang);
  }

  /** Sends a "Send to my laptop" link (auth/laptopLink.ts) to `to` now, as sendCode does; `key` is the link's own id. */
  sendLaptopLink(to: string, userId: string | null, key: string, data: Pick<EmailData, 'title' | 'url' | 'days'>, lang: Lang = 'en'): Promise<'sent' | 'skipped' | 'failed'> {
    return this.sendNow('laptop_link', to, userId, key, data, lang);
  }

  /**
   * An email the person is waiting for, sent at once to an address that may have no account yet; in `lang`, the
   * language of the page they asked from.
   */
  private async sendNow(kind: 'sign_in_code' | 'laptop_link', to: string, userId: string | null, key: string, data: EmailData, lang: Lang): Promise<'sent' | 'skipped' | 'failed'> {
    const { db } = this.o;
    const claimed = await db.query<{ id: number }>(
      `insert into email_log (user_id, kind, period_key, status, attempts) values ($1, $2, $3, 'sending', 1) returning id`,
      [userId, kind, key],
    );
    const id = claimed.rows[0].id;
    const mark = (status: 'sent' | 'failed' | 'skipped', extra: { error?: string; providerId?: string } = {}) =>
      db.query('update email_log set status = $2, error = $3, provider_id = $4, sent_at = case when $2 = \'sent\' then now() else sent_at end where id = $1',
        [id, status, extra.error?.slice(0, 1000) ?? null, extra.providerId ?? null]);
    if (!this.o.client) {
      await mark('skipped', { error: 'email off (RESEND_API_KEY unset)' });
      return 'skipped';
    }
    const m = renderEmail(kind, data, this.o.publicUrl, lang);
    let error: string | null = null;
    let providerId: string | undefined;
    try {
      const r = await this.o.client.emails.send(
        { from: this.o.from ?? DEFAULT_MAIL_FROM, to, subject: m.subject, text: m.text, html: m.html },
        { idempotencyKey: `${kind}/${key}`.slice(0, 256) },
      );
      if (r.error) error = `${r.error.name ? `${r.error.name}: ` : ''}${r.error.message}`;
      else providerId = r.data?.id;
    } catch (e) {
      error = (e as Error).message || String(e);
    }
    if (error !== null) {
      await mark('failed', { error });
      log.warn('email not sent', { kind, error });
      return 'failed';
    }
    await mark('sent', providerId ? { providerId } : {});
    log.info('email sent', { kind });
    return 'sent';
  }
}

/**
 * A Mailer from RESEND_API_KEY and MAIL_FROM; email is off when the key is unset. SHAWARMA_DEV_MAIL_DIR (local
 * runs only: config refuses it on a public PUBLIC_URL) writes each email to a file there instead of sending it,
 * so the e2e and a local hosted run can read sign-in codes.
 */
export function mailerFromEnv(db: Queryable, publicUrl: string, env: NodeJS.ProcessEnv = process.env): Mailer {
  const key = env.RESEND_API_KEY?.trim();
  const devDir = env.SHAWARMA_DEV_MAIL_DIR?.trim();
  return new Mailer({
    db,
    client: devDir ? devMailClient(devDir) : key ? new Resend(key) as unknown as MailClient : null,
    from: env.MAIL_FROM?.trim() || DEFAULT_MAIL_FROM,
    publicUrl,
  });
}

/** The address an email in a dev mail directory is filed under (devMailClient): lower-cased, safe as a file name. */
export const devMailFile = (to: string) => `${to.trim().toLowerCase().replace(/[^a-z0-9@._+-]/g, '_')}.json`;

/** A MailClient that writes each email to `<dir>/<address>.json` (the newest one per address) instead of sending it. */
export function devMailClient(dir: string): MailClient {
  let n = 0;
  return {
    emails: {
      async send(payload) {
        await mkdir(dir, { recursive: true });
        await writeFile(path.join(dir, devMailFile(payload.to)), JSON.stringify({ ...payload, at: new Date().toISOString() }, null, 2));
        return { data: { id: `dev_${++n}` }, error: null };
      },
    },
  };
}
