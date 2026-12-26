// The four short sounds of a game, in the track's own key, speed and lead sound: win, lose, pickup, levelup. Written by
// rules from the scale (gameFiles.ts trackKey), so each is in tune with the track, whatever plays under it.
import { UNPITCHED } from './harmony.mjs';
import type { TrackKey } from './gameFiles';
import type { NoteRow } from './partsPack';

export const STINGERS = ['win', 'lose', 'pickup', 'levelup'] as const;
export type Stinger = (typeof STINGERS)[number];
/** When it starts, and if the music stops under it (stage.mjs reads these from track.json). */
export const STINGER_PLAY: Record<Stinger, { at: 'now' | 'beat'; stop?: true }> = {
  win: { at: 'beat', stop: true }, lose: { at: 'beat', stop: true }, pickup: { at: 'now' }, levelup: { at: 'beat' },
};

const FALLBACK: TrackKey = { tonic: 0, mode: 'major', steps: [0, 2, 4, 5, 7, 9, 11] };
/** Sounds that start slowly, or sing: a short sound needs a clear start. */
const SLOW = /pad|string|choir|voice|organ|ney|flute|rain|white|pink|brown|bow/i;

/** The sound that plays the highest line of the track, if it can play a short sound; else a triangle wave. */
export function leadSound(rows: readonly NoteRow[]): string {
  const by = new Map<string, { sum: number; n: number }>();
  for (const [, , midi, sound] of rows) {
    if (midi === null || UNPITCHED.test(sound) || SLOW.test(sound) || !/^[a-z][\w]*(:\d+)?$/i.test(sound)) continue;
    const e = by.get(sound) ?? { sum: 0, n: 0 };
    e.sum += midi; e.n++;
    by.set(sound, e);
  }
  const best = [...by].map(([sound, e]) => ({ sound, mean: e.sum / e.n })).filter((x) => x.mean >= 55).sort((a, b) => b.mean - a.mean)[0];
  return best?.sound ?? 'triangle';
}

/** Step `i` of the scale as a MIDI number, from the tonic at or above middle C (7 is an octave up). */
export function scaleNote(key: TrackKey, i: number): number {
  const base = 60 + key.tonic;
  return base + key.steps[((i % 7) + 7) % 7] + 12 * Math.floor(i / 7);
}

/** One note or chord: where it starts and how long it lasts, in beats, and the scale's steps it plays. */
export interface StingerNote { at: number; beats: number; steps: number[] }
const LINES: Record<Stinger, StingerNote[]> = {
  // two steps up into the home chord, held
  win: [{ at: 0, beats: 0.5, steps: [3, 5, 7] }, { at: 0.5, beats: 0.5, steps: [4, 6, 8] }, { at: 1, beats: 2, steps: [4, 7, 9, 11] }],
  // down the scale to a low home note
  lose: [{ at: 0, beats: 0.75, steps: [4] }, { at: 0.75, beats: 0.75, steps: [3] }, { at: 1.5, beats: 0.75, steps: [2] }, { at: 2.25, beats: 1.75, steps: [-7, 0, 2] }],
  pickup: [{ at: 0, beats: 0.25, steps: [11] }, { at: 0.25, beats: 0.5, steps: [14] }],
  levelup: [{ at: 0, beats: 0.25, steps: [0] }, { at: 0.25, beats: 0.25, steps: [2] }, { at: 0.5, beats: 0.25, steps: [4] }, { at: 0.75, beats: 0.25, steps: [7] }, { at: 1, beats: 1.5, steps: [7, 9, 11] }],
};
/** Between two fast speeds a stinger keeps its length: no beat of it is shorter than .3 s or longer than .75 s. */
export const stingerBeat = (cps: number) => { let b = 1 / (cps * 4); while (b < 0.3) b *= 2; while (b > 0.75) b /= 2; return b; };

/** The notes of one stinger as mini-notation over one bar of `bars` seconds each: steps of a sixteenth beat grid. */
function pattern(key: TrackKey, notes: readonly StingerNote[], slotBeats: number): string {
  const out: string[] = [];
  let at = 0;
  const q = (beats: number) => Math.round(beats * 4);
  for (const n of notes) {
    if (q(n.at) > at) out.push(`~@${q(n.at) - at}`);
    out.push(`[${n.steps.map((s) => scaleNote(key, s)).join(',')}]@${q(n.beats)}`);
    at = q(n.at) + q(n.beats);
  }
  out.push(`~@${q(slotBeats) - at}`);
  return out.join(' ');
}

/** Beats each stinger has in the render: its notes and room for its tail. */
export const STINGER_SLOT = 8;
/**
 * Code that plays the four one after another, each in its own slot of STINGER_SLOT beats (`beat` seconds each): one
 * render makes them all. The lead sound carries the line, a quiet triangle wave under it keeps the pitch clear.
 */
export function stingersCode(key: TrackKey | null, sound: string, beat: number): string {
  const bars = STINGERS.map((s) => `[${pattern(key ?? FALLBACK, LINES[s], STINGER_SLOT)}]`);
  const lines = STINGERS.map((s, i) => `const ${s}Notes = note("${bars[i]}")`);
  const play = STINGERS.map((s) => `  [1, stack(${s}Notes.s("${sound}").gain(.5).release(.15), ${s}Notes.s("triangle").attack(.004).decay(.3).sustain(.4).release(.2).gain(.35)).room(.25)],`);
  return `setcpm(${60 / (beat * STINGER_SLOT)})\n${lines.join('\n')}\narrange(\n${play.join('\n')}\n)`;
}
