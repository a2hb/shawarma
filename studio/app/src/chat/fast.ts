// First sound fast: a new track's first request plays a starter groove at once, and the reply's parts play as they
// are ready. The pure parts of it, unit-tested without React: what one reply played (FastRun), the wait's words and
// list, the code a step plays, and the two times. Every word about a part comes from what the server sent (a
// starter's style, a step's edits): nothing here guesses what is still to come.
import { applyMerge, defaultChoice, merge3, type StarterGroove } from '@shawarma/shared';
import { soundIn } from '../player/partName';
import { t, type MessageKey } from '../i18n';

/** A step of the reply that this page played. */
export interface PlayedStep { n: number; summary: string[]; /** When it was handed to the player (ms since the epoch). */ at: number }

/** What one reply played before its end. */
export interface FastRun {
  /** When the request was made (ms since the epoch): a tap on an idea, or Send. */
  sentAt: number;
  /** The request makes a new track (the server may send a starter), else it changes the open track. */
  newTrack: boolean;
  /** The track's code when the request went out: what sounds again when the reply gives nothing. */
  before: string;
  /** The starter the server sent, whether it plays, and since when. */
  starter: StarterGroove | null;
  starterPlaying: boolean;
  starterAt: number | null;
  /** The steps played, oldest first. */
  steps: PlayedStep[];
  /** When the first sound of this reply started (the starter, or the first step). */
  firstSoundAt: number | null;
  /** The code that sounds because of this reply (a step's), or null. */
  sounding: string | null;
}

export const newRun = (o: { sentAt: number; newTrack: boolean; before: string }): FastRun =>
  ({ ...o, starter: null, starterPlaying: false, starterAt: null, steps: [], firstSoundAt: null, sounding: null });

/**
 * What a request asks the server for: a starter only for a new track, steps when they can sound (a new track, after its
 * starter, or a track that plays now). Nothing while no sound can start (an iPhone before its first tap: the server
 * would check steps nobody can hear) or with no player to play them.
 */
export function fastAsk(o: { hasPlayer: boolean; newTrack: boolean; playing: boolean; needsTap: boolean }): { starter?: true; steps?: true } {
  if (!o.hasPlayer || o.needsTap) return {};
  return { ...(o.newTrack ? { starter: true as const } : {}), ...(o.newTrack || o.playing ? { steps: true as const } : {}) };
}

/** What this reply has sounding, for a Play after a pause in the wait: its last step, or its starter; null: the track's own code. */
export function soundingCode(run: FastRun | null, over = false): string | null {
  if (!run || over) return null;
  if (run.steps.length && run.sounding !== null) return run.sounding;
  return run.starterPlaying && run.starter ? run.starter.code : null;
}

/** Whether something of this reply sounds (or did): only then the wait shows the list. */
export const fastActive = (run: FastRun | null): run is FastRun => Boolean(run && (run.starterPlaying || run.steps.length));

const capital = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);

