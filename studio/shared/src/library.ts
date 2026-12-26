// The library pages and the monthly loop packs.
//
// Library: a public page per use and sound ("Oud and hand drums for a wedding video"), English and Saudi Arabic,
// with up to LIBRARY_SLOTS tracks the library machine (server/src/library/) makes for the page's named moments. A page
// is public only when LIBRARY_MIN_TRACKS of its tracks passed the owner's ear AND the owner pressed "Publish page".
// Loop packs: one page a month with LOOP_SLOTS loops, from the month's theme (LOOP_THEMES, in turn). Public only when
// all LOOP_SLOTS loops passed and the owner pressed "Publish pack".
//
// Every word a page shows ships here, in the repo (libraryWords.en.ts / libraryWords.ar.ts): no AI writes a page's
// text, a title or a request at run time, so nothing a person did not read first reaches a public page. The lists'
// rules (library.test.ts): 20 pages, 12 or more led by an Arabic sound the engine really has (oud, ney, darbuka,
// riq), only sounds the engine has, no person, brand, artist, film or game named, "track", never "song".
import type { Lang } from './i18n';
import { RIGHTS_TERMS } from './rights';
import { LIBRARY_EN, LOOPS_EN } from './libraryWords.en';
import { LIBRARY_AR, LOOPS_AR } from './libraryWords.ar';

/** Tracks a library page holds: one for each moment of the use. */
export const LIBRARY_SLOTS = 4;
/** Passed tracks a page needs before it may be published (thin pages are never published). */
export const LIBRARY_MIN_TRACKS = 3;
/** Loops in a month's pack. */
export const LOOP_SLOTS = 8;

/** One track of a page: the card's name, its sound line, and the request the machine makes it from. */
export interface LibrarySlotWords { name: string; sound: string; request: string }

/** A library page's words in one language. */
export interface LibraryWords {
  /** The h1, the <title> and the lists. */
  title: string;
  /** The end of the title drawn in the accent colour (it must end `title`). */
  tail: string;
  /** One line under the title in "More from the library" and the index. */
  blurb: string;
  /** The meta description. */
  description: string;
  /** The two lines under the title. */
  lede: readonly [string, string];
  /** "About this sound": tempo and instruments (how it is built is the same on every page: the catalogue). */
  tempo: string;
  instruments: string;
  /** Things to ask for once a track plays. */
  asks: readonly string[];
  /** The page's own question (two more are the same on every page). */
  faq: { q: string; a: string };
  /** The request box's heading and the words already in it. */
  box: string;
  request: string;
  tracks: readonly LibrarySlotWords[];
}

/** The sounds a page or a loop may name: what the engine really has (studio/shared/src/soundPacks.ts and the synths). */
export const ENGINE_SOUNDS = ['oud', 'ney', 'darbuka', 'riq', 'piano', 'strings', 'flute', 'bells', 'marimba', 'synth', 'pad', 'bass', 'drums', 'claps', 'chip', 'bongo', 'conga', 'wind', 'rain', 'kick', 'hats'] as const;
export type EngineSound = typeof ENGINE_SOUNDS[number];
export const ARABIC_SOUNDS: readonly EngineSound[] = ['oud', 'ney', 'darbuka', 'riq'];

export interface LibraryPage {
  /** The address: /library/<id> (and /ar/library/<id>). */
  id: string;
  /** What the page is for, and its lead sound (the machine's and the admin's short name). */
  use: string;
  sound: EngineSound;
  /** The sounds its tracks use (each one the engine has). */
  sounds: readonly EngineSound[];
  /** The tempo range its tracks ask for (BPM). */
  bpm: readonly [number, number];
  words: Readonly<Record<Lang, LibraryWords>>;
}

