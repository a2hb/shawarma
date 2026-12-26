// Three levels of one track: calm, tense and fight. A level ADDS to the one before it, so the three play in step and
// a game or a board moves between them with their volumes alone (stage.mjs layerGains). The levels are made by rules
// from the track's own parts (parts.ts): what each part plays says how much it pushes. No model is asked.
import { UNPITCHED } from './harmony.mjs';
import { songParts } from './parts';
import type { NoteRow } from './partsPack';

export const LAYERS = ['calm', 'tense', 'fight'] as const;
export type Layer = (typeof LAYERS)[number];

/** What one part does in the bars that loop. */
export interface PartFacts {
  id: string;
  name: string;
  /** Hits with no pitch, low notes, or other notes. */
  kind: 'drums' | 'bass' | 'notes';
  /** Starts per bar. */
  density: number;
  /** How much it pushes, 0 (a held pad) to 6 (kick and snare). */
  push: number;
  /** A drum part with both heavy hits (kick, snare, clap, toms) and light ones (hats, shakers): it can be two layers. */
  mixed: boolean;
}
/** A part in a layer; `only`: just its light or its heavy hits. */
export interface LayerPiece { id: string; only?: 'light' | 'heavy' }
export type LayerPlan = Record<Layer, LayerPiece[]>;

const HEAVY_WORDS = '(?:^|_)(?:bd|sd|cp|lt|mt|ht|cr|doum|slap|kick|snare|clap|tom)(?![a-z])';
export const HEAVY = new RegExp(HEAVY_WORDS, 'i');
const isHit = (r: NoteRow) => r[2] === null || UNPITCHED.test(r[3]);

/** The facts of one part from its notes in the loop (`rows`, over `bars` bars); null: it is silent there. */
export function partFacts(part: { id: string; name: string }, rows: readonly NoteRow[], bars: number): PartFacts | null {
  if (!rows.length || !(bars > 0)) return null;
  const starts = new Set(rows.map((r) => Math.round(r[0] * 192)));
  const density = starts.size / bars;
  const quick = Math.min(density, 16) / 16;
  const base = { id: part.id, name: part.name, density };
  if (rows.filter(isHit).length > rows.length / 2) {
    const heavy = rows.filter((r) => HEAVY.test(r[3])).length;
    return { ...base, kind: 'drums', push: heavy ? 5 + quick : 2.5 + quick, mixed: heavy > 0 && heavy < rows.length };
  }
  const notes = rows.filter((r) => r[2] !== null);
  const mean = notes.reduce((n, r) => n + r[2]!, 0) / notes.length;
  if (mean < 48) return { ...base, kind: 'bass', push: 3 + quick, mixed: false };
  const held = notes.reduce((n, r) => n + (r[1] - r[0]), 0) / notes.length;
  return { ...base, kind: 'notes', push: quick * 5 + (held >= 0.5 ? 0 : 0.5), mixed: false };
}

/**
 * The three layers. Parts go from the one that pushes least to the one that pushes most; calm starts with notes, not
 * drums, when the track has any. No layer is empty: a gap is filled from the layer next to it, then by taking a drum
 * part's light and heavy hits apart. Null: the track has too few parts to give three levels.
 */
export function planLayers(facts: readonly PartFacts[]): LayerPlan | null {
  type Item = LayerPiece & { push: number; kind: PartFacts['kind'] };
  let items: Item[] = facts.map(({ id, push, kind }) => ({ id, push, kind }));
  const mixed = facts.filter((f) => f.mixed).sort((a, b) => b.push - a.push);
  while (items.length < LAYERS.length && mixed.length) {
    const f = mixed.shift()!;
    items = items.flatMap((i): Item[] => (i.id === f.id ? [{ ...i, only: 'light', push: 2.5 }, { ...i, only: 'heavy' }] : [i]));
  }
  if (items.length < LAYERS.length) return null;
  items.sort((a, b) => a.push - b.push);
  const first = items.findIndex((i) => i.kind === 'notes');
  if (first > 0) items.unshift(...items.splice(first, 1));
  // where tense and fight start: by push, then moved so that each layer keeps one part at least
  const n = items.length;
  let tense = Math.max(1, items.findIndex((i, at) => at > 0 && i.push >= 2));
  let fight = items.findIndex((i, at) => at > 0 && i.push >= 4);
  if (fight < 0) fight = n - 1;
  fight = Math.min(n - 1, Math.max(2, fight));
  tense = Math.min(fight - 1, tense);
  const piece = ({ id, only }: Item): LayerPiece => (only ? { id, only } : { id });
  return { calm: items.slice(0, tense).map(piece), tense: items.slice(tense, fight).map(piece), fight: items.slice(fight).map(piece) };
}

/** Keeps one kind of a drum pattern's hits. Single quotes and a regular expression: a "string" would become a pattern. */
export const hitsFilter = (only: 'light' | 'heavy') => `.filterValues(v => ${only === 'light' ? '!' : ''}/${HEAVY_WORDS}/i.test(v.s))`;

/** The track with only these pieces sounding (for playing or rendering, never saved). */
export function piecesCode(code: string, pieces: readonly LayerPiece[]): string {
  const edits = songParts(code).flatMap((p) => {
    const mine = pieces.filter((x) => x.id === p.id);
    if (!mine.length) return [p.mute];
    const only = mine.length === 1 ? mine[0].only : undefined;   // both halves: the whole part
    if (!only) return [];
    const text = code.slice(p.span.from, p.span.to);
    const label = p.id.startsWith('label:') ? /^[\w$]+\s*:/.exec(text)?.[0] ?? '' : '';
    const pattern = text.slice(label.length).trim().replace(/;$/, '');
    return [{ ...p.span, insert: `${label}${label ? ' ' : ''}(${pattern}\n)${hitsFilter(only)}` }];
  }).sort((a, b) => b.from - a.from);
  let out = code;
  for (const e of edits) out = out.slice(0, e.from) + e.insert + out.slice(e.to);
  return out;
}

/** One layer alone: what its file holds. */
export const layerCode = (code: string, plan: LayerPlan, layer: Layer) => piecesCode(code, plan[layer]);
/** The track at a level: this layer and the ones under it. What a live board plays when it plays code, not files. */
export const levelCode = (code: string, plan: LayerPlan, layer: Layer) => piecesCode(code, LAYERS.slice(0, LAYERS.indexOf(layer) + 1).flatMap((l) => plan[l]));

/** The level names at an intensity from 0 to 1: the highest layer that is heard. */
export const levelAt = (intensity: number): Layer => (intensity <= 0 ? 'calm' : intensity <= 0.5 ? 'tense' : 'fight');
