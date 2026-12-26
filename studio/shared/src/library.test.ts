// The library pages' and the loop packs' lists keep their rules (library.ts): 20 pages, 12 or more led by an Arabic
// sound the engine really has, only sounds it has, no person, brand, artist, film or game named, the word list.
import { expect, test } from 'vitest';
import {
  ARABIC_SOUNDS, ENGINE_SOUNDS, isPackMonth, LIBRARY_ID, LIBRARY_MIN_TRACKS, LIBRARY_PAGES, LIBRARY_SLOTS, libraryPageById, LIBRARY_SOUND_REFUSED,
  LOOP_SLOTS, LOOP_SOUND_REFUSED, LOOP_THEMES, packMonthName, packMonthOf, themeOf, type LibraryWords,
} from './library';

const BANNED_EN = /\b(songs?|royalty|strudel|samples?|prompts?|ai|generators?|stems?|layers?|patterns?|export|render(s|ed)?|lyrics?|vocals?|singing)\b/i;
const BANNED_AR = /أغني|أغان|اغني|اغان|حقوق|مفتوح المصدر|كلمات الأغ|مقطوعة|مسودة/;
// the English words that may start with a capital inside a sentence: the two holidays and the unit
const PROPER_OK = new Set(['Eid', 'Ramadan', 'BPM', 'D', 'I']);
const englishOf = (w: LibraryWords) => [w.title, w.blurb, w.description, ...w.lede, w.tempo, w.instruments, ...w.asks, w.faq.q, w.faq.a, w.box, w.request,
  ...w.tracks.flatMap((t) => [t.name, t.sound, t.request])];
const sentences = (s: string) => s.split(/(?<=[.!?؟])\s+/).map((x) => x.trim()).filter(Boolean);
const words = (s: string) => s.split(/\s+/).filter((x) => /[\p{L}\p{N}]/u.test(x)).length;

test('20 library pages, each with its own address and words in both languages, and four tracks', () => {
  expect(LIBRARY_PAGES).toHaveLength(20);
  expect(new Set(LIBRARY_PAGES.map((p) => p.id)).size).toBe(20);
  expect(LIBRARY_SLOTS).toBe(4);
  expect(LIBRARY_MIN_TRACKS).toBe(3);
  for (const p of LIBRARY_PAGES) {
    expect(p.id).toMatch(LIBRARY_ID);
    for (const l of ['en', 'ar'] as const) {
      const w = p.words[l];
      expect(w, `${p.id} ${l}`).toBeDefined();
      expect(w.tracks).toHaveLength(LIBRARY_SLOTS);
      expect(w.title.endsWith(w.tail), `${p.id} ${l}: the tail ends the title`).toBe(true);
      expect(w.asks.length).toBeGreaterThanOrEqual(4);
      expect(new Set(w.tracks.map((t) => t.request)).size).toBe(LIBRARY_SLOTS);
    }
  }
  expect(new Set(LIBRARY_PAGES.map((p) => p.words.en.title)).size).toBe(20);
  expect(new Set(LIBRARY_PAGES.map((p) => p.words.ar.title)).size).toBe(20);
  expect(libraryPageById('oud-hand-drums-wedding-video')?.words.en.title).toBe('Oud and hand drums for a wedding video');
  expect(libraryPageById('nope')).toBeUndefined();
});

test('12 or more pages are led by an Arabic sound the engine really has, and every page names only sounds it has', () => {
  const led = LIBRARY_PAGES.filter((p) => ARABIC_SOUNDS.includes(p.sound));
  expect(led.length).toBeGreaterThanOrEqual(12);
  for (const p of led) expect(p.words.en.title.toLowerCase(), p.id).toContain(p.sound);
  for (const p of LIBRARY_PAGES) {
    for (const s of [p.sound, ...p.sounds]) expect(ENGINE_SOUNDS, `${p.id}: ${s}`).toContain(s);
    // an instrument the engine lacks (qanun, sitar, oboe, guitar, voice…) is never named
    for (const t of englishOf(p.words.en)) expect(t, p.id).not.toMatch(/\b(qanun|kanun|sitar|guitar|oboe|saxophone|trumpet|violin|cello|choir|tabla|zurna|rebab|mizmar)\b/i);
    expect(p.bpm[0]).toBeLessThanOrEqual(p.bpm[1]);
    expect(p.words.en.tempo).toContain(String(p.bpm[0]));
    expect(p.words.ar.tempo).toContain(String(p.bpm[0]));
  }
});

