// What the shared page (/s/<id>) says when something fails: plain words in the page's language, never a raw error
// string. by name, not by class: a module that mocks '../api' in its tests still gets these (api.ts names both
// errors)
type Served = Error & { status: number; code?: string };
const isServer = (e: unknown): e is Served => e instanceof Error && e.name === 'ServerError';
const isOffline = (e: unknown) => e instanceof Error && e.name === 'OfflineError';
import { runtimeSentences } from '../runtime/content/words';
import { t } from '../i18n';

/** A request to our server failed. An error with a `code` carries the server's own sentence, written for people and
 *  already in the page's language (server/src/i18n); anything else (a guard's bare refusal, a gateway's page, a
 *  network fault) is said here. */
export function serverErrorText(e: unknown): string {
  if (isOffline(e) || e instanceof TypeError) return t('chat.trackPage.offline');
  if (isServer(e)) {
    if (e.code && e.message) return e.message;
    if (e.status === 401 || e.status === 403) return t('chat.trackPage.err.refused');
    if (e.status === 429) return t('chat.trackPage.err.tooMany');
  }
  return t('chat.trackPage.err.generic');
}

/** A play that failed in the song runtime: its own sentences (sound off, still loading) stay; an engine's error does not. */
export function playErrorText(e: unknown): string {
  const message = e instanceof Error ? e.message : '';
  return message && runtimeSentences().includes(message) ? message : t('chat.trackPage.err.play');
}

/** An error the app's own code threw on the first-run screen (AskFirst, the someone card): a plain Error carries a
 *  sentence the app wrote for people and stays; a server's or the network's goes through serverErrorText. */
export function appErrorText(e: unknown): string {
  if (isServer(e) || isOffline(e) || e instanceof TypeError || !(e instanceof Error) || !e.message) return serverErrorText(e);
  return e.message;
}
