// What a rendered track measures, for the rating (rate/score.ts). Input: stereo float samples of the whole track, before
// levelling (the render worker's PCM), with its bar length. Pure arithmetic: no model, no network. Every number here is
// a signal measurement; what it is worth is decided in score.ts.
import { LIMIT_CEILING_DB, levelGainDb, LoudnessMeter, ToneMeter, type ToneLevels } from '@shawarma/shared';

export interface SectionSpan { label: string; startSec: number; endSec: number }
export interface AudioFeatures {
  seconds: number;
  /** Gated loudness (LUFS) before levelling; -Infinity for silence. */
  lufs: number;
  peakDb: number;
  /** How much the limiter must take off the peaks once the track is levelled (dB); 0 or less = nothing. */
  limiterDb: number;
  tone: ToneLevels;
  sections: { label: string; tone: ToneLevels }[];
  /** Share of the track (0-1) quieter than 50 dB under its own loudness, and the longest such stretch. */
  silentShare: number;
  longestSilenceSec: number;
  /** Sudden steps in the waveform a musical attack does not make, per minute. */
  clicksPerMin: number;
  /** Times the sound falls from loud to nothing at once for 5 to 300 ms and comes back, per minute (drop-outs). */
  dropsPerMin: number;
  /** Samples that are not numbers. */
  bad: number;
  /** Loudness of each bar (dB, relative to the track's own). */
  barDb: number[];
  /** How alike two bars sound at most: the share of bars that sound the same as the bar before (0-1). */
  sameAsLastBar: number;
  /** Different-sounding bars over all bars (0-1), counted by grouping bars whose spectra are nearly equal. */
  distinctBars: number;
  /** From the last bar to the first (what a loop does): loudness step (dB) and spectral distance (dB per band). */
  seamDb: number;
  seamTone: number;
  /** The same distance between neighbouring bars inside the track: its usual (median) and its largest steps (90%). */
  innerTone: number;
  innerToneMax: number;
  /** How strongly the hits repeat on the beat (0-1). */
  pulse: number;
}

const FRAME = 2048, HOP = 1024, BANDS = 24, LOW_HZ = 40, HIGH_HZ = 12_000;
const db = (x: number) => (x > 0 ? 10 * Math.log10(x) : -120);
const median = (v: readonly number[]) => { if (!v.length) return 0; const s = [...v].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const quantile = (v: readonly number[], q: number) => { if (!v.length) return 0; const s = [...v].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };

/** In-place radix-2 FFT (length a power of two). */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

/** Band energies (24 log-spaced bands) of each frame, and the frame-to-frame rise (the hit envelope). */
function frames(mono: Float32Array, rate: number): { bands: Float64Array[]; flux: number[] } {
  const win = Float64Array.from({ length: FRAME }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FRAME));
  const bandOf = new Int16Array(FRAME / 2).fill(-1);
  for (let k = 1; k < FRAME / 2; k++) {
    const hz = (k * rate) / FRAME;
    if (hz >= LOW_HZ && hz < HIGH_HZ) bandOf[k] = Math.min(BANDS - 1, Math.floor(BANDS * Math.log(hz / LOW_HZ) / Math.log(HIGH_HZ / LOW_HZ)));
  }
  const re = new Float64Array(FRAME), im = new Float64Array(FRAME);
  const out: Float64Array[] = [], flux: number[] = [];
  let prev: Float64Array | null = null;
  for (let at = 0; at + FRAME <= mono.length; at += HOP) {
    for (let i = 0; i < FRAME; i++) { re[i] = mono[at + i] * win[i]; im[i] = 0; }
    fft(re, im);
    const e = new Float64Array(BANDS);
    for (let k = 1; k < FRAME / 2; k++) if (bandOf[k] >= 0) e[bandOf[k]] += re[k] * re[k] + im[k] * im[k];
    let up = 0;
    if (prev) for (let b = 0; b < BANDS; b++) up += Math.max(0, Math.log1p(e[b]) - Math.log1p(prev[b]));
    flux.push(up);
    out.push(e);
    prev = e;
  }
  return { bands: out, flux };
}

