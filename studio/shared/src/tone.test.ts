import { expect, test } from 'vitest';
import { ToneMeter } from './tone';

const SR = 48000;
const make = (sec: number, f: (t: number, i: number) => [number, number]) => {
  const n = Math.round(sec * SR), L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) [L[i], R[i]] = f(i / SR, i);
  return [L, R];
};
const measure = (chs: Float32Array[], spans: { a: number; b: number }[] = []) => {
  const m = new ToneMeter(SR, spans);
  // in uneven chunks: the filters keep their state across them
  const n = chs[0].length;
  for (let at = 0, step = 7919; at < n; at += step) m.push(chs.map((c) => c.subarray(at, Math.min(n, at + step))));
  return m.report();
};
const sine = (hz: number, amp = 0.5) => (t: number): [number, number] => [amp * Math.sin(2 * Math.PI * hz * t), amp * Math.sin(2 * Math.PI * hz * t)];

test('loudness: a 1 kHz sine at half scale in both channels reads about -6 LUFS', () => {
  expect(measure(make(2, sine(1000))).all.lufs).toBeGreaterThan(-6.5);
  expect(measure(make(2, sine(1000))).all.lufs).toBeLessThan(-5.5);
  // 20 dB quieter reads 20 LU lower
  expect(measure(make(2, sine(1000, 0.05))).all.lufs).toBeCloseTo(measure(make(2, sine(1000))).all.lufs - 20, 0);
});

test('bands: a 60 Hz sine is bass, 1.5 kHz is mids, 9 kHz is highs', () => {
  expect(measure(make(1, sine(60))).all.bands.bass).toBeGreaterThan(0.8);
  expect(measure(make(1, sine(1500))).all.bands.mid).toBeGreaterThan(0.6);
  expect(measure(make(1, sine(9000))).all.bands.high).toBeGreaterThan(0.8);
  const b = measure(make(1, sine(300))).all.bands;
  expect(b.lowMid).toBeGreaterThan(Math.max(b.bass, b.mid, b.high));
});

test('width: identical channels are mono (0); opposite channels are all side (1)', () => {
  expect(measure(make(1, sine(440))).all.width).toBe(0);
  expect(measure(make(1, (t) => [0.5 * Math.sin(2 * Math.PI * 440 * t), -0.5 * Math.sin(2 * Math.PI * 440 * t)])).all.width).toBe(1);
});

test('busy: four clicks a second read about 4 onsets per second; a steady tone none', () => {
  const clicks = make(4, (_t, i) => { const v = i % (SR / 4) < 200 ? 0.8 * Math.exp(-(i % (SR / 4)) / 40) : 0; return [v, v]; });
  expect(measure(clicks).all.onsetsPerSec).toBeGreaterThanOrEqual(3.5);
  expect(measure(clicks).all.onsetsPerSec).toBeLessThanOrEqual(4.5);
  expect(measure(make(2, sine(440))).all.onsetsPerSec).toBeLessThanOrEqual(0.5);
});

test('spans are measured on their own samples', () => {
  // first second a bass sine, second second a high sine
  const chs = make(2, (t) => sine(t < 1 ? 60 : 9000)(t));
  const r = measure(chs, [{ a: 0, b: SR }, { a: SR, b: 2 * SR }]);
  expect(r.spans[0].bands.bass).toBeGreaterThan(0.8);
  expect(r.spans[1].bands.high).toBeGreaterThan(0.8);
});

test('crest: a sine is about 3 dB, sparse clicks far more', () => {
  expect(measure(make(1, sine(440))).all.crestDb).toBeCloseTo(3, 0);
  const clicks = make(2, (_t, i) => { const v = i % SR < 50 ? 0.8 : 0; return [v, v]; });
  expect(measure(clicks).all.crestDb).toBeGreaterThan(15);
});
