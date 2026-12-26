// The come-back mails' routes (email/comeback.ts has the machine and its rules):
//
//   GET /auth/mail/unsubscribe?t=<token> the link in every mail, signed out: a plain page in the account's language
//     with ONE button, "Unsubscribe".
//   POST /auth/mail/unsubscribe?t=<token>   turns "Email me about my track" off. From the page's button (the form
//                                           field via=page): answers the page that says so. From a mail app's
//                                           own Unsubscribe button (RFC 8058, List-Unsubscribe-Post: a form body
//                                           List-Unsubscribe=One-Click, no Origin): answers JSON, no page
//   POST /api/mail/events                   the mail provider's reports (Resend's webhook, signed with
//                                           RESEND_WEBHOOK_SECRET): a bounce or a spam complaint about a mail
//   GET  /api/admin/comeback-mail           the admin's Mail block: per kind sent / opened / unsubscribed, and
//                                           whether the machine is on
//
// The token is signed by this server (HMAC, SESSION_SECRET) and names one account and one mail kind; it can only
// turn that account's mails off, never on, so a forwarded mail can do no more than that.
import { live } from '../appSettings/store';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Context, Hono } from 'hono';
import type { AppEnv } from '../auth/context';
import { signingKey } from '../billing/signing';
import type { Db } from '../db';
import { langOf, requestLang } from '../i18n';
import { log } from '../log';
import { alertOnce, alertOver, comebackReport, readUnsubscribeToken, recordMailEvent, runComebackMail, unsubscribe, UNSUBSCRIBE_PATH, type ComebackConfig, type ComebackDeps, type RunResult } from './comeback';
import { runTestEndMail } from './testEnd';
import { UNSUBSCRIBE_FORM_FIELD, UNSUBSCRIBE_FORM_VALUE, unsubscribePage } from './comebackTemplates';
import { houseEmails } from '../operator/funnel';
import { trackMailEvent } from '../trackMail/trackMail';
import { runWeeklyMail, weeklyReport, type WeeklyDeps } from './weekly';

export const MAIL_EVENTS_PATH = '/api/mail/events';
/** The requests of this file that come from mail apps and the mail provider, not from the app's pages: no Origin to check. */
export const isMailHook = (method: string, path: string) => method === 'POST' && (path === UNSUBSCRIBE_PATH || path === MAIL_EVENTS_PATH);
/** A report older (or newer) than this is refused: a caught request cannot be played again later. */
const EVENT_TOLERANCE_SEC = 5 * 60;

/** Whether a webhook body was signed with `secret` (Svix, as Resend signs: v1 HMAC-SHA256 over "id.timestamp.body"). */
export function signedEvent(secret: string, body: string, h: { id?: string; timestamp?: string; signature?: string }, now: Date): boolean {
  const ts = Number(h.timestamp);
  if (!h.id || !h.signature || !Number.isFinite(ts) || Math.abs(now.getTime() / 1000 - ts) > EVENT_TOLERANCE_SEC) return false;
  const want = createHmac('sha256', signingKey(secret)).update(`${h.id}.${h.timestamp}.${body}`).digest();
  return h.signature.split(' ').some((part) => {
    const [v, sig] = part.split(',');
    if (v !== 'v1' || !sig) return false;
    const got = Buffer.from(sig, 'base64');
    return got.length === want.length && timingSafeEqual(got, want);
  });
}

export interface ComebackRouteDeps extends WeeklyDeps {
  db: Db;
  config: ComebackConfig;
  webhookSecret?: string | null;
}

export interface ComebackMail {
  /** `weekly`: the weekly mails this run sent (email/weekly.ts). */
  run(o?: { signal?: AbortSignal }): Promise<RunResult & { weekly: number }>;
  /** A named test's last-day mail (email/testEnd.ts): a service notice, so it does not wait for the come-back switch. */
  runTestEnd(o?: { signal?: AbortSignal }): Promise<{ sent: number; failed: number }>;
}

