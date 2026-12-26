import { expect, test } from 'vitest';
import type { Note } from './band';
import { midiOf } from './band';
import { endingNotes, keyOf, parseTheme, pitchOf, themeIdeas, themeNotes } from './tableTunes';

const held = (...bars: string[][]): Note[] => bars.flatMap((b, i) => b.map((note) => ({ bar: i, len: 1, value: { s: 'gm_pad_warm', note } })));

test('the key is read from the notes: major, minor, and a hijaz with its flat second and raised third', () => {
  expect(keyOf(held(['g2', 'd3', 'b3'], ['e2', 'b2', 'g3'], ['c3', 'g3', 'e4'], ['d3', 'a3', 'f#4']))).toEqual({ tonic: 7, scale: [0, 2, 4, 5, 7, 9, 11] });
  expect(keyOf(held(['d2', 'a2', 'f3'], ['bb1', 'f2', 'd3'], ['g2', 'bb2', 'd3'], ['a1', 'e2', 'c3'])).tonic).toBe(2);
  const hijaz = keyOf(held(['d2', 'a3', 'f#4'], ['d2', 'eb4', 'g3'], ['g2', 'bb3', 'd4'], ['c3', 'eb4', 'g3'], ['d2', 'f#3', 'a3']));
  expect(hijaz.tonic).toBe(2);
  expect([hijaz.scale[1], hijaz.scale[2]]).toEqual([1, 4]);
});

test('a theme is the same tune in every key: steps, not notes', () => {
  const steps = themeIdeas('Strahd', 'villain')[0];
  const c = themeNotes({ kind: 'villain', steps }, 'calm', { tonic: 0, scale: [0, 2, 3, 5, 7, 8, 10] }, 0.5);
  const e = themeNotes({ kind: 'villain', steps }, 'calm', { tonic: 4, scale: [0, 2, 3, 5, 7, 8, 10] }, 0.5);
  const tune = (n: Note[]) => n.filter((x) => x.value.s === 'gm_cello').map((x) => midiOf(x.value)!);
  const moves = (x: number[]) => x.slice(1).map((m, i) => m - x[i]);
  expect(moves(tune(c.notes))).toEqual(moves(tune(e.notes)));
  expect(tune(c.notes)).not.toEqual(tune(e.notes));
});

test('three forms: the fight is quicker than the calm, defeat slower and lower', () => {
  const steps = themeIdeas('Mira', 'hero')[0];
  const k = { tonic: 2, scale: [0, 2, 3, 5, 7, 8, 10] };
  const [calm, fight, defeat] = (['calm', 'fight', 'defeat'] as const).map((f) => themeNotes({ kind: 'hero', steps }, f, k, 0.4));
  const end = (x: { notes: Note[] }) => Math.max(...x.notes.map((n) => n.bar + n.len));
  expect(end(fight)).toBeLessThan(end(calm));
  expect(end(defeat)).toBeGreaterThan(end(calm));
  const mean = (x: { notes: Note[] }) => { const m = x.notes.flatMap((n) => midiOf(n.value) ?? []); return m.reduce((a, b) => a + b, 0) / m.length; };
  expect(mean(defeat)).toBeLessThan(mean(calm));
});

test('a name gives the same three tunes each time, and other three on request', () => {
  expect(themeIdeas('Mira', 'hero')).toEqual(themeIdeas(' mira', 'hero'));
  expect(new Set(themeIdeas('Mira', 'hero').map(String)).size).toBe(3);
  expect(themeIdeas('Mira', 'hero', 1)).not.toEqual(themeIdeas('Mira', 'hero'));
});

test('the endings last 6 to 14 seconds at any tempo, and end on the home note', () => {
  for (const cpm of [11, 20, 30, 40]) for (const e of ['win', 'lose'] as const) {
    const k = { tonic: 9, scale: [0, 2, 3, 5, 7, 8, 10] };
    const { notes, bars } = endingNotes(e, k, cpm / 60);
    const sec = Math.max(...notes.map((n) => n.bar + n.len)) * (60 / cpm);
    expect(sec).toBeGreaterThan(5);
    expect(sec).toBeLessThan(16);
    expect(bars).toBeGreaterThan(0);
    const low = notes.filter((n) => n.value.s === 'gm_tuba' || n.value.s === 'gm_contrabass').at(-1)!;
    expect(midiOf(low.value)! % 12).toBe(9);
  }
});

test('a kept theme is checked field by field', () => {
  const ok = { id: 'a1', name: 'Mira', kind: 'hero', steps: [[0, 1], [4, 2]] };
  expect(parseTheme(ok)).toEqual(ok);
  for (const bad of [null, { ...ok, id: '<b>' }, { ...ok, kind: 'x' }, { ...ok, steps: [[0, 1]] }, { ...ok, steps: [[0, 1], [99, 1]] }, { ...ok, steps: [[0, 1], ['x', 1]] }]) expect(parseTheme(bad)).toBeNull();
  expect(pitchOf({ tonic: 0, scale: [0, 2, 4, 5, 7, 9, 11] }, -1, 60)).toBe(59);
});
