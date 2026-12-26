// The routes of "One track a week by email" (trackMail.ts has the rules):
//   GET  /api/track-mail              { on }: whether the pages show the field
//   POST /api/track-mail              { email, lang, page }: the ask. The same answer for every address
//   GET  /auth/mail/confirm?t=        a page with ONE button (a mail scanner that opens the link confirms nothing)
//   POST /auth/mail/confirm?t=        the button: on the list
//   GET  /auth/mail/stop?t=           a page with ONE button
//   POST /auth/mail/stop?t=           the button, or a mail app's own Unsubscribe (RFC 8058): the mails stop
import { LANGS } from '@shawarma/shared';
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../auth/context';
import { clientIp, hitRate, type Limiter } from '../auth/limits';
import { requestLang } from '../i18n';
import {
  askTrackMail, CONFIRM_PATH, confirmLink, confirmSubscriber, readStopToken, runTrackMail, STOP_PATH, stopSubscriber, trackMailJobs, trackMailOn, type TrackMailDeps,
} from './trackMail';
import { mailPage, PAGE_FIELD, type PageState } from './templates';
import type { JobHandlers } from '../jobs/queue';

export const TRACK_MAIL_API = '/api/track-mail';
export const ASK_IP_RULE = { limit: 3, windowSec: 3600 };
export const isPublicTrackMailApi = (method: string, p: string) => p === TRACK_MAIL_API && (method === 'GET' || method === 'POST');
/** Not the app's requests: a mail app's one-click POST has no Origin, and both pages' buttons post a plain form. What they
 *  may do is in the signed or random value of their link alone. */
export const isTrackMailHook = (method: string, p: string) => method === 'POST' && (p === STOP_PATH || p === CONFIRM_PATH);

const askBody = z.object({ email: z.string().trim().toLowerCase().max(254).pipe(z.email()), lang: z.enum(LANGS), page: z.enum(['daily', 'library']) }).strict();

export interface TrackMail { jobs: JobHandlers; run(o?: { signal?: AbortSignal }): Promise<{ sent: number; failed: number }> }

export function registerTrackMail(app: Hono<AppEnv>, d: TrackMailDeps & { limiter: Pick<Limiter, 'rate'>; limitsOn: boolean }): TrackMail {
  const byIp = d.limiter.rate('songPage');
  const page = (c: Context, lang: ReturnType<typeof requestLang>, state: PageState, action = '') => {
    c.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'");
    c.header('X-Robots-Tag', 'noindex');
    c.header('Referrer-Policy', 'same-origin');
    c.header('Cache-Control', 'no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    return c.html(mailPage(lang, state, d.publicUrl, action), state === 'bad' ? 400 : 200);
  };

  app.get(TRACK_MAIL_API, byIp, (c) => { c.header('Cache-Control', 'no-store'); return c.json({ on: trackMailOn(d) }); });
  app.post(TRACK_MAIL_API, byIp, async (c) => {
    if (!trackMailOn(d)) return c.json({ error: 'Not offered now.', code: 'off' }, 404);
    const body = askBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'Type a whole email address.', code: 'bad_email' }, 400);
    if (d.limitsOn && !(await hitRate(d.db, `trackMail:ip:${clientIp(c)}`, ASK_IP_RULE, d.now())).ok) return c.json({ error: 'Too many tries. Try again in an hour.', code: 'rate_limited' }, 429);
    await askTrackMail(d, body.data.email, body.data.lang, body.data.page);
    return c.json({ ok: true });
  });

  app.get(CONFIRM_PATH, byIp, async (c) => {
    const s = await confirmLink(d.db, c.req.query('t'), d.now());
    if (!s) return page(c, requestLang(c), 'bad');
    return s.status === 'confirmed' ? page(c, s.lang, 'confirmed') : page(c, s.lang, 'confirm', `${CONFIRM_PATH}?t=${encodeURIComponent(c.req.query('t')!)}`);
  });
  app.post(CONFIRM_PATH, byIp, async (c) => {
    const s = await confirmLink(d.db, c.req.query('t'), d.now());
    if (!s) return page(c, requestLang(c), 'bad');
    await confirmSubscriber(d.db, s.id, d.now());
    return page(c, s.lang, 'confirmed');
  });

  const langById = async (id: string) => (await d.db.query<{ lang: string; status: string }>('select lang, status from mail_subscribers where id = $1', [id])).rows[0];
  app.get(STOP_PATH, byIp, async (c) => {
    const id = readStopToken(d.sessionSecret, c.req.query('t'));
    const s = id ? await langById(id) : undefined;
    if (!id) return page(c, requestLang(c), 'bad');
    const lang = s?.lang === 'ar' ? 'ar' : s ? 'en' : requestLang(c);
    return !s || s.status === 'stopped' ? page(c, lang, 'stopped') : page(c, lang, 'stop', `${STOP_PATH}?t=${encodeURIComponent(c.req.query('t')!)}`);
  });
  app.post(STOP_PATH, byIp, async (c) => {
    const fromPage = new URLSearchParams((await c.req.text().catch(() => '')).slice(0, 2000)).get(PAGE_FIELD) === 'page';
    const id = readStopToken(d.sessionSecret, c.req.query('t'));
    if (!id) return fromPage ? page(c, requestLang(c), 'bad') : c.json({ error: 'This link does not work.', code: 'unknown' }, 400);
    const lang = await stopSubscriber(d.db, id, 'unsubscribed', d.now());
    return fromPage ? page(c, lang ?? requestLang(c), 'stopped') : c.json({ ok: true });
  });

  return { jobs: trackMailJobs(d), run: (o) => runTrackMail(d, o) };
}
