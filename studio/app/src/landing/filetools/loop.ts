// The loop tool's rules (/tools/seamless-loop): what is heard where the end of a sound meets its start, and three ways to
// make that join clean. Pure arithmetic on the samples, in the visitor's browser; nothing here plays, draws or sends.
//
// Most loop tools crossfade a file with itself, which makes every turn shorter, so a beat drifts. Here the sound just
// before the loop (or just after it) is what fades in, so the loop keeps its length to the sample; only a loop that is the
// whole file has no spare sound, and then the answer says how much shorter it got.

export interface Audio { rate: number; /** One array a channel, all the same length. */ ch: Float32Array[] }
export type Verdict = 'clean' | 'click' | 'gap' | 'ends' | 'silent';
export interface Seam {
  verdict: Verdict;
  /** The step between the last sample and the first, 0 to 2 (full scale is 1). */
  jump: number;
  /** Silence at the end and at the start together, in milliseconds. */
  silenceMs: number;
}

/** Quieter than this is silence: -60 dBFS. */
const SILENT = 0.001;
/** Silence shorter than this at the join is not heard as a gap. */
const GAP_MS = 8;
/** An MP3 adds at most about 50 ms of silence; a longer one is more likely a rest that belongs to the beat. */
export const PADDING_MS = 80;
const NEAR_MS = 10;

const peakIn = (a: Audio, from: number, to: number) => {
  let p = 0;
  for (const x of a.ch) for (let i = Math.max(0, from); i < Math.min(x.length, to); i++) { const v = Math.abs(x[i]); if (v > p) p = v; }
  return p;
};
const loud = (a: Audio, i: number) => a.ch.some((x) => Math.abs(x[i]) > SILENT);

/** [start, end) without the silence at its two ends. All silence: as it was. */
export function trimSilence(a: Audio, start = 0, end = a.ch[0].length): { start: number; end: number } {
  let s = start; let e = end;
  while (s < e && !loud(a, s)) s++;
  if (s === e) return { start, end };
  while (e > s && !loud(a, e - 1)) e--;
  return { start: s, end: e };
}

/** Whether the sound has died away before the join: its last 0.4 s are 10 dB under what such a stretch usually has. */
function diesAway(a: Audio, start: number, end: number): boolean {
  const w = Math.round(0.4 * a.rate);
  const n = Math.floor((end - start) / w);
  if (n < 4) return false;
  const peaks = Array.from({ length: n }, (_, i) => peakIn(a, end - (i + 1) * w, end - i * w));
  const usual = [...peaks].sort((x, y) => x - y)[Math.floor(n / 2)];
  return peaks[0] < usual * 0.316;
}

/** What a player hears that goes from the last sample of [start, end) straight to its first. */
export function checkSeam(a: Audio, start: number, end: number): Seam {
  const t = trimSilence(a, start, end);
  if (peakIn(a, start, end) <= SILENT) return { verdict: 'silent', jump: 0, silenceMs: ((end - start) / a.rate) * 1000 };
  const silenceMs = ((t.start - start + end - t.end) / a.rate) * 1000;
  let jump = 0; let usual = 0;
  const near = Math.round((NEAR_MS / 1000) * a.rate);
  for (const x of a.ch) {
    jump = Math.max(jump, Math.abs(x[start] - x[end - 1]));
    for (let i = Math.max(start + 1, end - near); i < end; i++) usual = Math.max(usual, Math.abs(x[i] - x[i - 1]));
    for (let i = start + 1; i < Math.min(end, start + near); i++) usual = Math.max(usual, Math.abs(x[i] - x[i - 1]));
  }
  const verdict = diesAway(a, start, t.end) ? 'ends'
    : silenceMs >= GAP_MS ? 'gap'
      // a step no bigger than the ones the sound makes there anyway is not heard (a drum hit hides it)
      : jump > 0.006 && jump > usual * 2 ? 'click' : 'clean';
  return { verdict, jump, silenceMs };
}

/** Both ends moved by at most 10 ms, to a point where the wave crosses zero and goes on in the same direction. */
export function quietCut(a: Audio, start: number, end: number): { start: number; end: number } {
  const reach = Math.min(Math.round((NEAR_MS / 1000) * a.rate), Math.floor((end - start) / 4));
  const len = a.ch[0].length;
  const sum = (i: number) => a.ch.reduce((n, x) => n + (x[i] ?? 0), 0);
  let s = start; let best = Infinity;
  for (let i = Math.max(0, start - reach); i <= start + reach; i++) {
    // the quietest place near the start, a little better the nearer it is
    const cost = a.ch.reduce((n, x) => n + Math.abs(x[i]), 0) + (Math.abs(i - start) / reach) * 0.002;
    if (cost < best && sum(i + 1) >= sum(i)) { best = cost; s = i; }
  }
  let e = end; best = Infinity;
  for (let i = Math.max(s + 3, end - reach); i <= Math.min(len, end + reach); i++) {
    let cost = (Math.abs(i - end) / reach) * 0.002;
    for (const x of a.ch) cost += Math.abs(x[i - 1] + (x[s + 1] - x[s]) - x[s]) + Math.abs(x[s + 1] - x[s] - (x[i - 1] - x[i - 2]));
    if (cost < best) { best = cost; e = i; }
  }
  return { start: s, end: e };
}