const PAGE_META: readonly Omit<LibraryPage, 'words'>[] = [
  { id: 'oud-hand-drums-wedding-video', use: 'wedding video', sound: 'oud', sounds: ['oud', 'riq', 'darbuka', 'ney', 'claps'], bpm: [84, 104] },
  { id: 'darbuka-beat-gym-video', use: 'gym video', sound: 'darbuka', sounds: ['darbuka', 'bass', 'kick', 'claps'], bpm: [120, 132] },
  { id: 'ney-calm-reading-video', use: 'reading video', sound: 'ney', sounds: ['ney', 'pad', 'wind', 'strings'], bpm: [60, 72] },
  { id: 'oud-podcast-intro', use: 'podcast intro', sound: 'oud', sounds: ['oud', 'bass', 'darbuka', 'pad'], bpm: [90, 100] },
  { id: 'riq-claps-dance-clip', use: 'dance clip', sound: 'riq', sounds: ['riq', 'claps', 'darbuka', 'bass'], bpm: [110, 124] },
  { id: 'oud-bass-night-drive', use: 'night drive', sound: 'oud', sounds: ['oud', 'bass', 'kick', 'hats', 'pad'], bpm: [92, 100] },
  { id: 'darbuka-riq-eid-video', use: 'Eid video', sound: 'darbuka', sounds: ['darbuka', 'riq', 'oud', 'claps', 'bells'], bpm: [100, 116] },
  { id: 'ney-strings-ramadan-evening', use: 'Ramadan evening', sound: 'ney', sounds: ['ney', 'strings', 'oud', 'riq'], bpm: [64, 80] },
  { id: 'oud-desert-travel-video', use: 'travel video', sound: 'oud', sounds: ['oud', 'darbuka', 'bass', 'wind'], bpm: [88, 104] },
  { id: 'darbuka-strings-boss-fight', use: 'game boss fight', sound: 'darbuka', sounds: ['darbuka', 'strings', 'bass', 'drums'], bpm: [132, 148] },
  { id: 'ney-wind-meditation', use: 'meditation', sound: 'ney', sounds: ['ney', 'wind', 'pad', 'bells'], bpm: [50, 64] },
  { id: 'oud-cooking-video', use: 'cooking video', sound: 'oud', sounds: ['oud', 'riq', 'bass', 'claps'], bpm: [96, 108] },
  { id: 'riq-oud-coffee-gathering', use: 'coffee gathering', sound: 'riq', sounds: ['riq', 'oud', 'darbuka', 'ney'], bpm: [80, 96] },
  { id: 'darbuka-product-video', use: 'product video', sound: 'darbuka', sounds: ['darbuka', 'synth', 'bass', 'claps'], bpm: [112, 124] },
  { id: 'piano-rain-study', use: 'study', sound: 'piano', sounds: ['piano', 'rain', 'pad', 'drums'], bpm: [70, 84] },
  { id: 'chip-game-first-level', use: 'first game level', sound: 'chip', sounds: ['chip', 'drums', 'bass'], bpm: [128, 150] },
  { id: 'marimba-kids-video', use: 'kids video', sound: 'marimba', sounds: ['marimba', 'claps', 'bongo', 'bells'], bpm: [100, 116] },
  { id: 'synth-city-timelapse', use: 'city timelapse', sound: 'synth', sounds: ['synth', 'pad', 'kick', 'bass'], bpm: [96, 110] },
  { id: 'flute-hand-drum-tavern-scene', use: 'tabletop tavern scene', sound: 'flute', sounds: ['flute', 'conga', 'strings', 'bells'], bpm: [84, 100] },
  { id: 'bells-strings-winter-video', use: 'winter video', sound: 'bells', sounds: ['bells', 'strings', 'piano', 'pad'], bpm: [66, 80] },
];

export const LIBRARY_PAGES: readonly LibraryPage[] = PAGE_META.map((m) => ({ ...m, words: { en: LIBRARY_EN[m.id], ar: LIBRARY_AR[m.id] } }));

export const LIBRARY_ID = /^[a-z0-9-]{3,60}$/;
/** The page with this id, or undefined (an id from an older release, or a wrong address). */
export const libraryPageById = (id: string) => LIBRARY_PAGES.find((p) => p.id === id);

// ---- loop packs -------------------------------------------------------------------------------------------------

