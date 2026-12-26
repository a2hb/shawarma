// One theme through a whole game set, by rule and with no AI call: the tune of a track (or of one scene of it) is read
// from its notes, kept as steps of its scale, and written again for each scene in another mode, speed, register and
// instrument, over the harmony it came with. What comes out is a new track in the shape of a set (scenes.ts): each
// scene is one line of one arrange(), so the game files, the table and the player read it as any other set.
//
// The rules, in plain words:
//  - The tune is the opening phrase of the part that sings: one note at a time, over the bass, with the most to say.
//  - It keeps its rhythm and its shape in every scene; that is what makes it the same tune (likeness.ts measures it).
//  - Menu: slower and softer. Level: as the track plays it. Boss: a darker mode, low and loud, faster. Win: its first
//    notes in a bright mode, up to the home chord. Lose: its first notes, slow and low, in a sad mode, down to home.
//  - The band is chosen to go with the track: Arabic instruments and rhythms for a track that has them (a maqam keeps
//    its quarter tones), synths for a synth track, else an orchestra.
import { findScenes, CPM_MAX, CPM_MIN } from './scenes';
import { isPitchedSound } from './harmony.mjs';
import type { NoteRow } from './partsPack';
import { trackKey } from './gameFiles';

export type SetRole = 'menu' | 'level' | 'boss' | 'win' | 'lose';
export interface SetScene { name: string; role: SetRole; /** A few words on it, for the scene's mark. */ hint?: string }
export const SET_ROLES: readonly SetScene[] = [
  { name: 'Menu', role: 'menu', hint: 'calm' }, { name: 'Level', role: 'level', hint: 'on the move' }, { name: 'Boss', role: 'boss', hint: 'dark and fast' },
  { name: 'Win', role: 'win', hint: 'bright, plays once' }, { name: 'Lose', role: 'lose', hint: 'slow, plays once' },
];
export const MAX_SET_SCENES = 8;

/** One note of the tune: where it starts and how long it is, in slots of the bar, and its step of the scale (7: an octave up). */
export interface TuneNote { at: number; len: number; step: number }
export interface SetTune {
  notes: TuneNote[];
  /** Bars of the tune, and slots in a bar. */
  bars: number; grid: number;
  tonic: number; scale: number[];
  /** The chord's step of the scale under each bar. */
  roots: number[];
  /** Bars a minute, as the track plays. */
  cpm: number;
  /** Who sings it in the track. */
  sound: string;
  band: Band;
}
type Band = 'arabic' | 'synth' | 'orchestra';

const mod = (x: number, n: number) => ((x % n) + n) % n;
const ARABIC = /^(?:oud|ney|darbuka_|riq_)/;
const SYNTH = /^(?:sawtooth|square|triangle|sine|supersaw|pulse|gm_lead|gm_synth|gm_pad|\d+_|z_)/;

/** For each step of the scale, what it may be (semitones over the home note), the usual one first; .5 is a quarter tone. */
const STEPS = {
  major: [[0], [2, 1], [4, 3.5, 3], [5, 6], [7, 6], [9, 8], [11, 10.5, 10]],
  minor: [[0], [2, 1, 1.5], [3, 4], [5, 6], [7, 6], [8, 9], [10, 11]],
};
/** The track's scale as its notes have it. */
function scaleOf(rows: readonly NoteRow[], tonic: number): number[] {
  const w = new Map<number, number>();
  for (const [a, b, m] of rows) { const s = Math.round(mod(m! - tonic, 12) * 2) / 2 % 12; w.set(s, (w.get(s) ?? 0) + Math.min(1, b - a) + 0.05); }
  const has = (s: number) => w.get(s) ?? 0;
  const mode = has(4) + has(3.5) > has(3) ? 'major' : 'minor';
  const scale = STEPS[mode].map((o) => o.reduce((a, b) => (has(b) > has(a) * 1.05 ? b : a), o[0]));
  for (let i = 1; i < 7; i++) if (scale[i] <= scale[i - 1]) scale[i] = STEPS[mode][i][0];
  for (let i = 1; i < 7; i++) if (scale[i] <= scale[i - 1]) return mode === 'major' ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10];
  return scale;
}
/** The nearest step of the scale to a pitch. */
function stepOf(scale: readonly number[], tonic: number, midi: number): number {
  const oct = Math.floor((midi - tonic) / 12);
  let best = 0, d = Infinity;
  for (let o = oct - 1; o <= oct + 1; o++) scale.forEach((s, i) => { const x = Math.abs(tonic + o * 12 + s - midi); if (x < d - 1e-6) { d = x; best = o * 7 + i; } });
  return best;
}

