// Sign-in with a code sent by email: for TikTok's, Instagram's and other apps' own browsers, where Google
// refuses to sign anyone in, and for people without a Google account.
//
//   POST /auth/email/start   { email }                   -> emails a 6-digit code. The same answer whether or not
//                                                            the address has an account (nothing is revealed)
//   POST /auth/email/verify  { email, code, return? }    -> checks the code, signs into the account with that
//                                                            address (made by Google or not), or makes one, and
//                                                            starts a session: { ok, returnTo }
//                            ?mail=1                         the sign-up sheet's "Email me about my track" was
//                                                            ticked: a NEW account is made with that yes
//                                                            (users.mail_consent); an account that exists is
//                                                            never changed by it. In the address, not the body,
//                                                            so the release before this one (whose body is
//                                                            strict) still signs the person in during a switch
//
// A code works for 10 minutes, once, and allows 5 wrong tries; asking for a new one ends the old one. Only an
// HMAC of the code is stored (SESSION_SECRET), next to the address's fingerprint (operator/emailHistory.ts), so
// the table holds neither. Rate limits (auth/limits.ts): codes per inbox (a +tag or Gmail's dots make no new
// one), per IP and per day for everyone; entries per IP, and per address per day, which keeps guessing a code
// out of reach however many IPs try. Both
// routes sit behind the /auth/* guard in hosted mode (Origin must be PUBLIC_URL, bodies JSON), like every POST.
//
// A new account here is the same as one made through Google: the current Terms and Privacy accepted (the
// sign-in sheet says so), the funnel's sign-up step, the /go source and the welcome email (onSignIn). Free's
// replies and the trial follow the address (email_history), so a second account for one address gets nothing
// again.
import type { Lang } from '@shawarma/shared';
import { chosenLang, requestLang } from '../i18n';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { LEGAL_VERSIONS, MAIL_CONSENT_QUERY, mailConsentShown } from '@shawarma/shared';
import type { Db, Queryable } from '../db';
import type { Mailer } from '../email/mailer';
import { hashUserId, log } from '../log';
import { isDisposable } from './disposable';
import { emailFingerprint, personFingerprint } from '../operator/emailHistory';
import { sourceOf } from '../operator/sources';
import type { AppEnv, SessionUser } from './context';
import { safeReturnPath } from './google';
import { findAccountByEmail } from './identity';
import { clientAddress, clientIp, hitRate, LIMITS, rateMessage, type RateRule } from './limits';
import { alertSender, reportNewAccount, type AlertSender } from '../alerts';
import { isAdminInbox, parseAdminEmails } from '../operator/admin';
import { createSession, setSessionCookie } from './sessions';

export type EmailRate = 'emailCode' | 'emailCodeIp' | 'emailCodeIpDay' | 'emailCodeDay' | 'emailVerify' | 'emailVerifyAddress';

export const CODE_TTL_MS = 10 * 60 * 1000;
export const CODE_MAX_TRIES = 5;
/** The sheet offers "Send a new code" this long after the last one. */
export const RESEND_AFTER_SEC = 60;
const DIGITS = 6;

export interface EmailCodeDeps {
  db: Db;
  mailer: Mailer;
  sessionSecret: string;
  secureCookies: boolean;
  /** Rate rules; null switches them off (tests). */
  rate?: Partial<Record<EmailRate, RateRule>> | null;
  now?: () => Date;
  /** The same hook as Google's: the funnel's sign-up step, the /go source and the welcome email. */
  /** `lang`: the language the request says (x-ui-lang, the `lang` cookie, an /ar/ return page), null when it says none. */
  onSignIn?: (user: SessionUser, meta: { source: string | null; lang?: Lang | null }) => Promise<void>;
  /** Operator alerts (default: the alert email, alerts.ts). */
  alert?: AlertSender;
  /** Admin addresses, which sign in with Google only (default: SHAWARMA_ADMIN_EMAILS). */
  adminEmails?: ReadonlySet<string>;
}

/** An address as typed, trimmed and lower-cased (users.email is citext, so any case finds the account). */
export const normalEmail = (email: string) => email.trim().toLowerCase();

const codeHash = (secret: string, emailHash: string, code: string) =>
  createHmac('sha256', secret).update(`sign-in-code\n${emailHash}\n${code}`).digest('hex');

/** A new code for `email`; any code sent before it stops working. */
export async function issueCode(db: Queryable, secret: string, email: string, now = new Date()): Promise<{ id: number; code: string }> {
  const emailHash = emailFingerprint(email);
  const code = String(randomInt(0, 10 ** DIGITS)).padStart(DIGITS, '0');
  await db.query('update sign_in_codes set expires_at = $2 where email_hash = $1 and used_at is null and expires_at > $2', [emailHash, now]);
  const r = await db.query<{ id: number }>(
    'insert into sign_in_codes (email_hash, code_hash, created_at, expires_at) values ($1, $2, $3, $4) returning id',
    [emailHash, codeHash(secret, emailHash, code), now, new Date(now.getTime() + CODE_TTL_MS)],
  );
  return { id: r.rows[0].id, code };
}