export interface LoopWords { name: string; sound: string; request: string }
export interface LoopThemeWords {
  /** "a desert night": the h1 is "Eight loops for <name>". */
  name: string;
  /** A short name for lists ("Desert night"). */
  short: string;
  description: string;
  lede: readonly [string, string];
  /** The request box's words ("Make your own loop"). */
  request: string;
  loops: readonly LoopWords[];
}
export interface LoopTheme {
  id: string;
  /** Bars (cycles) of each loop, in order: what the machine asks for and what the render plays. */
  bars: readonly number[];
  /** Tempo of the theme (BPM). */
  bpm: number;
  words: Readonly<Record<Lang, LoopThemeWords>>;
}

const THEME_META: readonly Omit<LoopTheme, 'words'>[] = [
  { id: 'desert-night', bars: [4, 4, 8, 8, 4, 4, 8, 8], bpm: 96 },
  { id: 'game-night', bars: [4, 4, 8, 8, 4, 4, 8, 8], bpm: 100 },
  { id: 'rainy-city', bars: [4, 4, 8, 8, 4, 4, 8, 8], bpm: 84 },
  { id: 'old-arcade', bars: [4, 4, 8, 8, 4, 4, 8, 8], bpm: 128 },
];
export const LOOP_THEMES: readonly LoopTheme[] = THEME_META.map((m) => ({ ...m, words: { en: LOOPS_EN[m.id], ar: LOOPS_AR[m.id] } }));

/** A pack's month as its address writes it: YYYY-MM. */
export const PACK_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export const isPackMonth = (s: string | null | undefined): s is string => Boolean(s && PACK_MONTH.test(s) && Number(s.slice(0, 4)) >= 2026);
/** The UTC month of `now` as YYYY-MM (the pack the machine fills). */
export const packMonthOf = (now: Date) => now.toISOString().slice(0, 7);
/** The month's theme: the list in turn, so a month always has the same one. */
export function themeOf(month: string): LoopTheme {
  const n = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
  return LOOP_THEMES[((n % LOOP_THEMES.length) + LOOP_THEMES.length) % LOOP_THEMES.length];
}
/** "November 2026" / «نوفمبر 2026» (Western digits). */
export const packMonthName = (month: string, lang: Lang) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString(lang === 'ar' ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/**
 * Sounds a pack may hold: no credit is due for them (VCSL CC0, uzu-drumkit Unlicense). Not ney or piano (a credit
 * line is due), not the General MIDI set (its licence is not checked), not mridangam (share-alike), not the voices
 * (the packs are instrumental).
 */
export const LOOP_SOUND_REFUSED = /^(ney|piano|voice.*|gm_.*|mridangam_.*|wt_.*)$/;
/**
 * Sounds a library track may not use: the voices and the choir (the pages say "instrumental"), and the local-only sets.
 * The credited sounds (ney, piano, the General MIDI set) are fine on a page: its foot links the sound credits.
 */
export const LIBRARY_SOUND_REFUSED = /^(voice.*|gm_choir.*|mridangam_.*|wt_.*)$/;

/**
 * The right to use a download, word for word as the Terms say it ("#use-by-plan", the Free plan's line: rights.ts). A loop pack's page and its zip show
 * only this, with a link to the full Terms: no new licence words.
 */
export const TERMS_USE_LINE: Readonly<Record<Lang, { label: string; text: string }>> = RIGHTS_TERMS.free;

/**
 * The loop pack rule (owner's decision), word for word as the Terms say it (terms.en.tsx and terms.ar.tsx,
 * "#use-by-plan", the paragraph id="loop-packs"; a test keeps them the same). A pack's page and its zip show it
 * under TERMS_USE_LINE.
 */
export const TERMS_LOOP_LINE: Readonly<Record<Lang, string>> = {
  en: 'The free monthly loops may be used in your own tracks, videos and other work, but may not be sold or shared again as loops or as a loop pack.',
  ar: 'يجوز استخدام اللوبات المجانية التي ننشرها كل شهر في ألحانك وفيديوهاتك وأعمالك الأخرى، ولا يجوز بيعها أو مشاركتها من جديد كلوبات أو كحزمة لوبات.',
};
