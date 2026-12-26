// The public site's two plain HTML forms: POST /feedback (the contact page) and POST /interest ("Notify me" on a
// coming-soon build). A message goes to the operator's reports channel (SHAWARMA_DISCORD_REPORTS_WEBHOOK); the answer
// is a 303 back to the page, which shows the matching line (landing/SoonForms.tsx showFormStatus). With no channel set
// nobody would read the message, so the person is told that it was not sent.
import type { Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { AppEnv } from '../auth/context';
import type { Limiter } from '../auth/limits';
import { BLUE, discordPost } from '../discord';
import { log } from '../log';

const KINDS = ['question', 'feedback', 'problem', 'request'];
const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;

export interface FormDeps {
  limiter: Limiter;
  publicUrl: string;
  webhook?: string;
  doFetch?: typeof fetch;
}

export function registerForms(app: Hono<AppEnv>, deps: FormDeps): void {
  const origin = new URL(deps.publicUrl).origin;
  const send = async (title: string, description: string): Promise<boolean> => {
    const url = (deps.webhook ?? process.env.SHAWARMA_DISCORD_REPORTS_WEBHOOK)?.trim();
    if (!url) { log.warn('a form was sent, but SHAWARMA_DISCORD_REPORTS_WEBHOOK is not set', { form: title }); return false; }
    try { await discordPost(url, { title, description, color: BLUE }, { doFetch: deps.doFetch }); return true; } catch (err) { log.warn('form not delivered', { err }); return false; }
  };
  const form = (back: (ok: boolean) => string, read: (f: Record<string, string>) => { title: string; text: string } | null) => async (c: Context<AppEnv>) => {
    // a browser names the page's origin on every form post
    if (c.req.header('origin') !== origin) return c.redirect(back(false), 303);
    const body = await c.req.parseBody().catch(() => ({} as Record<string, unknown>));
    const f = Object.fromEntries(Object.entries(body).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : '']));
    // the field people never see: a bot gets the same answer as everyone
    if (f.website) return c.redirect(back(true), 303);
    const message = read(f);
    return c.redirect(back(message !== null && await send(message.title, message.text)), 303);
  };
  const guards = [deps.limiter.rate('forms'), bodyLimit({ maxSize: 32 * 1024 })] as const;
  app.post('/feedback', ...guards, form((ok) => `/contact?feedback=${ok ? 'ok' : 'error'}`, (f) => {
    if (!f.message || f.message.length > 4000 || (f.email && !EMAIL.test(f.email))) return null;
    return { title: `Shawarma: ${KINDS.includes(f.kind) ? f.kind : 'message'}`, text: `${f.message}\n\nFrom: ${f.email || 'no address given'}` };
  }));
  app.post('/interest', ...guards, form((ok) => `/?notify=${ok ? 'ok' : 'error'}#notify`, (f) => (EMAIL.test(f.email ?? '') ? { title: 'Shawarma: notify me', text: f.email } : null)));
}
