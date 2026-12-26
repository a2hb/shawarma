// Deliberate faults, for calibrating the rating: each makes a known thing about a track worse, and must score lower
// than the original. Code faults wrap the track's last expression; sound faults change the rendered samples.
import { lastExpression } from '@shawarma/shared';
import type { CheckNote } from '../../src/check/client';
import type { NoteFeatures } from '../../src/rate/notes';
import type { Dimension } from '../../src/rate/score';

const MIDI = "((x) => (typeof x === 'number' ? x : noteToMidi(x)))";
const wrap = (code: string, f: (e: string) => string): string | null => {
  const e = lastExpression(code);
  return e ? `${code.slice(0, e.from)};${f(`(${e.text.replace(/;\s*$/, '')})`)}${code.slice(e.to)}` : null;
};
/** The part a fault is put on: the busiest pitched part that does not play alone. */
export function victim(f: NoteFeatures): string | null {
  const p = f.parts.filter((x) => x.pitched).sort((a, b) => b.notes - a.notes);
  return p.length >= 2 ? p[0].sound : null;
}

export interface CodeDamage { id: string; hits: Dimension; make(code: string, f: NoteFeatures, cycles: number, notes: readonly CheckNote[]): string | null }
const onPart = (body: string) => (code: string, f: NoteFeatures) => {
  const v = victim(f);
  return v && wrap(code, (e) => `${e}.withValue((v) => (v && v.s === '${v}' && v.note !== undefined) ? ${body} : v)`);
};
export const CODE_DAMAGE: CodeDamage[] = [
  { id: 'semitone', hits: 'harmony', make: onPart(`({ ...v, note: ${MIDI}(v.note) + 1 })`) },
  { id: 'quarter', hits: 'harmony', make: onPart(`({ ...v, note: ${MIDI}(v.note) + 0.5 })`) },
  { id: 'late', hits: 'rhythm', make: (code, f) => { const v = victim(f); return v && wrap(code, (e) => `${e}.withHap((h) => (h.value.s === '${v}' ? h.withSpan((x) => x.withTime((t) => t.add(${(0.03 / f.barSec).toFixed(5)}))) : h))`); } },
  { id: 'random-notes', hits: 'harmony', make: (code, f) => { const v = victim(f); return v && wrap(code, (e) => `${e}.withHap((h) => ((h.whole && h.value.s === '${v}') ? h.withValue((v) => ({ ...v, note: 50 + Math.floor(Math.abs(Math.sin(h.whole.begin.valueOf() * 977.3 + ${MIDI}(v.note ?? 60))) * 24) })) : h))`); } },
  { id: 'one-bar', hits: 'variety', make: (code, f, cycles) => (cycles >= 8 ? wrap(code, (e) => `${e}.ribbon(${Math.floor(cycles / 2)}, 1)`) : null) },
  { id: 'no-form', hits: 'arrangement', make: (code, f, cycles) => (cycles >= 12 && f.sections.length > 1 ? wrap(code, (e) => `${e}.ribbon(${Math.floor(cycles / 2)}, 4)`) : null) },
  { id: 'loud-part', hits: 'mix', make: onPart('({ ...v, gain: (v.gain ?? 0.8) * 6 })') },
  { id: 'hole', hits: 'technical', make: (code, f, cycles) => (cycles >= 6 ? wrap(code, (e) => `${e}.filterHaps((h) => !(h.whole && h.whole.begin.valueOf() % ${cycles} >= ${Math.floor(cycles / 2)} && h.whole.begin.valueOf() % ${cycles} < ${Math.floor(cycles / 2) + 2}))`) : null) },
];

/** Faults written after the limits in score.ts were set, and never used to set them: the honest test of the rating. */
export const FRESH_DAMAGE: CodeDamage[] = [
  // the commonest real one in the assistant's tracks: a part that plays the right chords on the wrong bars
  { id: 'wrong-bars', hits: 'harmony', make: (code, f) => { const v = victim(f); return v && wrap(code, (e) => `((p) => stack(p.filterHaps((h) => h.value.s !== '${v}'), p.filterHaps((h) => h.value.s === '${v}').late(1)))(${e})`); } },
  { id: 'bass-off-root', hits: 'harmony', make: (code, f) => { const p = f.parts.filter((x) => x.pitched).sort((a, b) => a.low - b.low); return p.length < 2 ? null : wrap(code, (e) => `${e}.withValue((v) => (v && v.s === '${p[0].sound}' && v.note !== undefined) ? ({ ...v, note: ${MIDI}(v.note) + 6 }) : v)`); } },
  { id: 'crushed', hits: 'mix', make: (code) => wrap(code, (e) => `${e}.crush(3)`) },
  { id: 'two-octaves-down', hits: 'mix', make: onPart(`({ ...v, note: ${MIDI}(v.note) - 24 })`) },
];

