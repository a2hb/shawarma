// Measurements of how a stretch of audio sounds, for the assistant's "listen" (request_audio_analysis):
// loudness (LUFS, K-weighted as in ITU-R BS.1770, ungated), the share of energy in four bands, stereo width,
// onsets per second and crest factor. Numbers only: what they mean for a song is decided elsewhere.
// Used by the browser's render (app export/exportSong.ts), the server's quality check (daily/machine.ts) and its rating (rate/).
// Fed chunk by chunk (filters keep their state across chunks), so a long render is never one buffer.
import type { ToneLevels } from './types';

/** One RBJ-cookbook biquad, direct form I. */
class Biquad {
  private x1 = 0; private x2 = 0; private y1 = 0; private y2 = 0;
  constructor(private b0: number, private b1: number, private b2: number, private a1: number, private a2: number) {}
  static make(kind: 'lowpass' | 'highpass' | 'bandpass' | 'highshelf', fs: number, f0: number, q: number, gainDb = 0): Biquad {
    const w = (2 * Math.PI * f0) / fs, cos = Math.cos(w), alpha = Math.sin(w) / (2 * q);
    let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
    if (kind === 'lowpass') { b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = b0; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha; }
    else if (kind === 'highpass') { b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = b0; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha; }
    else if (kind === 'bandpass') { b0 = alpha; b1 = 0; b2 = -alpha; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha; }
    else {
      const A = 10 ** (gainDb / 40), s = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 + (A - 1) * cos + s); b1 = -2 * A * (A - 1 + (A + 1) * cos); b2 = A * (A + 1 + (A - 1) * cos - s);
      a0 = A + 1 - (A - 1) * cos + s; a1 = 2 * (A - 1 - (A + 1) * cos); a2 = A + 1 - (A - 1) * cos - s;
    }
    return new Biquad(b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0);
  }
  run(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

/** Band edges (Hz): bass below 150, low-mids around 300, mids around 1.5k, highs above 5k. */
export const BANDS = { bass: 150, lowMid: 300, mid: 1500, high: 5000 } as const;
const BLOCK_SEC = 0.01;        // onset envelope resolution
const ONSET_RISE = 2;          // a block this many times louder than the recent average is an onset
const ONSET_FLOOR = 1e-5;      // mean square below this (about -50 dBFS) is silence, never an onset
const ONSET_GAP_SEC = 0.05;    // two onsets closer than this count once

interface Acc { k: number; bass: number; lowMid: number; mid: number; high: number; m: number; s: number; peak: number; sq: number; n: number; onsets: number }
const acc = (): Acc => ({ k: 0, bass: 0, lowMid: 0, mid: 0, high: 0, m: 0, s: 0, peak: 0, sq: 0, n: 0, onsets: 0 });
const db = (x: number) => (x > 0 ? 10 * Math.log10(x) : -120);

function levels(a: Acc, sampleRate: number): ToneLevels {
  const n = Math.max(a.n, 1), bands = a.bass + a.lowMid + a.mid + a.high || 1, share = (x: number) => Math.round((x / bands) * 1000) / 1000;
  const round1 = (x: number) => Math.round(x * 10) / 10;
  return {
    lufs: round1(-0.691 + db(a.k / n)),
    bands: { bass: share(a.bass), lowMid: share(a.lowMid), mid: share(a.mid), high: share(a.high) },
    width: Math.round((a.s / (a.m + a.s || 1)) * 1000) / 1000,
    onsetsPerSec: round1(a.onsets / Math.max(a.n / sampleRate, 1e-9)),
    crestDb: round1(db((a.peak * a.peak) / (a.sq / n || 1e-12))),
  };
}

/**
 * Tone measurements over the whole stretch and per span (sample index ranges, from the stretch's start).
 * `push` takes consecutive chunks, `channels[c]` all the same length (mono is treated as both sides).
 */
export class ToneMeter {
  private at = 0;
  private all = acc();
  private spans: { a: number; b: number; acc: Acc }[];
  private kL: Biquad[]; private kR: Biquad[];
  private bass: Biquad; private lowMid: Biquad; private mid: Biquad; private high: Biquad;
  private block = 0; private blockN = 0; private avg = 0; private sinceOnset = Infinity;
  private readonly blockLen: number; private readonly gap: number;

  constructor(private sampleRate: number, spans: { a: number; b: number }[]) {
    const fs = sampleRate;
    const k = () => [Biquad.make('highshelf', fs, 1500, Math.SQRT1_2, 4), Biquad.make('highpass', fs, 38, 0.5)];
    this.kL = k(); this.kR = k();
    this.bass = Biquad.make('lowpass', fs, BANDS.bass, Math.SQRT1_2);
    this.lowMid = Biquad.make('bandpass', fs, BANDS.lowMid, 0.9);
    this.mid = Biquad.make('bandpass', fs, BANDS.mid, 0.6);
    this.high = Biquad.make('highpass', fs, BANDS.high, Math.SQRT1_2);
    this.spans = spans.map((s) => ({ ...s, acc: acc() }));
    this.blockLen = Math.max(1, Math.round(BLOCK_SEC * fs));
    this.gap = Math.round(ONSET_GAP_SEC / BLOCK_SEC);
  }

  push(chs: Float32Array[]): void {
    const L = chs[0], R = chs[1] ?? chs[0];
    if (!L) return;
    for (let i = 0; i < L.length; i++, this.at++) {
      const l = L[i], r = R[i], m = (l + r) / 2, s = (l - r) / 2;
      const kl = this.kL[1].run(this.kL[0].run(l)), kr = this.kR[1].run(this.kR[0].run(r));
      const b = this.bass.run(m), lm = this.lowMid.run(m), md = this.mid.run(m), h = this.high.run(m);
      const x = Math.max(Math.abs(l), Math.abs(r));
      const add = (a: Acc) => {
        a.k += kl * kl + kr * kr; a.bass += b * b; a.lowMid += lm * lm; a.mid += md * md; a.high += h * h;
        a.m += m * m; a.s += s * s; a.sq += m * m; if (x > a.peak) a.peak = x; a.n++;
      };
      add(this.all);
      for (const sp of this.spans) if (this.at >= sp.a && this.at < sp.b) add(sp.acc);
      // onsets: 10 ms blocks of the mid signal, against a slow running average
      this.block += m * m; this.blockN++;
      if (this.blockN === this.blockLen) {
        const e = this.block / this.blockN;
        this.sinceOnset++;
        if (e > ONSET_FLOOR && e > ONSET_RISE * this.avg && this.sinceOnset >= this.gap) {
          this.sinceOnset = 0;
          this.all.onsets++;
          for (const sp of this.spans) if (this.at >= sp.a && this.at < sp.b) sp.acc.onsets++;
        }
        this.avg = this.avg * 0.8 + e * 0.2;
        this.block = 0; this.blockN = 0;
      }
    }
  }

  /** The whole stretch, then one entry per span in the order given. */
  report(): { all: ToneLevels; spans: ToneLevels[] } {
    return { all: levels(this.all, this.sampleRate), spans: this.spans.map((s) => levels(s.acc, this.sampleRate)) };
  }
}
