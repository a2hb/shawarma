// One theme through a whole set (themeSet.ts) and the measure of it (likeness.ts).
import { expect, test } from 'vitest';
import { gameScenes } from './gameFiles';
import { melodyLikeness } from './likeness';
import type { NoteRow } from './partsPack';
import { findScenes } from './scenes';
import { modeFor, readTune, roleOf, SET_ROLES, themeSet, themeSetCode, tuneRange } from './themeSet';

/** `text`: one bar a line, eight slots a bar, "." a rest; pitches as MIDI. */
const rows = (sound: string, bars: string[], from = 0): NoteRow[] => bars.flatMap((b, i) => {
  const slots = b.trim().split(/\s+/);
  return slots.flatMap((x, k): NoteRow[] => (x === '.' ? [] : [[from + i + k / slots.length, from + i + (k + 1) / slots.length, Number(x), sound, 0.8]]));
});
const LEAD = ['69 . 72 74 76 . 74 72', '71 . 72 71 69 . 67 .', '69 . 72 74 76 . 79 76', '74 72 71 . 69 . . .'];
const BASS = ['45', '43', '45', '45'];
const SONG = [...rows('gm_flute', [...LEAD, ...LEAD]), ...rows('gm_contrabass', [...BASS, ...BASS])];
const set = (r: NoteRow[] = SONG, scenes = SET_ROLES) => { const s = themeSet({ code: '', rows: r, from: 0, to: 8, cps: 0.5, scenes }); if (!s.ok) throw new Error(s.reason); return s; };

test('the tune: the line that sings, not the bass; its steps, its rhythm, the harmony under it', () => {
  const t = set().tune;
  expect(t).toMatchObject({ sound: 'gm_flute', bars: 4, grid: 16, tonic: 9, scale: [0, 2, 3, 5, 7, 8, 10], roots: [0, 6, 0, 0], band: 'orchestra', cpm: 30 });
  expect(t.notes.slice(0, 4).map((n) => n.at)).toEqual([0, 4, 6, 8]);
  const s = t.notes[0].step;
  expect(t.notes.slice(0, 5).map((n) => n.step - s)).toEqual([0, 2, 3, 4, 3]);
});

test('no tune: drums alone, a held chord, one note again and again', () => {
  expect(themeSet({ code: '', rows: Array.from({ length: 32 }, (_, i): NoteRow => [i / 4, i / 4 + 0.1, null, 'bd', 1]), from: 0, to: 8, cps: 0.5 })).toEqual({ ok: false, reason: 'no-tune' });
  expect(readTune('', rows('piano', Array(8).fill('60')), 0, 8, 0.5)).toBeNull();
  expect(readTune('', rows('piano', Array(8).fill('60 60 60 60 60 60 60 60')), 0, 8, 0.5)).toBeNull();
});

test('an oud held by fast strokes is one long note of the tune', () => {
  const t = set(rows('oud', ['50 . 51 54 55 . 54 51', '50 50 50 50 50 50 50 50', '48 . 51 50 48 . 46 .', '50 . 45 . 50 51 50 .'])).tune;
  expect(t.band).toBe('arabic');
  expect(t.notes.filter((n) => Math.floor(n.at / t.grid) === 1)).toEqual([{ at: 16, len: 16, step: t.notes[0].step }]);
});

test('quarter tones stay quarter tones', () => {
  const t = set(rows('ney', ['62 . 63.5 65 67 . 65 63.5', '62 . 63.5 62 60 . 62 .', '67 . 69 70 69 . 67 65', '63.5 . 65 63.5 62 . . .'])).tune;
  expect(t.scale).toEqual([0, 1.5, 3, 5, 7, 8, 10]);
  expect(themeSetCode(t)).toMatch(/63\.5|75\.5/);
  // no chord holds a third that would rub against it
  expect(themeSetCode(t)).not.toMatch(/\[\d+,\d+,\d+\]/);
});

