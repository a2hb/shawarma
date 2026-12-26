// The visitor's own track as rings (ownParts.ts): its real parts, its real notes, and the levels made from them.
import { describe, expect, test } from 'vitest';
import type { NoteFact } from '../runtime/protocol';
import { readOwn } from './ownParts';

const CODE = `setcpm(100/4)
const drums = s("bd ~ sd ~, hh*8")
const bass = note("c2 g1").s("sawtooth")
const keys = note("<[c4,e4,g4] [f4,a4,c5]>").s("piano")
const tune = note("c5 d5 e5 g5 c5 d5 e5 g5").s("triangle")
stack(drums, bass, keys, tune)`;
const locOf = (word: string): [number, number][] => { const at = CODE.indexOf(word); return [[at, at + word.length]]; };
const N = (bar: number, len: number, part: string, midi: number | null, sound: string): NoteFact => [bar, bar + len, locOf({ drums: 'bd ~ sd', bass: 'c2 g1', keys: '[c4,e4,g4]', tune: 'c5 d5 e5' }[part]!), midi, sound, 1];
const bars = (n: number, f: (b: number) => NoteFact[]) => Array.from({ length: n }, (_, b) => f(b)).flat();
const FULL = bars(16, (b) => [
  N(b, 0.25, 'drums', null, 'bd'), N(b + 0.5, 0.25, 'drums', null, 'sd'), ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => N(b + i / 8, 0.125, 'drums', null, 'hh')),
  N(b, 0.5, 'bass', 36, 'sawtooth'), N(b + 0.5, 0.5, 'bass', 31, 'sawtooth'),
  N(b, 1, 'keys', 60, 'piano'), N(b, 1, 'keys', 64, 'piano'),
  ...(b >= 4 ? [0, 1, 2, 3, 4, 5, 6, 7].map((i) => N(b + i / 8, 0.125, 'tune', 72 + i, 'triangle')) : []),
]);

describe('readOwn', () => {
  const own = readOwn(CODE, FULL)!;
  test('each part of the code is a ring of its own kind; the held chords are the calm level, the drums the last', () => {
    expect(own.leveled).toBe(true);
    const kinds = Object.fromEntries(own.phrase(null).map((p) => [p.kind, p.level]));
    expect(kinds.chords).toBe(0);
    expect(kinds.drums).toBe(2);
    expect(Object.keys(kinds).sort()).toEqual(['bass', 'chords', 'drums', 'melody']);
  });
  test('a phrase shows only the notes that sound in it: the tune waits for bar 5', () => {
    const notes = (k: number | null) => own.phrase(k).find((p) => p.kind === 'melody')!.notes.length;
    expect(notes(0)).toBe(0);
    expect(notes(1)).toBe(32);
    // with nothing playing: the fullest phrase
    expect(notes(null)).toBe(32);
    // past what was read: no notes are claimed
    expect(notes(99)).toBe(0);
  });
  test('places are parts of the four-bar turn; heavy hits are drawn heavier', () => {
    const drums = own.phrase(0).find((p) => p.kind === 'drums')!.notes;
    expect(drums.filter((n) => n.weight === 2).map((n) => n.at)).toEqual([0, 0.25, 0.5, 0.75]);
    expect(drums.every((n) => n.at >= 0 && n.at < 1)).toBe(true);
  });
  test('the top level is the track as it was made; under it, parts are silent', () => {
    expect(own.code(2)).toBe(CODE);
    expect(own.code(0)).not.toBe(CODE);
    expect(own.code(0)).toMatch(/const drums = silence/);
    expect(own.code(0)).toMatch(/const keys = note/);
  });
});

test('too few parts for three levels: rings, but no levels', () => {
  const code = 'note("c3 e3 g3").s("piano")';
  const own = readOwn(code, bars(8, (b) => [[b, b + 0.3, [[6, 8]], 48, 'piano', 1], [b + 0.5, b + 0.8, [[9, 11]], 52, 'piano', 1]]))!;
  expect(own.leveled).toBe(false);
  expect(own.phrase(null)).toHaveLength(1);
  expect(own.phrase(null)[0].notes.length).toBe(8);
  for (const l of [0, 1, 2] as const) expect(own.code(l)).toBe(code);
});
test('a drum part alone is taken apart into its light and heavy hits', () => {
  const two = CODE.replace('stack(drums, bass, keys, tune)', 'stack(drums, keys)').replace(/const (bass|tune).*\n/g, '');
  const at = (w: string): [number, number][] => [[two.indexOf(w), two.indexOf(w) + 2]];
  const own = readOwn(two, bars(4, (b) => [[b, b + 0.2, at('bd ~'), null, 'bd', 1], [b + 0.5, b + 0.6, at('bd ~'), null, 'hh', 1], [b, b + 1, at('[c4'), 60, 'piano', 1]]))!;
  expect(own.leveled).toBe(true);
  expect(own.phrase(null).map((p) => [p.kind, p.level, p.notes.length])).toEqual([['chords', 0, 4], ['drums', 1, 4], ['drums', 2, 4]]);
});
test('a silent track has no rings', () => { expect(readOwn(CODE, [])).toBeNull(); });