/** Register after the admin API (its /api/admin/* check runs first). */
export function registerComebackMail(app: Hono<AppEnv>, deps: ComebackRouteDeps): ComebackMail {
  const now = () => deps.now?.() ?? new Date();
  const page = (c: Context<AppEnv>, html: string, status: 200 | 400) => {
    c.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'");
    c.header('X-Robots-Tag', 'noindex');
    // same-origin, not no-referrer: the link (with its signed value) still never leaves this site, and the page's
    // own button posts with this site's Origin (under no-referrer a browser sends "Origin: null", which a proxy or
    // a gate in front may refuse)
    c.header('Referrer-Policy', 'same-origin');
    c.header('Cache-Control', 'no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    return c.html(html, status);
  };
  const lang = async (userId: string) => langOf((await deps.db.query<{ lang: string | null }>('select lang from users where id = $1', [userId])).rows[0]?.lang);

  app.get(UNSUBSCRIBE_PATH, async (c) => {
    const raw = c.req.query('t');
    const who = readUnsubscribeToken(deps.sessionSecret, raw);
    // a token this server did not sign: nothing is read, nothing changes; the page's language is the request's
    if (!who) return page(c, unsubscribePage(requestLang(c), 'bad', deps.publicUrl), 400);
    // a GET never turns anything off: the page's one button posts
    return page(c, unsubscribePage(await lang(who.userId), 'ask', deps.publicUrl, `${UNSUBSCRIBE_PATH}?t=${encodeURIComponent(raw!)}`), 200);
  });

  app.post(UNSUBSCRIBE_PATH, async (c) => {
    const who = readUnsubscribeToken(deps.sessionSecret, c.req.query('t'));
    // the page's own button says so in its form; anything else is a mail app's one-click POST
    const body = (await c.req.text().catch(() => '')).slice(0, 2000);
    const fromPage = new URLSearchParams(body).get(UNSUBSCRIBE_FORM_FIELD) === UNSUBSCRIBE_FORM_VALUE;
    if (!who) return fromPage ? page(c, unsubscribePage(requestLang(c), 'bad', deps.publicUrl), 400) : c.json({ error: 'This link does not work.', code: 'unknown' }, 400);
    await unsubscribe(deps.db, who.userId, who.kind, fromPage ? 'link' : 'one_click', now());
    return fromPage ? page(c, unsubscribePage(await lang(who.userId), 'done', deps.publicUrl), 200) : c.json({ ok: true });
  });

  app.post(MAIL_EVENTS_PATH, async (c) => {
    if (!deps.webhookSecret) return c.json({ error: 'not found' }, 404);
    const body = await c.req.text();
    const ok = signedEvent(deps.webhookSecret, body, { id: c.req.header('svix-id'), timestamp: c.req.header('svix-timestamp'), signature: c.req.header('svix-signature') }, now());
    if (!ok) return c.json({ error: 'bad signature' }, 401);
    let event: { type?: unknown; data?: { email_id?: unknown } };
    try { event = JSON.parse(body); } catch { return c.json({ error: 'bad body' }, 400); }
    const what = event.type === 'email.bounced' ? 'bounced' : event.type === 'email.complained' ? 'complained' : null;
    const id = event.data?.email_id;
    if (what && typeof id === 'string' && id.length <= 200) {
      const found = await recordMailEvent(deps.db, id, what, now());
      if (found) log.warn('come-back mail report', { what });
      else if (await trackMailEvent(deps.db, id, what, now())) log.warn('weekly track mail report', { what });
    }
    return c.json({ ok: true });
  });

  // The switch on with no way to hear of bounces and spam complaints: the machine stays off (it would mail blind),
  // and the operator is told once, not every hour (the row in comeback_mail_alerts goes when the value is set)
  // (read again on each use: the switch can change on the Settings page while the server runs; without the secret the
  // machine is off whatever the switch says)
  const blockedNow = () => (deps.config.on && !deps.webhookSecret ? 'no_webhook_secret' as const : undefined);
  const blocked = blockedNow();
  const config: ComebackConfig = deps.webhookSecret ? deps.config : live(() => ({ ...deps.config, on: false }));
  const NO_HOOK = 'no_webhook_secret';
  void (async () => {
    if (blocked) {
      const why = 'The come-back mail is on but RESEND_WEBHOOK_SECRET is not set: bounces and spam complaints would never be known, so no come-back mail is sent. Set the secret of the Resend webhook (POST /api/mail/events).';
      if (await alertOnce(deps.db, NO_HOOK, why, async () => deps.alert?.(why, { title: 'Come-back mails are held off' }))) log.warn(why);
    } else if (deps.config.on) await alertOver(deps.db, NO_HOOK);
  })().catch((err) => log.warn('come-back mail start check failed', { err }));

  // the weekly mail is one more kind of the block, with how many made this week's track (`weekly`; a page from
  // before it reads `kinds` only). It is held off with the machine: `config` is the switch as it really stands
  app.get('/api/admin/comeback-mail', async (c) => c.json({
    ...(await comebackReport(deps.db, config, deps.mailer.enabled, now(), blockedNow())),
    weekly: await weeklyReport(deps.db, config, deps.weekly ?? { on: false }, now(), [...(deps.house?.() ?? houseEmails())]),
  }));

  return {
    // the weekly mail first: on its Monday it goes in the place of a come-back mail that is due (never two in a day)
    run: async (o) => {
      const weekly = await runWeeklyMail({ ...deps, config }, o);
      const r = await runComebackMail({ ...deps, config }, o);
      return { ...r, failed: r.failed + weekly.failed, weekly: weekly.sent };
    },
    runTestEnd: (o) => runTestEndMail({ db: deps.db, mailer: deps.mailer, publicUrl: deps.publicUrl, sessionSecret: deps.sessionSecret, now: deps.now }, o),
  };
}
