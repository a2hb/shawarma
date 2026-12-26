// The rating of a track: eight things from 0 to 10, one total, and the reasons in plain words. Measurements give what can
// be measured (audio.ts, notes.ts); a model's marks (judge.ts) give the rest when there are any. Pure: same input, same
// rating. Nobody has listened: a high rating means "no fault found", not "good music" (see eval/engine/README.md for how
// far it was checked). Every limit is in LIMITS, set on the shipped tracks.
import { TONE_LIMITS } from '../ai/listen';
import type { AudioFeatures } from './audio';
import type { JudgeMarks } from './judge';
import type { NoteFeatures } from './notes';

export const DIMENSIONS = ['fit', 'harmony', 'rhythm', 'arrangement', 'mix', 'loop', 'variety', 'technical'] as const;
export type Dimension = (typeof DIMENSIONS)[number];
export interface Reason { dimension: Dimension; points: number; says: string }
export interface Rating {
  /** 0-10 each; null: not known (no judge for `fit`, no render for the sound, not a loop for `loop`). */
  scores: Record<Dimension, number | null>;
  total: number;
  /** Faults no total makes up for: the track must not be used. */
  blocking: string[];
  /** What cost points, the most expensive first. */
  reasons: Reason[];
  /** Whether a model marked it too. */
  judged: boolean;
}
export interface RateInput {
  notes: NoteFeatures | null;
  audio: AudioFeatures | null;
  judge?: JudgeMarks | null;
  /** It must repeat without a seam (a game bed, a video loop). */
  loop?: boolean;
  /** Sounds the renderer could not load. */
  missing?: readonly string[];
}

/** [from here it costs points, here it costs all of them, the points] */
type Limit = readonly [number, number, number];
export const LIMITS = {
  offScale: [0.07, 0.35, 6],
  clash: [0.08, 0.5, 6],
  lowMud: [0.4, 1, 2],
  flam: [0.02, 0.25, 6],
  busy: [6, 14, 4],          // hits a beat
  sameStretch: [20, 70, 6],  // seconds with nothing new
  oneSection: [32, 90, 5],   // seconds with no change of section
  loudPart: [0.7, 1.1, 6],   // the level of a pitched part (shipped: at most 0.6)
  limiter: [8, 22, 5],       // dB the limiter must take off
  silence: [0.03, 0.3, 6],   // share of the track
  gap: [1.5, 6, 5],          // seconds of silence in one stretch
  clicks: [12, 60, 4],       // a minute
  drops: [0.5, 10, 7],       // a minute
  dull: [-0.05, -0.01, 5],  // minus the share of mids and highs
  boomy: [0.78, 0.92, 4],    // the share of bass
  harsh: [0.1, 0.4, 6],    // the share of highs
  seamTone: [3, 15, 5],      // dB a band, over the usual step from bar to bar
  seamDb: [4, 18, 5],
} as const satisfies Record<string, Limit>;
/** What each score weighs in the total. */
export const WEIGHTS: Record<Dimension, number> = { fit: 3, harmony: 2, rhythm: 1.5, arrangement: 1.5, mix: 1.5, loop: 1, variety: 1.5, technical: 2 };
/** How far the total goes from the mean towards the worst score: one bad thing spoils a track. */
const WORST_PULL = 0.35;
/** Of a score that has both, the model's share. */
const JUDGE_SHARE = 0.5;

const cost = (x: number, [from, to, points]: Limit) => points * Math.min(1, Math.max(0, (x - from) / (to - from)));
const pct = (x: number) => `${Math.round(x * 100)}%`;