/**
 * `out` goes over into `inn` over their length, at a steady loudness: two alike sounds add up in voltage and two unlike
 * ones in power, so the gains follow how alike the two are.
 */
export function crossfade(out: Float32Array, inn: Float32Array): Float32Array {
  let oo = 0; let ii = 0; let oi = 0;
  for (let k = 0; k < out.length; k++) { oo += out[k] * out[k]; ii += inn[k] * inn[k]; oi += out[k] * inn[k]; }
  const alike = oo && ii ? Math.max(0, oi / Math.sqrt(oo * ii)) : 0;
  const r = new Float32Array(out.length);
  for (let k = 0; k < r.length; k++) {
    const p = (k + 0.5) / r.length;
    const o = Math.cos((p * Math.PI) / 2); const i = Math.sin((p * Math.PI) / 2);
    const g = 1 / Math.sqrt(o * o + i * i + 2 * o * i * alike);
    r[k] = (out[k] * o + inn[k] * i) * g;
  }
  return r;
}

/**
 * The loop [start, end) as its own sound, its join crossfaded over `ms`. `shorter`: samples it lost, 0 when there was sound
 * before or after the loop to fade with. `changed`: which end of the loop holds the fade (with its start untouched, the
 * opening before the loop still leads into it).
 */
export function joinFade(a: Audio, start: number, end: number, ms: number): { ch: Float32Array[]; shorter: number; changed: 'start' | 'end' } {
  const n = Math.max(2, Math.min(Math.round((ms / 1000) * a.rate), Math.floor((end - start) / 2)));
  const len = a.ch[0].length;
  const enough = peakIn(a, start, end) * 0.1;
  const before = start >= n && peakIn(a, start - n, start) > enough;
  const after = end + n <= len && peakIn(a, end, end + n) > enough;
  const ch = a.ch.map((x) => {
    if (before) {
      const out = x.slice(start, end);
      out.set(crossfade(x.subarray(end - n, end), x.subarray(start - n, start)), out.length - n);
      return out;
    }
    if (after) {
      const out = x.slice(start, end);
      out.set(crossfade(x.subarray(end, end + n), x.subarray(start, start + n)), 0);
      return out;
    }
    const out = x.slice(start, end - n);
    out.set(crossfade(x.subarray(end - n, end), x.subarray(start, start + n)), 0);
    return out;
  });
  return { ch, shorter: before || after ? 0 : n, changed: before ? 'end' : 'start' };
}

export type Fix = 'as-is' | 'quiet' | 'fade';
export interface Fixed { start: number; end: number; ch: Float32Array[]; shorter: number; seam: Seam; /** The opening before the loop can stay in the file. */ intro: boolean }

/** The loop [start, end) with a fix, ready to play and to write, and what its join is like now. */
export function fixLoop(a: Audio, start: number, end: number, fix: Fix, ms: number): Fixed {
  const at = fix === 'quiet' ? quietCut(a, start, end) : { start, end };
  const f = fix === 'fade' ? joinFade(a, start, end, ms) : { ch: a.ch.map((x) => x.slice(at.start, at.end)), shorter: 0, changed: 'end' as const };
  return { ...at, ch: f.ch, shorter: f.shorter, seam: checkSeam({ rate: a.rate, ch: f.ch }, 0, f.ch[0].length), intro: at.start >= a.rate / 4 && f.changed === 'end' };
}

export const FADE_MS = 40;

/**
 * Where a file should start and end to loop, and the lightest fix that gives a clean join: as it is, without the silence at
 * its ends, cut at a quiet point, or a short crossfade. `best`: the two places that sound most alike (features.ts), for a
 * file that dies away.
 */
export function suggest(a: Audio, best: () => { from: number; to: number } | null): { start: number; end: number; fix: Fix } {
  const len = a.ch[0].length;
  const seam = checkSeam(a, 0, len);
  if (seam.verdict === 'clean' || seam.verdict === 'silent') return { start: 0, end: len, fix: 'as-is' };
  let { start, end } = trimSilence(a);
  // a long silence is more likely a rest that keeps the beat than an MP3's padding: it stays
  // (and nothing is cut from it: a crossfade would shorten the beat and leave the rest)
  if (seam.silenceMs > PADDING_MS) {
    if (seam.verdict === 'gap') return { start: 0, end: len, fix: 'as-is' };
    start = 0; end = len;
  }
  if (seam.verdict === 'ends') {
    const b = best();
    if (b) return { start: b.from, end: b.to, fix: 'fade' };
  }
  for (const fix of ['as-is', 'quiet'] as const) if (fixLoop(a, start, end, fix, FADE_MS).seam.verdict === 'clean') return { start, end, fix };
  return { start, end, fix: 'fade' };
}