/** Mean absolute difference of two bars' band levels (dB), bands far under either bar's loudest left out. */
function toneDistance(a: Float64Array, b: Float64Array): number {
  const top = Math.max(...a, ...b);
  let sum = 0, n = 0;
  for (let i = 0; i < a.length; i++) {
    const x = Math.max(db(a[i]), db(top) - 45), y = Math.max(db(b[i]), db(top) - 45);
    if (x <= db(top) - 45 && y <= db(top) - 45) continue;
    sum += Math.abs(x - y); n++;
  }
  return n ? sum / n : 0;
}

/** Bars this close (dB per band) sound the same. */
const SAME_BAR = 1.5;

export function measureAudio(left: Float32Array, right: Float32Array, rate: number, barSec: number, sections: readonly SectionSpan[] = []): AudioFeatures {
  const n = Math.min(left.length, right.length);
  const seconds = n / rate;
  const mono = new Float32Array(n);
  let peak = 0, bad = 0;
  for (let i = 0; i < n; i++) {
    const l = left[i], r = right[i];
    if (!Number.isFinite(l) || !Number.isFinite(r)) { bad++; continue; }
    mono[i] = (l + r) / 2;
    peak = Math.max(peak, Math.abs(l), Math.abs(r));
  }
  const meter = new ToneMeter(rate, sections.map((s) => ({ a: Math.round(s.startSec * rate), b: Math.round(s.endSec * rate) })));
  if (!bad) for (let at = 0; at < n; at += rate) meter.push([left.subarray(at, Math.min(n, at + rate)), right.subarray(at, Math.min(n, at + rate))]);
  const rep = meter.report();

  // loudness in 100 ms blocks: silence and the gated level
  const bl = Math.round(rate / 10);
  const blocks: number[] = [];
  for (let at = 0; at + bl <= n; at += bl) { let s = 0; for (let i = at; i < at + bl; i++) s += mono[i] * mono[i]; blocks.push(s / bl); }
  const loud = quantile(blocks, 0.75);
  const quiet = blocks.map((b) => b < loud * 1e-5 || b < 1e-10);
  let run = 0, longest = 0;
  for (const q of quiet) { run = q ? run + 1 : 0; longest = Math.max(longest, run); }

  // clicks: one sample step far larger than every step around it (a hard cut or a gap; a drum's attack rises over several)
  let clicks = 0, last = -rate;
  const W = 32;
  for (let i = W; i < n - W; i++) {
    const d = Math.abs(mono[i] - mono[i - 1]);
    if (d < 0.05 * peak || d < 0.004 || i - last < rate / 50) continue;
    let near = 0;
    for (let k = i - W; k < i + W; k++) if (k !== i && k !== i - 1 && k !== i + 1) near = Math.max(near, Math.abs(mono[k] - mono[k - 1]));
    if (d > 8 * near) { clicks++; last = i; }
  }

  // drop-outs: a stretch of true zeros that starts right after a loud sample (a note's own end fades, a gap does not)
  let drops = 0, zeros = 0, before = 0;
  for (let i = 1; i < n; i++) {
    if (Math.abs(mono[i]) < 1e-7) { if (!zeros) before = Math.abs(mono[i - 1]); zeros++; continue; }
    if (zeros >= rate * 0.005 && zeros <= rate * 0.3 && before > 0.01 * peak) drops++;
    zeros = 0;
  }

  const { bands, flux } = frames(mono, rate);
  const barFrames = (barSec * rate) / HOP;
  const nBars = Math.max(1, Math.round(seconds / barSec));
  const bars = Array.from({ length: nBars }, (_, b) => {
    const e = new Float64Array(BANDS);
    const a = Math.floor(b * barFrames), z = Math.min(bands.length, Math.max(a + 1, Math.floor((b + 1) * barFrames)));
    for (let f = a; f < z; f++) for (let k = 0; k < BANDS; k++) e[k] += bands[f][k] / (z - a);
    return e;
  });
  const total = (e: Float64Array) => e.reduce((s, x) => s + x, 0);
  const mean = bars.reduce((s, b) => s + total(b), 0) / nBars;
  const barDb = bars.map((b) => Math.max(-60, db(total(b) / (mean || 1))));
  const steps = bars.slice(1).map((b, i) => toneDistance(b, bars[i]));
  const kinds: Float64Array[] = [];
  for (const b of bars) if (!kinds.some((k) => toneDistance(k, b) < SAME_BAR)) kinds.push(b);

  // the pulse: how much the hit envelope one beat (and one bar) later looks like itself
  const m = flux.reduce((s, x) => s + x, 0) / (flux.length || 1);
  const z = flux.map((x) => x - m);
  const corr = (lag: number) => {
    let s = 0, a = 0;
    for (let i = 0; i < z.length; i++) { a += z[i] * z[i]; if (i + lag < z.length) s += z[i] * z[i + lag]; }
    return a > 0 ? s / a : 0;
  };
  const best = (sec: number) => { const l = Math.round((sec * rate) / HOP); return Math.max(corr(l - 1), corr(l), corr(l + 1)); };

  const loudness = new LoudnessMeter(rate);
  loudness.push([left.subarray(0, n), right.subarray(0, n)]);
  const lufs = loudness.integrated();
  const peakDb = peak > 0 ? 20 * Math.log10(peak) : -120;
  return {
    seconds, lufs, peakDb, limiterDb: Number.isFinite(lufs) ? peakDb + levelGainDb(lufs) - LIMIT_CEILING_DB : 0,
    tone: rep.all, sections: sections.map((s, i) => ({ label: s.label, tone: rep.spans[i] })),
    silentShare: blocks.length ? quiet.filter(Boolean).length / blocks.length : 1, longestSilenceSec: longest / 10,
    clicksPerMin: seconds ? (clicks / seconds) * 60 : 0, dropsPerMin: seconds ? (drops / seconds) * 60 : 0, bad, barDb,
    sameAsLastBar: steps.length ? steps.filter((s) => s < SAME_BAR).length / steps.length : 1, distinctBars: kinds.length / nBars,
    seamDb: barDb[0] - barDb[nBars - 1], seamTone: toneDistance(bars[nBars - 1], bars[0]), innerTone: median(steps), innerToneMax: quantile(steps, 0.9),
    pulse: Math.max(0, best(barSec), best(barSec / 4), best(barSec / 2)),
  };
}