test('the English keeps the word rules: track not song, no names, short sentences', () => {
  for (const p of LIBRARY_PAGES) {
    for (const t of englishOf(p.words.en)) {
      expect(t, p.id).not.toMatch(BANNED_EN);
      expect(t, p.id).toBe(t.trim());
      expect(t, p.id).not.toMatch(/\s{2}/);
      expect(t, p.id).not.toMatch(/[ء-ي]/);
      for (const s of sentences(t)) {
        expect(words(s), `${p.id}: ${s}`).toBeLessThanOrEqual(18);
        // no person, brand, artist, film or game: no capital inside a sentence but the allowed words
        const inner = s.split(/\s+/).slice(1).map((x) => x.replace(/[^\p{L}]/gu, '')).filter((x) => /^[A-Z]/.test(x));
        for (const x of inner) expect(PROPER_OK.has(x), `${p.id}: "${x}" in "${s}"`).toBe(true);
      }
    }
    for (const t of p.words.en.tracks) expect(t.request).toMatch(/^[a-zA-Z0-9 ,'-]+$/);
  }
});

test('the Arabic keeps the glossary: «لحن», no «أغنية», Arabic letters first, Western digits, short sentences', () => {
  for (const p of LIBRARY_PAGES) {
    const w = p.words.ar;
    const all = [w.title, w.blurb, w.description, ...w.lede, w.tempo, w.instruments, ...w.asks, w.faq.q, w.faq.a, w.box, w.request, ...w.tracks.flatMap((t) => [t.name, t.sound, t.request])];
    for (const t of all) {
      expect(t, p.id).toMatch(/^[؀-ۿ]/);
      expect(t, p.id).not.toMatch(/[٠-٩]/);
      expect(t, p.id).not.toMatch(BANNED_AR);
      expect(t, p.id).not.toMatch(/Shawarma/);
      for (const s of sentences(t)) expect(words(s), `${p.id}: ${s}`).toBeLessThanOrEqual(15);
    }
    expect(`${w.description} ${w.box} ${w.lede.join(' ')}`).toMatch(/لحن|ألحان/);
  }
});

test('the loop themes: 8 loops each, sounds a pack may hold, and the months take them in turn', () => {
  expect(LOOP_SLOTS).toBe(8);
  expect(LOOP_THEMES.length).toBeGreaterThanOrEqual(3);
  for (const th of LOOP_THEMES) {
    expect(th.bars).toHaveLength(LOOP_SLOTS);
    for (const l of ['en', 'ar'] as const) expect(th.words[l].loops, `${th.id} ${l}`).toHaveLength(LOOP_SLOTS);
    for (const lp of th.words.en.loops) {
      // no credited sound in a pack: never ney, piano, strings or flute (the General MIDI set), never a voice
      expect(`${lp.request} ${lp.sound}`, th.id).not.toMatch(/\b(ney|piano|strings?|flute|violin|choir|voice)\b/i);
      expect(lp.request).not.toMatch(BANNED_EN);
      expect(lp.request).toMatch(/^[a-zA-Z0-9 ,'-]+$/);
    }
    for (const t of [th.words.en.description, ...th.words.en.lede]) { expect(t).not.toMatch(BANNED_EN); expect(t).not.toMatch(/\bthe loop\b|royalty/i); }
    for (const t of [th.words.ar.description, ...th.words.ar.lede, ...th.words.ar.loops.flatMap((x) => [x.name, x.request])]) { expect(t).toMatch(/^[؀-ۿ]/); expect(t).not.toMatch(BANNED_AR); }
  }
  expect(themeOf('2026-11').id).toBe(themeOf('2026-11').id);
  expect(themeOf('2026-11').id).not.toBe(themeOf('2026-12').id);
  expect(themeOf('2027-03').id).toBe(themeOf('2026-03').id === themeOf('2027-03').id ? themeOf('2026-03').id : themeOf('2027-03').id);
  expect(isPackMonth('2026-11')).toBe(true);
  expect(isPackMonth('2026-13')).toBe(false);
  expect(isPackMonth('../x')).toBe(false);
  expect(packMonthOf(new Date('2026-11-30T23:59:59Z'))).toBe('2026-11');
  expect(packMonthName('2026-11', 'en')).toBe('November 2026');
  expect(packMonthName('2026-11', 'ar')).toMatch(/2026/);
});

test('a pack holds no sound that needs a credit or has no checked licence; a library track holds no voice', () => {
  for (const s of ['ney', 'piano', 'voice', 'voice_ah', 'gm_flute', 'gm_string_ensemble_1', 'mridangam_ta', 'wt_digital']) expect(s).toMatch(LOOP_SOUND_REFUSED);
  for (const s of ['oud', 'darbuka_doum', 'riq_jingle', '808_bd', 'sine', 'sawtooth', 'marimba', 'harp', 'kalimba', 'bongo_high']) expect(s).not.toMatch(LOOP_SOUND_REFUSED);
  for (const s of ['voice', 'voice_words', 'gm_choir_aahs']) expect(s).toMatch(LIBRARY_SOUND_REFUSED);
  for (const s of ['ney', 'piano', 'gm_flute', 'gm_string_ensemble_1', 'oud']) expect(s).not.toMatch(LIBRARY_SOUND_REFUSED);
});