test('the set: five scenes with their own speeds, win and lose play once, one arrange()', () => {
  const { code } = set();
  const scenes = findScenes(code);
  expect(scenes.map((s) => s.name)).toEqual(['Menu', 'Level', 'Boss', 'Win', 'Lose']);
  expect(scenes.map((s) => s.cycles)).toEqual([8, 8, 8, 2, 2]);
  const [menu, level, boss, win, lose] = scenes.map((s) => s.cpm!);
  expect(menu).toBeLessThan(level); expect(boss).toBeGreaterThan(level); expect(lose).toBeLessThan(win);
  expect(gameScenes(code).filter((s) => s.once).map((s) => s.title)).toEqual(['Win', 'Lose']);
  expect(code.match(/arrange\(/g)).toHaveLength(1);
});

test('a maker\'s own scenes: each by its name\'s role; two of a kind are not the same; the names are safe', () => {
  const names = ['Village', 'Forest', 'Cave', 'Dragon fight', 'Victory', 'Game over', 'Forest'];
  expect(names.map(roleOf)).toEqual(['menu', 'level', 'level', 'boss', 'win', 'lose', 'level']);
  expect(['القائمة', 'المرحلة', 'الوحش الأخير', 'الفوز', 'الخسارة'].map(roleOf)).toEqual(['menu', 'level', 'boss', 'win', 'lose']);
  const { code } = set(SONG, names.map((name) => ({ name, role: roleOf(name) })));
  expect(findScenes(code).map((s) => s.name)).toEqual(['Village', 'Forest', 'Cave', 'Dragon fight', 'Victory', 'Game over', 'Forest 2']);
  const odd = set(SONG, [{ name: 'a\n) // "x" (tempo 9)', role: 'menu' }, { name: '', role: 'boss' }]).code;
  expect(findScenes(odd)).toHaveLength(2);
  expect(odd).not.toContain('"x"');
});

test('a bar of three keeps three beats', () => {
  const w = ['69 72 74 76 74 72', '71 72 71 69 67 69', '69 72 74 76 79 76', '74 72 71 69 . .'];
  const t = set([...rows('gm_flute', [...w, ...w])]).tune;
  expect(t.grid).toBe(12);
  expect(themeSetCode(t)).toMatch(/\[(\d+) \1\]\*3/);
});

test('the mode of a scene keeps the tune\'s shape: no step more than a semitone wider or narrower', () => {
  for (const scale of [[0, 1, 4, 5, 7, 8, 10], [0, 2, 3.5, 5, 7, 9, 10.5], [0, 1.5, 3, 5, 7, 8, 10], [0, 1, 3, 5, 7, 8, 10], [0, 2, 3, 5, 7, 8, 10]]) {
    for (const role of ['boss', 'win', 'lose'] as const) {
      const m = modeFor(role, { scale, band: 'arabic' });
      expect(m).not.toEqual(scale);
      for (let i = 0; i < 7; i++) expect(Math.abs((m[i + 1] ?? 12) - m[i] - ((scale[i + 1] ?? 12) - scale[i]))).toBeLessThanOrEqual(1.01);
    }
  }
  expect(modeFor('boss', { scale: [0, 2, 4, 5, 7, 9, 11], band: 'orchestra' })).toEqual([0, 2, 3, 5, 7, 8, 11]);
});

test('where the tune is read from: the first scene, a scene by name or place, or a plain track\'s first bars', () => {
  const { code } = set();
  expect(tuneRange(code, 'boss')).toMatchObject({ from: 16, to: 24 });
  expect(tuneRange(code)).toMatchObject({ from: 0, to: 8 });
  expect(tuneRange(code, 'nowhere')).toBeNull();
  expect(tuneRange('note("c3")')).toEqual({ from: 0, to: 32 });
});

test('the measure: the same tune in another key, mode, speed and sound is alike; another tune is not', () => {
  const same = rows('gm_trombone', LEAD).map((r): NoteRow => [r[0], r[1], r[2]! - 19 + (r[2] === 74 ? -1 : 0), r[3], r[4]]);
  expect(melodyLikeness(SONG, same)).toBeGreaterThan(0.75);
  const half = rows('piano', LEAD).map((r): NoteRow => [r[0] * 2, r[1] * 2, r[2], r[3], r[4]]);
  expect(melodyLikeness(SONG, half)).toBe(1);
  expect(melodyLikeness(SONG, rows('piano', ['60 60 67 67 . 69 69 67', '65 . 65 64 . 64 62 60']))).toBeLessThan(0.4);
  expect(melodyLikeness(SONG, rows('piano', ['60 60 60 60']))).toBe(0);
  expect(melodyLikeness([], SONG)).toBe(0);
});
