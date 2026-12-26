// "Pass the track": the taps a friend makes on a shared track's page, with no AI at all. A row for each part with
// Mute and a sound to swap to, and the tempo. The taps are DATA (part ids, sound names from a fixed list, a whole
// number of BPM), never code: the page plays `applyTaps(code, taps)` at once, and "Send it back" sends only the
// taps; the server makes the same code from the shared track itself (server/src/shares/pass.ts). So a friend can
// never put code of their own into the maker's browser.
//  - Mute: the part's own mute rewrite (parts.ts): a const's pattern becomes `silence`, a block gets the `_` prefix.
//  - Swap, a melody: a part that names exactly ONE plain sound (`.s("piano")`) may take another from TAP_SOUNDS.
//  - Swap, drums: a part made only of the drum names every kit has may change kit (`.bank("808")`, DRUM_KITS).
//    Anything else (two sounds, a pattern of sounds, another bank, hand drums) has Mute alone.
//  - Tempo: the last setcpm/setcps as written (the app's editor/tempo.ts reads it the same way), within TEMPO_DOWN
//    and TEMPO_UP of the track's own; a track with none gets `setcpm(<bpm>/4)` on its first line.
import * as walk from 'acorn-walk';
import type * as acorn from 'acorn';
import { parseProgram } from './ast';
import { songParts, type SongPart } from './parts';
import { findScenes } from './scenes';

type Node = acorn.Node & { [k: string]: any };

/** The sounds a melody may swap to: all in the hosted packs (soundPacks.ts), all pitched. */
export const TAP_SOUNDS = ['piano', 'oud', 'gm_acoustic_guitar_nylon', 'gm_flute', 'gm_string_ensemble_1', 'gm_vibraphone', 'triangle', 'sawtooth', 'square'] as const;
/** The drum kits: the studio's own (no bank), and the two drum machines of the hosted packs. */
export const DRUM_KITS = ['kit', 'kit808', 'kit909'] as const;
export const KIT_BANK: Record<string, string> = { kit: '', kit808: '808', kit909: '909' };
export const BANK_KIT: Record<string, string> = { '': 'kit', '808': 'kit808', '909': 'kit909' };
/** The drum names all three kits have. */
export const KIT_DRUMS = new Set(['bd', 'sd', 'hh', 'oh', 'cp', 'rim', 'lt', 'mt', 'ht', 'cr']);
export const PLAIN_SOUND = /^[a-z][a-z0-9_]{0,39}$/;

/** The engine's tempo when the code names none: 0.5 cycles a second, 4 beats a cycle. */
export const DEFAULT_BPM = 120;
export const TEMPO_DOWN = 0.6;
export const TEMPO_UP = 1.6;
/** The most parts a track's page gives a row to (and the most a set of taps may name). */
export const TAP_PARTS_MAX = 16;

export interface Taps {
  /** Part ids (parts.ts songParts) that are off. */
  muted: string[];
  /** Part id -> the sound or kit it plays instead (one of that part's `options`). */
  sounds: Record<string, string>;
  /** Whole BPM, or null: the track's own. */
  tempo: number | null;
}
export const noTaps = (): Taps => ({ muted: [], sounds: {}, tempo: null });

export interface TapPart {
  id: string;
  /** The part's name in the code (the page shows a readable one, player/partName.ts). */
  name: string;
  sound?: string;
  /** What it may swap to, with what it plays now; null: Mute alone. */
  swap: { kind: 'sound' | 'kit'; current: string; options: string[] } | null;
}
export interface TapControls {
  parts: TapPart[];
  /** `min` equal to `max`: the tempo cannot be changed here (the code sets it in a way taps cannot rewrite). */
  tempo: { bpm: number; min: number; max: number };
}

export interface Edit { from: number; to: number; insert: string }
interface Swap { kind: 'sound' | 'kit'; current: string; options: string[]; edits(to: string): Edit[] }

