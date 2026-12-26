// The length tool's rules (/tools/music-length): a track made longer by playing a stretch of it again, or shorter by leaving
// one out, with the jumps where it sounds most like itself (features.ts). Two endings: the track's own (the length comes
// as near as the music allows) or a fade (the length is exact to the sample).
import { crossfade, type Audio } from './loop';
import { joinsByLag, lineUp, type Features, type Join } from './features';

export type Ending = 'own' | 'fade';
export interface Piece { from: number; to: number }
export interface LengthPlan {
  pieces: Piece[];
  /** The whole, in samples and in seconds. */
  length: number; seconds: number;
  /** Samples of fade at the end; 0: the track's own ending. */
  fade: number;
  /** How alike the two sides of its jumps are, 0 to 1; 1 with no jump. */
  score: number;
}
export const LENGTH_MIN_SECONDS = 3;
export const LENGTH_MAX_SECONDS = 3600;
const JOIN_MS = 30;

const done = (a: Audio, pieces: Piece[], score: number, fade = 0): LengthPlan => {
  const length = pieces.reduce((n, p) => n + p.to - p.from, 0);
  return { pieces, length, seconds: length / a.rate, fade, score };
};

/** The pieces that make the track `seconds` long. */
export function planLength(a: Audio, f: Features, seconds: number, ending: Ending): LengthPlan {
  const len = a.ch[0].length; const has = len / a.rate;
  const want = Math.max(LENGTH_MIN_SECONDS, Math.min(LENGTH_MAX_SECONDS, seconds));
  const more = want - has;
  const whole = { from: 0, to: len };
  /** The best of the joins, by likeness and what else counts. */
  const pick = (joins: (Join | null)[], value: (j: Join) => number) => joins.reduce<Join | null>((b, j) => (j && (!b || value(j) > value(b)) ? j : b), null);

  if (ending === 'own') {
    if (Math.abs(more) < 0.25) return done(a, [whole], 1);
    const most = Math.floor(f.frames * 0.9);
    if (more < 0) {
      const lag = -more * f.fps; const slack = 2 * f.fps;
      const j = pick(joinsByLag(f, Math.max(1, Math.round(lag - slack)), Math.min(most, Math.round(lag + slack))), (x) => x.score - (Math.abs(x.lag - lag) / f.fps) * 0.01);
      if (!j) return done(a, [whole], 1);
      const p = lineUp(a, f, j);
      return done(a, [{ from: 0, to: p.from }, { from: p.to, to: len }], j.score);
    }
    // n turns of a stretch: the length is the sum, so a stretch counts by how near its turns come and how few they are
    const least = Math.max(1, Math.round(Math.max(1, Math.min(4, more - 2)) * f.fps));
    const turns = (x: Join) => Math.max(1, Math.round((more * f.fps) / x.lag));
    const j = pick(joinsByLag(f, least, most), (x) => x.score - Math.abs(turns(x) * x.lag - more * f.fps) / f.fps * 0.02 - Math.min(0.1, (turns(x) - 1) * 0.004));
    if (!j) return done(a, Array.from({ length: Math.max(1, Math.round(want / has)) }, () => whole), 0);
    const p = lineUp(a, f, j);
    const n = Math.max(1, Math.round((more * a.rate) / (p.to - p.from)));
    return done(a, [{ from: 0, to: p.to }, ...Array.from({ length: n - 1 }, () => ({ from: p.from, to: p.to })), { from: p.from, to: len }], j.score);
  }

  const length = Math.round(want * a.rate);
  const fade = Math.round(Math.min(3, want / 3) * a.rate);
  /** Turns of a stretch after `first`, cut where the length is reached. */
  const fill = (first: Piece, again: Piece, score: number) => {
    const pieces: Piece[] = []; let left = length;
    for (let p = first; left > 0; p = again) { const n = Math.min(left, p.to - p.from); pieces.push({ from: p.from, to: p.from + n }); left -= n; }
    return done(a, pieces, score, fade);
  };
  if (length <= len) return done(a, [{ from: 0, to: length }], 1, fade);
  // the longest stretch that fits: a long one is heard again less often
  const j = pick(joinsByLag(f, Math.round(Math.min(8, has / 4) * f.fps), Math.floor(f.frames * 0.9)), (x) => x.score + 0.05 * (x.lag / f.frames));
  if (!j) return fill(whole, whole, 0);
  const p = lineUp(a, f, j);
  return fill({ from: 0, to: p.to }, p, j.score);
}

/** The planned track's sound, about ten seconds at a time (an hour does not fit in a phone's memory at once). */
export function* renderPlan(a: Audio, plan: LengthPlan): Generator<Float32Array[]> {
  const block = a.rate * 10; const len = a.ch[0].length;
  const fadeFrom = plan.length - plan.fade;
  let at = 0;
  for (let k = 0; k < plan.pieces.length; k++) {
    const p = plan.pieces[k]; const last = plan.pieces[k - 1];
    const n = last && last.to !== p.from ? Math.min(Math.round((JOIN_MS / 1000) * a.rate), p.to - p.from) : 0;
    for (let from = p.from; from < p.to; from += block) {
      const to = Math.min(p.to, from + block);
      const ch = a.ch.map((x) => {
        const y = x.slice(from, to);
        if (n && from === p.from) {
          // what came next in the piece before goes over into this one; at the track's end, its last sample held
          const next = last.to + n <= len ? x.subarray(last.to, last.to + n) : new Float32Array(n).fill(x[last.to - 1]);
          y.set(crossfade(next, x.subarray(from, from + n)).subarray(0, y.length), 0);
        }
        if (plan.fade && at + y.length > fadeFrom) for (let i = Math.max(0, fadeFrom - at); i < y.length; i++) y[i] *= Math.cos((((at + i - fadeFrom + 1) / plan.fade) * Math.PI) / 2) ** 2;
        return y;
      });
      at += to - from;
      yield ch;
    }
  }
}
