// The visitor's own track as the orb draws it: a ring for each part of its code, its notes four bars at a time, and three
// levels made from the parts by the same rules as a game's files (shared layers.ts). Loaded with orbOwn.ts, once a track
// is made: it reads the code (acorn), which the first load must not carry. No browser here: ownParts.test.ts.
import { HEAVY, LAYERS, levelCode, partFacts, planLayers, type PartFacts } from '@shawarma/shared/src/layers';
import { songParts } from '@shawarma/shared/src/parts';
import type { NoteFact } from '../runtime/protocol';
import type { Level, PartKind, RingNote, RingPart } from './orbLogic';

/** One turn of the orb. */
export const PHRASE_BARS = 4;

export interface OwnRings {
  /** False: too few parts for three levels; the orb then only plays. */
  leveled: boolean;
  /** The rings of four bars (0: the first four); null: the fullest four. Always the same rings, some with no notes. */
  phrase(k: number | null): RingPart[];
  /** The code to play at a level. The top one is the track as it was made. */
  code(level: Level): string;
}

interface Ring { id: string; level: Level; kind: PartKind; notes: NoteFact[] }
type Row = Parameters<typeof partFacts>[1][number];

const phraseOf = (n: NoteFact) => Math.floor(n[0] / PHRASE_BARS + 1e-9);
const MIDDLE = /(?:^|_)(?:sd|cp|snare|clap|slap|lt|mt|ht|tom)(?![a-z])/i;
const isHit = (n: NoteFact) => n[3] === null;
const weight = (n: NoteFact): 0 | 1 | 2 => (!HEAVY.test(n[4]) ? 0 : MIDDLE.test(n[4]) ? 1 : 2);

/** The phrase with the most rings sounding, then the most notes, then the earliest. */
function fullest(rings: readonly { notes: readonly NoteFact[] }[]): number {
  const seen = new Map<number, { rings: number; notes: number }>();
  for (const r of rings) {
    const count = new Map<number, number>();
    for (const n of r.notes) count.set(phraseOf(n), (count.get(phraseOf(n)) ?? 0) + 1);
    for (const [k, c] of count) { const s = seen.get(k) ?? { rings: 0, notes: 0 }; seen.set(k, { rings: s.rings + 1, notes: s.notes + c }); }
  }
  return [...seen].sort(([a, x], [b, y]) => y.rings - x.rings || y.notes - x.notes || a - b)[0]?.[0] ?? 0;
}

/** Held notes, or two and more at once, are chords; the rest a melody. */
function kindOf(f: PartFacts, notes: readonly NoteFact[]): PartKind {
  if (f.kind !== 'notes') return f.kind;
  const starts = new Set(notes.map((n) => n[0].toFixed(4))).size;
  const held = notes.reduce((s, n) => s + n[1] - n[0], 0) / notes.length;
  return held >= 0.5 || notes.length / starts >= 1.8 ? 'chords' : 'melody';
}

/** Null: nothing sounds in these notes. */
export function readOwn(code: string, notes: readonly NoteFact[]): OwnRings | null {
  if (!notes.length) return null;
  const parts = songParts(code);
  const whole = { id: 'whole', name: 'whole', span: { from: 0, to: Infinity } };
  // a note belongs to the part its code stands in; one written outside every part joins none
  const own = (parts.length ? parts : [whole]).map((p) => ({ ...p, notes: notes.filter((n) => n[2].some(([a, b]) => a >= p.span.from && b <= p.span.to)) }));
  const read = own.some((p) => p.notes.length) ? own.filter((p) => p.notes.length) : [{ ...whole, notes: [...notes] }];

  // what each part does, in the four bars where it does most
  const facts = read.map((p) => {
    const k = fullest([p]);
    const rows = p.notes.filter((n) => phraseOf(n) === k).map((n): Row => [n[0] - k * PHRASE_BARS, n[1] - k * PHRASE_BARS, n[3], n[4], n[5]]);
    return partFacts(p, rows, PHRASE_BARS)!;
  });
  const plan = parts.length ? planLayers(facts) : null;
  const rings: Ring[] = plan
    ? LAYERS.flatMap((layer, l) => plan[layer].map((piece): Ring => {
      const i = read.findIndex((p) => p.id === piece.id);
      const mine = piece.only ? read[i].notes.filter((n) => HEAVY.test(n[4]) === (piece.only === 'heavy')) : read[i].notes;
      return { id: `p${i}${piece.only ?? ''}`, level: l as Level, kind: kindOf(facts[i], mine), notes: mine };
    }))
    : read.map((p, i) => ({ id: `p${i}`, level: 0, kind: kindOf(facts[i], p.notes), notes: p.notes }));
  const best = fullest(rings);

  return {
    leveled: plan !== null,
    phrase: (k) => rings.map(({ notes: all, ...r }) => ({
      ...r,
      notes: all.filter((n) => phraseOf(n) === (k ?? best)).map((n): RingNote => ({
        at: (n[0] - phraseOf(n) * PHRASE_BARS) / PHRASE_BARS, len: (n[1] - n[0]) / PHRASE_BARS, pitch: isHit(n) ? null : n[3], ...(isHit(n) ? { weight: weight(n) } : {}),
      })),
    })),
    code: (level) => (!plan || level === 2 ? code : levelCode(code, plan, LAYERS[level])),
  };
}
