// "One track a week by email": whether the server offers it, and the ask (server/src/trackMail/routes.ts).
import type { Lang } from '@shawarma/shared';
import { failure, OfflineError } from '../api';
import { langHeaders } from '../i18n';

/** Never throws: a page without the field is still the page. */
export const trackMailOffered = (): Promise<boolean> =>
  fetch('/api/track-mail', { headers: langHeaders() }).then(async (r) => r.ok && Boolean(((await r.json()) as { on?: boolean }).on)).catch(() => false);

export async function askTrackMail(email: string, lang: Lang, page: 'daily' | 'library'): Promise<void> {
  let res: Response;
  try {
    res = await fetch('/api/track-mail', { method: 'POST', headers: { 'content-type': 'application/json', ...langHeaders() }, body: JSON.stringify({ email: email.trim(), lang, page }) });
  } catch { throw new OfflineError(); }
  if (!res.ok) throw await failure(res);
}