export type CheckResult = { ok: true } | { ok: false; reason: 'wrong'; triesLeft: number } | { ok: false; reason: 'expired' | 'used_up' };

/**
 * Checks `code` against the newest code sent to `email`. Every check of a live code uses one of its tries
 * (counted before the comparison, so tries running at the same time can't get past the limit); the right
 * code works once.
 */
export async function checkCode(db: Queryable, secret: string, email: string, code: string, now = new Date()): Promise<CheckResult> {
  const emailHash = emailFingerprint(email);
  const latest = await db.query<{ id: number; expires_at: Date; attempts: number }>(
    'select id, expires_at, attempts from sign_in_codes where email_hash = $1 and used_at is null order by created_at desc, id desc limit 1',
    [emailHash],
  );
  const row = latest.rows[0];
  if (!row || row.expires_at <= now) return { ok: false, reason: 'expired' };
  if (row.attempts >= CODE_MAX_TRIES) return { ok: false, reason: 'used_up' };
  const tried = await db.query<{ attempts: number; code_hash: string }>(
    `update sign_in_codes set attempts = attempts + 1
     where id = $1 and used_at is null and expires_at > $2 and attempts < $3
     returning attempts, code_hash`,
    [row.id, now, CODE_MAX_TRIES],
  );
  const t = tried.rows[0];
  if (!t) return { ok: false, reason: 'expired' };
  const a = Buffer.from(t.code_hash, 'hex');
  const b = Buffer.from(codeHash(secret, emailHash, code), 'hex');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    const triesLeft = CODE_MAX_TRIES - t.attempts;
    return { ok: false, reason: 'wrong', triesLeft };
  }
  const used = await db.query('update sign_in_codes set used_at = $2 where id = $1 and used_at is null returning id', [row.id, now]);
  return used.rowCount ? { ok: true } : { ok: false, reason: 'expired' };
}

/** Whether `email` has a code that can still be tried: 'live', or why not (no code, or its tries are used up). */
export async function codeState(db: Queryable, email: string, now = new Date()): Promise<'live' | 'expired' | 'used_up'> {
  const r = await db.query<{ expires_at: Date; attempts: number }>(
    'select expires_at, attempts from sign_in_codes where email_hash = $1 and used_at is null order by created_at desc, id desc limit 1',
    [emailFingerprint(email)],
  );
  const row = r.rows[0];
  if (!row || row.expires_at <= now) return 'expired';
  return row.attempts >= CODE_MAX_TRIES ? 'used_up' : 'live';
}

/** Drops codes that expired more than a day ago (the daily purge_auth job). */
export async function purgeSignInCodes(db: Queryable, now = new Date()): Promise<number> {
  return (await db.query('delete from sign_in_codes where expires_at < $1', [new Date(now.getTime() - 24 * 60 * 60 * 1000)])).rowCount ?? 0;
}

/**
 * The account for a proven address: the one with that address (any case; made by Google, the importer or
 * an earlier code), else the one for the same inbox (Gmail's dots, +tags: auth/identity.ts), else a new one
 * (unless `create` is false). Null for an account deleted the old way (users.deleted_at), like Google.
 * `mailConsent`: the person ticked "Email me about my track" on the sign-up sheet; it is written only with a new
 * account (in the same insert), never onto one that exists.
 */
export async function accountForEmail(db: Queryable, email: string, opts: { create?: boolean; mailConsent?: boolean; /** The version of the tick's words the page showed (shared: mailConsentShown). */ mailVersion?: string } = {}): Promise<(SessionUser & { suspended: boolean }) | null> {
  for (let i = 0; i < 2; i++) {
    const u = await findAccountByEmail(db, email);
    if (u) {
      if (u.deleted_at) return null;
      return { id: u.id, email: u.email, name: u.name, avatarUrl: u.avatar_url, suspended: Boolean(u.suspended_at) };
    }
    if (opts.create === false) return null;
    // signing up accepts the current Terms and Privacy page (the sign-in sheet says so), as with Google
    const made = await db.query<{ id: string; email: string }>(
      `insert into users (email, terms_version, privacy_version, mail_consent, mail_consent_at, mail_consent_version)
       values ($1, $2, $3, $4, case when $4 then now() end, case when $4 then $5::text end)
       on conflict (email) do nothing returning id, email`,
      [normalEmail(email), LEGAL_VERSIONS.terms, LEGAL_VERSIONS.privacy, opts.mailConsent === true, mailConsentShown(opts.mailVersion)],
    );
    if (made.rows[0]) reportNewAccount('email code', hashUserId(made.rows[0].id));
    if (made.rows[0]) return { id: made.rows[0].id, email: made.rows[0].email, name: null, avatarUrl: null, suspended: false };
    // made at the same moment by another request: read it again
  }
  return null;
}

