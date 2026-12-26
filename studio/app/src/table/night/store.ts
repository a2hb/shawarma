// Game nights: kept in this browser, and with the account when the person is signed in (the newer of the two wins).
// The one on the table now is `open`; themes made with no night open are kept in `loose`.
import { useSyncExternalStore } from 'react';
import { copyNight, NIGHT_SCENES_MAX, parseNight, parseTheme, type Night, type NightScene, type Theme } from '@shawarma/shared';
import { about, codeView, readyView, type SceneView, type TableView } from '../doc';
import { isReadyId } from '../ready';
import { learnShares, removeShare } from './share';

const KEY = 'shawarma.nights';
interface Kept { nights: Night[]; loose: Theme[] }
const EMPTY: Kept = { nights: [], loose: [] };
let kept: Kept = EMPTY;
let signedIn = false, loaded = false;
const watchers = new Set<() => void>();
const newId = () => { const a = crypto.getRandomValues(new Uint8Array(9)); return [...a].map((x) => (x % 36).toString(36)).join(''); };

function read(): Kept {
  try {
    const x = JSON.parse(localStorage.getItem(KEY) ?? '{}') as { nights?: unknown[]; loose?: unknown[] };
    return { nights: (x.nights ?? []).map(parseNight).filter((n): n is Night => n !== null), loose: (x.loose ?? []).map(parseTheme).filter((t): t is Theme => t !== null) };
  } catch { return { nights: [], loose: [] }; }
}
function put(next: Kept) {
  kept = next;
  try { localStorage.setItem(KEY, JSON.stringify(kept)); } catch { /* full or private: it lasts as long as the page */ }
  for (const w of watchers) w();
}
const pending = new Map<string, ReturnType<typeof setTimeout>>();
function send(n: Night) {
  if (!signedIn) return;
  clearTimeout(pending.get(n.id));
  pending.set(n.id, setTimeout(() => { pending.delete(n.id); void fetch(`/api/table/nights/${encodeURIComponent(n.id)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(n) }).catch(() => {}); }, 700));
}

/** Once a page: what this browser has, then what the account has. */
export async function loadNights(account: boolean): Promise<void> {
  if (!loaded) { loaded = true; put(read()); window.addEventListener('storage', (e) => { if (e.key === KEY) { kept = read(); for (const w of watchers) w(); } }); }
  if (!account || signedIn) return;
  signedIn = true;
  try {
    const r = await fetch('/api/table/nights');
    if (!r.ok) return;
    const x = (await r.json()) as { nights: unknown[]; boards?: Record<string, string> };
    learnShares(x.boards ?? {});
    const theirs = x.nights.map(parseNight).filter((n): n is Night => n !== null);
    const by = new Map(theirs.map((n) => [n.id, n]));
    for (const n of kept.nights) { const t = by.get(n.id); if (!t || n.at > t.at) { by.set(n.id, n); send(n); } }
    put({ ...kept, nights: [...by.values()].sort((a, b) => b.at - a.at) });
  } catch { /* offline: what is here */ }
}
export const useNights = () => useSyncExternalStore((cb) => { watchers.add(cb); return () => { watchers.delete(cb); }; }, () => kept, () => EMPTY);
export const nightOf = (id: string) => kept.nights.find((n) => n.id === id);

export function saveNight(n: Night): Night { const x = { ...n, at: Date.now() }; put({ ...kept, nights: [x, ...kept.nights.filter((o) => o.id !== n.id)] }); send(x); return x; }
export function newNight(name: string, scenes: Omit<NightScene, 'id'>[], more: Partial<Pick<Night, 'folder' | 'themes'>> = {}): Night {
  return saveNight({ v: 1, id: newId(), name, at: 0, scenes: scenes.slice(0, NIGHT_SCENES_MAX).map((s, i) => ({ ...s, id: `s${i}` })), themes: more.themes ?? [], ...(more.folder ? { folder: more.folder } : {}) });
}
export const copyOf = (n: Night, name: string): Night => saveNight(copyNight(n, newId(), name, Date.now()));
export function dropNight(id: string): void {
  clearTimeout(pending.get(id));
  put({ ...kept, nights: kept.nights.filter((n) => n.id !== id) });
  // its link goes with it (the server does the same for the account's own)
  void removeShare(id).catch(() => {});
  if (signedIn) void fetch(`/api/table/nights/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
}
export const setLoose = (themes: Theme[]) => put({ ...kept, loose: themes });
export const themeId = newId;

/** The scene of a ready table by its name on the line (`dungeon/fight`). */
export function readyScene(id: string): SceneView | undefined { const t = id.split('/')[0]; return isReadyId(t) ? readyView(t).scenes.find((s) => s.id === id) : undefined; }
/** A night as the room shows it. */
export function nightView(n: Night): TableView {
  const seen = new Set<string>();
  return { id: `night-${n.id}`, name: n.name, kind: 'own', themes: n.themes, scenes: n.scenes.flatMap((s): SceneView[] => {
    const r = 'ready' in s.src ? readyScene(s.src.ready) : undefined;
    if (!r || seen.has(r.id)) return [];
    seen.add(r.id);
    // a name of its own may say what it is better than the ready scene's drawing; the music and ambience stay
    const own = s.name && s.name !== r.name ? about(s.name).emblem : 'note';
    return [{ ...r, ...(s.amb ? { amb: s.amb } : {}), ...(s.fx?.length ? { fx: s.fx } : {}), ...(s.name ? { name: s.name, hint: r.name } : {}), ...(own !== 'note' ? { emblem: own } : {}), ...(s.note ? { note: s.note } : {}) }];
  }) };
}
/** What a person keeps next to a track of their own that is a table: notes by scene, themes, the order. */
export const ownNightId = (projectId: string) => `t-${projectId}`.slice(0, 80);
export function ownView(projectId: string | null, name: string, code: string, n: Night | undefined): TableView {
  const notes = Object.fromEntries((n?.scenes ?? []).flatMap((s) => ('own' in s.src && s.note ? [[s.src.own, s.note]] : [])));
  const v = codeView(projectId ?? 'new', name, code, { themes: n?.themes ?? [], notes });
  const order = (n?.scenes ?? []).flatMap((s) => ('own' in s.src ? [s.src.own] : []));
  const at = (x: SceneView) => { const i = order.indexOf(x.name); return i < 0 ? order.length : i; };
  return { ...v, scenes: v.scenes.map((s, i) => [s, i] as const).sort((a, b) => at(a[0]) - at(b[0]) || a[1] - b[1]).map(([s]) => s) };
}
