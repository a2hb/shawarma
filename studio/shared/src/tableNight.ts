// A game night: the scenes of one evening in the order they are played, wherever each comes from, with the game
// master's private notes and the themes of the story. Kept in the browser, and with the account when there is one
// (server/src/table/routes.ts). Also the names both sides of the player link check against. Pure.
import { parseTheme, type Theme } from './tableTunes';

export const READY_TABLES = ['tavern', 'dungeon', 'wilderness', 'city', 'horror', 'sea', 'desert'] as const;
/** A scene of a ready table: `dungeon/fight`. */
export const READY_SCENE_ID = new RegExp(`^(?:${READY_TABLES.join('|')})/[a-z]{2,12}$`);
export const AMBIENCE_IDS = ['fire', 'crowd', 'rain', 'thunder', 'wind', 'birds', 'crickets', 'stream', 'sea', 'drips'] as const;
export const EFFECT_IDS = ['thunder', 'door', 'sword', 'arrow', 'spell', 'fireball', 'roar', 'bell', 'coins', 'heartbeat', 'horn', 'glass', 'wolf', 'dice', 'steps', 'sting'] as const;

export type AmbienceName = (typeof AMBIENCE_IDS)[number];
export type EffectName = (typeof EFFECT_IDS)[number];

export const NIGHT_SCENES_MAX = 24;
export const NOTE_MAX = 600;
/** Effects one scene keeps at hand. */
export const SCENE_FX_MAX = 3;
/** Where a scene's music is: a ready table's scene, or a scene of the track these notes belong to, by its name. */
export type NightSource = { ready: string } | { own: string };
export interface NightScene {
  id: string; src: NightSource; name?: string; note?: string;
  /** Its own ambience, 0 to 1 each (absent: the ready scene's; {}: quiet). */
  amb?: Partial<Record<AmbienceName, number>>;
  /** The effects at hand while it plays. */
  fx?: EffectName[];
}
export interface Night { v: 1; id: string; name: string; folder?: string; at: number; scenes: NightScene[]; themes: Theme[] }

const obj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const words = (x: unknown, max: number) => (typeof x === 'string' ? x.replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '');
const ambOf = (x: unknown): NightScene['amb'] => (obj(x) ? Object.fromEntries(AMBIENCE_IDS.flatMap((a) => { const l = x[a]; return typeof l === 'number' && l > 0 ? [[a, Math.min(1, l)]] : []; })) : undefined);
const fxOf = (x: unknown): EffectName[] => (Array.isArray(x) ? [...new Set(x.filter((f): f is EffectName => EFFECT_IDS.includes(f as EffectName)))].slice(0, SCENE_FX_MAX) : []);
const ID = /^[\p{L}\p{N}_-]{1,80}$/u;

/** A night as kept or sent: checked field by field, or null. */
export function parseNight(x: unknown): Night | null {
  if (!obj(x) || x.v !== 1 || typeof x.id !== 'string' || !ID.test(x.id) || !Array.isArray(x.scenes)) return null;
  const name = words(x.name, 80);
  const scenes: NightScene[] = [];
  for (const s of x.scenes.slice(0, NIGHT_SCENES_MAX)) {
    if (!obj(s) || typeof s.id !== 'string' || !ID.test(s.id) || !obj(s.src)) return null;
    const src = s.src;
    const from: NightSource | null = typeof src.ready === 'string' && READY_SCENE_ID.test(src.ready) ? { ready: src.ready }
      : words(src.own, 80) ? { own: words(src.own, 80) } : null;
    if (!from) continue;
    const own = words(s.name, 60), note = words(s.note, NOTE_MAX);
    const amb = ambOf(s.amb), fx = fxOf(s.fx);
    scenes.push({ id: s.id, src: from, ...(own ? { name: own } : {}), ...(note ? { note } : {}), ...(amb ? { amb } : {}), ...(fx.length ? { fx } : {}) });
  }
  const themes = (Array.isArray(x.themes) ? x.themes : []).slice(0, 12).map(parseTheme).filter((t): t is Theme => t !== null);
  const folder = words(x.folder, 40);
  return { v: 1, id: x.id, name, ...(folder ? { folder } : {}), at: typeof x.at === 'number' && Number.isFinite(x.at) ? x.at : 0, scenes, themes };
}

/** Last week's night again: the same scenes and themes under a new id, without what was written for last week. */
export function copyNight(n: Night, id: string, name: string, at: number, keepNotes = false): Night {
  return { ...structuredClone(n), id, name, at, scenes: n.scenes.map((s) => { const { note, ...rest } = s; return { ...rest, ...(keepNotes && note ? { note } : {}) }; }) };
}

/** What another game master gets by a link (server/src/table/boards.ts): the name, the ready scenes with their names,
 *  ambience and effects, and the themes. Never the private notes, the folder, the night's own id or its time. */
export function sharedNight(n: Night): Night {
  return { v: 1, id: 'shared', name: n.name, at: 0, themes: n.themes,
    scenes: n.scenes.filter((s) => 'ready' in s.src).map((s, i) => ({ id: `s${i}`, src: s.src, ...(s.name ? { name: s.name } : {}), ...(s.amb ? { amb: s.amb } : {}), ...(s.fx?.length ? { fx: s.fx } : {}) })) };
}
/** A board's address on the server: ten letters and digits, easy to read out. */
export const BOARD_ID = /^[a-hjkmnp-z2-9]{10}$/;
export const boardPath = (id: string) => `/table/b/${id}`;
// Links made held the whole board in the address (/table#night=…). They still open; none is made now, because such a
// link can be neither taken back nor reported.
const toUrl = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromUrl = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));
export const nightToHash = (n: Night) => `night=${toUrl(JSON.stringify(sharedNight(n)))}`;
export function nightFromHash(hash: string): Night | null {
  const m = /(?:^#?|&)night=([\w-]{10,20000})/.exec(hash);
  if (!m) return null;
  try { const n = parseNight(JSON.parse(fromUrl(m[1]))); return n && n.scenes.length ? sharedNight(n) : null; } catch { return null; }
}
