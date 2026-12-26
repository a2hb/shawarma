import { expect, test } from 'vitest';
import { BLOCK_SEC, LiveLeveller, codeKey, gatedLufs, rememberLevel, rememberedLevel } from './leveller';

/** The K-weighted mean square of a track at `lufs` (BS.1770: L = -0.691 + 10 log10(ms)). */
const ms = (lufs: number) => 10 ** ((lufs + 0.691) / 10);

test('the first Arabic track (-6.2 LUFS) is turned down 7.8 dB; a quiet one up; silence keeps the start level', () => {
  const loud = new LiveLeveller();
  for (let i = 0; i < 30; i++) loud.feed(ms(-6.2), 0.1);
  expect(loud.lufs()).toBeCloseTo(-6.2, 5);
  expect(loud.gainDb()).toBeCloseTo(-7.8, 5);
  const quiet = new LiveLeveller();
  for (let i = 0; i < 30; i++) quiet.feed(ms(-20), 0.1);
  expect(quiet.gainDb()).toBeCloseTo(6, 5);
  const silent = new LiveLeveller(-3);
  for (let i = 0; i < 30; i++) silent.feed(0, 0.1);
  expect(silent.gainDb()).toBe(-3);
});

test('until the first block is measured, the level a replay remembers', () => {
  const l = new LiveLeveller(-5);
  l.feed(ms(-6), BLOCK_SEC / 2);
  expect(l.gainDb()).toBe(-5);
  l.feed(ms(-6), BLOCK_SEC / 2);
  expect(l.gainDb()).toBeCloseTo(-8, 5);
  const k = codeKey('setcpm(30)\ns("bd")');
  expect(codeKey('setcpm(30)\ns("bd")')).toBe(k);
  rememberLevel(k, -4.5);
  expect(rememberedLevel(k)).toBe(-4.5);
});

test('gating: a silent break does not raise the level of the loud part', () => {
  const blocks = [...Array(10).fill(ms(-10)), ...Array(10).fill(ms(-80))];
  expect(gatedLufs(blocks)).toBeCloseTo(-10, 5);
});
