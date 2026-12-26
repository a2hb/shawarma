// Rates a track a model made, so the caller can use it, throw it away or ask for another. `rateTrack` gathers what the
// rating needs (the notes from the check service, the sound from the render worker, a model's marks), each only when the
// caller has it: with none of the optional ones it is free and takes well under a second. Never throws for the track's
// own faults: a track that does not run gets total 0 and the reason.
import { unplayed, type InspectReport } from '@shawarma/shared';
import type { StreamClient } from '../ai/agent';
import type { Usage } from '../ai/usage';
import { inspect, queryNotes, type CheckCaller } from '../check/client';
import type { RenderFn } from '../render';
import { measureAudio, type AudioFeatures } from './audio';
import { judge } from './judge';
import { measureNotes } from './notes';
import { accept, rate, type Rating, type Verdict } from './score';

export { measureAudio, type AudioFeatures } from './audio';
export { accept, ACCEPT_TOTAL, DIMENSIONS, rate, type Dimension, type Rating, type Reason, type Verdict } from './score';

export interface TrackToRate { code: string; request: string; baseCode?: string; loop?: boolean }
export interface RateDeps {
  who: CheckCaller;
  /** The render worker: without it the mix, the loop and the technical scores are unknown. */
  render?: RenderFn | null;
  /** The model that marks fit and music sense: without it `fit` is unknown. */
  client?: StreamClient | null;
  model?: string;
  onUsage?(model: string, usage: Usage): void | Promise<void>;
  signal?: AbortSignal;
  /** Most seconds rendered. */
  maxSeconds?: number;
}
/** Bars looked at when the track has no arrange() (it goes round for ever). */
const FREE_BARS = 8;
const MAX_SECONDS = 90;
const failed = (why: string): Rating => ({ scores: Object.fromEntries(['fit', 'harmony', 'rhythm', 'arrangement', 'mix', 'loop', 'variety', 'technical'].map((d) => [d, null])) as Rating['scores'], total: 0, blocking: [why.slice(0, 200)], reasons: [], judged: false });

/** The worker's PCM (interleaved float32, two channels) as its two channels. */
export function channelsOf(parts: Buffer[]): [Float32Array, Float32Array] {
  const pcm = Buffer.concat(parts), frames = Math.floor(pcm.length / 8);
  const left = new Float32Array(frames), right = new Float32Array(frames);
  for (let i = 0; i < frames; i++) { left[i] = pcm.readFloatLE(i * 8); right[i] = pcm.readFloatLE(i * 8 + 4); }
  return [left, right];
}
/** The sections inside the first `seconds`, as the sound's measurements want them. */
export const spansOf = (sections: readonly { label: string; startSec: number; endSec: number }[], seconds: number) =>
  sections.map((x) => ({ label: x.label, startSec: x.startSec, endSec: Math.min(seconds, x.endSec) })).filter((x) => x.endSec > x.startSec);

/** The track's notes, measured over its whole length. */
async function notesOf(code: string, rep: InspectReport, who: CheckCaller) {
  const sections = rep.map?.sections.map((s) => ({ start: s.startCycle, cycles: s.cycles, label: s.label })) ?? [];
  const bars = sections.reduce((m, s) => Math.max(m, s.start + s.cycles), 0) || FREE_BARS;
  const { cps, notes } = await queryNotes(code, 0, bars, who);
  return { sections, bars, cps, notes: measureNotes(notes, cps, bars, sections) };
}
function finish(t: TrackToRate, rep: InspectReport, x: Omit<Parameters<typeof rate>[0], 'loop'>): Rating {
  const r = rate({ ...x, loop: t.loop });
  const unknown = rep.issues.find((i) => i.kind === 'unknown_sound');
  const lost = unplayed(t.code)[0];
  const more = [...(unknown ? [unknown.message] : []), ...(lost ? [`line ${lost.line} is written but never heard: ${lost.text}`] : [])];
  return more.length ? { ...r, blocking: [...r.blocking, ...more] } : r;
}

/** Rates a track the caller has checked and played already: its report and its sound as measured. No model, no render. */
export async function rateHeard(t: TrackToRate, rep: InspectReport, heard: { audio: AudioFeatures; missing: string[] }, who: CheckCaller): Promise<Rating> {
  if (!rep.ok) return failed(rep.error ?? 'it does not run');
  return finish(t, rep, { notes: (await notesOf(t.code, rep, who)).notes, audio: heard.audio, judge: null, missing: heard.missing });
}

export async function rateTrack(t: TrackToRate, d: RateDeps): Promise<Rating> {
  const rep = await inspect(t.code, d.who);
  if (!rep.ok) return failed(rep.error ?? 'it does not run');
  const { sections, bars, cps, notes } = await notesOf(t.code, rep, d.who);
  const max = Math.min(d.maxSeconds ?? MAX_SECONDS, bars / cps);
  let audio: AudioFeatures | null = null, missing: string[] = [];
  if (d.render) {
    const parts: Buffer[] = [];
    const s = await d.render({ code: t.code, cycles: bars, maxSeconds: max, timeoutMs: 60_000 + max * 1000 }, { onPcm: (b) => { parts.push(b); }, ...(d.signal ? { signal: d.signal } : {}) });
    missing = s.missing;
    audio = measureAudio(...channelsOf(parts), s.sampleRate, 1 / cps, spansOf(sections.map((x) => ({ label: x.label, startSec: x.start / cps, endSec: (x.start + x.cycles) / cps })), max));
  }
  const marks = d.client ? await judge({ ...t, notes, audio }, { client: d.client, ...(d.model ? { model: d.model } : {}), ...(d.signal ? { signal: d.signal } : {}), ...(d.onUsage ? { onUsage: d.onUsage } : {}) }) : null;
  return finish(t, rep, { notes, audio, judge: marks, missing });
}

/** Rates the track and says whether to use it, with the reasons in words a next try can be given. */
export async function acceptTrack(t: TrackToRate, d: RateDeps, min?: { total?: number; fit?: number }): Promise<Verdict & { rating: Rating }> {
  const rating = await rateTrack(t, d);
  return { ...accept(rating, min), rating };
}
