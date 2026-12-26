// Deep Arabic mode: the maqamat, rhythms and lead instruments a person can pick, the words the picks add to their
// request, the instruction the server gives the model, and the check of a track's notes against the maqam. One place
// for the numbers, so the picture, the request, the instruction and the check agree.
//
// What the engine really plays (measured, not read from names; see the e2e render test arabicMode.spec.ts):
// - Quarter tones: a note given as a number is a MIDI note, and a fraction plays as written (63.5 is E half-flat, 50
//   cents under E), on the synths and on the recorded oud and ney (they are repitched by the exact ratio). A note
//   NAME cannot hold a quarter tone ("eb4" is a semitone), so the quarter tones are written as numbers.
// - Rhythms: written here on the library's darbuka (doum = the deep centre stroke, tek = the rim). Maqsum and Saidi
//   were already shipped grooves; Baladi and Malfuf are the textbook patterns, written the same way.
// - Lead instruments: only the two the library has as recordings, the oud and the ney. No qanun and no mizmar (no
//   sound for them), so they are not offered.
import type { Lang } from './i18n';
import { isPitchedSound, verticalClashes, type NoteRow } from './harmony.mjs';

export type MaqamId = 'rast' | 'bayati' | 'hijaz' | 'saba' | 'nahawand' | 'kurd';
export type RhythmId = 'maqsum' | 'saidi' | 'baladi' | 'malfuf';
export type LeadId = 'oud' | 'ney';

/** What the person picked with the mode on; each picker is optional (nothing picked: the model chooses). */
export interface ArabicPicks { maqam?: MaqamId; rhythm?: RhythmId; lead?: LeadId }

/** A note of a maqam: its step above the tonic in semitones (.5 = a quarter tone) and its name in each language. */
export interface MaqamNote { step: number; en: string; ar: string; /** the short label of the scale picture ("E", "Bb") */ short: string }

export interface Maqam {
  id: MaqamId;
  en: string;
  ar: string;
  /** One line on how it feels. */
  feel: Record<Lang, string>;
  /** The tonic as a MIDI note in octave 4 (60 = C4, 62 = D4). */
  tonic: number;
  /** The seven notes going up from the tonic. */
  notes: readonly MaqamNote[];
  /** Other steps the maqam takes on the way down (Rast's B flat, Nahawand's B flat, Saba's D flat): inside too. */
  alsoDown?: readonly MaqamNote[];
}

const n = (step: number, en: string, ar: string, short = en): MaqamNote => ({ step, en, ar, short });
// note names: English letter names; the Arabic solfège names a musician says (دو ري مي فا صول لا سي), "نص بيمول" for half-flat
const C = n(0, 'C', 'دو');
const D = (s: number) => n(s, 'D', 'ري');
const Db = (s: number) => n(s, 'D flat', 'ري بيمول', 'Db');
const Ehf = (s: number) => n(s, 'E half-flat', 'مي نص بيمول', 'E');
const Eb = (s: number) => n(s, 'E flat', 'مي بيمول', 'Eb');
const E = (s: number) => n(s, 'E', 'مي');
const F = (s: number) => n(s, 'F', 'فا');
const Fs = (s: number) => n(s, 'F sharp', 'فا دييز', 'F#');
const Gb = (s: number) => n(s, 'G flat', 'صول بيمول', 'Gb');
const G = (s: number) => n(s, 'G', 'صول');
const Ab = (s: number) => n(s, 'A flat', 'لا بيمول', 'Ab');
const A = (s: number) => n(s, 'A', 'لا');
const Bhf = (s: number) => n(s, 'B half-flat', 'سي نص بيمول', 'B');
const Bb = (s: number) => n(s, 'B flat', 'سي بيمول', 'Bb');
const B = (s: number) => n(s, 'B', 'سي');
const Cup = (s: number) => n(s, 'C', 'دو');