/** The top-level steps of a "<a b [c d]>" pattern. */
const steps = (s: string): string[] => {
  const out: string[] = [];
  let depth = 0, cur = '';
  for (const ch of `${s.trim()} `) {
    if ('[<{('.includes(ch)) depth++;
    if (']>})'.includes(ch)) depth--;
    if (/\s/.test(ch) && depth === 0) { if (cur) out.push(cur); cur = ''; } else cur += ch;
  }
  return out;
};
/** The chain that plays the part: from its note(...) to the end of that statement or layer. */
const chainOf = (code: string, sound: string): { from: number; to: number } | null => {
  const at = ['"', "'"].map((q) => code.indexOf(`(${q}${sound}${q})`)).filter((x) => x >= 0).sort((a, b) => a - b)[0];
  if (at === undefined) return null;
  const from = code.lastIndexOf('note(', at);
  const ends = [code.indexOf('\nconst ', at), code.indexOf('\n\n', at), code.indexOf(',\n', at)].filter((x) => x > 0);
  return from < 0 ? null : { from, to: ends.length ? Math.min(...ends) : code.length };
};
/**
 * The two faults the measurements miss, written the way the assistant would write them: in the notes and the gain
 * themselves, with nothing at the end of the code that gives them away to a judge that reads it.
 */
export const WRITTEN_DAMAGE: CodeDamage[] = [
  { id: 'wrong-bars-written', hits: 'harmony', make: (code, f) => {
    if (f.parts.filter((p) => p.pitched).length < 2) return null;
    for (const p of f.parts.filter((x) => x.pitched)) {
      const c = chainOf(code, p.sound);
      const m = c && /<([^<>]+)>/.exec(code.slice(c.from, c.to));
      const s = m ? steps(m[1]) : [];
      if (c && m && s.length >= 3 && new Set(s).size >= 3) { const a = c.from + m.index; return `${code.slice(0, a)}<${[...s.slice(-1), ...s.slice(0, -1)].join(' ')}>${code.slice(a + m[0].length)}`; }
    }
    return null;
  } },
  { id: 'loud-part-written', hits: 'mix', make: (code, f) => {
    const v = victim(f), c = v ? chainOf(code, v) : null, m = c && /\.gain\((\d*\.?\d+)\)/.exec(code.slice(c.from, c.to));
    return c && m ? `${code.slice(0, c.from + m.index)}.gain(${(Number(m[1]) * 6).toFixed(1)})${code.slice(c.from + m.index + m[0].length)}` : null;
  } },
];

type Stereo = [Float32Array, Float32Array];
export interface SoundDamage { id: string; hits: Dimension; make(l: Float32Array, r: Float32Array, rate: number): Stereo }
const each = (l: Float32Array, r: Float32Array, f: (x: number, i: number) => number): Stereo => [l.map(f), r.map(f)];
const onePole = (x: Float32Array, hz: number, rate: number) => { const a = 1 - Math.exp((-2 * Math.PI * hz) / rate); let y = 0; return x.map((v) => (y += a * (v - y))); };
const peakOf = (l: Float32Array, r: Float32Array) => { let p = 0; for (let i = 0; i < l.length; i++) p = Math.max(p, Math.abs(l[i]), Math.abs(r[i])); return p || 1; };
export const SOUND_DAMAGE: SoundDamage[] = [
  { id: 'muffled', hits: 'mix', make: (l, r, rate) => [onePole(onePole(l, 400, rate), 400, rate), onePole(onePole(r, 400, rate), 400, rate)] },
  { id: 'boomy', hits: 'mix', make: (l, r, rate) => { const L = onePole(l, 110, rate), R = onePole(r, 110, rate); return [l.map((x, i) => x + 6 * L[i]), r.map((x, i) => x + 6 * R[i])]; } },
  { id: 'harsh', hits: 'mix', make: (l, r, rate) => { const L = onePole(l, 3500, rate), R = onePole(r, 3500, rate); return [l.map((x, i) => x + 6 * (x - L[i])), r.map((x, i) => x + 6 * (x - R[i]))]; } },
  { id: 'dropouts', hits: 'technical', make: (l, r, rate) => each(l, r, (x, i) => (i % Math.round(rate * 3) < rate * 0.04 ? 0 : x)) },
  { id: 'spike', hits: 'mix', make: (l, r, rate) => { const p = peakOf(l, r); return each(l, r, (x, i) => { const t = i % (rate * 2); return t < rate * 0.004 ? x + 6 * p * Math.sin((2 * Math.PI * 1000 * t) / rate) * Math.sin((Math.PI * t) / (rate * 0.004)) : x; }); } },
  { id: 'dead-end', hits: 'loop', make: (l, r) => { const cut = Math.floor(l.length * 0.88); return each(l, r, (x, i) => (i > cut ? 0 : x)); } },
];
