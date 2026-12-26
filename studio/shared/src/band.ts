// The game table's band: what a scene's notes become while it plays. A scene is written once, as code, and runs on
// from bar 0 for as long as the table stays in it. On the way to the speakers each note passes here:
//  - strength: four steps (calm, tense, fight, desperate). The code can say from which step a part plays (.heat(3),
//    heat.mjs); a scene with no marks gets its steps by the rules the game files use (layers.ts planLayers);
//  - variety: every 8 bars the band changes something by rule (a part rests, the tune thins out or moves an octave, the
//    drums play a fill), so a scene left on for an evening does not come round the same.
// Everything is worked out from the scene's seed and the bar's number, never from a clock or a random number: every
// browser at the table plays the same notes, and a late one lands on them. Pure, so it is tested without sound.
import { HEAVY, LAYERS, partFacts, planLayers } from './layers';
import type { NoteRow } from './partsPack';
import { isDrumHit } from './scenes';

/** 1 calm, 2 tense, 3 fight, 4 desperate. */
export type Strength = 1 | 2 | 3 | 4;
export const STRENGTHS: readonly Strength[] = [1, 2, 3, 4];
export const clampStrength = (n: number): Strength => Math.min(4, Math.max(1, Math.round(Number.isFinite(n) ? n : 1))) as Strength;

/** One note of a scene: where it starts and how long it is, in bars from the scene's own start. */
export interface Note { bar: number; len: number; value: Record<string, unknown> }

export type Role = 'drum' | 'bass' | 'chord' | 'tune' | 'air';
export interface Part { key: string; role: Role; /** the lowest and highest note (MIDI), or null: no pitch */ low: number | null; high: number | null; /** the code said when it plays */ marked: boolean; /** the strengths it plays at; a drum part can come in in two halves */ from: Strength; to: Strength; heavyFrom?: Strength }
export interface Band { parts: Map<string, Part>; /** some part has a .heat() mark: the code decides the steps */ marked: boolean; seed: number }

/** Bars in one phrase: the band changes something at each. */
export const PHRASE = 8;
/** Bars looked at to know the parts of a scene. */
export const SURVEY_BARS = 16;

