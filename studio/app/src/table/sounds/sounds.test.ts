import { expect, test } from 'vitest';
import { AMBIENCES } from '../ambience/list';
import { AMBIENCE_LOOPS, AMBIENCE_SOURCES, makeLoop } from './ambience';
import { EFFECTS, makeEffect } from './effects';

const SR = 16000;
const rms = (x: Float32Array, from = 0, to = x.length) => { let s = 0; for (let i = from; i < to; i++) s += x[i] * x[i]; return Math.sqrt(s / Math.max(1, to - from)); };
const clean = (ch: Float32Array[]) => ch.every((c) => c.every((v) => Number.isFinite(v) && Math.abs(v) <= 0.86));

test('there are at least 12 effects; each is heard at once, never clips and ends in silence', () => {
  expect(EFFECTS.length).toBeGreaterThanOrEqual(12);
  for (const id of EFFECTS) {
    const ch = makeEffect(id, SR);
    expect(ch, id).toHaveLength(2);
    expect(clean(ch), id).toBe(true);
    expect(ch[0].length / SR, id).toBeLessThan(6);
    const loud = ch[0].findIndex((v) => Math.abs(v) > 0.03);
    expect(loud / SR, `${id} starts at once`).toBeLessThan(0.15);
    expect(rms(ch[0], ch[0].length - SR / 50), `${id} ends in silence`).toBeLessThan(0.05);
    expect(makeEffect(id, SR)[0].slice(0, 500), id).toEqual(ch[0].slice(0, 500));   // the same each time
  }
}, 60_000);

test('each ambience is loops of different lengths that close with no click, and has its source on record', () => {
  for (const id of AMBIENCES) {
    expect(AMBIENCE_SOURCES[id].licence).toBeTruthy();
    const made = AMBIENCE_LOOPS[id].filter((l) => l.make);
    expect(new Set(made.map((l) => l.sec)).size).toBe(made.length);
    AMBIENCE_LOOPS[id].forEach((l, i) => {
      if (!l.make) return;
      const ch = makeLoop(id, i, SR);
      expect(clean(ch), `${id} ${i}`).toBe(true);
      expect(rms(ch[0]), `${id} ${i} is heard`).toBeGreaterThan(0.004);
      // the step from the last sample to the first is no larger than the steps inside
      for (const c of ch) {
        let step = 0;
        for (let k = 1; k < c.length; k++) step = Math.max(step, Math.abs(c[k] - c[k - 1]));
        expect(Math.abs(c[0] - c[c.length - 1]), `${id} ${i} closes`).toBeLessThanOrEqual(step + 1e-6);
      }
    });
  }
}, 120_000);
