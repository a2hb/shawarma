// Plain sample helpers for the render worker's page (render/headless.ts); no browser APIs but btoa.

/** Cycles to render: the song's own length, cut at `maxSeconds` at its tempo (`truncated` then). */
export function planLength(cycles: number, cps: number, maxSeconds: number): { cycles: number; truncated: boolean } {
  if (!(cps > 0) || !Number.isFinite(cps)) throw new Error(`the track has no usable tempo (cps ${cps})`);
  if (!(cycles > 0)) throw new Error('nothing to render: the track is 0 cycles long');
  const cap = maxSeconds * cps;
  return cycles > cap ? { cycles: cap, truncated: true } : { cycles, truncated: false };
}

/** Left and right channels as one interleaved stereo buffer. */
export function interleave(l: Float32Array, r: Float32Array): Float32Array {
  const out = new Float32Array(l.length * 2);
  for (let i = 0; i < l.length; i++) { out[2 * i] = l[i]; out[2 * i + 1] = r[i]; }
  return out;
}

/**
 * A linear fade to silence over the last `fadeFrames` frames of a render `totalFrames` long, applied to the
 * piece of interleaved samples that starts at frame `startFrame` (pieces arrive in order).
 */
export function fadeOutTail(pcm: Float32Array, channels: number, startFrame: number, totalFrames: number, fadeFrames: number): void {
  const fadeFrom = totalFrames - fadeFrames;
  const n = pcm.length / channels;
  for (let f = Math.max(0, fadeFrom - startFrame); f < n; f++) {
    const g = Math.max(0, (totalFrames - (startFrame + f)) / fadeFrames);
    for (let c = 0; c < channels; c++) pcm[f * channels + c] *= g;
  }
}

/** The bytes of float32 samples as base64 (little-endian, as the platform stores them). */
export function toBase64(samples: Float32Array): string {
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
