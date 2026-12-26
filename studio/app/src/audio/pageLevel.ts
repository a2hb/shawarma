// How loud the page's sound is right now, for the home page's orb and mark that move to the beat (landing/markBeat.ts).
// Each player that can tell says so here while it plays: the example recordings (an analyser on a copy of the audio
// element's stream, never in its path) and the visitor's own song (the engine's level meter). Nothing here makes or changes a sound.

const sources = new Map<string, () => number>();

/** `read` gives `owner`'s level now (RMS, 0..1); null when it stops. */
export function setLevelSource(owner: string, read: (() => number) | null) {
  if (read) sources.set(owner, read);
  else sources.delete(owner);
}

/** The loudest player's level now (0 when none plays). */
export function pageLevel(): number {
  let max = 0;
  for (const read of sources.values()) {
    try { max = Math.max(max, read()); } catch { /* a player gone mid-read: silent */ }
  }
  return max;
}

/** The RMS of an analyser's current window (0..1), with a buffer kept by the caller. */
export function analyserRms(a: AnalyserNode, buf: Float32Array<ArrayBuffer>): number {
  a.getFloatTimeDomainData(buf);
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
  return Math.sqrt(sum / buf.length);
}