const startBody = z.object({ email: z.string().trim().max(254).email() }).strict();
const verifyBody = z.object({
  email: z.string().trim().max(254).email(),
  // spaces and dashes are allowed (a code copied as "123 456")
  code: z.string().max(20).transform((s) => s.replace(/[\s-]/g, '')).pipe(z.string().regex(/^\d{6}$/)),
  return: z.string().max(500).optional(),
}).strict();

/** What the sheet shows for each answer; fixed sentences, so the client never has to compose them. */
export const MESSAGES = {
  invalidEmail: 'Enter your full email address, like you@example.com.',
  disposable: "Temporary inboxes can't sign in. Use the email address you use every day.",
  invalidCode: 'Enter the 6 digits from the email.',
  unavailable: "Email sign-in isn't available right now. Try again later.",
  sendFailed: "We couldn't send the email. Try again in a minute.",
  expired: 'That code expired. Send a new one.',
  usedUp: 'That code had too many wrong tries. Send a new one.',
  suspended: 'This account is suspended. If you think that is a mistake, send a request through the contact page (Contact, at the top).',
  failed: "Sign-in didn't finish. Send a new code and try again.",
  /** emailCodeDay is spent; the hours are added. */
  busy: (hours: number) => `Email sign-in has sent all its codes for today. Try again in ${hours} ${hours === 1 ? 'hour' : 'hours'}, or open Shawarma in your browser and sign in with Google.`,
} as const;

/** "That code is wrong. 3 tries left." */
export function wrongCodeMessage(triesLeft: number): string {
  if (triesLeft <= 0) return 'That code is wrong, and that was the last try. Send a new code.';
  return `That code is wrong. ${triesLeft} ${triesLeft === 1 ? 'try' : 'tries'} left.`;
}

export interface EmailLimitDeps {
  db: Queryable;
  /** Rate rules; null switches them off (tests). */
  rate?: Partial<Record<EmailRate, RateRule>> | null;
  now: () => Date;
  alert?: AlertSender;
}

/**
 * The rate limits of everything that emails a sign-in (codes here, laptop links in auth/laptopLink.ts), in one
 * place. `network`: per IP (an IPv6 /64) by the hour and by the day. `address`: per inbox, then, only for an
 * address with no account yet, the day's room for new addresses (emailCodeDay), which alerts the operator at half
 * and at full. Someone who already has an account is never stopped by that room, so filling it can't lock anyone
 * out of their account. Each answers the 429 response when over a limit, else null.
 */
export function emailSendLimits(deps: EmailLimitDeps) {
  const rule = (name: EmailRate) => (deps.rate === null ? null : deps.rate?.[name] ?? LIMITS.rate[name]);
  const alert = deps.alert ?? alertSender();
  const refuse = (c: Context, name: EmailRate, retryAfterSec: number) => {
    c.header('Retry-After', String(retryAfterSec));
    const error = name === 'emailCodeDay' ? MESSAGES.busy(Math.ceil(retryAfterSec / 3600)) : rateMessage(name, retryAfterSec);
    return c.json({ error, code: 'rate_limited' }, 429);
  };
  /** Counts one hit; the 429 answer when over the limit, else null. */
  const limited = async (c: Context, name: EmailRate, who: string) => {
    const r = rule(name);
    if (!r) return null;
    const hit = await hitRate(deps.db, `${name}:${who}`, r, deps.now());
    return hit.ok ? null : refuse(c, name, hit.retryAfterSec);
  };
  const network = async (c: Context) => (await limited(c, 'emailCodeIp', `ip:${clientIp(c)}`))
    ?? (await limited(c, 'emailCodeIpDay', `ip:${clientIp(c)}`));
  const newAddressRoom = async (c: Context, email: string) => {
    const r = rule('emailCodeDay');
    if (!r) return null;
    const account = await findAccountByEmail(deps.db, email);
    if (account && !account.deleted_at) return null;
    const hit = await hitRate(deps.db, 'emailCodeDay:all', r, deps.now());
    if (hit.count === Math.max(1, Math.ceil(r.limit / 2)) || hit.count === r.limit) {
      void alert(`Shawarma: email sign-in has sent ${hit.count} of ${r.limit} codes and links to new addresses today. `
        + `When all ${r.limit} are used, new sign-ups by email wait until 00:00 UTC (people with an account still get theirs).`).catch(() => {});
    }
    return hit.ok ? null : refuse(c, 'emailCodeDay', hit.retryAfterSec);
  };
  const address = async (c: Context, email: string) => (await limited(c, 'emailCode', `inbox:${personFingerprint(email)}`))
    ?? (await newAddressRoom(c, email));
  return { limited, network, address, send: async (c: Context, email: string) => (await network(c)) ?? (await address(c, email)) };
}

