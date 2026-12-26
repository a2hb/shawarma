// Tunes the game table lays over a scene: a person's themes (the hero's, the villain's), and the two endings (won,
// lost). All by rule, no AI call: a theme is kept as steps of a scale, so the same tune is sung in the key and at
// the pace of whatever scene plays; its three forms (calm, fight, defeat) change who plays it, how fast and how
// high. Pure: notes in, notes out (bars from where the tune starts), played by the app's runtime/deck.ts.
import { chance, midiOf, seedOf, type Note } from './band';
import { isDrumHit } from './scenes';

export type TuneForm = 'calm' | 'fight' | 'defeat';
export const TUNE_FORMS: readonly TuneForm[] = ['calm', 'fight', 'defeat'];
export type ThemeKind = 'hero' | 'villain';
/** One note of a theme: a step of the scale (0: the home note, 7: an octave up) and its length in beats. */
export type ThemeStep = [step: number, beats: number];
export interface Theme { id: string; name: string; kind: ThemeKind; steps: ThemeStep[] }
export type Ending = 'win' | 'lose';

/** The key a scene is in: its home note (0 to 11) and the seven steps of its scale, in semitones (quarter tones too). */
export interface Key { tonic: number; scale: number[] }

const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
/** For each step of the scale, the pitches it may be (above the home note), the usual one first. */
const STEPS = { major: [[0], [2, 1], [4, 3], [5, 6], [7, 6], [9, 8], [11, 10]], minor: [[0], [2, 1, 1.5], [3, 4], [5, 6], [7, 6], [8, 9], [10, 11]] };

export function keyOf(notes: readonly Note[]): Key {
  const w = new Map<number, number>();
  const pc = new Array<number>(12).fill(0);
  let low: { m: number; w: number }[] = [];
  for (const n of notes) {
    const m = isDrumHit(n.value) ? null : midiOf(n.value);
    if (m === null) continue;
    const by = Math.min(1, n.len) + 0.1;
    const p = ((m % 12) + 12) % 12;
    w.set(p, (w.get(p) ?? 0) + by);
    pc[Math.round(p) % 12] += by;
    if (m < 52) low.push({ m: Math.round(p) % 12, w: by });
  }
  if (!w.size) return { tonic: 2, scale: [0, 2, 3, 5, 7, 8, 10] };
  const total = pc.reduce((a, b) => a + b, 0);
  const lowTotal = low.reduce((a, b) => a + b.w, 0) || 1;
  // the note a scene starts on in the bass is most often its home
  const first = [...notes].filter((n) => n.bar < 1 && !isDrumHit(n.value) && midiOf(n.value) !== null).sort((a, b) => a.bar - b.bar || midiOf(a.value)! - midiOf(b.value)!)[0];
  const home = first ? ((Math.round(midiOf(first.value)!) % 12) + 12) % 12 : -1;
  let best = { score: -Infinity, tonic: 0, mode: 'minor' as 'major' | 'minor' };
  for (let t = 0; t < 12; t++) for (const mode of ['major', 'minor'] as const) {
    const profile = mode === 'major' ? MAJOR : MINOR;
    let s = 0;
    for (let i = 0; i < 12; i++) s += (pc[(t + i) % 12] / total) * profile[i];
    s += (low.filter((x) => x.m === t).reduce((a, b) => a + b.w, 0) / lowTotal) * 1.5 + (home === t ? 1.2 : 0);
    if (s > best.score) best = { score: s, tonic: t, mode };
  }
  // each step as the scene has it (a flat second, a raised third, a second between the two)
  const has = (semi: number) => w.get((((best.tonic + semi) % 12) + 12) % 12) ?? 0;
  const scale = STEPS[best.mode].map((o) => o.reduce((a, b) => (has(b) > has(a) * 1.05 ? b : a), o[0]));
  for (let i = 1; i < 7; i++) if (scale[i] <= scale[i - 1]) scale[i] = STEPS[best.mode][i][0];
  return { tonic: best.tonic, scale };
}
/** The pitch of a scale step, with the home note at `base` or just above. */
export function pitchOf(k: Key, step: number, base: number): number {
  const oct = Math.floor(step / 7);
  const root = base + ((((k.tonic - base) % 12) + 12) % 12);
  return root + oct * 12 + k.scale[step - oct * 7];
}

