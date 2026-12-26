import { describe, expect, it } from 'vitest';
import { asSceneOpens, disclosureText, gameScenes, gameZipName, keyName, loopOf, pickIntro, readMeText, startFrom, trackKey } from './gameFiles';
import type { NoteRow } from './partsPack';

const seq = (midis: number[], sound = 'triangle', len = 0.25): NoteRow[] => midis.map((m, i) => [i * len, (i + 1) * len, m, sound, 1]);

describe('game files', () => {
  it('loops the last line, or every block of a track made of blocks', () => {
    expect(loopOf('s("bd")', 4, 8)).toContain('.ribbon(4, 8)');
    expect(loopOf('$: s("bd")', 4, 8)).toBe('$: s("bd")\nall(x => x.ribbon(4, 8))');
    expect(startFrom('$: s("bd")', 4)).toContain('all(x => x.early(4))');
  });
  it('takes the bars before the loop as the way in', () => {
    expect(pickIntro(4, 8, 0.5)).toEqual({ start: 0, cycles: 4, own: false });
    expect(pickIntro(16, 8, 0.5)).toEqual({ start: 12, cycles: 4, own: false });
    expect(pickIntro(8, 8, 0.25)).toEqual({ start: 4, cycles: 4, own: false });
    expect(pickIntro(0, 8, 0.5)).toEqual({ start: 4, cycles: 4, own: true });
    expect(pickIntro(0, 1, 0.5)).toEqual({ start: 0, cycles: 1, own: true });
  });
  it('knows the key from the code, or from the notes', () => {
    expect(keyName(trackKey('n("0 2").scale("Eb4:dorian")', [])!)).toBe('Eb dorian');
    expect(keyName(trackKey('', [...seq([45, 45, 41, 43], 'sawtooth', 1), ...seq([69, 72, 76, 74, 71, 72, 65, 69])])!)).toBe('A minor');
    // Am F C G and C G Am F are the same notes: the loop's first bass note tells
    const chords = seq([69, 72, 76, 65, 69, 72, 72, 76, 79, 67, 71, 74]);
    expect(keyName(trackKey('', [...seq([33, 29, 36, 31], 'sawtooth', 1), ...chords])!)).toBe('A minor');
    expect(keyName(trackKey('', [...seq([36, 31, 33, 29], 'sawtooth', 1), ...chords])!)).toBe('C major');
    expect(keyName(trackKey('', [...seq([36, 41, 43, 36], 'sawtooth', 1), ...seq([60, 64, 67, 65, 69, 71, 72])])!)).toBe('C major');
    expect(keyName(trackKey('', [...seq([38, 38, 43, 38], 'sawtooth', 1), ...seq([62, 63, 66, 67, 69, 70, 72, 62])])!)).toBe('D hijaz');
    expect(trackKey('', seq([60], 'bd'))).toBeNull();
  });
  it('plays a scene as it opens on the table: its own tempo, and only the parts of its strength', () => {
    const code = 'setcpm(30)\nconst a = stack(s("bd"), s("hh").heat(3))\narrange(\n  [4, a], // scene: Tavern - calm (opens at 1)\n  [4, a], // scene: Fight - fast (tempo 36, opens at 3)\n)';
    const [tavern, fight] = gameScenes(code);
    expect([tavern.cps, tavern.strength, fight.cps, fight.strength]).toEqual([undefined, 1, 0.6, 3]);
    expect(asSceneOpens(code, fight)).toContain('setcpm(36);\n(arrange(');
    expect(asSceneOpens(code, tavern)).toContain('v.heat[0] <= 1');
    expect(asSceneOpens('s("bd")', {})).toBe('s("bd")');
  });
  it('gives a scene its own file, and plays Win and Lose once', () => {
    const code = 'const a = s("bd")\narrange(\n  [4, a], // scene: Main menu - calm\n  [8, a], // scene: Boss - heavy\n  [2, a], // scene: Win - bright\n)';
    expect(gameScenes(code)).toEqual([
      { name: 'main-menu', title: 'Main menu', start: 0, cycles: 4, once: false },
      { name: 'boss', title: 'Boss', start: 4, cycles: 8, once: false },
      { name: 'win', title: 'Win', start: 12, cycles: 2, once: true },
    ]);
    expect(gameScenes(code.replace('heavy', 'heavy (tempo 36)'))[1]).toMatchObject({ title: 'Boss', cps: 0.6 });
    expect(gameScenes('s("bd")')).toEqual([]);
    expect(gameZipName('Tavern Night!')).toBe('tavern-night-game-files.zip');
  });
  it('says what is in the zip in two languages, with no engine name and no "song"', () => {
    const text = readMeText({ track: 'X', stem: 'x', bpm: 120, key: null, rows: [{ name: 'boss', file: 'music/x_boss', bars: 8, seconds: 16, frames: 768000, once: false }], intro: { bars: 4, seconds: 8, frames: 384000 }, layers: true, stingers: true }, 'https://x.test/terms') + disclosureText('X');
    expect(text).toContain('LOOPSTART');
    expect(text).toContain('Pre-Generated');
    expect(text).toContain('ملفات لعبة');
    expect(text).not.toMatch(/strudel|\bsong/i);
  });
});