export function rate(i: RateInput): Rating {
  const { notes: n, audio: a, judge: j } = i;
  const reasons: Reason[] = [], blocking: string[] = [];
  const measured: Partial<Record<Dimension, number>> = {};
  const take = (dimension: Dimension, points: number, says: string) => {
    measured[dimension] = (measured[dimension] ?? 10) - points;
    if (points >= 0.25) reasons.push({ dimension, points: Math.round(points * 10) / 10, says });
  };

  if (n) {
    for (const d of ['harmony', 'rhythm', 'arrangement', 'variety'] as const) measured[d] = 10;
    if (!n.parts.length) blocking.push('it plays no notes');
    if (n.emptySections) { blocking.push(`${n.emptySections} section${n.emptySections > 1 ? 's are' : ' is'} silent`); take('arrangement', 5, 'a section plays nothing'); }
    const seconds = n.bars * n.barSec;

    take('harmony', cost(n.offScale, LIMITS.offScale), `${pct(n.offScale)} of the notes are outside the key`);
    const pair = n.clashPairs[0];
    take('harmony', cost(n.clash, LIMITS.clash), `parts rub against each other${pair ? ` (${pair.low} with ${pair.high})` : ''}`);
    take('harmony', cost(n.lowMud, LIMITS.lowMud), 'close notes crowd the low end');

    take('rhythm', cost(n.flam, LIMITS.flam), `${pct(n.flam)} of the hits land just beside another part's`);
    take('rhythm', cost(n.hitsPerBeat, LIMITS.busy), `${n.hitsPerBeat.toFixed(1)} hits a beat leave no space`);

    if (n.sections.length < 2 && !i.loop) take('arrangement', cost(seconds, LIMITS.oneSection), `${Math.round(seconds)} s with no new section`);
    if (n.sections.length > 1) take('arrangement', 4 * Math.max(0, 1 - n.sectionContrast / 0.25), 'the sections are nearly the same');

    if (n.emptyBars) take('arrangement', Math.min(5, 1.5 + n.emptyBars * 1.5), `${n.emptyBars} empty bar${n.emptyBars > 1 ? 's' : ''} in the middle`);

    take('variety', cost(n.longestSameSec, LIMITS.sameStretch), `${Math.round(n.longestSameSec)} s with nothing new`);
    if (n.bars >= 4 && n.newBars < 4) take('variety', [0, 5, 2.5, 1][n.newBars] ?? 5, `only ${n.newBars} different bar${n.newBars === 1 ? '' : 's'}`);
    if (n.parts.some((p) => p.pitched) && n.harmonies < 2 && n.bars >= 4) take('variety', 1, 'one chord all the way');
  }

  if (a) {
    for (const d of ['mix', 'technical'] as const) measured[d] = 10;
    if (a.bad) blocking.push('the sound is broken (not a number)');
    if (!Number.isFinite(a.lufs) || a.lufs === null || a.lufs < -60) blocking.push('it is silent');
    const { bass, lowMid, mid, high } = a.tone.bands, T = TONE_LIMITS;
    take('mix', cost(a.limiterDb, LIMITS.limiter), `the loudest hits stand ${Math.round(a.limiterDb)} dB too high`);
    if (n?.loudest) take('mix', cost(n.loudest.level, LIMITS.loudPart), `${n.loudest.sound} is far too loud`);
    take('mix', cost(bass, LIMITS.boomy), 'too much bass');
    if (bass < T.thinBass && n?.hasDrums) take('mix', cost(bass, [T.thinBass, 0, 2.5]), 'thin: almost no bass');
    if (lowMid > T.muddy && mid + high < T.muddyClear * 2) take('mix', cost(lowMid, [T.muddy, 0.85, 4]), 'the low-mids are muddy');
    take('mix', cost(high, LIMITS.harsh), 'the highs are harsh');
    take('mix', cost(-(mid + high), LIMITS.dull), 'dull: almost nothing above the low-mids');
    if (n && n.sections.length > 1 && a.sections.length > 1) {
      const l = a.sections.map((s) => s.tone?.lufs).filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
      if (l.length > 1) take('arrangement', cost(-(Math.max(...l) - Math.min(...l)), [-1, 0, 1.5]), 'every section is as loud as the others');
    }
    take('technical', cost(a.silentShare, LIMITS.silence), `${pct(a.silentShare)} of it is silence`);
    take('technical', cost(a.longestSilenceSec, LIMITS.gap), `${a.longestSilenceSec} s of silence in one go`);
    take('technical', cost(a.clicksPerMin, LIMITS.clicks), `${Math.round(a.clicksPerMin)} clicks a minute`);
    take('technical', cost(a.dropsPerMin, LIMITS.drops), `the sound drops out ${Math.round(a.dropsPerMin)} times a minute`);
    if (i.loop) {
      measured.loop = 10;
      take('loop', cost(a.seamTone - Math.max(4, a.innerTone), LIMITS.seamTone), 'the sound jumps where it starts again');
      take('loop', cost(Math.abs(a.seamDb), LIMITS.seamDb), `the level jumps ${Math.round(Math.abs(a.seamDb))} dB where it starts again`);
    }
  }
  if (i.missing?.length) { measured.technical ??= 10; take('technical', 4, `missing sounds: ${i.missing.slice(0, 3).join(', ')}`); blocking.push(`missing sounds: ${i.missing.slice(0, 3).join(', ')}`); }

  const scores = Object.fromEntries(DIMENSIONS.map((d) => {
    const m = measured[d] === undefined ? null : Math.max(0, measured[d]!);
    const mark = j && d in j ? (j as unknown as Record<string, number>)[d] : null;
    // the model reads code: it may add a fault the numbers miss, and may soften one they overstate, by the same share
    const s = mark === null ? m : m === null ? mark : m * (1 - JUDGE_SHARE) + mark * JUDGE_SHARE;
    return [d, s === null ? null : Math.round(s * 10) / 10];
  })) as Rating['scores'];
  const known = DIMENSIONS.filter((d) => scores[d] !== null);
  const mean = known.reduce((s, d) => s + scores[d]! * WEIGHTS[d], 0) / (known.reduce((s, d) => s + WEIGHTS[d], 0) || 1);
  const worst = known.length ? Math.min(...known.map((d) => scores[d]!)) : 0;
  return { scores, total: Math.round((mean - WORST_PULL * (mean - worst)) * 100) / 100, blocking, reasons: reasons.sort((x, y) => y.points - x.points), judged: Boolean(j) };
}

/** Below this total a track is not used; at or above it, only a blocking fault or a wrong `fit` stops it. */
export const ACCEPT_TOTAL = 8;
/** The same with a model's marks in it: they sit around 7 for good tracks, so the total does too (set on the dev half). */
export const ACCEPT_TOTAL_JUDGED = 6.75;
export const ACCEPT_FIT = 4;
export interface Verdict { ok: boolean; why: string[] }
export function accept(r: Rating, min: { total?: number; fit?: number } = {}): Verdict {
  const least = min.total ?? (r.judged ? ACCEPT_TOTAL_JUDGED : ACCEPT_TOTAL);
  const why = [...r.blocking];
  if (r.scores.fit !== null && r.scores.fit < (min.fit ?? ACCEPT_FIT)) why.push('it is not what was asked for');
  if (r.total < least) why.push(...r.reasons.slice(0, 3).map((x) => x.says));
  if (!why.length && r.total < least) why.push(`rated ${r.total}`);
  return { ok: why.length === 0, why };
}
