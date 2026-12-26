// Live playback at one loudness. The first Arabic track of a session played at -6.2 LUFS with peaks at +4.8 dBFS
// into the output ceiling, a tanh soft clipper that then bent 6% of the samples. Live playback now runs:
// superdough's output -> [board] -> level gain -> limiter -> ceiling -> volume -> speakers.
//  - The level gain brings the track to TARGET_LUFS (-14), measured as it plays: a K-weighted tap of superdough's own
//    output (before the board, so the board's Louder and Softer still work), read in 400 ms blocks and gated as
//    BS.1770 gates (shared/loudness.ts). It starts from the last level this code had, so a replay starts right.
//  - The limiter (a fast DynamicsCompressorNode) holds the peaks under the ceiling's knee, so the tanh ceiling only
//    catches what slips through (it stays as the last safety: a track never clips).
// Exports and the render worker are levelled the same way on the server, in one exact pass (http/exports.ts).
import { dbToGain, levelGainDb } from '@shawarma/shared';

const ABS_GATE = -70;
const REL_GATE = -10;
/** Length of one measuring block, seconds (BS.1770's momentary block). */
export const BLOCK_SEC = 0.4;
/** Blocks kept: the last minute decides the level (a long track that gets louder is followed). */
export const MAX_BLOCKS = 150;
/** How fast the gain moves, seconds (time constant): down quickly when a track is too loud, up slowly. */
export const DOWN_SEC = 0.4;
export const UP_SEC = 2.5;

const lufsOf = (ms: number) => -0.691 + 10 * Math.log10(ms);

/** Gated loudness of K-weighted mean squares (one per block); -Infinity for silence. */
export function gatedLufs(blocks: readonly number[]): number {
  const loud = blocks.filter((b) => b > 0 && lufsOf(b) > ABS_GATE);
  if (!loud.length) return -Infinity;
  const rel = lufsOf(loud.reduce((a, b) => a + b, 0) / loud.length) + REL_GATE;
  const kept = loud.filter((b) => lufsOf(b) > rel);
  return lufsOf(kept.reduce((a, b) => a + b, 0) / kept.length);
}

/**
 * The level as a track plays: feed it K-weighted mean squares with the seconds they cover (an analyser read), and it
 * says the gain (dB) the track needs. Pure: no audio nodes, so it is tested without a browser.
 */
export class LiveLeveller {
  private blocks: number[] = [];
  private acc = 0;
  private sec = 0;
  constructor(private startDb = 0) {}

  /** One reading: the mean square of the K-weighted output (both channels summed) over `seconds`. */
  feed(meanSquare: number, seconds: number): void {
    if (!(seconds > 0) || !Number.isFinite(meanSquare)) return;
    this.acc += meanSquare * seconds;
    this.sec += seconds;
    if (this.sec >= BLOCK_SEC) {
      this.blocks.push(this.acc / this.sec);
      if (this.blocks.length > MAX_BLOCKS) this.blocks.shift();
      this.acc = 0;
      this.sec = 0;
    }
  }

  /** The measured loudness so far (LUFS), -Infinity before the first loud block. */
  lufs(): number { return gatedLufs(this.blocks); }

  /** The gain the track needs (dB): from the measurement once there is one, else where it started. */
  gainDb(): number {
    const l = this.lufs();
    return Number.isFinite(l) ? levelGainDb(l) : this.startDb;
  }
}

/** The last level each piece of code had (by a short hash), so playing it again starts at the right level. */
const remembered = new Map<string, number>();
export function codeKey(code: string): string {
  let h = 2166136261;
  for (let i = 0; i < code.length; i++) h = Math.imul(h ^ code.charCodeAt(i), 16777619) >>> 0;
  return h.toString(36);
}
export const rememberLevel = (key: string, db: number) => { remembered.set(key, db); if (remembered.size > 200) remembered.delete(remembered.keys().next().value!); };
export const rememberedLevel = (key: string) => remembered.get(key);

/** The live nodes: level gain -> limiter, and the K-weighted tap that measures the track. */
export interface LevelChain { input: GainNode; output: AudioNode; tap: AudioNode; analysers: AnalyserNode[]; setGainDb(db: number, now: number): void }

/** Builds the level gain and the limiter; `tap` takes the signal to measure (superdough's output, before the board). */
export function createLevelChain(ctx: BaseAudioContext, channels = 2): LevelChain {
  const input = ctx.createGain();
  const limiter = ctx.createDynamicsCompressor();
  // a limiter: peaks over -4 dBFS are held there (the ceiling's knee is -3), fast and with a hard knee
  limiter.threshold.value = -4;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.12;
  input.connect(limiter);
  // BS.1770's K-weighting, near enough: a +4 dB shelf over 1.5 kHz and a high pass at 38 Hz
  const shelf = ctx.createBiquadFilter();
  shelf.type = 'highshelf'; shelf.frequency.value = 1500; shelf.gain.value = 4;
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass'; hp.frequency.value = 38; hp.Q.value = 0.5;
  shelf.connect(hp);
  const split = ctx.createChannelSplitter(channels);
  hp.connect(split);
  const analysers = Array.from({ length: channels }, (_, c) => {
    const a = ctx.createAnalyser();
    a.fftSize = 2048;
    split.connect(a, c);
    return a;
  });
  let current = 0;
  return {
    input, output: limiter, tap: shelf, analysers,
    setGainDb(db: number, now: number) {
      const tau = db < current ? DOWN_SEC : UP_SEC;
      current = db;
      input.gain.setTargetAtTime(dbToGain(db), now, tau);
    },
  };
}

/** One analyser read: the mean square summed over the channels (BS.1770 adds the channels' energies). */
export function readMeanSquare(analysers: readonly AnalyserNode[], buf: Float32Array<ArrayBuffer>): number {
  let sum = 0;
  for (const a of analysers) {
    a.getFloatTimeDomainData(buf);
    let s = 0;
    for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
    sum += s / buf.length;
  }
  return sum;
}
