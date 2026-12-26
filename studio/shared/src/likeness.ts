// Is it the same tune? A measure of how alike two pieces of music are in their melody, whatever their key, mode, speed,
// register or instrument: the test of a game set that shares one theme (themeSet.ts). It compares each line of one
// with each line of the other, note by note: does the tune move the same way by about the same distance, in the same
// rhythm. A number from 0 (nothing in common) to 1 (the same tune). It cannot say if a tune is a good one.
import { isPitchedSound } from './harmony.mjs';
import type { NoteRow } from './partsPack';

interface Line { sound: string; pitch: number[]; at: number[] }
/** The fewest moves (notes less one) a match may stand on. */
const MIN_MOVES = 4;

/** Every line that carries a tune: one note at a time (the top one of a chord), at least five notes. */
export function tuneLines(rows: readonly NoteRow[]): Line[] {
  const by = new Map<string, Map<string, NoteRow>>();
  for (const r of rows) {
    if (r[2] === null || !isPitchedSound(r[3])) continue;
    const m = by.get(r[3]) ?? new Map<string, NoteRow>();
    const k = r[0].toFixed(3);
    if (!m.has(k) || m.get(k)![2]! < r[2]) m.set(k, r);
    by.set(r[3], m);
  }
  return [...by].map(([sound, m]) => { const l = [...m.values()].sort((a, b) => a[0] - b[0]); return { sound, pitch: l.map((r) => r[2]!), at: l.map((r) => r[0]) }; })
    // a line that stays on one or two notes is an accompaniment
    .filter((l) => l.pitch.length > MIN_MOVES && new Set(l.pitch.map((p) => Math.round(p) % 12)).size >= 3);
}

/** How alike the first `n` moves of `a` and `n` moves of `b` from `j` are. */
function alike(a: Line, b: Line, j: number, n: number): number {
  const ra = a.at[n] - a.at[0], rb = b.at[j + n] - b.at[j];
  let pitch = 0, rhythm = 0;
  for (let k = 0; k < n; k++) {
    const x = a.pitch[k + 1] - a.pitch[k], y = b.pitch[j + k + 1] - b.pitch[j + k];
    // a step in another mode is up to a semitone wider or narrower; the direction is the tune
    if (Math.sign(Math.round(x * 2)) === Math.sign(Math.round(y * 2)) && Math.abs(x - y) <= 1.01) pitch++;
    // the rhythm at any speed: each gap as a share of the whole phrase
    const q = ((a.at[k + 1] - a.at[k]) / ra) / ((b.at[j + k + 1] - b.at[j + k]) / rb);
    if (q > 0.8 && q < 1.25) rhythm++;
  }
  // both at once: an even run of notes has the rhythm of every other even run, and that is not a tune
  return (pitch / n) * (rhythm / n);
}

const onBar = (x: number) => Math.abs(x - Math.round(x)) < 0.02;

/**
 * How much of the opening phrase of a tune in `theme` is heard in `scene`, where a phrase can start (on a bar line). `moves`: how
 * long the phrase is; a scene whose line is shorter (a win of two bars) is held to its own length, less its last note: that
 * one is where it lands, not the tune.
 */
export function melodyLikeness(theme: readonly NoteRow[], scene: readonly NoteRow[], moves = 9): number {
  let best = 0;
  for (const x of tuneLines(theme)) for (const y of tuneLines(scene)) {
    const n = Math.min(moves, x.pitch.length - 1, y.pitch.length - 2);
    if (n < MIN_MOVES) continue;
    const from = Math.max(0, x.at.findIndex(onBar));
    if (from + n >= x.pitch.length) continue;
    const phrase = { ...x, pitch: x.pitch.slice(from), at: x.at.slice(from) };
    for (let j = 0; j + n < y.pitch.length; j++) if (onBar(y.at[j])) best = Math.max(best, alike(phrase, y, j, n));
  }
  return best;
}

/** A set's scenes against its theme scene: each one's likeness to the scene `of` (its own is left out). */
export function setLikeness(scenes: readonly (readonly NoteRow[])[], of = 1): number[] {
  const theme = scenes[Math.min(of, scenes.length - 1)];
  return scenes.filter((s) => s !== theme).map((s) => melodyLikeness(theme, s));
}