export const MAQAMAT: readonly Maqam[] = [
  { id: 'rast', en: 'Rast', ar: 'راست', feel: { en: 'Proud and bright, the home maqam', ar: 'فخم ومشرق، أبو المقامات' },
    tonic: 60, notes: [C, D(2), Ehf(3.5), F(5), G(7), A(9), Bhf(10.5)], alsoDown: [Bb(10)] },
  { id: 'bayati', en: 'Bayati', ar: 'بياتي', feel: { en: 'Warm and close, the everyday maqam', ar: 'دافي وقريب، مقام كل يوم' },
    tonic: 62, notes: [D(0), Ehf(1.5), F(3), G(5), A(7), Bb(8), Cup(10)] },
  { id: 'hijaz', en: 'Hijaz', ar: 'حجاز', feel: { en: 'Dramatic, the sound of the desert', ar: 'درامي، صوت الصحراء' },
    tonic: 62, notes: [D(0), Eb(1), Fs(4), G(5), A(7), Bb(8), Cup(10)] },
  { id: 'saba', en: 'Saba', ar: 'صبا', feel: { en: 'Sad and tender', ar: 'حزين وحنون' },
    tonic: 62, notes: [D(0), Ehf(1.5), F(3), Gb(4), A(7), Bb(8), Cup(10)], alsoDown: [Db(11)] },
  { id: 'nahawand', en: 'Nahawand', ar: 'نهاوند', feel: { en: 'Romantic, close to minor', ar: 'رومانسي، قريب من المينور' },
    tonic: 60, notes: [C, D(2), Eb(3), F(5), G(7), Ab(8), B(11)], alsoDown: [Bb(10)] },
  { id: 'kurd', en: 'Kurd', ar: 'كرد', feel: { en: 'Gentle, full of longing', ar: 'هادي وفيه حنين' },
    tonic: 62, notes: [D(0), Eb(1), F(3), G(5), A(7), Bb(8), Cup(10)] },
];

export interface Rhythm {
  id: RhythmId;
  en: string;
  ar: string;
  /** Beats in one cycle of the pattern (its count). */
  beats: number;
  /** The pattern on the library's darbuka, one cycle. */
  pattern: string;
  /** The usual tempo (the textbook one). */
  bpm: number;
  /** The tempo for each mood of the request (usual = bpm): a sad malfuf at 120 BPM was 1.6 times too fast. */
  tempo: Record<Mood, number>;
}

/** How fast a request feels, from its words (moodOf). */
export type Mood = 'slow' | 'usual' | 'fast';

const doum = 'darbuka_doum', tek = 'darbuka_tek';
export const RHYTHMS: readonly Rhythm[] = [
  // dum tek - tek dum - tek -
  { id: 'maqsum', en: 'Maqsum', ar: 'مقسوم', beats: 4, pattern: `${doum} ${tek} ~ ${tek} ${doum} ~ ${tek} ~`, bpm: 100, tempo: { slow: 84, usual: 100, fast: 116 } },
  // dum tek - dum dum - tek -
  { id: 'saidi', en: 'Saidi', ar: 'صعيدي', beats: 4, pattern: `${doum} ${tek} ~ ${doum} ${doum} ~ ${tek} ~`, bpm: 112, tempo: { slow: 92, usual: 112, fast: 126 } },
  // dum dum - tek dum - tek -
  { id: 'baladi', en: 'Baladi', ar: 'بلدي', beats: 4, pattern: `${doum} ${doum} ~ ${tek} ${doum} ~ ${tek} ~`, bpm: 96, tempo: { slow: 80, usual: 96, fast: 112 } },
  // dum - - tek - - tek - (3 + 3 + 2 in 2 beats); a sad malfuf is played much slower (about 75 BPM)
  { id: 'malfuf', en: 'Malfuf', ar: 'ملفوف', beats: 2, pattern: `${doum} ~ ~ ${tek} ~ ~ ${tek} ~`, bpm: 120, tempo: { slow: 76, usual: 120, fast: 132 } },
];

