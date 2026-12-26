// A board given to another game master (server/src/table/boards.ts): the links this browser made, and what a person
// does with one. A link made with an account is known on every device (store.ts gets the list with the nights); one
// made without an account is this browser's: the key that changes or removes it is kept here only.
import { useSyncExternalStore } from 'react';
import { parseNight, sharedNight, type Night } from '@shawarma/shared';
import { langHeaders } from '../../i18n';
import { OfflineError, ServerError } from '../../api';

const KEY = 'shawarma.boards';
interface Mine { id: string; key?: string }
type Kept = Record<string, Mine>;
let kept: Kept | null = null;
let on = false;
const watchers = new Set<() => void>();
const EMPTY: Kept = {};
function read(): Kept {
  if (kept) return kept;
  try { const x = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Kept; kept = x && typeof x === 'object' && !Array.isArray(x) ? x : {}; } catch { kept = {}; }
  return kept;
}
function put(next: Kept) {
  kept = next;
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* full or private: as long as the page */ }
  for (const w of watchers) w();
}
const drop = (nightId: string) => { const { [nightId]: _, ...rest } = read(); put(rest); };

/** The server gives links (hosted). Without them no Share board is shown. */
export const setSharing = (x: boolean) => { on = x; for (const w of watchers) w(); };
const watch = (cb: () => void) => { watchers.add(cb); return () => { watchers.delete(cb); }; };
export const useSharing = () => useSyncExternalStore(watch, () => on, () => false);
export const useShares = () => useSyncExternalStore(watch, read, () => EMPTY);
/** The account's own links (night id to link id), from any device. */
export const learnShares = (theirs: Record<string, string>) => put({ ...read(), ...Object.fromEntries(Object.entries(theirs).map(([n, id]) => [n, read()[n]?.id === id ? read()[n] : { id }])) });

async function call<T>(method: string, path: string, body?: unknown, key?: string): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api/table/boards${path}`, { method, headers: { ...langHeaders(), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(key ? { 'X-Table-Key': key } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); } catch { throw new OfflineError(); }
  const x = await r.json().catch(() => ({})) as T & { error?: string; code?: string };
  if (!r.ok) throw new ServerError(x.error ?? '', r.status, x.code);
  return x;
}
const lost = (e: unknown) => e instanceof ServerError && e.status === 404;

/** Its private notes never leave the page: they are taken out here, and again by the server. */
const outward = (n: Night) => ({ ...sharedNight(n), id: n.id });
export async function makeShare(n: Night): Promise<void> { put({ ...read(), [n.id]: await call<Mine>('POST', '', { night: outward(n) }) }); }
export interface OwnShare { copies: number; takenDown: boolean; /** What the link holds is not what the board is now. */ behind: boolean }
/** How a night's link is doing; null when there is none (any more). */
export async function ownShare(n: Night): Promise<OwnShare | null> {
  const m = read()[n.id];
  if (!m) return null;
  try {
    const r = await call<{ copies: number; takenDown: boolean; night: unknown }>('GET', `/${m.id}/own`, undefined, m.key);
    const there = parseNight(r.night);
    return { copies: r.copies, takenDown: r.takenDown, behind: !there || same(there) !== same(sharedNight(n)) };
  } catch (e) { if (lost(e)) { drop(n.id); return null; } throw e; }
}
/** The database gives a scene's fields back in its own order. */
const same = (n: Night) => JSON.stringify([n.name, n.scenes.map((s) => [s.src, s.name ?? '', Object.entries(s.amb ?? { none: 1 }).sort(), s.fx ?? []]), n.themes.map((x) => [x.id, x.name, x.kind, x.steps])]);
export async function updateShare(n: Night): Promise<void> { const m = read()[n.id]; if (m) await call('PUT', `/${m.id}`, { night: outward(n) }, m.key); }
export async function removeShare(nightId: string): Promise<void> {
  const m = read()[nightId];
  if (!m) return;
  try { await call('DELETE', `/${m.id}`, undefined, m.key); } catch (e) { if (!lost(e)) throw e; }
  drop(nightId);
}

// ---- someone else's board ----
export async function getBoard(id: string): Promise<{ night: Night; packsUrl?: string; signedIn: boolean } | null> {
  try { const r = await call<{ night: unknown; packsUrl?: string; signedIn: boolean }>('GET', `/${id}`); const night = parseNight(r.night); return night && { ...r, night }; } catch (e) { if (lost(e)) return null; throw e; }
}
export const countCopy = (id: string) => void call('POST', `/${id}/copied`, {}).catch(() => {});
export const reportBoard = (id: string, reason: string) => call('POST', `/${id}/report`, { reason });
