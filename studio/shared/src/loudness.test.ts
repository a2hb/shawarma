import { expect, test } from 'vitest';
import { LIMIT_CEILING_DB, Limiter, LoudnessMeter, TARGET_LUFS, dbToGain, levelGainDb } from './loudness';

const SR = 48000;
const sine = (sec: number, hz: number, amp: number) => Float32Array.from({ length: Math.round(sec * SR) }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / SR));

test('BS.1770 reference: a full-scale 997 Hz sine in one channel is -3.01 LUFS; in both, 0 LUFS', () => {
  const m = new LoudnessMeter(SR);
  m.push([sine(5, 997, 1)]);
  expect(m.integrated()).toBeCloseTo(-3.01, 1);
  const s = new LoudnessMeter(SR);
  const x = sine(5, 997, 1);
  s.push([x, x]);
  expect(s.integrated()).toBeCloseTo(0, 1);
  expect(s.peakDb()).toBeCloseTo(0, 2);
});

test('the gates: silence does not pull the loudness down; silence alone is -Infinity', () => {
  const tone = new LoudnessMeter(SR);
  tone.push([sine(4, 997, 0.1)]);
  const gapped = new LoudnessMeter(SR);
  gapped.push([sine(4, 997, 0.1)]);
  gapped.push([new Float32Array(4 * SR)]);
  // (the two blocks across the edge count, partly silent: within 0.3 LU)
  expect(Math.abs(gapped.integrated() - tone.integrated())).toBeLessThan(0.3);
  const quiet = new LoudnessMeter(SR);
  quiet.push([new Float32Array(SR)]);
  expect(quiet.integrated()).toBe(-Infinity);
  expect(levelGainDb(-Infinity)).toBe(0);
});

test('chunked in any sizes, the same number', () => {
  const x = sine(3, 440, 0.5);
  const a = new LoudnessMeter(SR); a.push([x]);
  const b = new LoudnessMeter(SR);
  for (let i = 0; i < x.length; i += 7777) b.push([x.subarray(i, i + 7777)]);
  expect(b.integrated()).toBeCloseTo(a.integrated(), 6);
});

test('the level gain brings a track to -14 LUFS, within limits', () => {
  expect(TARGET_LUFS).toBe(-14);
  expect(levelGainDb(-6.2)).toBeCloseTo(-7.8, 5);
  expect(levelGainDb(-20)).toBe(6);
  expect(levelGainDb(-60)).toBe(12);
  expect(levelGainDb(5)).toBe(-19);
});

/** A loud drum-like signal: a decaying low tone every half second, peaks at +6 dBFS. */
function hits(sec: number): Float32Array {
  const x = new Float32Array(Math.round(sec * SR));
  for (let i = 0; i < x.length; i++) { const t = (i % (SR / 2)) / SR; x[i] = 2 * Math.exp(-t / 0.05) * Math.sin(2 * Math.PI * 60 * t) + 0.1 * Math.sin((2 * Math.PI * 330 * i) / SR); }
  return x;
}

test('the limiter: never past the ceiling, the same length, the same file in chunks or one pass', () => {
  const x = hits(3);
  const one = new Limiter(SR, 2);
  const a = [one.process([x, x]), one.flush()];
  const outA = Float32Array.from([...a[0][0], ...a[1][0]]);
  expect(outA.length).toBe(x.length);
  const ceiling = dbToGain(LIMIT_CEILING_DB);
  expect(outA.reduce((m, v) => Math.max(m, Math.abs(v)), 0)).toBeLessThanOrEqual(ceiling + 1e-6);
  const two = new Limiter(SR, 2);
  const parts: number[] = [];
  for (let i = 0; i < x.length; i += 5000) parts.push(...two.process([x.subarray(i, i + 5000), x.subarray(i, i + 5000)])[0]);
  parts.push(...two.flush()[0]);
  expect(Float32Array.from(parts)).toEqual(outA);
});

test('the limiter leaves quiet audio alone (only delayed, then lined up again)', () => {
  const x = sine(0.5, 440, 0.5);
  const l = new Limiter(SR, 1);
  const out = Float32Array.from([...l.process([x])[0], ...l.flush()[0]]);
  expect(out).toEqual(x);
  expect(l.bent).toBe(0);
  // shorter than the look-ahead: still the same samples
  const tiny = Float32Array.from([0.1, -0.2, 0.3]);
  const t = new Limiter(SR, 1);
  expect(Float32Array.from([...t.process([tiny])[0], ...t.flush()[0]])).toEqual(tiny);
});