// words that slow a track down or speed it up, in both languages (whole words; Arabic with its usual prefixes)
const SLOW_EN = /\b(?:sad|sadness|slow|slower|calm|tender|melanchol\w*|rain\w*|night|late|sleep\w*|chill|relax\w*|soft|gentle|dark|lonely|grief|heartbr\w*|longing|nostalg\w*|cry\w*|mourn\w*|quiet|peaceful|ballad)\b/i;
const FAST_EN = /\b(?:fast|faster|party|dance|dancing|wedding|happy|energetic|upbeat|hype|workout|celebrat\w*|festive|run|running|chase)\b/i;
const AR_WORD = (stems: string) => new RegExp(`(?:^|[^\\p{L}])(?:و|ف)?(?:ب|ل)?(?:ال)?(?:${stems})`, 'u');
const SLOW_AR = AR_WORD('حزين|حزن|هادي|هادئ|بطيء|بطي|ليل|مطر|ممطر|نوم|رايق|حنين|شجن|زعل|وحيد|دموع|بكا');
const FAST_AR = AR_WORD('سريع|حفل|رقص|عرس|فرح|حماس|زفة|دبكة|مطاردة');

/** The mood of a request's words: slow (sad, calm, rain, night), fast (party, wedding, dance), else usual. */
export function moodOf(words: string): Mood {
  const slow = SLOW_EN.test(words) || SLOW_AR.test(words);
  const fast = FAST_EN.test(words) || FAST_AR.test(words);
  return slow && !fast ? 'slow' : fast && !slow ? 'fast' : 'usual';
}

/** The rhythm's tempo for a mood, in BPM. */
export const tempoFor = (r: Rhythm, mood: Mood) => r.tempo[mood];

export interface Lead {
  id: LeadId;
  en: string;
  ar: string;
  /** The library's sound name. */
  sound: string;
  /** Where the recording sounds best, as MIDI notes (low, high). */
  range: readonly [number, number];
  /** The octave the maqam is written in for it (the tonic's octave). */
  octave: number;
}

export const LEADS: readonly Lead[] = [
  { id: 'oud', en: 'Oud', ar: 'عود', sound: 'oud', range: [36, 60], octave: 3 },
  { id: 'ney', en: 'Ney', ar: 'ناي', sound: 'ney', range: [69, 86], octave: 5 },
];

/**
 * The Arabic terms an English page shows beside its labels. Here, not only in the Arabic catalogue, because English
 * pages never load that catalogue; the Arabic page's own labels are the same words.
 */
export const ARABIC_TERMS = { mode: 'الوضع العربي', maqam: 'المقام', rhythm: 'الإيقاع', lead: 'الآلة الرئيسية' } as const;

export const maqamOf = (id: string | undefined) => MAQAMAT.find((m) => m.id === id);
export const rhythmOf = (id: string | undefined) => RHYTHMS.find((r) => r.id === id);
export const leadOf = (id: string | undefined) => LEADS.find((l) => l.id === id);

/** The quarter-tone notes of a maqam (the steps that are not whole semitones). */
export const quarterTones = (m: Maqam) => m.notes.filter((x) => !Number.isInteger(x.step));

/** The maqam's notes as MIDI numbers, from its tonic in `octave` (4 = C4 octave). */
export function maqamNumbers(m: Maqam, octave = 4): number[] {
  const tonic = m.tonic + (octave - 4) * 12;
  return m.notes.map((x) => tonic + x.step);
}

/** A number as the code writes it: 63.5, 62 (no trailing .0). */
const num = (x: number) => String(Number(x.toFixed(2)));

// ---- the words added to the request -------------------------------------------------------------------------

