// "Send to my laptop": a phone sends a one-time sign-in link by email, and the laptop that opens it is signed in
// with the song open (https://claude.ai/artifact/VW8ERjPqo4NsAhVksbsyUt).
//
//   POST /auth/link/send   { tryId, email }  -> signed out, from the home page: the song this phone made before
//                                               signing up (visitor_songs; only the phone that made it can send it)
//   POST /api/laptop-link  { projectId }     -> signed in, from the phone app's Share tab: one of the account's
//                                               songs, to the account's own address
//   POST /auth/link/peek   { token }         -> the laptop's page, before anything is used: the address the link
//                                               signs in as, masked ({ ok, email: "a***@example.com", otherAccount })
//   POST /auth/link/open   { token, replace? } -> the laptop, when the person presses "Open my track": checks the
//                                               link, signs into the account with the address (made now if there
//                                               is none, so a typo makes no account; never for a song link of an
//                                               account that is gone) and answers where to go: { ok, returnTo }
//                                               (/open?try=<id>, which copies the song in as keep-song does, or
//                                               /open?song=<id>). A browser signed in to another account gets 409
//                                               other_account and nothing is used, unless `replace` says the person
//                                               chose to switch.
//   POST /auth/link/again  { token }         -> a used or expired link: a new one to the same address
//
// The email's link is /open?link=<secret>: the app's page (account/LinkPage.tsx) shows the masked address and a
// button, and only the button POSTs the secret to /auth/link/open. Neither a GET nor the page loading uses a link
// up, so a mail scanner that opens links (even one that runs the page's script) can't spend it, and a link someone
// forwards can't sign a visitor into the sender's account without the visitor seeing whose it is. A link works for 7
// days, once. Only an HMAC of its secret is stored (SESSION_SECRET). Rate limits are the sign-in codes' own
// (auth/emailCode.ts emailSendLimits): per inbox, per IP and the day's room for new addresses, so links and codes
// together stay inside Resend's daily room. A link sent signed out names no song in its subject: the visitor's words
// never go to an address nobody has proven. An admin's address signs in with Google only. The routes sit behind the
// /auth/* (and /api/*) guard in hosted mode: Origin must be PUBLIC_URL, bodies JSON.
import { localePath, type Lang } from '@shawarma/shared';
import { chosenLang, requestLang } from '../i18n';
import { createHmac, randomBytes } from 'node:crypto';
import type { Context, Hono } from 'hono';
import { getSignedCookie } from 'hono/cookie';
import { z } from 'zod';
import type { Db, Queryable } from '../db';
import type { Mailer } from '../email/mailer';
import { log } from '../log';
import { emailFingerprint } from '../operator/emailHistory';
import { sourceOf } from '../operator/sources';
import type { ProjectStore } from '../projects/store';
import { VISITOR_COOKIE } from '../demo/tryRoutes';
import type { AppEnv, SessionUser } from './context';
import { isDisposable } from './disposable';
import { accountForEmail, emailSendLimits, MESSAGES as CODE_MESSAGES, normalEmail, type EmailRate } from './emailCode';
import { findAccountByEmail } from './identity';
import { clientAddress, clientIp, type RateRule } from './limits';
import { createSession, readSession, sessionToken, setSessionCookie } from './sessions';
import type { AlertSender } from '../alerts';
import { isAdminInbox, parseAdminEmails } from '../operator/admin';

export const LINK_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const LINK_DAYS = LINK_TTL_MS / 864e5;

type LinkRate = EmailRate;

export interface LaptopLinkDeps {
  db: Db;
  mailer: Mailer;
  store: ProjectStore;
  publicUrl: string;
  sessionSecret: string;
  secureCookies: boolean;
  /** Rate rules; null switches them off (tests). */
  rate?: Partial<Record<LinkRate, RateRule>> | null;
  now?: () => Date;
  /** The same hook as Google's and the codes': the funnel's sign-up step, the /go source and the welcome email. */
  /** `lang`: the language the request says (x-ui-lang, the `lang` cookie, an /ar/ return page), null when it says none. */
  onSignIn?: (user: SessionUser, meta: { source: string | null; lang?: Lang | null }) => Promise<void>;
  /** Operator alerts (default: the alert email, alerts.ts). */
  alert?: AlertSender;
  /** Admin addresses, which sign in with Google only (default: SHAWARMA_ADMIN_EMAILS). */
  adminEmails?: ReadonlySet<string>;
  /** Told the id of each link that was used to sign in (the come-back mails count their opened links by it). */
  /** May answer a version of the track to open as a preview (a come-back mail's new version): `&version=<id>`. */
  onUsed?: (linkId: number) => Promise<string | null | void>;
}

