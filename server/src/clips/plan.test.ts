import { expect, test } from 'vitest';
import { CLIP_MAX_SEC, CLIP_MIN_SEC, clipMark, clipNotes, clipWindow } from './plan';

const section = (label: string, startCycle: number, cycles: number, cps: number) => ({ index: 0, label, startCycle, cycles, startSec: startCycle / cps, endSec: (startCycle + cycles) / cps });
const song = (secs: [string, number][], cps: number, counts: number[]) => {
  let at = 0;
  const sections = secs.map(([l, n]) => { const s = section(l, at, n, cps); at += n; return s; });
  return { map: { cps, totalCycles: at, durationSec: at / cps, sections }, sectionEventCounts: counts };
};

test('the clip starts at the busiest section and lasts 15-30 s, in whole cycles', () => {
  // 124 BPM in 4/4: 0.5167 cycles a second
  const cps = 124 / 60 / 4;
  const w = clipWindow(song([['intro', 8], ['build', 8], ['drop', 16], ['outro', 8]], cps, [40, 80, 400, 30]), cps);
  expect(w.section).toBe('drop');
  expect(w.fromCycle).toBe(16);
  expect(w.toSec - w.fromSec).toBeLessThanOrEqual(CLIP_MAX_SEC);
  expect(w.toSec - w.fromSec).toBeGreaterThanOrEqual(CLIP_MIN_SEC);
  expect(Number.isInteger(w.toCycle)).toBe(true);
});

test('a busy section at the very end: the clip starts earlier so it is still 15 s', () => {
  const cps = 0.5;
  const w = clipWindow(song([['a', 16], ['end', 2]], cps, [10, 100]), cps);
  expect(w.toCycle).toBe(18);
  expect(w.toSec - w.fromSec).toBeGreaterThanOrEqual(CLIP_MIN_SEC);
});

test('short songs are clipped whole; loops get 15-30 s of themselves', () => {
  expect(clipWindow(song([['a', 4]], 0.5, [10]), 0.5)).toMatchObject({ fromCycle: 0, toCycle: 4, toSec: 8 });
  const loop = clipWindow({ map: null, sectionEventCounts: [10] }, 0.5);
  expect(loop.fromCycle).toBe(0);
  expect(loop.toSec).toBeGreaterThanOrEqual(CLIP_MIN_SEC);
  expect(loop.toSec).toBeLessThanOrEqual(CLIP_MAX_SEC);
  // a very slow loop (one cycle is longer than 30 s) still gets one whole cycle
  expect(clipWindow({ map: null, sectionEventCounts: [1] }, 0.02).toCycle).toBe(1);
});

test('notes: relative to the clip, a note lasts until its sound plays again (0.06-0.5 s)', () => {
  const notes = clipNotes([
    { sec: 10, sound: 'bd' }, { sec: 10.5, sound: 'bd' }, { sec: 10.25, sound: 'hh' }, { sec: 9, sound: 'bd' }, { sec: 11, sound: 'piano', note: 'c4' },
  ], 10, 12);
  expect(notes).toEqual([
    { t: 0, d: 0.5, sound: 'bd' }, { t: 0.25, d: 0.5, sound: 'hh' }, { t: 0.5, d: 0.5, sound: 'bd' }, { t: 1, d: 0.5, sound: 'piano', note: 'c4' },
  ]);
});

test('the mark: always on Free; Pro may hide it; the line is the shared song when there is one', () => {
  expect(clipMark({ pro: false, wanted: false, host: 'shawarma.example', shareId: null })).toEqual({ title: 'shawarma.example', line: 'make music with code' });
  expect(clipMark({ pro: true, wanted: false, host: 'shawarma.example', shareId: 'k3x9ab' })).toBeNull();
  expect(clipMark({ pro: true, wanted: true, host: 'shawarma.example', shareId: 'k3x9ab' })).toEqual({ title: 'shawarma.example', line: 'remix it: shawarma.example/s/k3x9ab' });
});