export function registerEmailCodeAuth(app: Hono<AppEnv>, deps: EmailCodeDeps): void {
  const now = () => deps.now?.() ?? new Date();
  const limits = emailSendLimits({ db: deps.db, rate: deps.rate, now, alert: deps.alert });
  const limited = limits.limited;
  const admins = deps.adminEmails ?? parseAdminEmails();
  const json = async (c: Context) => { try { return await c.req.json(); } catch { return undefined; } };

  app.post('/auth/email/start', async (c) => {
    // the IP's limits come first, before the body is read
    const overIp = await limits.network(c);
    if (overIp) return overIp;
    const body = startBody.safeParse(await json(c));
    if (!body.success) return c.json({ error: MESSAGES.invalidEmail, code: 'invalid_email' }, 400);
    if (!deps.mailer.enabled) return c.json({ error: MESSAGES.unavailable, code: 'unavailable' }, 503);
    const email = normalEmail(body.data.email);
    // one person, many throwaway inboxes, many free accounts: refused before any email or code
    if (isDisposable(email)) return c.json({ error: MESSAGES.disposable, code: 'disposable' }, 400);
    const over = await limits.address(c, email);
    if (over) return over;
    // an admin's address signs in with Google only: no code, but the same answer as anyone gets
    if (isAdminInbox(admins, email)) return c.json({ ok: true, resendAfterSec: RESEND_AFTER_SEC });
    // the code goes out the same way whether or not there is an account; an existing one gets the email in its log
    const user = await findAccountByEmail(deps.db, email);
    const { id, code } = await issueCode(deps.db, deps.sessionSecret, email, now());
    const sent = await deps.mailer.sendCode(email, user?.id ?? null, String(id), { code, minutes: CODE_TTL_MS / 60_000 }, requestLang(c));
    if (sent !== 'sent') return c.json({ error: MESSAGES.sendFailed, code: 'send_failed' }, 503);
    return c.json({ ok: true, resendAfterSec: RESEND_AFTER_SEC });
  });

  app.post('/auth/email/verify', async (c) => {
    const over = await limited(c, 'emailVerify', `ip:${clientIp(c)}`);
    if (over) return over;
    const raw = await json(c);
    const body = verifyBody.safeParse(raw);
    if (!body.success) {
      const emailOk = startBody.shape.email.safeParse((raw as { email?: unknown } | undefined)?.email).success;
      return c.json(emailOk ? { error: MESSAGES.invalidCode, code: 'invalid_code' } : { error: MESSAGES.invalidEmail, code: 'invalid_email' }, 400);
    }
    const email = normalEmail(body.data.email);
    // no live code (none sent, expired, tries used up, or an admin's address): nothing can sign in, so the
    // address's daily budget is not used (a stranger guessing can't lock its owner out)
    const state = isAdminInbox(admins, email) ? 'expired' : await codeState(deps.db, email, now());
    if (state !== 'live') return c.json(state === 'used_up' ? { error: MESSAGES.usedUp, code: 'used_up' } : { error: MESSAGES.expired, code: 'expired' }, 400);
    const overAddress = await limited(c, 'emailVerifyAddress', `email:${emailFingerprint(email)}`);
    if (overAddress) return overAddress;
    const checked = await checkCode(deps.db, deps.sessionSecret, email, body.data.code, now());
    if (!checked.ok) {
      if (checked.reason === 'wrong') return c.json({ error: wrongCodeMessage(checked.triesLeft), code: 'wrong_code', triesLeft: checked.triesLeft }, 400);
      return c.json(checked.reason === 'used_up' ? { error: MESSAGES.usedUp, code: 'used_up' } : { error: MESSAGES.expired, code: 'expired' }, 400);
    }
    const user = await accountForEmail(deps.db, email, { mailConsent: c.req.query('mail') === '1', mailVersion: c.req.query(MAIL_CONSENT_QUERY) });
    if (!user) return c.json({ error: MESSAGES.failed, code: 'failed' }, 403);
    if (user.suspended) return c.json({ error: MESSAGES.suspended, code: 'suspended' }, 403);
    const { suspended: _, ...sessionUser } = user;
    const token = await createSession(deps.db, user.id, { userAgent: c.req.header('user-agent'), ip: clientAddress(c) }, now());
    setSessionCookie(c, token, { secure: deps.secureCookies });
    if (deps.onSignIn) await deps.onSignIn(sessionUser, { source: sourceOf(c), lang: chosenLang(c, body.data.return) }).catch((e) => log.warn('after sign-in', { err: e }));
    return c.json({ ok: true, returnTo: safeReturnPath(body.data.return) });
  });
}
