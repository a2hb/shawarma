// The daily track as the hosted server offers it (server/src/daily/routes.ts has the rules): today's track or a day's,
// "Yesterday and before", and the counts. Errors carry the server's own sentence (ServerError).
import { askQuery, type ArabicPicks, type Lang } from '@shawarma/shared';
import { failure, OfflineError } from '../api';
import { langHeaders } from '../i18n';

export interface DailyTrack { id: string; day: string; title: Record<Lang, string>; request: Record<Lang, string>; code: string; plays: number; /** Arabic mode's picks it was made with (absent: not Arabic) */ arabic?: ArabicPicks }
export interface EarlierDaily { id: string; day: string; title: Record<Lang, string>; request: Record<Lang, string>; code: string }
export interface DailyView { track: DailyTrack; earlier: EarlierDaily[]; packsUrl?: string }

/** /daily (today) or /daily/<YYYY-MM-DD>, in either language. */
export const DAILY_PATH = /^\/daily(?:\/(\d{4}-\d{2}-\d{2}))?\/?$/;
export const isDailyPath = (pathname: string) => DAILY_PATH.test(pathname);
/** The date an address names, or null for /daily. */
export const dailyDateOf = (pathname: string) => DAILY_PATH.exec(pathname)?.[1] ?? null;

const call = async <T,>(url: string, method = 'GET', body?: unknown, keepalive = false): Promise<T> => {
  let res: Response;
  try {
    res = await fetch(url, body === undefined ? { method, headers: langHeaders() } : { method, keepalive, headers: { 'content-type': 'application/json', ...langHeaders() }, body: JSON.stringify(body) });
  } catch { throw new OfflineError(); }
  if (!res.ok) throw await failure(res);
  return res.json() as Promise<T>;
};
const one = (id: string) => `/api/daily/${encodeURIComponent(id)}`;

export const getDaily = (date: string | null) => call<DailyView>(date ? `/api/daily/${encodeURIComponent(date)}` : '/api/daily');
export const countDailyPlay = (id: string) => call<{ ok: true }>(`${one(id)}/play`, 'POST', {}).catch(() => undefined);
/** A tap on "Make your own from this" or an idea: counted before the page goes (keepalive), for the stop rule. */
export const countMakeOwn = (id: string) => call<{ ok: true }>(`${one(id)}/make-own`, 'POST', {}, true).catch(() => undefined);
export const reportDaily = (id: string, reason: string) => call<{ ok: true }>(`${one(id)}/report`, 'POST', { reason });
/** The pre-flight check of the daily tracks on the page (`idOf` names the track whose code it is). */
export const precheckDaily = (idOf: (code: string) => string | null) => (code: string) => {
  const id = idOf(code);
  if (!id) return Promise.resolve({ hang: false, error: 'Only the daily tracks can be checked here.' });
  return call<{ ok: boolean; hang?: boolean; error?: string }>(`${one(id)}/precheck`, 'POST', { code })
    .then((r) => ({ hang: Boolean(r.hang), ...(r.error ? { error: r.error } : {}) }));
};

/**
 * Where "Make your own from this" goes: the home page's box with the words in it (signed in: the question screen); a
 * track made in Arabic mode adds its picks, so the question screen opens with the mode on and the same picks.
 */
export const askHref = (path: string, words: string, arabic?: ArabicPicks | null) => `${path}${askQuery(words, arabic)}`;
/** A change idea added to the request, in the page's language ("…, make it faster" / «…، خلّه أسرع»). */
export const withIdea = (request: string, idea: string, lang: Lang) =>
  lang === 'ar' ? `${request}، ${idea}` : `${request}, ${idea.charAt(0).toLocaleLowerCase('en') + idea.slice(1)}`;
