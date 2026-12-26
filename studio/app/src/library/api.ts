// The library pages and the loop packs as the hosted server offers them (server/src/library/routes.ts has the rules):
// only what the owner published. Errors carry the server's own sentence (ServerError).
import type { ArabicPicks, Lang } from '@shawarma/shared';
import { failure, OfflineError } from '../api';
import { langHeaders } from '../i18n';

export interface LibraryTrack {
  id: string; slot: number; title: Record<Lang, string>; request: Record<Lang, string>; code: string; plays: number;
  bars?: number; bpm?: number | null; seconds?: number | null;
  /** Arabic mode's picks it was made with (absent: not Arabic). */
  arabic?: ArabicPicks;
}
export interface LibraryView { id: string; tracks: LibraryTrack[]; others: string[]; packsUrl?: string }
export interface PackView { month: string; theme: string; loops: LibraryTrack[]; zipBytes: number; files: number; others: string[]; packsUrl?: string }
export interface LibraryIndex { pages: { id: string; tracks: number }[]; packs: { month: string; theme: string }[] }

/** /library, /library/<id> (and /ar/...): the index (id null) or a page. */
export const LIBRARY_PATH = /^\/library(?:\/([a-z0-9-]{3,60}))?\/?$/;
/** /loops/<YYYY-MM>: a loop pack. */
export const PACK_PATH = /^\/loops\/(\d{4}-\d{2})\/?$/;
export const isLibraryPath = (p: string) => LIBRARY_PATH.test(p) || PACK_PATH.test(p);
export const libraryIdOf = (p: string) => LIBRARY_PATH.exec(p)?.[1] ?? null;
export const packMonthOfPath = (p: string) => PACK_PATH.exec(p)?.[1] ?? null;

const call = async <T,>(url: string, method = 'GET', body?: unknown, keepalive = false): Promise<T> => {
  let res: Response;
  try {
    res = await fetch(url, body === undefined ? { method, headers: langHeaders() } : { method, keepalive, headers: { 'content-type': 'application/json', ...langHeaders() }, body: JSON.stringify(body) });
  } catch { throw new OfflineError(); }
  if (!res.ok) throw await failure(res);
  return res.json() as Promise<T>;
};
const one = (id: string) => `/api/library/tracks/${encodeURIComponent(id)}`;

export const getLibraryIndex = () => call<LibraryIndex>('/api/library');
export const getLibraryPage = (id: string) => call<LibraryView>(`/api/library/${encodeURIComponent(id)}`);
export const getPack = (month: string) => call<PackView>(`/api/loops/${encodeURIComponent(month)}`);
export const countPlay = (id: string) => call<{ ok: true }>(`${one(id)}/play`, 'POST', {}).catch(() => undefined);
/** A tap on "Make your own from this": counted before the page goes (keepalive). */
export const countMakeOwn = (id: string) => call<{ ok: true }>(`${one(id)}/make-own`, 'POST', {}, true).catch(() => undefined);
/** The pre-flight check of the tracks on the page (`idOf` names the track whose code it is). */
export const precheckLibrary = (idOf: (code: string) => string | null) => (code: string) => {
  const id = idOf(code);
  if (!id) return Promise.resolve({ hang: false, error: 'Only the tracks on this page can be checked here.' });
  return call<{ ok: boolean; hang?: boolean; error?: string }>(`${one(id)}/precheck`, 'POST', { code })
    .then((r) => ({ hang: Boolean(r.hang), ...(r.error ? { error: r.error } : {}) }));
};

/** "1:04" from seconds. */
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`;
/** The tempo a track's code sets (setcpm(x): x cycles a minute, four beats a cycle), or null. */
export function bpmOf(code: string): number | null {
  const cpm = /setcpm\(\s*(\d+(?:\.\d+)?)/.exec(code);
  if (cpm) return Math.round(Number(cpm[1]) * 4);
  const cps = /setcps\(\s*(\d+(?:\.\d+)?)/.exec(code);
  return cps ? Math.round(Number(cps[1]) * 240) : null;
}
/** A zip's size in MB with one decimal ("41.2"). */
export const megabytes = (bytes: number) => (Math.round((bytes / 1e6) * 10) / 10).toFixed(1);
