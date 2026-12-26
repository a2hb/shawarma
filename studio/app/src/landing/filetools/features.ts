// Where a track sounds like itself (the length tool): each twentieth of a second as 24 bands of its spectrum, and for each
// distance in time the place where the two seconds around it are most alike. A jump over that distance is the one least heard.
import type { Audio } from './loop';

export interface Features {
  /** Frames a second. */
  fps: number;
  frames: number;
  /** frames x BANDS, each frame of length 1 (all 0: silence). */
  bands: Float32Array;
  /** Each frame's level in dB. */
  db: Float32Array;
  /** The track in one channel at about 11 kHz, for lining two places up. */
  mono: Float32Array;
  /** How many of the track's samples are one of `mono`. */
  factor: number;
}
export interface Join { /** The earlier of the two places, in frames. */ at: number; /** The distance, in frames. */ lag: number; /** 1: the same. */ score: number }

export const BANDS = 24;
const SIZE = 1024;

/** An in-place FFT of SIZE points. */
function fft(re: Float32Array, im: Float32Array): void {
  for (let i = 1, j = 0; i < SIZE; i++) {
    let bit = SIZE >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= SIZE; len <<= 1) {
    const w = (-2 * Math.PI) / len; const cr = Math.cos(w); const ci = Math.sin(w);
    for (let i = 0; i < SIZE; i += len) {
      let r = 1; let m = 0;
      for (let k = i; k < i + len / 2; k++) {
        const o = k + len / 2;
        const xr = re[o] * r - im[o] * m; const xi = re[o] * m + im[o] * r;
        re[o] = re[k] - xr; im[o] = im[k] - xi; re[k] += xr; im[k] += xi;
        const nr = r * cr - m * ci; m = r * ci + m * cr; r = nr;
      }
    }
  }
}

export function features(a: Audio): Features {
  const factor = Math.max(1, Math.round(a.rate / 11025));
  const mono = new Float32Array(Math.floor(a.ch[0].length / factor));
  for (const x of a.ch) for (let i = 0; i < mono.length; i++) { let s = 0; for (let k = 0; k < factor; k++) s += x[i * factor + k]; mono[i] += s / factor / a.ch.length; }
  const rate = a.rate / factor;
  // a long track gets coarser frames, so the search stays about as quick
  const hop = Math.round(rate / 20) * Math.max(1, Math.ceil(mono.length / rate / 500));
  const frames = Math.max(0, Math.floor((mono.length - SIZE) / hop) + 1);
  const bands = new Float32Array(frames * BANDS); const db = new Float32Array(frames);
  const edge = Array.from({ length: BANDS + 1 }, (_, b) => Math.max(1, Math.round((60 * (5000 / 60) ** (b / BANDS) * SIZE) / rate)));
  const win = Float32Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE));
  const re = new Float32Array(SIZE); const im = new Float32Array(SIZE);
  for (let f = 0; f < frames; f++) {
    let e = 0;
    for (let i = 0; i < SIZE; i++) { const v = mono[f * hop + i]; e += v * v; re[i] = v * win[i]; im[i] = 0; }
    db[f] = 10 * Math.log10(e / SIZE + 1e-9);
    if (db[f] < -70) continue;
    fft(re, im);
    let sum = 0;
    for (let b = 0; b < BANDS; b++) {
      let p = 0;
      for (let k = edge[b]; k < Math.max(edge[b] + 1, edge[b + 1]); k++) p += re[k] * re[k] + im[k] * im[k];
      const v = Math.sqrt(Math.sqrt(p));   // loud bands do not drown the others
      bands[f * BANDS + b] = v; sum += v * v;
    }
    const n = Math.sqrt(sum) || 1;
    for (let b = 0; b < BANDS; b++) bands[f * BANDS + b] /= n;
  }
  return { fps: rate / hop, frames, bands, db, mono, factor };
}

/** How alike two frames are, 0 to 1. */
function alike(f: Features, i: number, j: number): number {
  const a = f.db[i] < -70; const b = f.db[j] < -70;
  if (a || b) return a && b ? 1 : 0;
  let s = 0;
  for (let k = 0, x = i * BANDS, y = j * BANDS; k < BANDS; k++) s += f.bands[x + k] * f.bands[y + k];
  return s * Math.max(0, 1 - Math.abs(f.db[i] - f.db[j]) / 30);
}

const halfWindow = (f: Features) => Math.max(1, Math.min(Math.round(f.fps), Math.floor(f.frames / 8)));

/** The best place for each distance from `min` to `max` frames (null where the track has no room for it). */
export function joinsByLag(f: Features, min: number, max: number): (Join | null)[] {
  const half = halfWindow(f);
  const run = new Float64Array(f.frames + 1);
  const out: (Join | null)[] = [];
  for (let lag = min; lag <= max; lag++) {
    const n = f.frames - lag;
    if (lag < 1 || n < half * 2) { out.push(null); continue; }
    for (let i = 0; i < n; i++) run[i + 1] = run[i] + alike(f, i, i + lag);
    let best = -1; let at = half;
    for (let i = half; i + half <= n; i++) { const s = run[i + half] - run[i - half]; if (s > best) { best = s; at = i; } }
    out.push({ at, lag, score: best / (half * 2) });
  }
  return out;
}

/** The best join with a distance between two times in seconds. */
export function bestJoin(f: Features, minSeconds: number, maxSeconds: number): Join | null {
  return joinsByLag(f, Math.round(minSeconds * f.fps), Math.round(maxSeconds * f.fps)).reduce<Join | null>((b, j) => (j && (!b || j.score > b.score) ? j : b), null);
}

/**
 * The join's two places in the track's own samples, lined up: the later one is moved by up to a frame, to where the waves
 * around the two places fit best.
 */
export function lineUp(a: Audio, f: Features, j: Join): { from: number; to: number } {
  const hop = Math.round(a.rate / f.factor / f.fps);
  const from = j.at * hop; const guess = (j.at + j.lag) * hop;
  const fit = (x: Float32Array, p: number, q: number, n: number) => {
    let pq = 0; let pp = 0; let qq = 0;
    for (let i = -n; i < n; i++) { const u = x[p + i] ?? 0; const v = x[q + i] ?? 0; pq += u * v; pp += u * u; qq += v * v; }
    return pp && qq ? pq / Math.sqrt(pp * qq) : 0;
  };
  let best = -Infinity; let to = guess;
  for (let q = guess - hop; q <= guess + hop; q++) { const s = fit(f.mono, from, q, 600) - (Math.abs(q - guess) / hop) * 0.01; if (s > best) { best = s; to = q; } }
  const p = from * f.factor; let fine = to * f.factor; best = -Infinity;
  for (let q = to * f.factor - f.factor; q <= (to + 1) * f.factor; q++) { const s = a.ch.reduce((n, x) => n + fit(x, p, q, 2048), 0); if (s > best) { best = s; fine = q; } }
  return { from: p, to: Math.min(fine, a.ch[0].length) };
}
