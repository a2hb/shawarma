// Every track plays and exports at one loudness. The first Arabic track of a session measured -6.2 LUFS with peaks
// at +4.8 dBFS, and the output ceiling (a tanh soft clipper) bent 6% of its samples: loud and distorted. Now a gain
// brings the track to TARGET_LUFS first, and a look-ahead limiter keeps the peaks under the ceiling, so the tanh
// ceiling only catches what is left (almost nothing).
//
// - LoudnessMeter: integrated loudness as ITU-R BS.1770-4 measures it (K-weighting, 400 ms blocks every 100 ms, the
//   -70 LUFS absolute gate and the -10 LU relative gate), fed chunk by chunk.
// - levelGainDb: the gain that brings a measured track to TARGET_LUFS, within limits.
// - Limiter: a look-ahead peak limiter (deterministic, sample by sample): a render and its chunks give the same file.

/** The loudness every track is brought to: what streaming services play at. */
export const TARGET_LUFS = -14;
/** The limiter's ceiling, in dBFS: room for MP3 encoding (the old export peak). */
export const LIMIT_CEILING_DB = -1;
/** The most the level gain turns a track down or up (a near-silent track is not raised into noise). */
export const LEVEL_MIN_DB = -24;
export const LEVEL_MAX_DB = 12;

const ABS_GATE = -70;
const REL_GATE = -10;