/** An address shown on the link's page without giving it away: "a***@example.com". */
export const maskEmail = (email: string) => {
  const at = email.lastIndexOf('@');
  return at <= 0 ? '***' : `${email[0]}***${email.slice(at)}`;
};

/** What a link opens. */
export type LinkTarget = { tryId: string } | { projectId: string };

export interface LinkRow { id: number; email: string; try_id: string | null; project_id: string | null; title: string; expires_at: Date; used_at: Date | null }

const tokenHash = (secret: string, token: string) => createHmac('sha256', secret).update(`laptop-link\n${token}`).digest('hex');

/** The address the email carries: the app's /open page with the link's secret. */
export const linkUrl = (publicUrl: string, token: string, lang: Lang = 'en') => `${publicUrl.replace(/\/$/, '')}${localePath(lang, '/open')}?link=${token}`;

/** A new link to `email` for `target`; the secret is returned once and never stored. */
export async function issueLink(db: Queryable, secret: string, email: string, target: LinkTarget, title: string, now = new Date()): Promise<{ id: number; token: string }> {
  const token = randomBytes(32).toString('base64url');
  const r = await db.query<{ id: number }>(
    `insert into laptop_links (token_hash, email, email_hash, try_id, project_id, title, created_at, expires_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
    [tokenHash(secret, token), normalEmail(email), emailFingerprint(email), 'tryId' in target ? target.tryId : null,
      'projectId' in target ? target.projectId : null, title.slice(0, 300), now, new Date(now.getTime() + LINK_TTL_MS)],
  );
  return { id: r.rows[0].id, token };
}

/** The link a secret names, in any state (null: no such link). */
export async function findLink(db: Queryable, secret: string, token: string): Promise<LinkRow | null> {
  const r = await db.query<LinkRow>('select id, email, try_id, project_id, title, expires_at, used_at from laptop_links where token_hash = $1', [tokenHash(secret, token)]);
  return r.rows[0] ?? null;
}

export type UseResult = { ok: true; link: LinkRow } | { ok: false; reason: 'unknown' | 'used' | 'expired' };

/** Uses a link up: once, before it expires (two opens at the same moment: only one gets it). */
export async function useLink(db: Queryable, secret: string, token: string, now = new Date()): Promise<UseResult> {
  const used = await db.query<LinkRow>(
    `update laptop_links set used_at = $2 where token_hash = $1 and used_at is null and expires_at > $2
     returning id, email, try_id, project_id, title, expires_at, used_at`,
    [tokenHash(secret, token), now],
  );
  if (used.rows[0]) return { ok: true, link: used.rows[0] };
  const row = await findLink(db, secret, token);
  if (!row) return { ok: false, reason: 'unknown' };
  return { ok: false, reason: row.used_at ? 'used' : 'expired' };
}

/** Drops links that expired more than a day ago (the daily purge_auth job, with the sign-in codes). */
export async function purgeLaptopLinks(db: Queryable, now = new Date()): Promise<number> {
  return (await db.query('delete from laptop_links where expires_at < $1', [new Date(now.getTime() - 864e5)])).rowCount ?? 0;
}

/** Where the laptop goes once signed in: the editor's /open, which copies a try song in or opens the account's song. */
export const returnPath = (l: Pick<LinkRow, 'try_id' | 'project_id'>) =>
  l.try_id ? `/open?try=${encodeURIComponent(l.try_id)}` : `/open?song=${encodeURIComponent(l.project_id ?? '')}`;

export const LINK_MESSAGES = {
  songGone: 'That track is gone. Make a new one on the home page.',
  used: 'This link was already used. Links work once, so nobody else can open your track with it.',
  expired: 'This link has expired. Links work for 7 days.',
  unknown: "This link doesn't work. Check that you opened the whole link from the email.",
  sent: 'Sent. Open the email on your laptop.',
  otherAccount: 'This browser is signed in to another account. Opening the link signs you out of it.',
} as const;

const tokenField = z.string().trim().min(20).max(100).regex(/^[A-Za-z0-9_-]+$/);
const tokenBody = z.object({ token: tokenField }).strict();
const openBody = z.object({ token: tokenField, replace: z.boolean().optional() }).strict();
const sendBody = z.object({ tryId: z.string().regex(/^[a-z0-9]{10,16}$/), email: z.string().trim().max(254).email() }).strict();
const projectBody = z.object({ projectId: z.string().min(1).max(64) }).strict();

export function registerLaptopLink(app: Hono<AppEnv>, deps: LaptopLinkDeps): void {
  const now = () => deps.now?.() ?? new Date();
  /** The sign-in codes' own limits and counters (per IP, per inbox, the day's room for new addresses). */
  const limits = emailSendLimits({ db: deps.db, rate: deps.rate, now, alert: deps.alert });
  const limited = limits.limited;
  const sendLimits = limits.send;
  const admins = deps.adminEmails ?? parseAdminEmails();
  const json = async (c: Context) => { try { return await c.req.json(); } catch { return undefined; } };
  /** Makes a link and emails it; the answer for the route. An admin's address gets no link (the same answer). */
  const send = async (c: Context<AppEnv>, email: string, userId: string | null, target: LinkTarget, title: string) => {
    if (isAdminInbox(admins, email)) return null;
    const { id, token } = await issueLink(deps.db, deps.sessionSecret, email, target, title, now());
    // in the language of the page it was sent from; the link opens that language's page too
    const lang = requestLang(c);
    // only a song of the signed-in account, to its own address, is named in the subject
    const mailTitle = 'projectId' in target ? title : '';
    const sent = await deps.mailer.sendLaptopLink(email, userId, String(id), { title: mailTitle, url: linkUrl(deps.publicUrl, token, lang), days: LINK_DAYS }, lang);
    if (sent !== 'sent') return c.json({ error: CODE_MESSAGES.sendFailed, code: 'send_failed' }, 503);
    return null;
  };
  const accountId = async (email: string) => (await findAccountByEmail(deps.db, email))?.id ?? null;
  /** The account this browser is signed in to now, if any. */
  const signedInAs = async (c: Context) => (await readSession(deps.db, sessionToken(c), now()))?.user ?? null;
  /** Whether opening a link to `email` would replace this browser's session with another account's. */
  const otherAccount = async (c: Context, email: string) => {
    const current = await signedInAs(c);
    if (!current) return false;
    return (await accountId(email)) !== current.id;
  };

  app.post('/auth/link/send', async (c) => {
    const body = sendBody.safeParse(await json(c));
    if (!body.success) return c.json({ error: CODE_MESSAGES.invalidEmail, code: 'invalid_email' }, 400);
    if (!deps.mailer.enabled) return c.json({ error: CODE_MESSAGES.unavailable, code: 'unavailable' }, 503);
    const email = normalEmail(body.data.email);
    if (isDisposable(email)) return c.json({ error: CODE_MESSAGES.disposable, code: 'disposable' }, 400);
    // only the phone that made the song can send it (its signed visitor cookie)
    const vid = await getSignedCookie(c, deps.sessionSecret, VISITOR_COOKIE);
    const song = typeof vid === 'string'
      ? (await deps.db.query<{ request: string }>('select request from visitor_songs where id = $1 and visitor_id = $2', [body.data.tryId, vid])).rows[0]
      : undefined;
    if (!song) return c.json({ error: LINK_MESSAGES.songGone, code: 'not_found' }, 404);
    const over = await sendLimits(c, email);
    if (over) return over;
    const failed = await send(c, email, await accountId(email), { tryId: body.data.tryId }, song.request);
    return failed ?? c.json({ ok: true });
  });

  // signed in (the /api/* auth): the account's own address, for one of its songs
  app.post('/api/laptop-link', async (c) => {
    const body = projectBody.safeParse(await json(c));
    if (!body.success) return c.json({ error: 'Open a track first.', code: 'invalid' }, 400);
    if (!deps.mailer.enabled) return c.json({ error: CODE_MESSAGES.unavailable, code: 'unavailable' }, 503);
    const user = c.get('user');
    let name: string;
    try { name = (await deps.store.info(user.id, body.data.projectId)).name; } catch { return c.json({ error: 'That track is not in this account.', code: 'not_found' }, 404); }
    const over = await sendLimits(c, user.email);
    if (over) return over;
    const failed = await send(c, user.email, user.id, { projectId: body.data.projectId }, name);
    return failed ?? c.json({ ok: true, email: user.email });
  });

  // the page asks first, without using anything: whose link it is (masked), and whether this browser is signed in
  // to another account
  app.post('/auth/link/peek', async (c) => {
    const over = await limited(c, 'emailVerify', `ip:${clientIp(c)}`);
    if (over) return over;
    const body = tokenBody.safeParse(await json(c));
    if (!body.success) return c.json({ error: LINK_MESSAGES.unknown, code: 'unknown' }, 400);
    const link = await findLink(deps.db, deps.sessionSecret, body.data.token);
    if (!link) return c.json({ error: LINK_MESSAGES.unknown, code: 'unknown', canResend: false }, 400);
    if (link.used_at || link.expires_at <= now()) {
      const reason = link.used_at ? 'used' : 'expired';
      return c.json({ error: LINK_MESSAGES[reason], code: reason, canResend: true }, 400);
    }
    return c.json({ ok: true, email: maskEmail(link.email), otherAccount: await otherAccount(c, link.email) });
  });

  app.post('/auth/link/open', async (c) => {
    const over = await limited(c, 'emailVerify', `ip:${clientIp(c)}`);
    if (over) return over;
    const body = openBody.safeParse(await json(c));
    if (!body.success) return c.json({ error: LINK_MESSAGES.unknown, code: 'unknown' }, 400);
    // signed in to another account here: the person must choose to switch (the page asks), nothing is used before
    if (!body.data.replace) {
      const link = await findLink(deps.db, deps.sessionSecret, body.data.token);
      if (link && !link.used_at && link.expires_at > now() && await otherAccount(c, link.email)) {
        return c.json({ error: LINK_MESSAGES.otherAccount, code: 'other_account', email: maskEmail(link.email) }, 409);
      }
    }
    const used = await useLink(deps.db, deps.sessionSecret, body.data.token, now());
    if (!used.ok) return c.json({ error: LINK_MESSAGES[used.reason], code: used.reason, canResend: used.reason !== 'unknown' }, 400);
    if (isAdminInbox(admins, used.link.email)) return c.json({ error: CODE_MESSAGES.failed, code: 'failed' }, 403);
    // the account is made here, when the link is opened: an address typed wrong never gets one. A song link of an
    // account (project_id) never makes one: that account existed, so it was deleted since
    const user = await accountForEmail(deps.db, used.link.email, { create: !used.link.project_id });
    if (!user) return c.json({ error: CODE_MESSAGES.failed, code: 'failed' }, 403);
    if (user.suspended) return c.json({ error: CODE_MESSAGES.suspended, code: 'suspended' }, 403);
    const { suspended: _, ...sessionUser } = user;
    const token = await createSession(deps.db, user.id, { userAgent: c.req.header('user-agent'), ip: clientAddress(c) }, now());
    setSessionCookie(c, token, { secure: deps.secureCookies });
    if (deps.onSignIn) await deps.onSignIn(sessionUser, { source: sourceOf(c), lang: chosenLang(c) }).catch((e) => log.warn('after sign-in', { err: e }));
    const version = deps.onUsed ? await deps.onUsed(Number(used.link.id)).catch((e) => { log.warn('after a link was used', { err: e }); return null; }) : null;
    return c.json({ ok: true, returnTo: `${returnPath(used.link)}${version && used.link.project_id ? `&version=${encodeURIComponent(version)}` : ''}` });
  });

  app.post('/auth/link/again', async (c) => {
    const body = tokenBody.safeParse(await json(c));
    if (!body.success) return c.json({ error: LINK_MESSAGES.unknown, code: 'unknown' }, 400);
    if (!deps.mailer.enabled) return c.json({ error: CODE_MESSAGES.unavailable, code: 'unavailable' }, 503);
    const old = await findLink(deps.db, deps.sessionSecret, body.data.token);
    if (!old) return c.json({ error: LINK_MESSAGES.unknown, code: 'unknown' }, 400);
    const over = await sendLimits(c, old.email);
    if (over) return over;
    const target: LinkTarget = old.try_id ? { tryId: old.try_id } : { projectId: old.project_id ?? '' };
    const failed = await send(c, old.email, await accountId(old.email), target, old.title);
    return failed ?? c.json({ ok: true });
  });
}