const WORDS = {
  en: {
    maqam: (m: Maqam) => `maqam ${m.en} on ${m.notes[0].en}`,
    rhythm: (r: Rhythm) => `${r.en.toLowerCase()} rhythm`,
    lead: (l: Lead) => `${l.en.toLowerCase()} in front`,
    none: 'in an Arabic maqam',
    join: (parts: string[]) => parts.join(', '),
    cap: (s: string) => s[0].toUpperCase() + s.slice(1),
  },
  ar: {
    maqam: (m: Maqam) => `مقام ${m.ar} على ${m.notes[0].ar}`,
    rhythm: (r: Rhythm) => `إيقاع ${r.ar}`,
    lead: (l: Lead) => `ال${l.ar} في المقدمة`,
    none: 'على مقام عربي',
    // «أ، ب وج»: the last part joined with «و» (glued, as Arabic writes it)
    join: (parts: string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join('، ')} و${parts.at(-1)}` : parts.join('')),
    cap: (s: string) => s,
  },
} as const;

/** The precise words the picks add, as one sentence ("Maqam Bayati on D, maqsum rhythm, oud in front."). */
export function arabicLine(picks: ArabicPicks, lang: Lang = 'en'): string {
  const w = WORDS[lang];
  const m = maqamOf(picks.maqam), r = rhythmOf(picks.rhythm), l = leadOf(picks.lead);
  const parts = [m && w.maqam(m), r && w.rhythm(r), l && w.lead(l)].filter((x): x is string => Boolean(x));
  return `${w.cap(parts.length ? w.join(parts) : w.none)}.`;
}

/** The person's words with the picks' sentence after them: what goes to the chat (and what they see sent). */
export function withArabicWords(words: string, picks: ArabicPicks, lang: Lang = 'en'): string {
  const w = words.trim().replace(/[.,،!?؟…]+$/u, '');
  return w ? `${w}. ${arabicLine(picks, lang)}` : arabicLine(picks, lang);
}

// ---- the instruction for the model (server) -----------------------------------------------------------------

/**
 * The structured hint the server adds to the request when the mode is on: the exact notes in the engine's notation
 * (MIDI numbers, .5 a quarter tone), the rhythm's pattern and the lead's sound name, and to stay inside the maqam.
 * English: the model reads it, the person never does.
 */
export function arabicHint(picks: ArabicPicks, words = ''): string {
  const m = maqamOf(picks.maqam), r = rhythmOf(picks.rhythm), l = leadOf(picks.lead);
  // not "follow them exactly": that read as "paste the textbook pattern as it is" (over-literal tracks)
  const lines = ['ARABIC MODE (the person turned it on and picked these): the maqam\'s notes are a rule; the rhythm is the basic shape a player keeps and varies.'];
  if (m) {
    const octave = l?.octave ?? 4;
    const up = maqamNumbers(m, octave).map(num).join(' ');
    const names = m.notes.map((x) => x.en).join(', ');
    const down = m.alsoDown?.length ? ` On the way down it may also use ${m.alsoDown.map((x) => `${x.en} (${num(m.tonic + (octave - 4) * 12 + x.step)})`).join(', ')}.` : '';
    const qt = quarterTones(m);
    const qtLine = qt.length
      ? ` ${qt.map((x) => x.en).join(' and ')} ${qt.length > 1 ? 'are quarter tones' : 'is a quarter tone'}: write every note as a number, as in note("${up}"), because a note name (eb, e) cannot hold a quarter tone.`
      : ' Write the notes as numbers, as in note("' + up + '").';
    // a third under quarter-tone notes beats against them (a minor pad under a Saba ney clashed in 38% of the slots)
    const tonicName = m.notes[0].en, fifth = m.notes.find((x) => x.step === 7);
    const padLine = qt.length
      ? ` Pads, drones and held chords: an open fifth (${tonicName} and ${fifth ? fifth.en : 'the fifth'}, no third), never a triad: a third under the quarter tones beats and sounds out of tune.`
      : '';
    lines.push(`- Maqam ${m.en} on ${m.notes[0].en}: ${names}. As MIDI note numbers (.5 is a quarter tone, played as written): ${up}; the same steps in any octave (add or take away 12).${down}${qtLine} Stay inside the maqam: every melody, bass and chord note must be one of these; drums are free.${padLine}`);
  } else {
    lines.push('- Use an Arabic maqam of your choice and stay inside it.');
  }
  if (r) {
    const bpm = tempoFor(r, moodOf(words));
    lines.push(`- Rhythm ${r.en} (${r.beats} beats a cycle), its basic shape: s("${r.pattern}"), about ${bpm} BPM (setcpm(${bpm}/${r.beats})) for this request's mood. Riq may join (riq_jingle, riq_tek).`);
  }
  if (l) {
    // the oud played as an oud
    const style = l.id === 'oud'
      ? ' Play it as an oud player does: .clip(1) on it, so each note stops at its length; a long note is risha tremolo (the same note repeated fast, as in note("[50*8]")), never one long ringing note; quick grace notes, no long glides, and no drone pad under it.'
      : '';
    lines.push(`- Lead instrument: the ${l.en.toLowerCase()}, note(...).s("${l.sound}")${l.id === 'oud' ? '.clip(1)' : ''}, between note numbers ${l.range[0]} and ${l.range[1]}; it carries the melody.${style}`);
  }
  lines.push('- Every pitched part (lead, bass, pads) follows one shared chord cycle: to make a part slower, give it fewer or longer notes inside that cycle, never .slow() on the whole part.');
  lines.push('- In your final message, name the maqam, the rhythm and the lead you used, in one short sentence.');
  return lines.join('\n');
}