/** One biquad (direct form I) with its state. */
class Biquad {
  private x1 = 0; private x2 = 0; private y1 = 0; private y2 = 0;
  constructor(private b0: number, private b1: number, private b2: number, private a1: number, private a2: number) {}
  run(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

/** The two K-weighting stages of BS.1770 at any sample rate (the standard's analogue prototype, bilinear). */
function kWeighting(fs: number): [Biquad, Biquad] {
  // stage 1: high shelf, +4 dB above about 1.5 kHz
  let f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / fs);
  const Vh = 10 ** (G / 20), Vb = Vh ** 0.4996667741545416;
  let a0 = 1 + K / Q + K * K;
  const shelf = new Biquad((Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0);
  // stage 2: high pass at about 38 Hz
  f0 = 38.13547087602444; Q = 0.5003270373238773;
  K = Math.tan((Math.PI * f0) / fs);
  a0 = 1 + K / Q + K * K;
  const hp = new Biquad(1 / a0, -2 / a0, 1 / a0, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0);
  return [shelf, hp];
}

/** Integrated loudness (BS.1770-4, gated) and the sample peak, over consecutive chunks of any length. */
export class LoudnessMeter {
  private k: [Biquad, Biquad][] = [];
  private readonly hop: number;
  /** Mean squares (summed over channels) of each 100 ms quarter-block. */
  private quarters: number[] = [];
  private acc = 0;
  private n = 0;
  peak = 0;
  frames = 0;

  constructor(private readonly sampleRate: number) {
    this.hop = Math.round(sampleRate / 10);
  }

  /** `chs[c]`: one channel each, all the same length (mono is counted as one channel). */
  push(chs: readonly Float32Array[]): void {
    while (this.k.length < chs.length) this.k.push(kWeighting(this.sampleRate));
    const len = chs[0]?.length ?? 0;
    for (let i = 0; i < len; i++) {
      let e = 0;
      for (let c = 0; c < chs.length; c++) {
        const x = chs[c][i];
        if (!Number.isFinite(x)) continue;
        const ax = Math.abs(x);
        if (ax > this.peak) this.peak = ax;
        const [s, h] = this.k[c];
        const y = h.run(s.run(x));
        e += y * y;
      }
      this.acc += e;
      if (++this.n === this.hop) { this.quarters.push(this.acc / this.n); this.acc = 0; this.n = 0; }
    }
    this.frames += len;
  }

  /** Integrated loudness in LUFS; -Infinity when everything is below the absolute gate (silence). */
  integrated(): number {
    const q = this.quarters;
    const blocks: number[] = [];
    // 400 ms blocks, 75% overlap: every run of 4 quarter-blocks (a shorter track is one short block)
    if (q.length < 4) { if (q.length) blocks.push(q.reduce((a, b) => a + b, 0) / q.length); }
    else for (let i = 0; i + 4 <= q.length; i++) blocks.push((q[i] + q[i + 1] + q[i + 2] + q[i + 3]) / 4);
    const lufs = (ms: number) => -0.691 + 10 * Math.log10(ms);
    const loud = blocks.filter((b) => b > 0 && lufs(b) > ABS_GATE);
    if (!loud.length) return -Infinity;
    const rel = lufs(loud.reduce((a, b) => a + b, 0) / loud.length) + REL_GATE;
    const kept = loud.filter((b) => lufs(b) > rel);
    return lufs(kept.reduce((a, b) => a + b, 0) / kept.length);
  }

  /** The sample peak in dBFS. */
  peakDb(): number { return this.peak > 0 ? 20 * Math.log10(this.peak) : -120; }
}

/** The gain (dB) that brings a track measured at `lufs` to TARGET_LUFS, within LEVEL_MIN_DB..LEVEL_MAX_DB; 0 for silence. */
export function levelGainDb(lufs: number): number {
  if (!Number.isFinite(lufs)) return 0;
  return Math.min(LEVEL_MAX_DB, Math.max(LEVEL_MIN_DB, TARGET_LUFS - lufs));
}

export const dbToGain = (db: number) => 10 ** (db / 20);

export interface LimiterOptions {
  /** Highest output level, dBFS (default LIMIT_CEILING_DB). */
  ceilingDb?: number;
  /** How far ahead it looks, ms: the gain is already down when a peak arrives (default 5). */
  lookaheadMs?: number;
  /** How fast the gain comes back after a peak, ms (default 80). */
  releaseMs?: number;
}

/**
 * A look-ahead peak limiter for interleaved or planar audio, sample by sample. The output is the input delayed by the
 * look-ahead; `process` returns the output so far and `flush` the rest, so the total length is the input's and the
 * first output sample is the first input sample. Linked channels: one gain for all, so the stereo image stays.
 * `bent` counts output samples whose gain was under 1 (what the limiter changed).
 */
export class Limiter {
  private readonly ceiling: number;
  private readonly look: number;
  private readonly release: number;
  private readonly attack: number;
  private buf: Float32Array[];
  private w = 0;
  private gain = 1;
  private skip: number;
  // the window's peak as a sliding maximum (a deque of [frame number, peak], peaks decreasing)
  private dq: [number, number][] = [];
  private t = 0;
  bent = 0;
  frames = 0;

  constructor(sampleRate: number, private readonly channels: number, o: LimiterOptions = {}) {
    this.ceiling = dbToGain(o.ceilingDb ?? LIMIT_CEILING_DB);
    this.look = Math.max(1, Math.round(((o.lookaheadMs ?? 5) / 1000) * sampleRate));
    this.release = Math.exp(-1 / (((o.releaseMs ?? 80) / 1000) * sampleRate));
    // the gain is within 2% of where it must be by the time a peak leaves the delay line
    this.attack = Math.exp(-4 / this.look);
    this.buf = Array.from({ length: channels }, () => new Float32Array(this.look + 1));
    this.skip = this.look;
  }

  private step(frame: readonly number[], out: number[][]): void {
    const L = this.look + 1;
    let p = 0;
    for (let c = 0; c < this.channels; c++) { const x = Number.isFinite(frame[c]) ? frame[c] : 0; this.buf[c][this.w] = x; const a = Math.abs(x); if (a > p) p = a; }
    this.w = (this.w + 1) % L;
    const dq = this.dq;
    while (dq.length && dq[dq.length - 1][1] <= p) dq.pop();
    dq.push([this.t, p]);
    while (dq[0][0] <= this.t - L) dq.shift();
    this.t++;
    const peak = dq[0][1];
    const target = peak > this.ceiling ? this.ceiling / peak : 1;
    this.gain = target < this.gain ? target + (this.gain - target) * this.attack : target - (target - this.gain) * this.release;
    if (this.skip > 0) { this.skip--; return; }
    const r = this.w;   // the oldest frame in the window
    // what the smoothing left over is taken off here, so no sample ever passes the ceiling
    let g = this.gain;
    for (let c = 0; c < this.channels; c++) { const a = Math.abs(this.buf[c][r]) * g; if (a > this.ceiling) g = this.ceiling / Math.abs(this.buf[c][r]); }
    if (g < 0.99999) this.bent++;
    for (let c = 0; c < this.channels; c++) out[c].push(this.buf[c][r] * g);
    this.frames++;
  }

  /** Planar chunk in, planar output so far (shorter than the input by the look-ahead at the start). */
  process(chs: readonly Float32Array[]): Float32Array[] {
    const len = chs[0]?.length ?? 0;
    const out: number[][] = Array.from({ length: this.channels }, () => []);
    const frame: number[] = new Array(this.channels).fill(0);
    for (let i = 0; i < len; i++) {
      for (let c = 0; c < this.channels; c++) frame[c] = (chs[c] ?? chs[0])[i];
      this.step(frame, out);
    }
    return out.map((x) => Float32Array.from(x));
  }

  /** The samples still in the delay line (silence pushed through behind them): the output is now as long as the input. */
  flush(): Float32Array[] {
    const out: number[][] = Array.from({ length: this.channels }, () => []);
    const zero = new Array(this.channels).fill(0);
    for (let i = 0; i < this.look; i++) this.step(zero, out);
    return out.map((x) => Float32Array.from(x));
  }
}

/**
 * Levels whole buffers in memory (a video's sound made on the device): to TARGET_LUFS, then the limiter. Returns new
 * buffers of the same length, the loudness measured before, and how many frames the limiter changed.
 */
export function levelBuffers(chs: readonly Float32Array[], sampleRate: number): { channels: Float32Array[]; lufs: number; bent: number } {
  const m = new LoudnessMeter(sampleRate);
  m.push(chs);
  const lufs = m.integrated();
  const g = dbToGain(levelGainDb(lufs));
  const lim = new Limiter(sampleRate, chs.length);
  const scaled = chs.map((x) => x.map((v) => (Number.isFinite(v) ? v * g : 0)));
  const a = lim.process(scaled), b = lim.flush();
  const channels = a.map((x, c) => { const o = new Float32Array(x.length + b[c].length); o.set(x); o.set(b[c], x.length); return o; });
  return { channels, lufs, bent: lim.bent };
}