/** The tune's fewest notes; and the fewest different pitches. */
const MIN_NOTES = 5;

/**
 * The tune of `rows` (notes in bars, from bar `from` to `to`), or null when nothing sings there. `cps`: the
 * tempo they play at.
 */
export function readTune(code: string, rows: readonly NoteRow[], from: number, to: number, cps: number): SetTune | null {
  const inside = rows.filter((r) => r[0] >= from - 1e-6 && r[0] < to - 1e-6);
  const pitched = inside.filter((r) => r[2] !== null && isPitchedSound(r[3]) && r[2]! >= 24);
  if (pitched.length < MIN_NOTES) return null;
  const tonic = trackKey(code, pitched)!.tonic;
  const scale = scaleOf(pitched, tonic);
  // each part's top line; the one that sings best
  const by = new Map<string, NoteRow[]>();
  for (const r of pitched) by.set(r[3], [...(by.get(r[3]) ?? []), r]);
  let best: { score: number; sound: string; line: NoteRow[]; start: number; bars: number } | null = null;
  for (const [sound, rs] of by) {
    const top = new Map<string, NoteRow>();
    for (const r of rs) { const k = r[0].toFixed(3); if (!top.has(k) || top.get(k)![2]! < r[2]!) top.set(k, r); }
    const line = [...top.values()].sort((a, b) => a[0] - b[0]);
    const poly = rs.length / line.length;
    const mean = line.reduce((s, r) => s + r[2]!, 0) / line.length;
    for (let start = Math.ceil(from); start + 2 <= to; start++) {
      for (const bars of [4, 2]) {
        if (start + bars > to) continue;
        const l = line.filter((r) => r[0] >= start - 1e-6 && r[0] < start + bars - 1e-6);
        const kinds = new Set(l.map((r) => Math.round(r[2]! * 2))).size;
        if (l.length < MIN_NOTES || kinds < 3) continue;
        const perBar = l.length / bars;
        const filled = new Set(l.map((r) => Math.floor(r[0]))).size / bars;
        // a tune is over the bass, has rests and long notes, moves by steps, and does not play chords
        const steps = l.slice(1).filter((r, i) => Math.abs(r[2]! - l[i][2]!) <= 2.5).length / (l.length - 1);
        const lens = new Set(l.slice(1).map((r, i) => (r[0] - l[i][0]).toFixed(2))).size;
        const score = (mean < 48 ? -4 : mean < 54 ? -1 : 0) + Math.min(mean, 80) / 40 - (poly - 1) * 1.5 + Math.min(kinds, 6) * 0.35 + steps * 1.5 + Math.min(lens, 3) * 0.5
          + filled * 2 - Math.max(0, perBar - 8) * 0.25 + (bars === 4 ? 0.8 : 0) + (l[0][0] - start < 0.01 ? 1 : 0) - (lens === 1 && steps < 0.35 ? 2.5 : 0) - (start - from) * 0.02 + ((start - from) % 4 === 0 ? 1.2 : (start - from) % 2 === 0 ? 0.4 : 0);
        if (!best || score > best.score) best = { score, sound, line: l, start, bars };
      }
    }
  }
  if (!best) return null;
  const { line, start, bars, sound } = best;
  // the slots of a bar the tune sits on: sixteenths, or a bar of three, five or six
  const off = (g: number) => line.reduce((s, r) => s + Math.abs(r[0] * g - Math.round(r[0] * g)), 0) / line.length;
  const grid = [16, 12, 20, 24, 32].reduce((a, b) => (off(b) < off(a) - 0.06 ? b : a));
  const notes: TuneNote[] = [];
  for (const [i, r] of line.entries()) {
    const at = Math.round((r[0] - start) * grid);
    if (at >= bars * grid || notes.at(-1)?.at === at) continue;
    const next = line[i + 1] ? Math.round((line[i + 1][0] - start) * grid) : bars * grid;
    const barEnd = (Math.floor(at / grid) + 1) * grid;
    const len = Math.max(1, Math.min(Math.round((r[1] - r[0]) * grid), next - at, barEnd - at));
    notes.push({ at, len, step: stepOf(scale, tonic, r[2]!) });
  }
  // a long note played as a fast run of one pitch (an oud's tremolo) is one long note of the tune
  for (let i = 0; i < notes.length; i++) {
    let j = i;
    while (j + 1 < notes.length && notes[j + 1].step === notes[i].step && notes[j + 1].at === notes[j].at + notes[j].len && Math.floor(notes[j + 1].at / grid) === Math.floor(notes[i].at / grid)) j++;
    if (j - i >= 5) notes.splice(i, j - i + 1, { ...notes[i], len: notes[j].at + notes[j].len - notes[i].at });
  }
  if (notes.length < MIN_NOTES || new Set(notes.map((n) => n.step)).size < 3) return null;
  // the harmony: the lowest note at the start of each bar
  const roots = Array.from({ length: bars }, (_, b) => {
    const low = pitched.filter((r) => r[0] < start + b + 0.26 && r[1] > start + b + 0.01 && r[2]! < 60).sort((a, c) => a[2]! - c[2]!)[0];
    const s = low ? mod(stepOf(scale, tonic, low[2]!), 7) : 0;
    return Number.isInteger(scale[s]) ? s : 0;
  });
  const sounds = [...new Set(inside.map((r) => r[3]))];
  const band: Band = sounds.some((s) => ARABIC.test(s)) || scale.some((s) => !Number.isInteger(s)) ? 'arabic' : SYNTH.test(sound) ? 'synth' : 'orchestra';
  return { notes, bars, grid, tonic, scale, roots, cpm: cps * 60, sound, band };
}