// ---- the check: is every note inside the maqam? -------------------------------------------------------------

/** Whether a sound's notes are pitches the check reads (not a drum, a drum machine's bank_sound, or a fixed recording). */
export { isPitchedSound };

/** A note value (a MIDI number, or a name such as "eb4", "D3", "f#2") as a MIDI number; null when it is not a pitch. */
export function noteToNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (/^-?\d+(?:\.\d+)?$/.test(s)) return Number(s);
  const m = /^([a-gA-G])([#bsf]*)(-?\d+)?$/.exec(s);
  if (!m) return null;
  const chroma = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }[m[1].toLowerCase() as 'c'];
  const acc = [...m[2]].reduce((o, ch) => o + (ch === '#' || ch === 's' ? 1 : -1), 0);
  const oct = m[3] === undefined ? 3 : Number(m[3]);   // the engine's default octave for a bare name
  return (oct + 1) * 12 + chroma + acc;
}

/** How close (in semitones) a note must be to a maqam note: 5 cents, so 63.5 is in and 63 or 64 are not. */
const TOLERANCE = 0.05;
/** Numbers under this are sound numbers (n picks a recording), not pitches: C1. */
const LOWEST_PITCH = 24;

/** An event to check; with `begin` and `end` (cycles) the notes that sound together are checked too. */
export interface MaqamCheckEvent { sound: string; note?: string | number; begin?: number; end?: number }
export interface MaqamCheck {
  /** Pitched notes checked. */
  notes: number;
  /** The different pitches outside the maqam, as pitch classes (0 = C, .5 a quarter tone), from the tonic up. */
  outside: number[];
  /**
   * Of the moments where two parts sound, the share where they clash (a second or a seventh apart, quarter tones
   * included: harmony.mjs verticalClashes). Each note alone can be inside while a minor pad beats under a quarter-tone
   * ney. Absent when the events have no timing.
   */
  clash?: number;
}

/** Clash share at or above which the card says so and offers the fix. */
export const MAQAM_CLASH_SHARE = 0.15;

const mod12 = (x: number) => ((x % 12) + 12) % 12;
const PITCH_NAMES: Record<Lang, readonly string[]> = {
  en: ['C', 'C sharp', 'D', 'E flat', 'E', 'F', 'F sharp', 'G', 'A flat', 'A', 'B flat', 'B'],
  ar: ['دو', 'دو دييز', 'ري', 'مي بيمول', 'مي', 'فا', 'فا دييز', 'صول', 'لا بيمول', 'لا', 'سي بيمول', 'سي'],
};
/** A pitch class (0 = C, .5 a quarter tone) as a name: "E", "E half-flat", «مي نص بيمول»; between quarter tones, its number. */
export function pitchName(pc: number, lang: Lang = 'en'): string {
  const names = PITCH_NAMES[lang];
  const r = Math.round(pc * 2) / 2;
  if (Math.abs(r - pc) > TOLERANCE) return num(pc);
  if (Number.isInteger(r)) return names[mod12(r)];
  const above = names[mod12(Math.ceil(r))].split(' ')[0];
  return lang === 'ar' ? `${above} نص بيمول` : `${above} half-flat`;
}

