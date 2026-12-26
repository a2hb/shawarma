import { expect, test } from 'vitest';
import { chance, midiOf, partKey, phraseLikeness, phrasePrint, playNote, restingPart, seedOf, STRENGTHS, surveyBand, type Note, type Strength } from './band';

/** A small scene with no marks: drums, a bass, chords, a tune. */
function scene(bars: number, mark?: Partial<Record<'drums' | 'tune', [number, number]>>): Note[] {
  const out: Note[] = [];
  for (let b = 0; b < bars; b++) {
    for (let i = 0; i < 8; i++) out.push({ bar: b + i / 8, len: 1 / 8, value: { s: i % 2 ? 'hh' : 'bd', ...(mark?.drums ? { heat: mark.drums } : {}) } });
    out.push({ bar: b, len: 1, value: { s: 'gm_contrabass', note: 'd2' } });
    for (const n of ['d3', 'f3', 'a3']) out.push({ bar: b, len: 1, value: { s: 'gm_string_ensemble_1', note: n } });
    [62, 65, 69, 67].forEach((n, i) => out.push({ bar: b + i / 4, len: 1 / 4, value: { s: 'gm_flute', note: n + (b % 4), ...(mark?.tune ? { heat: mark.tune } : {}) } }));
  }
  return out;
}
const play = (notes: Note[], strength: Strength, seed = seedOf('Tavern')) => { const band = surveyBand(notes, seed); return notes.flatMap((n) => playNote(n, band, strength)); };
const count = (notes: Note[], s: string) => notes.filter((n) => n.value.s === s).length;

test('the parts of a scene are told apart by what they play', () => {
  const band = surveyBand(scene(8), 1);
  expect([...band.parts.values()].map((p) => [p.key, p.role])).toEqual([['bd', 'drum'], ['hh', 'drum'], ['gm_contrabass', 'bass'], ['gm_string_ensemble_1', 'chord'], ['gm_flute', 'tune']]);
  expect(band.marked).toBe(false);
});

test('a scene with no marks gets four strengths by rule: more notes at each', () => {
  const n = scene(8);
  const by = STRENGTHS.map((s) => play(n, s));
  expect(count(by[0], 'bd') + count(by[0], 'hh')).toBe(0);
  expect(count(by[1], 'bd')).toBe(0);           // the light hits first, the heavy ones with the fight (layers.ts)
  expect(count(by[1], 'hh')).toBeGreaterThan(0);
  expect(count(by[2], 'bd')).toBeGreaterThanOrEqual(32);
  for (let i = 1; i < 4; i++) expect(by[i].length).toBeGreaterThan(by[i - 1].length);
  // the music under the drums is there at every strength
  for (const x of by) expect(count(x, 'gm_string_ensemble_1')).toBe(24);
});

test('a scene of two parts has no three levels: its drums wait for tense, the rest always plays', () => {
  const n = scene(8).filter((x) => x.value.s === 'bd' || x.value.s === 'gm_flute');
  expect(STRENGTHS.map((s) => [count(play(n, s), 'bd') > 0, count(play(n, s), 'gm_flute') > 0])).toEqual([[false, true], [true, true], [true, true], [true, true]]);
});

test('marks in the code decide: from a strength up, or between two', () => {
  const n = scene(8, { drums: [3, 4], tune: [1, 2] });
  expect(STRENGTHS.map((s) => count(play(n, s), 'bd') > 0)).toEqual([false, false, true, true]);
  expect(STRENGTHS.map((s) => count(play(n, s), 'gm_flute') > 0)).toEqual([true, true, false, false]);
  expect(play(n, 3).every((x) => !('heat' in x.value))).toBe(true);
});

test('the first 8 bars are the scene as written; after that a part may rest, never leaving fewer than two', () => {
  const band = surveyBand(scene(16), seedOf('Tavern'));
  expect(restingPart(band, 3, 0)).toBeNull();
  const rests = Array.from({ length: 40 }, (_, p) => restingPart(band, 3, p + 1));
  expect(new Set(rests).size).toBeGreaterThan(1);
  expect(rests).toContain(null);
  expect(rests).not.toContain('gm_contrabass');
  const two = surveyBand(scene(16).filter((n) => n.value.s !== 'gm_flute'), 1);
  expect(Array.from({ length: 40 }, (_, p) => restingPart(two, 3, p)).every((x) => x === null)).toBe(true);
});

test('every browser plays the same notes: nothing depends on when it is asked', () => {
  const n = scene(64);
  expect(play(n, 3)).toEqual(play(n, 3));
  const band = surveyBand(n, 5);
  const late = n.filter((x) => x.bar >= 40).flatMap((x) => playNote(x, band, 3));
  expect(late).toEqual(n.flatMap((x) => playNote(x, band, 3)).filter((x) => x.bar >= 40));
});

test('20 minutes of a 4-bar scene: no two phrases one after the other are the same, and hardly any comes back exactly', () => {
  // 96 BPM: 480 bars in 20 minutes
  const out = play(scene(480), 2);
  const prints = Array.from({ length: 60 }, (_, p) => phrasePrint(out, p));
  expect(new Set(prints).size).toBeGreaterThanOrEqual(55);
  const same = prints.slice(1).map((p, i) => phraseLikeness(prints[i], p));
  expect(Math.max(...same)).toBeLessThan(1);
});

test('small parts: note names, keys and chance', () => {
  expect([midiOf({ note: 'c4' }), midiOf({ note: 'eb3' }), midiOf({ note: 'F#2' }), midiOf({ note: 60 }), midiOf({ freq: 440 }), midiOf({ s: 'bd' })]).toEqual([60, 51, 42, 60, 69, null]);
  expect(partKey({ s: 'bd', bank: '808', heat: [2, 4] })).toBe('808_bd2-4');
  const xs = Array.from({ length: 2000 }, (_, i) => chance(3, i, 'x'));
  expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
  expect(Math.max(...xs)).toBeLessThan(1);
  expect(xs.reduce((a, b) => a + b, 0) / xs.length).toBeCloseTo(0.5, 1);
});
