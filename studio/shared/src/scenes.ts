// The game-night scene board. A SET is one track: its code ends with one arrange whose sections are the scenes, each
// marked by its line comment:
//
//   arrange(
//     [32, tavern],   // scene: Tavern - warm, slow (tempo 22)
//     [32, fight],    // scene: Fight - fast drums (tempo 36, opens at 3)
//   )
//
// One track, not one track per scene: one reply writes them all. The table (band.ts, the app's runtime/deck.ts) plays
// one scene's pattern on and on, at the scene's own tempo (bars a minute, as setcpm takes it; none: the track's), and
// goes to another at the next bar line (a cycle is a bar). The number in the entry is how long the scene is when the
// track is played or downloaded as a whole.
import { arrangeInfo, arrangeLayout } from './ast';
import { clampStrength, type Strength } from './band';
import { lastExpression } from './ast';
import type { Range } from './types';

export interface Scene {
  /** Its place on the board, from 0. */
  index: number;
  name: string;
  /** A few words on its feel ("warm, slow"), or ''. */
  hint: string;
  /** Loop bounds in the track's arrangement, in cycles: it plays [startCycle, startCycle + cycles) again and again. */
  startCycle: number;
  cycles: number;
  /** Its `[cycles, pattern]` entry in the code. */
  entry: Range;
  /** Its own tempo, in bars a minute (as setcpm takes it); none: the track's. */
  cpm?: number;
  /** The strength it opens at on the table (band.ts); none: by its place, see openingStrength. */
  opens?: Strength;
}

const SCENE_LABEL = /^scene\s*:\s*(.+)$/i;
/** "Tavern - warm, slow" (also with a dash, a middle dot or a colon between the two). */
const NAME_HINT = /^(.*?)\s+[-–—·:]\s+(.*)$/;
const NAME_MAX = 40;
const HINT_MAX = 60;
/** The fewest scenes that make a board (one scene is a loop, not a set). */
export const MIN_SCENES = 2;
export const MAX_SCENES = 12;

/** The scene's settings at the end of its mark: "(tempo 36, opens at 3)", either one or both, in any order. */
const SETTINGS = /\s*\(([^()]*\b(?:tempo|opens)\b[^()]*)\)\s*$/i;
/** A scene's own tempo, in bars a minute: from a very slow 6 to a very fast 90. */
export const CPM_MIN = 6;
export const CPM_MAX = 90;

/** A section label that marks a scene: its name, hint and settings, or null. */
export function sceneLabel(label: string): { name: string; hint: string; cpm?: number; opens?: Strength } | null {
  const m = SCENE_LABEL.exec(label.trim());
  if (!m) return null;
  const set = SETTINGS.exec(m[1]);
  const words = (set ? m[1].slice(0, set.index) : m[1]).trim();
  const parts = NAME_HINT.exec(words);
  const name = (parts ? parts[1] : words).trim().slice(0, NAME_MAX);
  if (!name) return null;
  const cpm = Number(/\btempo\s*:?\s*(\d+(?:\.\d+)?)/i.exec(set?.[1] ?? '')?.[1]);
  const opens = Number(/\bopens\s*(?:at)?\s*:?\s*([1-4])\b/i.exec(set?.[1] ?? '')?.[1]);
  return {
    name, hint: (parts ? parts[2] : '').trim().slice(0, HINT_MAX),
    ...(cpm >= CPM_MIN && cpm <= CPM_MAX ? { cpm } : {}), ...(opens ? { opens: clampStrength(opens) } : {}),
  };
}

const HOT = /fight|battle|combat|ambush|chase|attack|war\b|duel|قتال|معركة|مطاردة|كمين|هجوم/i;
const BOSS = /boss|dragon|king|demon|lich|final|وحش|تنين|ملك/i;
const TENSE = /dungeon|crypt|cave|horror|haunt|storm|stealth|sneak|trap|heist|night road|road|travel|زنزانة|كهف|رعب|عاصفة|تسلل|طريق|سفر/i;
/** The strength a scene opens at when its mark says none: by the words of its name (a fight opens as a fight). */
export function openingStrength(s: { name: string; hint: string; opens?: Strength }): Strength {
  if (s.opens) return s.opens;
  return HOT.test(s.name) || BOSS.test(s.name) || HOT.test(s.hint) ? 3 : TENSE.test(s.name) ? 2 : 1;
}

/** The code that plays one scene alone, on and on from its own bar 0 (not its section of the arrangement cut out: the
 *  patterns run on, so what alternates or varies keeps doing so). */