/** Checks every pitched event against the maqam (any octave); drums and other unpitched sounds are skipped. */
export function checkMaqam(events: readonly MaqamCheckEvent[], maqam: MaqamId): MaqamCheck {
  const m = maqamOf(maqam);
  if (!m) throw new Error(`unknown maqam ${maqam}`);
  const steps = [...m.notes, ...(m.alsoDown ?? [])].map((x) => x.step);
  let notes = 0;
  const outside = new Set<number>();
  for (const e of events) {
    if (!isPitchedSound(e.sound)) continue;
    const v = noteToNumber(e.note);
    if (v === null || v < LOWEST_PITCH) continue;
    notes++;
    const step = mod12(v - m.tonic);
    const inside = steps.some((s) => { const d = Math.abs(step - s); return Math.min(d, 12 - d) <= TOLERANCE; });
    if (!inside) {
      outside.add(Math.round(mod12(v) * 100) / 100);
    }
  }
  const timed = events.filter((e) => typeof e.begin === 'number' && typeof e.end === 'number');
  let clash: number | undefined;
  if (timed.length) {
    const rows: NoteRow[] = timed.map((e) => [e.begin!, e.end!, noteToNumber(e.note), e.sound]);
    const from = Math.min(...rows.map((r) => r[0])), to = Math.max(...rows.map((r) => r[1]));
    clash = verticalClashes(rows, from, to).share;
  }
  return { notes, outside: [...outside].sort((a, b) => mod12(a - m.tonic) - mod12(b - m.tonic)), ...(clash === undefined ? {} : { clash }) };
}

// ---- after the reply: what it used, and what to try next ----------------------------------------------------

/** The card under an Arabic-mode reply (chat event 'arabic', kept in the chat as role 'arabic'). */
export interface ArabicCard {
  picks: ArabicPicks;
  /** What the code really uses: the lead's sound and the darbuka are in it (null: not checked). */
  used: { lead: boolean; rhythm: boolean } | null;
  /** The note check from the returned code; null when it could not be run (or no maqam was picked). */
  check: (MaqamCheck & { complete: boolean }) | null;
}

/** The next ideas after an Arabic reply, from fixed lists: another maqam, another rhythm, the other lead. */
export function nextArabicIdeas(picks: ArabicPicks): { kind: 'maqam' | 'rhythm' | 'lead'; picks: ArabicPicks; id: string }[] {
  const after = <T extends { id: string }>(list: readonly T[], id: string | undefined, fallback: string) => {
    const i = list.findIndex((x) => x.id === id);
    return i < 0 ? list.find((x) => x.id === fallback) ?? list[0] : list[(i + 1) % list.length];
  };
  const m = after(MAQAMAT, picks.maqam, 'hijaz');
  const r = after(RHYTHMS, picks.rhythm, 'maqsum');
  const l = after(LEADS, picks.lead, 'oud');
  return [
    { kind: 'maqam', id: m.id, picks: { ...picks, maqam: m.id } },
    { kind: 'rhythm', id: r.id, picks: { ...picks, rhythm: r.id } },
    { kind: 'lead', id: l.id, picks: { ...picks, lead: l.id } },
  ];
}

/** The change "Fix them" sends: the outside notes moved onto the maqam's own, or the clashing held notes opened up. */
export function fixRequest(card: ArabicCard, lang: Lang = 'en'): string {
  const m = maqamOf(card.picks.maqam);
  if (!m || !card.check) return '';
  if (!card.check.outside.length && (card.check.clash ?? 0) >= MAQAM_CLASH_SHARE) {
    const fifth = m.notes.find((x) => x.step === 7);
    return lang === 'ar'
      ? `فيه نوتات تتصادم لما تنعزف مع بعض: خل الخلفية الممدودة خماسية مفتوحة (${m.notes[0].ar} و${fifth?.ar ?? 'الخامسة'} بدون الثالثة) تحت اللحن.`
      : `Some notes clash when they play together: make the held pad an open fifth (${m.notes[0].en} and ${fifth?.en ?? 'the fifth'}, no third) under the melody.`;
  }
  const notes = m.notes.map((x) => (lang === 'ar' ? x.ar : x.en)).join(lang === 'ar' ? '، ' : ', ');
  const out = card.check.outside.map((pc) => pitchName(pc, lang)).join(lang === 'ar' ? '، ' : ', ');
  return lang === 'ar'
    ? `انقل النوتات اللي برا مقام ${m.ar} (${out}) على نوتاته: ${notes}.`
    : `Move the notes outside maqam ${m.en} (${out}) onto its notes: ${notes}.`;
}