const TEMPO_CALL = /\b(setcpm|setCpm|setcps|setCps)\(\s*(\d+(?:\.\d+)?|\.\d+)\s*(?:\/\s*(\d+(?:\.\d+)?)\s*)?\)/g;
const inComment = (code: string, at: number) => {
  const lineStart = code.lastIndexOf('\n', at - 1) + 1;
  if (code.slice(lineStart, at).includes('//')) return true;
  const open = code.lastIndexOf('/*', at);
  return open !== -1 && code.indexOf('*/', open) > at;
};
/** The last tempo call with a plain number: its BPM, its form, and where its argument is written. */
export function writtenTempo(code: string): { bpm: number; fn: 'cpm' | 'cps'; from: number; to: number } | null {
  let found: { bpm: number; fn: 'cpm' | 'cps'; from: number; to: number } | null = null;
  for (const m of code.matchAll(TEMPO_CALL)) {
    if (inComment(code, m.index)) continue;
    const den = m[3] !== undefined ? Number(m[3]) : 1;
    if (den === 0) continue;
    const value = Number(m[2]) / den;
    const fn = m[1].toLowerCase() === 'setcpm' ? 'cpm' : 'cps';
    const from = m.index + m[0].indexOf('(') + 1;
    found = { bpm: fn === 'cpm' ? value * 4 : value * 240, fn, from, to: m.index + m[0].length - 1 };
  }
  return found && Number.isFinite(found.bpm) && found.bpm > 0 ? found : null;
}
/** The code sets its tempo in a way this file cannot rewrite (a name or a sum, not a plain number): the tempo is then not offered. */
export function tempoLocked(code: string): boolean {
  let any = 0;
  for (const m of code.matchAll(/\bset[Cc]p[ms]\s*\(/g)) if (!inComment(code, m.index)) any++;
  let plain = 0;
  for (const m of code.matchAll(TEMPO_CALL)) if (!inComment(code, m.index)) plain++;
  return any > plain;
}
const num = (x: number) => String(Number(x.toFixed(3)));

/** What one part may swap to, and the edits that do it; null: Mute alone. */
function swapOf(part: SongPart, ast: acorn.Program, code: string): Swap | null {
  const sounds: Node[] = [];   // the string arguments of s(...) / sound(...)
  const soundCalls: Node[] = [];
  const banks: Node[] = [];    // the .bank(...) calls
  let plain = true;
  walk.full(ast as Node, (x: Node) => {
    if (x.type !== 'CallExpression' || x.start < part.span.from || x.end > part.span.to) return;
    const name = x.callee.type === 'Identifier' ? x.callee.name : x.callee.type === 'MemberExpression' && !x.callee.computed ? x.callee.property?.name : null;
    if (name !== 's' && name !== 'sound' && name !== 'bank') return;
    const arg = x.arguments[0] as Node | undefined;
    if (x.arguments.length !== 1 || !arg || arg.type !== 'Literal' || typeof arg.value !== 'string') { plain = false; return; }
    if (name === 'bank') { if (x.callee.type === 'MemberExpression') banks.push(x); else plain = false; } else { sounds.push(arg); soundCalls.push(x); }
  });
  if (!plain || !sounds.length) return null;
  const quote = (n: Node) => code[n.start] === "'" ? "'" : '"';
  if (part.sound === 'drums') {
    const words = sounds.flatMap((a) => String(a.value).match(/[A-Za-z_][\w]*/g) ?? []);
    if (!words.length || !words.every((w) => KIT_DRUMS.has(w))) return null;
    if (banks.length > 1) return null;
    const bank = banks[0] ? String((banks[0].arguments[0] as Node).value) : '';
    if (!(bank in BANK_KIT)) return null;
    return {
      kind: 'kit', current: BANK_KIT[bank], options: [...DRUM_KITS],
      edits: (to) => {
        const want = KIT_BANK[to];
        if (banks[0]) {
          const arg = banks[0].arguments[0] as Node;
          return want ? [{ from: arg.start, to: arg.end, insert: `${quote(arg)}${want}${quote(arg)}` }] : [{ from: banks[0].callee.object.end, to: banks[0].end, insert: '' }];
        }
        return want ? soundCalls.map((c) => ({ from: c.end, to: c.end, insert: `.bank("${want}")` })) : [];
      },
    };
  }
  if (banks.length) return null;
  const names = new Set(sounds.map((a) => String(a.value)));
  const current = [...names][0];
  if (names.size !== 1 || !PLAIN_SOUND.test(current)) return null;
  return {
    kind: 'sound', current, options: (TAP_SOUNDS as readonly string[]).includes(current) ? [...TAP_SOUNDS] : [current, ...TAP_SOUNDS],
    edits: (to) => sounds.map((a) => ({ from: a.start, to: a.end, insert: `${quote(a)}${to}${quote(a)}` })),
  };
}

function read(code: string): { parts: SongPart[]; swaps: (Swap | null)[]; tempo: ReturnType<typeof writtenTempo>; held: boolean } {
  const ast = parseProgram(code);
  // a game-night board's track (scenes.ts): a part that holds a scene (its arrange() written as a block) is not
  // offered, its mute would silence every scene; every other tap keeps the scenes where they are (taps.test.ts)
  const scenes = ast ? findScenes(code) : [];
  const holdsScene = (p: SongPart) => scenes.some((s) => p.span.from <= s.entry.from && p.span.to >= s.entry.to);
  const all = ast ? songParts(code) : [];
  const parts = all.filter((p) => !holdsScene(p)).slice(0, TAP_PARTS_MAX);
  // a part held back still sounds: muting every part on offer then leaves the track playing
  const held = parts.length < Math.min(all.length, TAP_PARTS_MAX) || all.some(holdsScene);
  return { parts, swaps: parts.map((p) => (ast ? swapOf(p, ast, code) : null)), tempo: writtenTempo(code), held };
}

/** The tempo's range for a track that plays at `bpm`; `locked`: no range (min and max are the tempo itself, and the page shows no slider). */
const tempoRange = (bpm: number, locked = false) => {
  const at = Math.round(bpm);
  return locked ? { bpm: at, min: at, max: at } : { bpm: at, min: Math.max(20, Math.round(bpm * TEMPO_DOWN)), max: Math.min(400, Math.round(bpm * TEMPO_UP)) };
};

/** What a friend may tap on this track. */
export function tapControls(code: string): TapControls {
  const { parts, swaps, tempo } = read(code);
  return {
    parts: parts.map((p, i) => ({ id: p.id, name: p.name, ...(p.sound ? { sound: p.sound } : {}), swap: swaps[i] && { kind: swaps[i]!.kind, current: swaps[i]!.current, options: swaps[i]!.options } })),
    tempo: tempoRange(tempo?.bpm ?? DEFAULT_BPM, tempoLocked(code)),
  };
}

/**
 * Taps as the track takes them, from anything a browser may send: only parts the track has, only the sounds each
 * offers, a whole tempo inside the range; a swap to the sound a part already has and a tempo equal to the track's
 * are dropped. Null when it is not a set of taps, names anything the track does not offer, or turns every part off.
 */
export function cleanTaps(code: string, raw: unknown): Taps | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (Object.keys(r).some((k) => k !== 'muted' && k !== 'sounds' && k !== 'tempo')) return null;
  const controls = tapControls(code);
  const held = read(code).held;
  const byId = new Map(controls.parts.map((p) => [p.id, p]));
  const mutedRaw = r.muted ?? [];
  if (!Array.isArray(mutedRaw) || mutedRaw.length > TAP_PARTS_MAX * 2 || !mutedRaw.every((m) => typeof m === 'string' && byId.has(m))) return null;
  const off = new Set(mutedRaw as string[]);
  const muted = controls.parts.filter((p) => off.has(p.id)).map((p) => p.id);
  if (controls.parts.length && muted.length === controls.parts.length && !held) return null;
  const soundsRaw = r.sounds ?? {};
  if (!soundsRaw || typeof soundsRaw !== 'object' || Array.isArray(soundsRaw) || Object.keys(soundsRaw).length > TAP_PARTS_MAX) return null;
  const sounds: Record<string, string> = {};
  for (const p of controls.parts) {
    if (!Object.prototype.hasOwnProperty.call(soundsRaw, p.id)) continue;
    const to = (soundsRaw as Record<string, unknown>)[p.id];
    if (typeof to !== 'string' || !p.swap || !p.swap.options.includes(to)) return null;
    if (to !== p.swap.current) sounds[p.id] = to;
  }
  if (Object.keys(soundsRaw).some((k) => !byId.has(k))) return null;
  const t = r.tempo ?? null;
  if (t !== null && (typeof t !== 'number' || !Number.isInteger(t) || t < controls.tempo.min || t > controls.tempo.max)) return null;
  return { muted, sounds, tempo: t === controls.tempo.bpm ? null : (t as number | null) };
}