// ---- the modes ----------------------------------------------------------------------------------------------------

const same = (a: readonly number[], b: readonly number[]) => a.every((x, i) => x === b[i]);
const MAJOR = [0, 2, 4, 5, 7, 9, 11], MINOR = [0, 2, 3, 5, 7, 8, 10], DARK = [0, 1, 3, 5, 7, 8, 10], HARMONIC = [0, 2, 3, 5, 7, 8, 11];
const RAST = [0, 2, 3.5, 5, 7, 9, 10.5], HIJAZ = [0, 1, 4, 5, 7, 8, 10], SABA = [0, 1.5, 3, 4, 7, 8, 10], KURD = DARK;
/** Does the tune keep its shape in this mode: no step of the scale wider or narrower by more than a semitone. */
const near = (a: readonly number[], b: readonly number[]) => a.every((x, i) => Math.abs((a[i + 1] ?? 12) - x - ((b[i + 1] ?? 12) - b[i])) <= 1.01);
/** The scale a scene has: the track's own, or a darker, a brighter or a sadder one, the first in which the tune keeps its shape. */
export function modeFor(role: SetRole, tune: Pick<SetTune, 'scale' | 'band'>): number[] {
  const own = tune.scale;
  if (role === 'menu' || role === 'level') return own;
  const minor = own[2] === 3;
  const choices = tune.band === 'arabic' ? { boss: [HIJAZ, KURD], win: [RAST, MAJOR], lose: [SABA, KURD, MINOR] }[role]
    : { boss: minor ? [DARK] : [HARMONIC, MINOR], win: [MAJOR], lose: minor ? [DARK] : [MINOR] }[role];
  const other = choices.filter((c) => !same(c, own));
  return other.find((c) => near(own, c)) ?? other[0] ?? own;
}

// ---- writing it down ------------------------------------------------------------------------------------------------