/** A float32 or 16-bit WAV file's two channels (mono is given as both). */
export function readWav(buf: Buffer): { left: Float32Array; right: Float32Array; rate: number } {
  let at = 12, fmt = 0, ch = 0, rate = 0, bits = 0;
  while (at + 8 <= buf.length) {
    const id = buf.toString('latin1', at, at + 4), len = buf.readUInt32LE(at + 4), p = at + 8;
    if (id === 'fmt ') { fmt = buf.readUInt16LE(p); ch = buf.readUInt16LE(p + 2); rate = buf.readUInt32LE(p + 4); bits = buf.readUInt16LE(p + 14); }
    if (id === 'data') {
      const bytes = bits / 8, frames = Math.floor(Math.min(len, buf.length - p) / (bytes * ch));
      const left = new Float32Array(frames), right = new Float32Array(frames);
      const rd = fmt === 3 && bits === 32 ? (o: number) => buf.readFloatLE(o) : bits === 16 ? (o: number) => buf.readInt16LE(o) / 32768 : null;
      if (!rd) throw new Error(`unsupported WAV (format ${fmt}, ${bits} bits)`);
      for (let i = 0; i < frames; i++) { left[i] = rd(p + i * bytes * ch); right[i] = ch > 1 ? rd(p + (i * ch + 1) * bytes) : left[i]; }
      return { left, right, rate };
    }
    at = p + len + (len % 2);
  }
  throw new Error('no data in this WAV');
}
