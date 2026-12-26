// "Send to my laptop" in the browser (server: auth/laptopLink.ts): the home page's song box sends the song made
// before signing up, the phone app's Share tab sends the open song, and /open?link=<secret> (LinkPage) signs the
// laptop in. Plain fetch, no React, so the home page can use it.

export type LinkAnswer = { ok: true; email?: string; returnTo?: string } | { ok: false; error: string; code: string; canResend?: boolean };

import { langHeaders, t } from '../i18n';

const noAnswer = () => t('site.laptop.noAnswer');

async function post(url: string, body: unknown, win: Window = window): Promise<LinkAnswer> {
  let r: Response;
  try {
    r = await win.fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', ...langHeaders() }, body: JSON.stringify(body) });
  } catch {
    return { ok: false, error: noAnswer(), code: 'offline' };
  }
  const j = await r.json().catch(() => ({})) as { error?: unknown; code?: unknown; canResend?: unknown; email?: unknown; returnTo?: unknown };
  if (!r.ok) return { ok: false, error: typeof j.error === 'string' ? j.error : noAnswer(), code: typeof j.code === 'string' ? j.code : `status_${r.status}`, canResend: j.canResend === true };
  return { ok: true, ...(typeof j.email === 'string' ? { email: j.email } : {}), ...(typeof j.returnTo === 'string' ? { returnTo: j.returnTo } : {}) };
}

/** The home page: the song this phone made, to `email`. */
export const sendTryLink = (tryId: string, email: string, win?: Window) => post('/auth/link/send', { tryId, email }, win);
/** The phone app (signed in): the open song, to the account's own address. */
export const sendSongLink = (projectId: string) => post('/api/laptop-link', { projectId });
/** The laptop: uses the link up and signs in; `returnTo` is where the song opens. */
export const openLink = (token: string) => post('/auth/link/open', { token });
/** A used or expired link: a new one to the same address. */
export const linkAgain = (token: string) => post('/auth/link/again', { token });

/** The link's secret in an /open address, or null. */
export function linkToken(pathname: string, search: string): string | null {
  if (pathname !== '/open') return null;
  const t = new URLSearchParams(search).get('link');
  return t && /^[A-Za-z0-9_-]{20,100}$/.test(t) ? t : null;
}
