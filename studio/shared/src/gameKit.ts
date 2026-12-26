// What the game files' zip holds for a game engine and for sound tools, as plain rules (server/src/render/gamePack.ts
// writes the files): names that are safe in every tool, track.json (read by the Godot and Unity helpers in shared/src/game),
// and tempo-sheet.csv.
import { packFileStem } from './partsPack';

/** Bars have four beats in every track. */
export const BEATS_PER_BAR = 4;

/**
 * A name every engine and sound tool takes: a-z, 0-9 and "_", starting with a letter. Two tracks in one project must not
 * have the same file names, so the track's name goes in front of every file; a name with no Latin letter gets `seed`
 * (a few characters that belong to that track).
 */
export function engineStem(name: string, seed: string): string {
  const plain = packFileStem(name, '').normalize('NFD').replace(/\p{M}+/gu, '');
  const latin = plain.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  // a name that lost letters on the way can be the same as another track's
  const lost = /[^a-z0-9_-]/.test(plain) || !latin;
  const tail = lost ? seed.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6) : '';
  const stem = [latin.slice(0, 32).replace(/_+$/, ''), tail].filter(Boolean).join('_');
  return /^[a-z]/.test(stem) ? stem : `track_${stem}`.replace(/_+$/, '');
}

/** The scenes' own names, safe and each once: "Boss fight" is boss_fight, a name with no Latin letter is scene_2. */
export function enginePieces(names: readonly string[]): string[] {
  const taken = new Set<string>();
  return names.map((n, i) => {
    const base = n.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || `scene_${i + 1}`;
    let name = base;
    for (let k = 2; taken.has(name); k++) name = `${base}_${k}`;
    taken.add(name);
    return name;
  });
}

/** A file's place in the zip, with no ending: "layers/tavern_night_calm" (.wav and .ogg). */
export const engineFile = (folder: string, stem: string, piece: string) => `${folder}/${stem}_${piece}`;

// ---- track.json ------------------------------------------------------------------------------------------------------

/** track.json at the top of the zip. Lists, not maps, because Unity's JsonUtility reads no maps. Files have no ending. */
export interface EngineList {
  format: 1;
  title: string;
  bpm: number;
  key: string;
  beats_per_bar: number;
  sample_rate: number;
  tracks: EngineTrack[];
  stingers: EngineStinger[];
}
export interface EngineTrack {
  name: string;
  title: string;
  bars: number;
  /** Samples in one time round, at `sample_rate`. */
  frames: number;
  /** Plays once and stops (Win, Lose). */
  once: boolean;
  /** The whole sound, for a track with no levels. */
  file: string;
  /** Calm, tense, fight. `mix` is all that is heard at that level; `layer` is only what that level adds. */
  levels: { name: string; mix: string; layer: string }[];
  /** Played once before the track; `file` is empty when there is none. */
  intro: { file: string; frames: number };
}
export interface EngineStinger { name: string; file: string; frames: number; at: 'now' | 'beat'; stop: boolean }

// ---- tempo-sheet.csv -------------------------------------------------------------------------------------------------

export interface TempoRow {
  file: string; bpm: number; bars: number; frames: number;
  /** The part that repeats, in samples; `end` is the first sample after it. Null: plays once. */
  loop: { start: number; end: number } | null;
  key: string | null;
}
const num = (n: number, digits: number) => String(+n.toFixed(digits));

/** One line for each file: what FMOD and Wwise ask for when a piece of music goes in. */
export function tempoSheet(rows: readonly TempoRow[], sampleRate: number): string {
  const head = 'file,tempo_bpm,beats_per_bar,length_bars,length_seconds,loop_start_seconds,loop_end_seconds,loop_start_sample,loop_end_sample,key';
  const line = (r: TempoRow) => [
    r.file, num(r.bpm, 3), BEATS_PER_BAR, num(r.bars, 3), num(r.frames / sampleRate, 6),
    ...(r.loop ? [num(r.loop.start / sampleRate, 6), num(r.loop.end / sampleRate, 6), r.loop.start, r.loop.end] : ['', '', '', '']),
    r.key ?? '',
  ].join(',');
  return [head, ...rows.map(line), ''].join('\r\n');
}