const num = (x: number) => String(Number(x.toFixed(2)));
const pitch = (scale: readonly number[], home: number, step: number) => home + 12 * Math.floor(step / 7) + scale[mod(step, 7)];
/** The home note that puts these steps nearest to `centre`. */
function homeAt(tune: SetTune, scale: readonly number[], steps: readonly number[], centre: number): number {
  let best = 0, d = Infinity;
  for (let o = 0; o < 10; o++) { const h = tune.tonic + 12 * o; const m = steps.reduce((s, x) => s + pitch(scale, h, x), 0) / steps.length; if (Math.abs(m - centre) < d) { d = Math.abs(m - centre); best = h; } }
  return best;
}
/** One bar of notes in slots, as mini-notation. */
function barText(notes: readonly { at: number; len: number; text: string }[], grid: number): string {
  const out: string[] = [];
  let at = 0;
  // the shortest way to write it: every place and length divided by what they share
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  const unit = notes.reduce((g, n) => gcd(gcd(g, n.at), n.len), grid);
  const w = (n: number) => (n === unit ? '' : `@${n / unit}`);
  for (const n of notes) { if (n.at > at) out.push(`~${w(n.at - at)}`); out.push(`${n.text}${w(n.len)}`); at = n.at + n.len; }
  if (at < grid) out.push(`~${w(grid - at)}`);
  return `[${out.join(' ')}]`;
}
const cycle = (bars: readonly string[]) => (bars.every((b) => b === bars[0]) ? bars[0] : `<${bars.join(' ')}>`);

/** The tune twice: the second time it comes home. */
function tuneBars(tune: SetTune, scale: readonly number[], centre: number, legato = 1): string {
  const home = homeAt(tune, scale, tune.notes.map((n) => n.step), centre);
  const bar = (b: number) => tune.notes.filter((n) => Math.floor(n.at / tune.grid) === b)
    .map((n) => ({ at: n.at - b * tune.grid, len: Math.max(1, Math.round(n.len * legato)), text: num(pitch(scale, home, n.step)) }));
  const bars = Array.from({ length: tune.bars }, (_, b) => barText(bar(b), tune.grid));
  const lastStep = tune.notes.at(-1)!.step;
  const homeStep = Math.round(lastStep / 7) * 7;
  const back = barText([{ at: 0, len: tune.grid * 0.75, text: num(pitch(scale, home, homeStep)) }], tune.grid);
  return cycle([...bars, ...bars.slice(0, -1), back]);
}
/** The chord on step `root`: three notes, or open where the third is a quarter tone or the fifth is not a fifth. */
function chordSteps(scale: readonly number[], root: number): number[] {
  const r = pitch(scale, 0, root), third = pitch(scale, 0, root + 2) - r, fifth = pitch(scale, 0, root + 4) - r;
  if (fifth !== 7) return [root];
  return third === 3 || third === 4 ? (scale.some((s) => !Number.isInteger(s)) ? [root, root + 4] : [root, root + 2, root + 4]) : [root, root + 4];
}
const rootsTwice = (tune: SetTune) => [...tune.roots, ...tune.roots.slice(0, -1), 0];
function chordBars(tune: SetTune, scale: readonly number[], centre: number): string {
  return cycle(rootsTwice(tune).map((r) => {
    const home = homeAt(tune, scale, [r], centre);
    return `[${chordSteps(scale, r).map((s) => num(pitch(scale, home, s))).join(',')}]`;
  }));
}
const bassBars = (tune: SetTune, scale: readonly number[], centre = 36, rhythm: (n: string) => string = (n) => n) =>
  cycle(rootsTwice(tune).map((r) => rhythm(num(pitch(scale, homeAt(tune, scale, [r], centre), r)))));