const NOTE = /^([a-g])([#bsf]*)(-?\d+)?$/i;
const SEMI: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
/** A note value's MIDI number, or null. */
export function midiOf(v: Record<string, unknown>): number | null {
  const n = v.note;
  if (typeof n === 'number' && Number.isFinite(n)) return n;
  if (typeof n === 'string') {
    const m = NOTE.exec(n.trim());
    if (m) return SEMI[m[1].toLowerCase()] + [...m[2]].reduce((a, c) => a + (c === '#' || c === 's' ? 1 : -1), 0) + (Number(m[3] ?? 3) + 1) * 12;
    if (n.trim() !== '' && Number.isFinite(Number(n))) return Number(n);
  }
  if (typeof v.freq === 'number' && v.freq > 0) return 69 + 12 * Math.log2(v.freq / 440);
  return null;
}

/** A number from 0 up to 1 that depends only on what it is given (FNV-1a, then one round of mulberry32). */
export function chance(seed: number, ...of: (string | number)[]): number {
  let h = (2166136261 ^ seed) >>> 0;
  for (const x of of.join('|')) h = Math.imul(h ^ x.charCodeAt(0), 16777619) >>> 0;
  let t = Math.imul(h ^ (h >>> 15), 1 | h);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
/** A scene's seed: from its name and place, so it is the same in every browser. */
export const seedOf = (text: string) => Math.floor(chance(7, text) * 4294967296);

const heatOf = (v: Record<string, unknown>): [number, number] | null => (Array.isArray(v.heat) && v.heat.length === 2 && v.heat.every((x) => typeof x === 'number') ? (v.heat as [number, number]) : null);
/** What makes two notes the same part: the sound and its marks. */
export const partKey = (v: Record<string, unknown>): string => `${typeof v.bank === 'string' ? `${v.bank}_` : ''}${typeof v.s === 'string' ? v.s : 'triangle'}${heatOf(v)?.join('-') ?? ''}`;

const AIR = /^(pink|white|brown|crackle|rain|wind|sea|birds?|noise)/i;

/** The parts of a scene, from the notes of its first bars. */
export function surveyBand(notes: readonly Note[], seed: number): Band {
  const seen = new Map<string, { drum: boolean; air: boolean; heat: [number, number] | null; m: number[]; starts: Set<number>; long: number; n: number }>();
  for (const x of notes) {
    const key = partKey(x.value);
    const p = seen.get(key) ?? { drum: isDrumHit(x.value), air: typeof x.value.s === 'string' && AIR.test(x.value.s), heat: heatOf(x.value), m: [], starts: new Set<number>(), long: 0, n: 0 };
    const m = midiOf(x.value);
    if (m !== null) p.m.push(m);
    p.starts.add(Math.round(x.bar * 96));
    p.n++;
    if (x.len >= 0.5) p.long++;
    seen.set(key, p);
  }
  const parts = new Map<string, Part>();
  for (const [key, p] of seen) {
    const low = p.m.length ? Math.min(...p.m) : null, high = p.m.length ? Math.max(...p.m) : null;
    const mean = p.m.length ? p.m.reduce((a, b) => a + b, 0) / p.m.length : 0;
    const role: Role = p.drum || (low === null && !p.air) ? 'drum' : p.air ? 'air' : mean < 48 ? 'bass' : p.n / p.starts.size >= 1.8 || p.long / p.n > 0.6 ? 'chord' : 'tune';
    const heat = p.heat ?? [1, 4];
    parts.set(key, { key, role, low, high, marked: p.heat !== null, from: clampStrength(heat[0]), to: clampStrength(heat[1]) });
  }
  const marked = [...parts.values()].some((p) => p.marked);
  if (!marked) {
    // no marks: calm, tense and fight as the track's game files have them; too few parts for that: the drums wait for tense
    const bars = Math.max(1, Math.ceil(Math.max(0, ...notes.map((n) => n.bar + 1e-6))));
    const rows = (key: string) => notes.filter((n) => partKey(n.value) === key).map((n): NoteRow => [n.bar, n.bar + n.len, isDrumHit(n.value) ? null : midiOf(n.value), String(n.value.s ?? ''), 1]);
    const plan = planLayers([...parts.keys()].flatMap((key) => partFacts({ id: key, name: key }, rows(key), bars) ?? []));
    for (const p of parts.values()) if (!plan) { if (p.role === 'drum') p.from = 2; }
    if (plan) LAYERS.forEach((layer, i) => {
      for (const piece of plan[layer]) {
        const p = parts.get(piece.id)!;
        if (piece.only === 'heavy') p.heavyFrom = clampStrength(i + 1); else p.from = clampStrength(i + 1);
      }
    });
  }
  return { parts, marked, seed };
}

/** The parts that sound at a strength. */
const sounding = (band: Band, strength: Strength) => [...band.parts.values()].filter((p) => p.from <= strength && strength <= p.to);

/** The part that rests in a phrase, or null: never in the first phrase, and never when fewer than three with pitch would play. */
export function restingPart(band: Band, strength: Strength, phrase: number): string | null {
  if (phrase < 1) return null;
  const pitched = sounding(band, strength).filter((p) => p.role === 'chord' || p.role === 'tune' || p.role === 'bass');
  const may = pitched.filter((p) => p.role !== 'bass' || strength === 1);
  if (pitched.length < 3 || !may.length) return null;
  const pick = Math.floor(chance(band.seed, phrase, 'rest') * (may.length + 1));
  return may[pick]?.key ?? null;
}

type Turn = 'plain' | 'octave' | 'thin' | 'echo';
/** What the tune does in a phrase. */
export function tuneTurn(band: Band, part: Part, phrase: number): Turn {
  if (phrase < 1 || part.role !== 'tune') return 'plain';
  const x = chance(band.seed, phrase, part.key, 'tune');
  if (x < 0.2 && part.high !== null && (part.high + 12 <= 86 || part.low! - 12 >= 50)) return 'octave';
  return x < 0.45 ? 'thin' : x < 0.65 ? 'echo' : 'plain';
}

const times = (v: Record<string, unknown>, by: number) => ({ ...v, velocity: (typeof v.velocity === 'number' ? v.velocity : 1) * by });

/** What a note becomes at `strength`: nothing, itself (a little louder or softer), or itself and one more. */
export function playNote(n: Note, band: Band, strength: Strength): Note[] {
  const { heat: _heat, ...value } = n.value;
  const heat = heatOf(n.value) ?? [1, 4];
  const key = partKey(n.value);
  // (a part the survey did not hear yet: its own mark, or every strength)
  const part: Part = band.parts.get(key) ?? { key, role: isDrumHit(value) ? 'drum' : 'tune', low: null, high: null, marked: false, from: clampStrength(heat[0]), to: clampStrength(heat[1]) };
  if (strength > part.to || strength < (part.heavyFrom && HEAVY.test(String(value.s)) ? part.heavyFrom : part.from)) return [];
  const bar = Math.floor(n.bar + 1e-6);
  const phrase = Math.floor(bar / PHRASE);
  const place = Math.round((n.bar - bar) * 96);
  if (restingPart(band, strength, phrase) === part.key) return [];
  const r = (of: string) => chance(band.seed, bar, place, part.key, midiOf(value) ?? '', of);
  // hands are never exactly even
  const own: Note = { ...n, value: times(value, 0.9 + 0.2 * r('hand')) };
  const last = bar % PHRASE === PHRASE - 1;
  if (part.role === 'drum') {
    // the last half bar of a phrase is a fill: hits double, more often the hotter it is
    if (last && place >= 48 && strength >= 2 && r('fill') < strength * 0.18) return [own, { bar: n.bar + 1 / 16, len: n.len, value: times(value, 0.6) }];
    // desperate, in a scene with no marks of its own: the drums run in double time
    if (strength === 4 && !band.marked && r('run') < 0.7) return [own, { bar: n.bar + 1 / 8, len: n.len, value: times(value, 0.55) }];
    // now and then a quiet hit between two, or one left out off the beat
    if (phrase > 0 && r('ghost') < 0.05) return [own, { bar: n.bar + 1 / 16, len: n.len, value: times(value, 0.3) }];
    return phrase > 0 && place % 24 !== 0 && r('gap') < 0.06 ? [] : [own];
  }
  if (phrase > 0 && part.role === 'chord') {
    // chords are voiced anew: one of their notes goes up an octave, or steps back for a bar
    const m = midiOf(value);
    const x = r('voice');
    if (m === null || x >= 0.32) return [own];
    if (x < 0.1 && part.high! - part.low! >= 7) return [];
    const { freq: _f, ...rest } = own.value;
    return m + 12 <= Math.max(79, part.high!) ? [{ ...own, value: times({ ...rest, note: m + 12 }, 0.75) }] : [own];
  }
  if (phrase > 0 && part.role === 'bass' && n.len >= 0.2 && r('walk') < 0.16) {
    // a long bass note is said again in its second half
    return [{ ...own, len: n.len / 2 }, { bar: n.bar + n.len / 2, len: n.len / 2, value: times(value, 0.6) }];
  }
  if (part.role !== 'tune') return [own];
  switch (tuneTurn(band, part, phrase)) {
    case 'octave': {
      const m = midiOf(value);
      if (m === null) return [own];
      const by = part.high! + 12 <= 86 ? 12 : -12;
      const { freq: _f, ...rest } = own.value;
      return [{ ...own, value: times({ ...rest, note: m + by }, by > 0 ? 0.75 : 1) }];
    }
    case 'thin': return place !== 0 && r('thin') < 0.35 ? [] : [own];
    case 'echo': return place % 24 === 0 && r('echo') < 0.5 ? [own, { bar: n.bar + 3 / 16, len: n.len, value: times(value, 0.35) }] : [own];
    // as written, but for a note left out or said twice here and there
    default: return phrase < 1 || place === 0 || r('small') >= 0.14 ? [own] : r('which') < 0.5 ? [] : [own, { bar: n.bar + n.len / 2, len: n.len / 2, value: times(value, 0.4) }];
  }
}

// ---- how long before it comes round the same -----------------------------------------------------------------------
/** A phrase's notes as text: two phrases that read the same sound the same. */
export function phrasePrint(notes: readonly Note[], phrase: number): string {
  const from = phrase * PHRASE;
  return notes.filter((n) => n.bar >= from - 1e-6 && n.bar < from + PHRASE - 1e-6)
    .map((n) => `${Math.round((n.bar - from) * 96)}:${n.value.s ?? ''}:${midiOf(n.value) ?? ''}`).sort().join(' ');
}
/** How alike two phrases are: the share of notes (place, sound, pitch) they have in common, 0 to 1. */
export function phraseLikeness(a: string, b: string): number {
  const x = new Set(a.split(' ').filter(Boolean)), y = new Set(b.split(' ').filter(Boolean));
  if (!x.size && !y.size) return 1;
  let same = 0;
  for (const k of x) if (y.has(k)) same++;
  return same / (x.size + y.size - same);
}
