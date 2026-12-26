import { expect, test } from 'vitest';
import { songBpm } from '../songParts';
import { CHORD_TOOL, comboOf, LOOP_TOOL, MADE_TOOLS, TOOL_SONGS } from './tools';

test('every pair of choices has its own song, request and clip key', () => {
  for (const t of MADE_TOOLS) {
    const [a, b] = t.groups;
    expect(t.combos).toHaveLength(a.choices.length * b.choices.length);
    for (const x of a.choices) for (const y of b.choices) expect(comboOf(t, x.id, y.id).pick).toEqual([x.id, y.id]);
    expect(comboOf(t, ...t.first)).toBeTruthy();
  }
  const keys = TOOL_SONGS.map((c) => c.key);
  expect(new Set(keys).size).toBe(keys.length);
  expect(new Set(TOOL_SONGS.map((c) => c.request)).size).toBe(keys.length);
  for (const c of TOOL_SONGS) {
    expect(c.key).toMatch(/^tool-(chords|loop)-[a-z]+-[a-z]+$/);
    expect(songBpm(c.code)).toBe(c.bpm);
    expect(c.request.length).toBeLessThan(300);   // the song box takes up to 300 characters
    expect(c.code).toMatch(/^stack\(/m);
  }
});

test('the chord tool: the right chords in each key and mood, spelled the usual way', () => {
  const names = (k: string, m: string) => comboOf(CHORD_TOOL, k, m).chords!.map((c) => c.name).join(' ');
  expect(names('c', 'happy')).toBe('C G Am F');
  expect(names('g', 'happy')).toBe('G D Em C');
  expect(names('e', 'happy')).toBe('E B C#m A');
  expect(names('c', 'dreamy')).toBe('Cmaj7 Fmaj7 Em7 Am7');
  expect(names('c', 'sad')).toBe('Cm Ab Eb Bb');
  expect(names('g', 'sad')).toBe('Gm Eb Bb F');
  expect(names('e', 'sad')).toBe('Em C G D');
  expect(names('c', 'tense')).toBe('Cm Ab Fm G');
  expect(comboOf(CHORD_TOOL, 'c', 'happy').chords!.map((c) => c.numeral)).toEqual(['I', 'V', 'vi', 'IV']);
  // the code plays those chords: C major is c e g, A minor a c e
  expect(comboOf(CHORD_TOOL, 'c', 'happy').code).toContain('note("<[c3,e3,g3] [g3,b3,d4] [a3,c4,e4] [f3,a3,c4]>")');
  expect(comboOf(CHORD_TOOL, 'c', 'happy').request).toBe('A happy track on the chords C G Am F (C major), with drums, bass and a melody');
});

test('the loop tool: each style at three tempos, with its drum pattern on 16 steps', () => {
  expect(LOOP_TOOL.combos.map((c) => c.bpm)).toEqual([72, 80, 88, 118, 124, 128, 130, 140, 150, 160, 170, 176]);
  for (const c of LOOP_TOOL.combos) {
    expect(c.steps!.length, c.key).toBeGreaterThanOrEqual(2);
    for (const r of c.steps!) expect(r.steps).toHaveLength(16);
  }
  expect(comboOf(LOOP_TOOL, 'house', 'normal').steps!.find((r) => r.name === 'Kick')!.steps.flatMap((on, i) => (on ? [i] : []))).toEqual([0, 4, 8, 12]);
});