// ---- themes ----
const RHYTHMS: Record<ThemeKind, number[][]> = {
  hero: [[1.5, 0.5, 1, 1, 2, 2], [1, 1, 1, 1, 1.5, 0.5, 2], [0.75, 0.25, 1, 2, 0.75, 0.25, 1, 2], [2, 1, 1, 1, 1, 2]],
  villain: [[3, 1, 3, 1], [2, 0.5, 0.5, 1, 4], [1.5, 1.5, 1, 1.5, 1.5, 1], [2, 2, 1, 1, 2]],
};
const SHAPES: Record<ThemeKind, number[][]> = {
  hero: [[0, 4, 5, 4, 7, 4], [4, 4, 5, 6, 7, 8, 7], [0, 0, 4, 7, 6, 5, 4, 4], [0, 2, 4, 7, 5, 4]],
  villain: [[0, 1, 0, -1], [0, 2, 1, 0, -3], [0, 1, 4, 3, 1, 0], [4, 3, 1, 2, 0]],
};
/** Three tunes to choose from for a name: the same name always gives the same three; `more` gives others. */
export function themeIdeas(name: string, kind: ThemeKind, more = 0): ThemeStep[][] {
  const seed = seedOf(`${kind}|${name.trim().toLowerCase()}`);
  const order = [0, 1, 2, 3].sort((a, b) => chance(seed, a, 'order') - chance(seed, b, 'order'));
  return Array.from({ length: 3 }, (_, i) => {
    const at = i + more * 3;
    const which = order[at % 4];
    const r = RHYTHMS[kind][which], shape = SHAPES[kind][which];
    // the shape stays, one or two of its middle notes move a step
    return r.map((beats, j): ThemeStep => {
      const x = chance(seed, at, j, 'move');
      const move = j === 0 || j === r.length - 1 ? 0 : x < 0.22 ? 1 : x > 0.78 ? -1 : 0;
      return [shape[j] + move, beats];
    });
  });
}

/** How long a beat is, in bars: the division of the bar that comes nearest to `sec`. */
function beatOf(cps: number, sec: number): number {
  const bar = 1 / cps;
  const by = [1, 2, 3, 4, 6, 8, 12, 16].reduce((a, b) => (Math.abs(Math.log(bar / b / sec)) < Math.abs(Math.log(bar / a / sec)) ? b : a));
  return 1 / by;
}

const say = (bar: number, len: number, s: string, note: number, gain: number, more: Record<string, unknown> = {}): Note => ({ bar, len, value: { s, note, gain, orbit: 80, room: 0.35, ...more } });

/** A theme as notes over a scene in key `k` at `cps` bars a second, and how many bars it takes. */
export function themeNotes(t: Pick<Theme, 'kind' | 'steps'>, form: TuneForm, k: Key, cps: number): { notes: Note[]; bars: number } {
  const beat = beatOf(cps, form === 'fight' ? 0.42 : form === 'calm' ? 0.75 : 1);
  const notes: Note[] = [];
  let at = 0;
  t.steps.forEach(([step, beats], i) => {
    const len = beats * beat;
    const last = i === t.steps.length - 1;
    if (form === 'calm') {
      notes.push(say(at, len * 0.98, t.kind === 'hero' ? 'gm_flute' : 'gm_cello', pitchOf(k, step, t.kind === 'hero' ? 67 : 45), t.kind === 'hero' ? 0.42 : 0.55, { attack: 0.05, release: 0.35 }));
      if (last) notes.push(say(at, len, 'gm_string_ensemble_1', pitchOf(k, step - 7, 60), 0.2, { attack: 0.4, release: 1 }));
    } else if (form === 'fight') {
      const base = t.kind === 'hero' ? 57 : 45;
      notes.push(say(at, len * 0.9, t.kind === 'hero' ? 'gm_trumpet' : 'gm_trombone', pitchOf(k, step, base), 0.5), say(at, len * 0.9, 'gm_french_horn', pitchOf(k, step - (t.kind === 'hero' ? 7 : 0), base), 0.45), say(at, len * 0.9, 'gm_string_ensemble_1', pitchOf(k, step + 7, base), 0.24));
      if (beats >= 1) notes.push({ bar: at, len: beat, value: { s: 'timpani', gain: 0.55, orbit: 81 } });
    } else {
      // defeat: lower, slower, and the last note falls
      const s = last ? -2 : step;
      notes.push(say(at, len, 'gm_cello', pitchOf(k, s, 40), 0.5, { attack: 0.15, release: 0.8 }), say(at, len, t.kind === 'hero' ? 'gm_english_horn' : 'gm_bassoon', pitchOf(k, s, t.kind === 'hero' ? 55 : 45), 0.26, { attack: 0.1, release: 0.6 }));
      if (last) notes.push(say(at + len, len * 2, 'gm_contrabass', pitchOf(k, -7, 40), 0.5, { attack: 0.2, release: 1.5 }));
    }
    at += len;
  });
  return { notes, bars: Math.max(1, Math.ceil(Math.max(...notes.map((n) => n.bar + n.len)) - 1e-6)) };
}