export function sceneProgram(code: string, scene: Pick<Scene, 'entry'>): string {
  if (!lastExpression(code)) throw new Error('the code has no pattern to play');
  const entry = code.slice(scene.entry.from, scene.entry.to);
  const pattern = entry.replace(/^\[\s*\d+(?:\.\d+)?\s*,/, '').replace(/,?\s*\]$/, '').trim();
  return `${code}\n;(${pattern})`;
}

/**
 * The scenes of a track, in order: the sections of its last arrange() whose comment starts with "scene:". Empty
 * when the track is not a set: no arrange(), fewer than MIN_SCENES scenes, or a section length that is not a
 * plain positive number (the loop bounds could not be known without running the code).
 */
export function findScenes(code: string): Scene[] {
  if (!/scene\s*:/i.test(code)) return [];
  const { labels } = arrangeInfo(code);
  const layout = labels ? arrangeLayout(code) : null;
  if (!labels || !layout || layout.entries.length !== labels.length) return [];
  const scenes: Scene[] = [];
  let start = 0;
  for (let i = 0; i < labels.length; i++) {
    const entry = layout.entries[i];
    const m = /^\[\s*(\d+(?:\.\d+)?)\s*,/.exec(code.slice(entry.from, entry.to));
    const cycles = m ? Number(m[1]) : NaN;
    if (!(cycles > 0)) return [];
    const label = sceneLabel(labels[i]);
    if (label) scenes.push({ index: scenes.length, ...label, startCycle: start, cycles, entry });
    start += cycles;
  }
  return scenes.length >= MIN_SCENES ? scenes.slice(0, MAX_SCENES) : [];
}

/** A track with scenes: it gets a Board. */
export const hasScenes = (code: string) => findScenes(code).length > 0;

/**
 * The bar line a switch asked for at `now` (the scheduler's place, in cycles) lands on: the next whole cycle that
 * is at least `leadSec` away, so nothing of that bar was handed to the audio clock yet.
 */
export function switchCycle(now: number, cps: number, leadSec: number): number {
  const lead = Math.max(0, leadSec) * Math.max(0, cps);
  return Math.max(0, Math.ceil(now + lead - 1e-9));
}

/** How long the scene going out takes to fade, in seconds: `fadeSec` at most, and done before the next bar line. */
export function sceneFadeSec(cps: number, fadeSec: number): number {
  return cps > 0 ? Math.min(fadeSec, 0.9 / cps) : fadeSec;
}

// ---- the table's mix: what it changes live, with no reply and no new code ----
export interface TableMix {
  /** The music's level, 0 to 1 (1: as loud as a track plays; the limiter and the ceiling stay in the path). */
  level: number;
  /** Darker: a low-pass over the music. */
  dark: boolean;
  drumsOff: boolean;
  /** Room for voices: the middle of the music, where speech is, steps back. */
  voice: boolean;
}
export const DARK_HZ = 900;
/** Room for voices: a wide dip here, this deep. */
export const VOICE_HZ = 1700;
export const VOICE_DB = -10;
export const VOICE_Q = 0.6;
export const PLAIN_MIX: TableMix = { level: 0.8, dark: false, drumsOff: false, voice: false };
/** A slider's place as a gain: squared, so the middle sounds like half as loud. */
export const levelGain = (level: number) => { const x = Math.min(1, Math.max(0, Number.isFinite(level) ? level : 0)); return x * x; };
/** How loud each strength is against the fight, in dB: the live leveller brings every scene to one level, so what makes
 *  a calm scene sit under the talking is here. */
export const STRENGTH_DB: Record<Strength, number> = { 1: -8, 2: -4, 3: 0, 4: 1.5 };

const DRUM_SOUND = /^(bd|sd|hh|oh|cp|rim|lt|mt|ht|cr|rd|cb|sh|perc|tom|clap|kick|snare|hat|darbuka|riq|doum|tek|ka|bongo|conga|tabla|drum|framedrum|bassdrum\d?|slitdrum|oceandrum|timpani\d?|gong\d?|cajon|cabasa|shaker|tambourine\d?|clave|woodblock|anvil|brakedrum|clash\d?|sus|ratchet|guiro|slapstick|sleighbells|fingercymbal|agogo|cowbell|gm_taiko_drum|gm_synth_drum|gm_melodic_tom|gm_woodblock)(?![a-z])/i;
/** A note that is a drum hit (Drums off drops these): a drum machine's sound (`bank`), or a drum sound's name. */
export function isDrumHit(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as { s?: unknown; bank?: unknown };
  if (typeof v.bank === 'string' && v.bank) return true;
  return typeof v.s === 'string' && DRUM_SOUND.test(v.s);
}