/** The parts the edits name ("drums with a snare" gives "Drums"), once each; an edit that names no sound keeps its own words. */
export function partsOf(summary: readonly string[]): string[] {
  const out: string[] = [];
  for (const reason of summary) {
    const name = soundIn(reason) ?? capital(reason.trim());
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}
/** Only the parts that name a sound (the wait's sentence names no free words). */
const soundsOf = (summary: readonly string[]) => [...new Set(summary.map((r) => soundIn(r)).filter((x): x is string => Boolean(x)))];

/** "drums", "drums and bass", "drums, bass and oud". */
function listed(names: string[]): string {
  const lower = names.map((n) => n.toLocaleLowerCase());
  if (lower.length <= 1) return lower[0] ?? '';
  return t('chat.fast.and', { first: lower.slice(0, -1).join(t('chat.fast.comma')), last: lower[lower.length - 1] });
}

/** What the wait says while something of the reply sounds; null when nothing does (the plain wait shows). */
export function fastWords(run: FastRun): string | null {
  const last = run.steps[run.steps.length - 1];
  if (last) {
    const names = soundsOf(last.summary);
    if (!names.length) return t('chat.fast.firstIn');
    return t('chat.fast.partsIn', { parts: listed(names) });
  }
  return run.starterPlaying ? t('chat.fast.starterPlaying') : null;
}

/** The style's name in the page's language (the server's own name for a style this page does not know). */
export function styleLine(s: StarterGroove): string {
  const key = `chat.fast.style.${s.id}`;
  const known = STYLE_KEYS.has(key);
  return t('chat.fast.style', { style: known ? t(key as MessageKey) : s.style, bpm: s.bpm });
}
const STYLE_KEYS = new Set(['beat', 'maqsum', 'saidi', 'boombap', 'house', 'trap', 'latin', 'lofi'].map((id) => `chat.fast.style.${id}`));

export interface FastRow { key: string; label: string; /** done: a tick; now: the ember ring; gone: struck out. */ state: 'done' | 'now' | 'gone'; note?: string }
/** How long the starter is said to be fading after the first step (the fade itself is at most 1.2 s, from the bar line). */
export const FADING_MS = 3000;

/** The list under the wait: the starter's style, the starter, each part that plays, and what is coming. */
export function fastRows(run: FastRun, now: number): FastRow[] {
  if (!fastActive(run)) return [];
  const rows: FastRow[] = [];
  const first = run.steps[0];
  if (run.starter && run.starterPlaying) {
    rows.push({ key: 'style', label: styleLine(run.starter), state: 'done' });
    rows.push(first
      ? { key: 'starter', label: t('chat.fast.starter'), state: 'gone', ...(now - first.at < FADING_MS ? { note: t('chat.fast.fading') } : {}) }
      : { key: 'starter', label: t('chat.fast.starter'), state: 'done', note: t('chat.fast.playing') });
  }
  const last = run.steps[run.steps.length - 1];
  partsOf(last?.summary ?? []).forEach((label, i) => rows.push({ key: `part-${i}`, label, state: 'done', note: t('chat.fast.playing') }));
  rows.push({ key: 'more', label: t(last ? 'chat.fast.more' : 'chat.fast.yours'), state: 'now', note: t('chat.fast.coming') });
  return rows;
}

/**
 * The code a step plays: the step's edits on the code as it is now (lines the person edited since asking keep
 * their text, as when a change is kept). `own`: the person's edits are in it, so the server's check of the step
 * does not cover it. Null: nothing to play (nothing new, or the person edited the same lines).
 */
export function playable(step: { baseCode: string; code: string }, current: string): { code: string; own: boolean } | null {
  const m = merge3(step.baseCode, step.code, current);
  if (!m.hunks.length) return null;
  const take = defaultChoice(m);
  if (take.size < m.hunks.length) return null;
  const code = applyMerge(m, take);
  return code === current ? null : { code, own: code !== step.code };
}

const MAX_MS = 600_000;
const clamp = (ms: number) => Math.max(0, Math.min(MAX_MS, Math.round(ms)));
export interface SoundTimes { newTrack: boolean; firstSoundMs: number | null; finishedMs: number; steps: number }
/**
 * The two times of a reply whose change was kept at `finishedAt`. When nothing played before the end, the first
 * sound is the kept change itself (`playsAtEnd`: it plays as it lands), or none (the sound was locked).
 */
export function soundTimes(run: FastRun, finishedAt: number, playsAtEnd: boolean): SoundTimes {
  const first = run.firstSoundAt ?? (playsAtEnd ? finishedAt : null);
  return { newTrack: run.newTrack, firstSoundMs: first === null ? null : clamp(first - run.sentAt), finishedMs: clamp(finishedAt - run.sentAt), steps: run.steps.length };
}
/** "First sound after 2 seconds. Finished in 24 seconds." (`first`: the part to mark, "2 seconds"); null when nothing played. */
export function timesLine(times: { firstSoundMs: number | null; finishedMs: number }): { line: string; first: string } | null {
  if (times.firstSoundMs === null) return null;
  const sec = (ms: number) => t('chat.fast.seconds', { count: Math.max(1, Math.round(ms / 1000)) });
  const first = sec(times.firstSoundMs);
  return { line: t('chat.fast.times', { first, finished: sec(times.finishedMs) }), first };
}