/** The track with these taps, as it plays and as it is stored; null when the taps are not this track's (cleanTaps). */
export function applyTaps(code: string, raw: Taps): string | null {
  const taps = cleanTaps(code, raw);
  if (!taps) return null;
  const { parts, swaps, tempo } = read(code);
  const off = new Set(taps.muted);
  const edits: Edit[] = [];
  parts.forEach((p, i) => {
    if (off.has(p.id)) edits.push(p.mute);
    else if (taps.sounds[p.id] !== undefined && swaps[i]) edits.push(...swaps[i]!.edits(taps.sounds[p.id]));
  });
  let lead = '';
  if (taps.tempo !== null) {
    if (tempo) edits.push({ from: tempo.from, to: tempo.to, insert: tempo.fn === 'cpm' ? `${num(taps.tempo)}/4` : num(taps.tempo / 240) });
    else lead = `setcpm(${num(taps.tempo)}/4)\n`;
  }
  edits.sort((a, b) => b.from - a.from || b.to - a.to);
  let out = code;
  let floor = Infinity;
  for (const e of edits) {
    if (e.to > floor) return null;   // two edits over the same text: never (a muted part has no swap)
    out = out.slice(0, e.from) + e.insert + out.slice(e.to);
    floor = e.from;
  }
  return lead + out;
}

/** What a set of taps changes, for the words on the page ("an oud in place of the lute, flute off, faster"). */
export interface TapsChange {
  any: boolean;
  muted: string[];
  swapped: { id: string; from: string; to: string }[];
  tempo: { from: number; to: number } | null;
}
export function tapsChange(code: string, raw: Taps): TapsChange {
  const taps = cleanTaps(code, raw);
  if (!taps) return { any: false, muted: [], swapped: [], tempo: null };
  const controls = tapControls(code);
  const off = new Set(taps.muted);
  const swapped = controls.parts.flatMap((p) => (!off.has(p.id) && taps.sounds[p.id] !== undefined && p.swap ? [{ id: p.id, from: p.swap.current, to: taps.sounds[p.id] }] : []));
  const tempo = taps.tempo === null ? null : { from: controls.tempo.bpm, to: taps.tempo };
  return { any: taps.muted.length > 0 || swapped.length > 0 || tempo !== null, muted: taps.muted, swapped, tempo };
}