/** The end of a fight: about eight seconds in the scene's own key and time, then the scene comes back calm. */
export function endingNotes(which: Ending, k: Key, cps: number): { notes: Note[]; bars: number } {
  const notes: Note[] = [];
  if (which === 'win') {
    const b = beatOf(cps, 0.5);
    // won: always the bright third, whatever the scene's own
    const key: Key = { tonic: k.tonic, scale: [0, 2, 4, 5, 7, 9, 11] };
    const chord = (at: number, len: number, steps: number[]) => { for (const s of steps) { notes.push(say(at, len, 'gm_brass_section', pitchOf(key, s, 48), 0.3, { release: 0.3 }), say(at, len, 'gm_string_ensemble_1', pitchOf(key, s + 7, 48), 0.2, { release: 0.5 })); } };
    chord(0, b * 1.8, [3, 5, 7]); chord(b * 2, b * 1.8, [4, 6, 8]); chord(b * 4, b * 8, [0, 4, 7, 9]);
    [[0, 3, 1.5], [1.5, 4, 0.5], [2, 4, 1], [3, 6, 1], [4, 7, 3], [7, 8, 1], [8, 9, 4]].forEach(([at, s, len]) => notes.push(say(at * b, len * b * 0.95, 'gm_trumpet', pitchOf(key, s, 60), 0.42)));
    notes.push(say(0, b * 2, 'gm_tuba', pitchOf(key, 3, 29), 0.5), say(b * 2, b * 2, 'gm_tuba', pitchOf(key, 4, 29), 0.5), say(b * 4, b * 8, 'gm_tuba', pitchOf(key, 0, 29), 0.5));
    for (const at of [0, 2, 3, 3.5, 4, 8]) notes.push({ bar: at * b, len: b, value: { s: 'timpani', gain: 0.7, orbit: 81 } });
    notes.push({ bar: 4 * b, len: b * 4, value: { s: 'sus_cymbal', gain: 0.4, orbit: 81 } });
    [7, 9, 11, 14].forEach((s, i) => notes.push(say((8 + i * 0.5) * b, b, 'glockenspiel', pitchOf(key, s, 72), 0.2)));
    return { notes, bars: Math.ceil(12 * b - 1e-6) };
  }
  const b = beatOf(cps, 1);
  [[0, 4], [1, 3], [2, 2], [3, 1], [4, 0]].forEach(([at, s], i) => notes.push(say(at * b, b * (i === 4 ? 4 : 1), 'gm_cello', pitchOf(k, s, 40), 0.55, { attack: 0.08, release: 0.8 }), say(at * b, b * (i === 4 ? 4 : 1), 'gm_viola', pitchOf(k, s + 2, 45), 0.3, { attack: 0.1, release: 0.8 })));
  notes.push(say(0, b * 4, 'gm_contrabass', pitchOf(k, 0, 28), 0.5, { attack: 0.3 }), say(b * 4, b * 4, 'gm_contrabass', pitchOf(k, 0, 28), 0.55, { attack: 0.1, release: 2 }));
  for (const at of [0, 4]) notes.push(say(at * b, b * 4, 'tubularbells', pitchOf(k, 0, 60), 0.4, { room: 0.8 }));
  notes.push(say(b * 4, b * 4, 'gm_choir_aahs', pitchOf(k, 0, 48), 0.24, { attack: 0.6, release: 2 }), { bar: 4 * b, len: b, value: { s: 'gong', gain: 0.35, orbit: 81, room: 0.6 } });
  return { notes, bars: Math.ceil(8 * b - 1e-6) };
}

/** Every sound these tunes use, at the notes they can reach: loaded with the scenes, so none is late. */
export function tuneSounds(k: Key, themes: readonly Pick<Theme, 'kind' | 'steps'>[], cps: number): Note[] {
  return [...(['win', 'lose'] as const).flatMap((e) => endingNotes(e, k, cps).notes), ...themes.flatMap((t) => TUNE_FORMS.flatMap((f) => themeNotes(t, f, k, cps).notes))];
}

/** A theme as kept or sent: checked, or null. */
export function parseTheme(x: unknown): Theme | null {
  if (typeof x !== 'object' || x === null) return null;
  const t = x as Record<string, unknown>;
  if (typeof t.id !== 'string' || !/^[\w-]{1,24}$/.test(t.id) || typeof t.name !== 'string' || (t.kind !== 'hero' && t.kind !== 'villain')) return null;
  if (!Array.isArray(t.steps) || t.steps.length < 2 || t.steps.length > 16) return null;
  const steps: ThemeStep[] = [];
  for (const s of t.steps) {
    if (!Array.isArray(s) || s.length !== 2 || !Number.isInteger(s[0]) || Math.abs(s[0] as number) > 14 || typeof s[1] !== 'number' || !(s[1] >= 0.25 && s[1] <= 8)) return null;
    steps.push([s[0] as number, s[1]]);
  }
  return { id: t.id, name: t.name.trim().slice(0, 40), kind: t.kind, steps };
}
