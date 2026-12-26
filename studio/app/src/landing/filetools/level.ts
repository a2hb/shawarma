// The loudness tool's rules (/tools/loudness): how loud a file is (ITU-R BS.1770, the meter every Shawarma track is made with:
// shared/loudness.ts), its highest peak with the ones between the samples, and the same file brought to a chosen level.
import { dbToGain, Limiter, LoudnessMeter } from '@shawarma/shared/src/loudness';
import type { Audio } from './loop';

export interface Level { /** Integrated loudness; -Infinity for silence. */ lufs: number; /** The true peak, in dB. */ peakDb: number }
/** The highest peak a file is left with. */
export const CEILING_DB = -1;
const CHUNK = 1 << 16;
const TAPS = 16;
/** Three points between two samples: a windowed sinc for each. */
const BETWEEN = [1, 2, 3].map((q) => Float64Array.from({ length: TAPS }, (_, k) => {
  const d = k - TAPS / 2 + 1 - q / 4;
  return (Math.sin(Math.PI * d) / (Math.PI * d)) * (0.5 + 0.5 * Math.cos((Math.PI * d) / (TAPS / 2 + 0.5)));
}));

/** The highest peak, also between the samples (looked for only near loud ones). */
export function truePeak(ch: readonly Float32Array[]): number {
  let top = 0;
  for (const x of ch) for (let i = 0; i < x.length; i++) { const v = Math.abs(x[i]); if (v > top) top = v; }
  const near = top * 0.6;
  for (const x of ch) {
    for (let i = TAPS / 2; i < x.length - TAPS / 2; i++) {
      if (Math.abs(x[i]) < near && Math.abs(x[i + 1]) < near) continue;
      for (const h of BETWEEN) { let s = 0; for (let k = 0; k < TAPS; k++) s += h[k] * x[i - TAPS / 2 + 1 + k]; if (s > top) top = s; else if (-s > top) top = -s; }
    }
  }
  return top;
}

export function measure(a: Audio): Level {
  const m = new LoudnessMeter(a.rate);
  for (let at = 0; at < a.ch[0].length; at += CHUNK) m.push(a.ch.map((x) => x.subarray(at, at + CHUNK)));
  const p = truePeak(a.ch);
  return { lufs: m.integrated(), peakDb: p > 0 ? 20 * Math.log10(p) : -Infinity };
}

/** The file at `lufs`. `turnedDown`: some peaks had to be held under the ceiling. */
export function bringTo(a: Audio, lufs: number, from = measure(a).lufs): { ch: Float32Array[]; turnedDown: boolean } {
  if (!Number.isFinite(from)) return { ch: a.ch.map((x) => x.slice()), turnedDown: false };
  const g = dbToGain(lufs - from);
  const lim = new Limiter(a.rate, a.ch.length, { ceilingDb: CEILING_DB });
  const out = a.ch.map((x) => new Float32Array(x.length));
  let at = 0;
  const take = (part: Float32Array[]) => { part.forEach((y, c) => out[c].set(y, at)); at += part[0].length; };
  for (let i = 0; i < a.ch[0].length; i += CHUNK) take(lim.process(a.ch.map((x) => x.subarray(i, i + CHUNK).map((v) => v * g))));
  take(lim.flush());
  return { ch: out, turnedDown: lim.bent > 0 };
}