/** The tune's first notes, until they say enough: what a win and a lose are made of. A sparse start is played twice as fast. */
function headBars(tune: SetTune): { bars: number; notes: TuneNote[]; grid: number } {
  let bars = 1;
  const upTo = (n: number) => tune.notes.filter((x) => x.at < n * tune.grid);
  const says = (l: TuneNote[]) => l.length >= MIN_NOTES && new Set(l.map((n) => n.step)).size >= 3;
  while (bars < tune.bars && !says(upTo(bars))) bars++;
  const notes = upTo(bars);
  return bars > 1 && notes.length <= 5 * bars ? { bars: Math.ceil(bars / 2), notes, grid: tune.grid * 2 } : { bars, notes, grid: tune.grid };
}

interface Players {
  menu: string[]; menuPad: string; level: string[]; under: string; bass: string; boss: string; bossTop: string; bossLow: string; win: string; winPad: string; lose: string; losePad: string;
  /** Drum patterns: light, walking, hard, the hit of an end. */
  drums(beats: number): { light: string; walk: string; more: string; hard: string; harder: string; hit: string };
}
const inBeats = (beats: number, four: string, low: string, high: string) => (beats === 4 ? four : [low, ...Array.from({ length: beats - 1 }, () => high)].join(' '));
const BANDS: Record<Band, Players> = {
  orchestra: {
    menu: ['.s("gm_celesta").gain(.42).room(.4)', '.s("gm_orchestral_harp").gain(.5).room(.4)'], menuPad: '.s("gm_string_ensemble_1").attack(.5).release(1).gain(.2).room(.3)',
    level: ['.s("gm_flute").gain(.5).room(.25)', '.s("gm_clarinet").gain(.5).room(.25)', '.s("gm_violin").gain(.42).room(.25)'], under: '.s("gm_pizzicato_strings").gain(.4).room(.2)', bass: '.s("gm_contrabass").gain(.5)',
    boss: '.s("gm_trombone").gain(.5).room(.2)', bossTop: '.s("gm_string_ensemble_1").release(.1).gain(.34).room(.2)', bossLow: '.s("gm_cello").release(.08).gain(.5)',
    win: '.s("gm_trumpet").gain(.5).room(.25)', winPad: '.s("gm_brass_section").gain(.34).room(.25)', lose: '.s("gm_cello").attack(.05).gain(.6).room(.4)', losePad: '.s("gm_string_ensemble_1").attack(.1).gain(.24).room(.4)',
    drums: (b) => ({
      light: `s("${inBeats(b, 'framedrum ~ ~ ~', 'framedrum', '~')}").gain(.3)`, walk: `s("${inBeats(b, 'framedrum ~ [~ framedrum] ~', 'framedrum', '~')}").gain(.5)`, more: `s("hh*${b * 2}").gain("[.2 .1]*${b}")`,
      hard: `note("${inBeats(b, '36 ~ [~ 36] 36 ~ 36 [36 36] ~', '36', '36')}").s("gm_timpani").gain(.6)`, harder: `s("${inBeats(b, 'bd sd [bd bd] sd', 'bd', 'sd')}").gain(.5)`, hit: 's("cr@3 ~").gain(.35)',
    }),
  },
  synth: {
    menu: ['.s("triangle").lpf(2400).release(.2).gain(.5).room(.4)', '.s("sine").release(.2).gain(.5).room(.4)'], menuPad: '.s("sawtooth").lpf(700).attack(.4).release(.8).gain(.16).room(.4)',
    level: ['.s("square").lpf(2600).release(.08).gain(.3)', '.s("sawtooth").lpf(2200).release(.08).gain(.32)', '.s("triangle").lpf(4000).release(.08).gain(.5)'], under: '.s("sawtooth").lpf(1100).decay(.12).sustain(.2).gain(.24)', bass: '.s("sawtooth").lpf(420).gain(.42)',
    boss: '.s("sawtooth").lpf(1500).gain(.4)', bossTop: '.s("square").lpf(3000).release(.05).gain(.22)', bossLow: '.s("sawtooth").lpf(600).decay(.12).sustain(.3).gain(.45)',
    win: '.s("square").lpf(3600).gain(.34).room(.2)', winPad: '.s("sawtooth").lpf(1800).release(.4).gain(.22).room(.25)', lose: '.s("triangle").lpf(1800).release(.3).gain(.55).room(.4)', losePad: '.s("sawtooth").lpf(500).attack(.1).release(.6).gain(.22).room(.4)',
    drums: (b) => ({
      light: `s("${inBeats(b, '~ hh ~ hh', '~', 'hh')}").bank("808").gain(.2)`, walk: `s("${inBeats(b, 'bd sd [~ bd] sd', 'bd', 'sd')}").bank("808").gain(.42)`, more: `s("hh*${b * 2}").bank("808").gain("[.24 .12]*${b}")`,
      hard: `s("bd*${b}").bank("909").gain(.5)`, harder: `s("${inBeats(b, '[~ hh]*4, ~ sd ~ sd', 'hh', 'sd')}").bank("909").gain(.4)`, hit: 's("cr@3 ~").bank("909").gain(.3)',
    }),
  },
  arabic: {
    menu: ['.s("ney").attack(.04).gain(.4).room(.4)', '.s("oud").clip(1).gain(.55).room(.3)'], menuPad: '.s("gm_string_ensemble_1").attack(.5).release(1).gain(.16).room(.3)',
    level: ['.s("oud").clip(1).gain(.7)', '.s("ney").gain(.42).room(.25)', '.s("gm_violin").gain(.4).room(.2)'], under: '.s("gm_orchestral_harp").gain(.36).room(.2)', bass: '.s("gm_contrabass").gain(.45)',
    boss: '.s("gm_cello").release(.08).gain(.62)', bossTop: '.s("gm_string_ensemble_1").release(.1).gain(.34).room(.15)', bossLow: '.s("oud").clip(1).gain(.55)',
    win: '.s("gm_violin").gain(.45).room(.2)', winPad: '.s("gm_string_ensemble_1").gain(.26).room(.25)', lose: '.s("ney").attack(.05).gain(.45).room(.4)', losePad: '.s("gm_cello").attack(.1).gain(.32).room(.4)',
    drums: (b) => ({
      // maqsum for the level, malfuf (twice in a bar) for the boss: D T - T D - T -, and D - - T - - T -
      light: `s("${inBeats(b, 'riq_doum ~ riq_tek ~', 'riq_doum', 'riq_tek')}").gain(.24)`, walk: `s("${inBeats(b, 'darbuka_doum darbuka_tek ~ darbuka_tek darbuka_doum ~ darbuka_tek ~', 'darbuka_doum', 'darbuka_tek')}").gain(.45)`,
      more: `s("riq_jingle*${b * 2}").gain("[.26 .12]*${b}")`, hard: `s("${inBeats(b, '[darbuka_doum ~ ~ darbuka_tek ~ ~ darbuka_tek ~]*2', 'darbuka_doum', 'darbuka_tek')}").gain(.56)`,
      harder: `s("[~ darbuka_ka darbuka_ka ~]*${b}").gain(.3)`, hit: 's("darbuka_doum riq_jingle ~ ~").gain(.44)',
    }),
  },
};
/** Sounds of the track itself that may lead a scene: named the same everywhere (never a person's own upload). */
const KNOWN = /^(?:gm_\w+|piano|oud|ney|harp|kalimba|marimba|vibraphone|sawtooth|square|triangle|supersaw)$/;

