// The output ceiling of every track: the last stage of the song runtime's master chain, in live playback (app, try
// box) and in offline renders (exports, the render worker runs the same runtime). Below KNEE nothing changes; above
// it the level bends smoothly towards CEILING and never passes it, so a loud track never clips. It has no state (a
// WaveShaperNode, no attack or release), so a render split into chunks is still sample-identical to a single pass.

/** Highest output level: -1 dBFS (room for MP3 encoding). */
export const CEILING = 10 ** (-1 / 20);
/** Levels up to here pass unchanged: -3 dBFS. */
export const KNEE = 10 ** (-3 / 20);
/** Input range the curve covers: up to +18 dBFS (louder input stays at the ceiling). */
export const RANGE = 8;
const POINTS = 16385;

/** The ceiling's transfer function: identity up to KNEE, then a tanh bend to CEILING (slope 1 at the knee). */
export function ceilingOf(x: number): number {
  const a = Math.abs(x);
  if (a <= KNEE) return x;
  const span = CEILING - KNEE;
  return Math.sign(x) * (KNEE + span * Math.tanh((a - KNEE) / span));
}

/** WaveShaper curve over [-RANGE, RANGE] (the input is scaled by 1 / RANGE first). */
export function ceilingCurve(points = POINTS): Float32Array<ArrayBuffer> {
  const c = new Float32Array(points);
  for (let i = 0; i < points; i++) c[i] = ceilingOf(RANGE * ((2 * i) / (points - 1) - 1));
  return c;
}

let curve: Float32Array<ArrayBuffer> | null = null;

/** input -> (1 / RANGE) -> shaper -> output. Connect the master output to `input` and `output` to the speakers. */
export function createCeiling(ctx: BaseAudioContext): { input: GainNode; output: WaveShaperNode } {
  const input = ctx.createGain();
  input.gain.value = 1 / RANGE;
  const output = ctx.createWaveShaper();
  output.curve = (curve ??= ceilingCurve());
  output.oversample = 'none';
  input.connect(output);
  return { input, output };
}

/**
 * Puts the ceiling between `from` and `to` (instead of a direct connection): returns the ceiling's output.
 * `from` is disconnected from `to` first, if it was connected there.
 */
export function routeThroughCeiling(ctx: BaseAudioContext, from: AudioNode, to: AudioNode): WaveShaperNode {
  try { from.disconnect(to); } catch { /* not connected there */ }
  const c = createCeiling(ctx);
  from.connect(c.input);
  c.output.connect(to);
  return c.output;
}