/** A scene's role from its name, when a maker names their own. */
export function roleOf(name: string): SetRole {
  if (/\b(?:win|won|victory|fanfare|success|complete)\b|^(?:ال)?(?:فوز|نصر)/i.test(name)) return 'win';
  if (/\b(?:lose|lost|loss|defeat|game over|fail\w*|death)\b|^(?:ال)?(?:خسارة|هزيمة)/i.test(name)) return 'lose';
  if (/\b(?:boss|fight|battle|combat|chase|attack|duel|war\b|dragon|escape)|زعيم|وحش|قتال|معركة|مطاردة/i.test(name)) return 'boss';
  if (/\b(?:menu|title|town|village|home|rest|camp|shop|safe|night|credits|pause|calm)\b|قائمة|بداية|قرية|راحة|ليل|متجر/i.test(name)) return 'menu';
  return 'level';
}

const clampCpm = (x: number) => Math.round(Math.min(CPM_MAX, Math.max(CPM_MIN, x)) * 10) / 10;

/** The set as code: a new track whose every scene plays the tune. `title`: its first comment. */
export function themeSetCode(tune: SetTune, scenes: readonly SetScene[] = SET_ROLES, title = 'one theme, a whole game'): string {
  const p = BANDS[tune.band];
  const beats = tune.grid % 5 === 0 ? 5 : tune.grid === 12 || tune.grid === 24 ? 3 : 4;
  const d = p.drums(beats);
  const base = Math.min(34, Math.max(20, tune.cpm));
  const own = KNOWN.test(tune.sound) ? `.s("${tune.sound}")${tune.sound === 'oud' ? '.clip(1)' : ''}.gain(${/^(?:sawtooth|square|supersaw)$/.test(tune.sound) ? '.3).lpf(2600' : '.55'}).room(.2)` : null;
  const out: string[] = [], marks: string[] = [];
  const count: Partial<Record<SetRole, number>> = {};
  const used = new Set<string>();
  const total = tune.bars * 2;
  for (const s of scenes.slice(0, MAX_SET_SCENES)) {
    let name = s.name.replace(/[^\p{L}\p{N} '&-]/gu, ' ').replace(/\b(?:tempo|opens at)\s*\d+/gi, ' ').replace(/\s+/g, ' ').trim().slice(0, 32) || 'Scene';
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${name} ${n}`;
    used.add(name.toLowerCase());
    const nth = count[s.role] ?? 0;
    count[s.role] = nth + 1;
    const id = nth ? `${s.role}${nth + 1}` : s.role;
    const scale = modeFor(s.role, tune);
    const parts: string[] = [];
    const part = (name: string, text: string) => { const n = `${id}${name}`; out.push(`const ${n} = ${text}`); parts.push(n); };
    out.push('');
    let bars = total, cpm = base, opens = 1;
    if (s.role === 'menu') {
      cpm = base * (nth ? 0.72 : 0.8);
      out.push(`// ---- ${name}: the theme, slow and soft`);
      part('Theme', `note("${tuneBars(tune, scale, nth % 2 ? 60 : 76)}")${p.menu[nth % p.menu.length]}`);
      part('Chords', `note("${chordBars(tune, scale, 55)}")${p.menuPad}`);
      part('Bass', `note("${bassBars(tune, scale)}")${p.bass}.heat(2)`);
      part('Drum', `${d.light}.heat(3)`);
    } else if (s.role === 'level') {
      opens = 2; cpm = base * (1 + nth * 0.06);
      const lead = nth === 0 && own ? own : p.level[nth % p.level.length];
      const second = p.level[(nth + 1) % p.level.length];
      out.push(`// ---- ${name}: the theme as it is`);
      part('Theme', `note("${tuneBars(tune, scale, /oud/.test(lead) ? 54 : 69)}")${lead}`);
      part('Chords', `note("${chordBars(tune, scale, 58)}").struct("${beats === 4 ? '~ x ~ x' : ['~', ...Array(beats - 1).fill('x')].join(' ')}")${p.under}`);
      part('Bass', `note("${bassBars(tune, scale)}").struct("${beats === 4 ? 'x ~ [~ x] ~' : ['x', ...Array(beats - 1).fill('~')].join(' ')}")${p.bass}`);
      part('Drum', `${d.walk}.heat(2)`);
      part('More', `${d.more}.heat(3)`);
      part('Second', `note("${tuneBars(tune, scale, /oud/.test(second) ? 54 : /oud/.test(lead) ? 74 : 60)}")${second}.heat(4)`);
    } else if (s.role === 'boss') {
      opens = 3; cpm = base * (nth ? 1.32 : 1.22);
      out.push(`// ---- ${name}: the theme low and loud, in a darker mode`);
      part('Theme', `note("${tuneBars(tune, scale, 50)}")${p.boss}`);
      part('Top', `note("${tuneBars(tune, scale, 69)}")${p.bossTop}.heat(2)`);
      part('Low', `note("${bassBars(tune, scale, 38, (n) => `[${n} ${n}]*${beats}`)}")${p.bossLow}`);
      part('Drum', `${d.hard}.heat(2)`);
      part('More', `${d.harder}.heat(3)`);
      part('Riq', `${d.more}.heat(4)`);
    } else {
      const win = s.role === 'win';
      const head = headBars(tune);
      bars = head.bars + 1; cpm = win ? base * 1.1 : base * 0.7; opens = win ? 3 : 1;
      const home = homeAt(tune, scale, head.notes.map((n) => n.step), win ? 72 : p.lose.includes('ney') ? 69 : 50);
      const last = head.notes.at(-1)!.step;
      const land = win ? Math.ceil(last / 7) * 7 : Math.floor(last / 7) * 7;
      const line = Array.from({ length: head.bars }, (_, b) => barText(head.notes.filter((n) => Math.floor(n.at / head.grid) === b)
        .map((n) => ({ at: n.at - b * head.grid, len: n.len, text: num(pitch(scale, home, n.step)) })), head.grid));
      const rest = Array.from({ length: head.bars }, () => '~');
      const chordHome = homeAt(tune, scale, [0, 4], win ? 60 : 48);
      const chord = chordSteps(scale, 0).map((x) => num(pitch(scale, chordHome, x))).join(',');
      out.push(`// ---- ${name}: the theme's first notes, ${win ? 'up to a bright home chord' : 'slowly down to home'}`);
      part('Theme', `note("<${[...line, `[${num(pitch(scale, home, land))}@5 ~@3]`].join(' ')}>")${win ? p.win : p.lose}`);
      part('Chords', `note("<${[...(win ? [`[${chord}]`, ...rest.slice(1)] : rest), `[[${chord}]@5 ~@3]`].join(' ')}>")${win ? p.winPad : p.losePad}`);
      part('Bass', `note("<${[...rest, `[${num(pitch(scale, homeAt(tune, scale, [0], 36), 0))}@5 ~@3]`].join(' ')}>")${p.bass}`);
      if (win) { out.push(`const ${id}Hit = ${d.hit}.mask("<${[...rest.map(() => '0'), '1'].join(' ')}>")`); parts.push(`${id}Hit`); }
    }
    out.push(`const ${id} = stack(${parts.join(', ')})`);
    marks.push(`  [${bars}, ${id}],   // scene: ${name}${s.hint ? ` - ${s.hint.replace(/[\n()]/g, ' ')}` : ''} (tempo ${clampCpm(cpm)}, opens at ${opens})`);
  }
  return `setcpm(${clampCpm(base)}) // ${title.replace(/\s+/g, ' ').trim()}\n${out.join('\n')}\n\narrange(\n${marks.join('\n')}\n)\n`;
}

export type ThemeSet = { ok: true; code: string; tune: SetTune } | { ok: false; reason: 'no-tune' | 'no-scene' };
/** The bars of a track its tune is read from: one scene of a set, else its first 32 bars. */
export function tuneRange(code: string, scene?: string | number): { from: number; to: number; cps?: number } | null {
  const scenes = findScenes(code);
  if (scene === undefined || scene === '') return scenes.length ? { from: scenes[0].startCycle, to: scenes[0].startCycle + scenes[0].cycles, ...(scenes[0].cpm ? { cps: scenes[0].cpm / 60 } : {}) } : { from: 0, to: 32 };
  const s = typeof scene === 'number' ? scenes[scene] : scenes.find((x) => x.name.toLowerCase() === scene.trim().toLowerCase());
  return s ? { from: s.startCycle, to: s.startCycle + s.cycles, ...(s.cpm ? { cps: s.cpm / 60 } : {}) } : null;
}
export function themeSet(o: { code: string; rows: readonly NoteRow[]; from: number; to: number; cps: number; scenes?: readonly SetScene[]; title?: string }): ThemeSet {
  const tune = readTune(o.code, o.rows, o.from, o.to, o.cps);
  return tune ? { ok: true, tune, code: themeSetCode(tune, o.scenes, o.title) } : { ok: false, reason: 'no-tune' };
}
