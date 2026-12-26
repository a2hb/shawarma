// The library pages' small rules (library/LibraryPage.tsx, library/api.ts) and the loop pack's licence words: the
// right to use a download is the Terms' own sentence, word for word, in both languages (no new licence words).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { LIBRARY_PAGES, RIGHTS_TERMS, TERMS_LOOP_LINE, TERMS_USE_LINE } from '@shawarma/shared';
import { ar } from '../i18n/ar';
import { en } from '../i18n/en';
import { bpmOf, clock, isLibraryPath, libraryIdOf, megabytes, packMonthOfPath } from './api';
import { loopLevels, strip } from './LibraryPage';

const LEGAL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../landing/legal');

test('the pack\'s right-to-use line is the Terms\' own, word for word, under "#use-by-plan" (English and Arabic)', () => {
  for (const [lang, file] of [['en', 'terms.en.tsx'], ['ar', 'terms.ar.tsx']] as const) {
    const terms = readFileSync(path.join(LEGAL, file), 'utf8');
    expect(terms.slice(terms.indexOf('id="use-by-plan"')), lang).toContain(`{RIGHTS_TERMS.free.${lang}.text}`);
    expect(TERMS_USE_LINE[lang]).toBe(RIGHTS_TERMS.free[lang]);
    expect(TERMS_USE_LINE[lang].text).not.toMatch(/royalty|بدون حقوق|خالية من الحقوق/i);
  }
});

test('the loop pack rule is in the Terms word for word, under "#use-by-plan", in English and Arabic, and the pack page shows it', () => {
  for (const [lang, file] of [['en', 'terms.en.tsx'], ['ar', 'terms.ar.tsx']] as const) {
    const terms = readFileSync(path.join(LEGAL, file), 'utf8');
    const section = terms.slice(terms.indexOf('id="use-by-plan"'), terms.indexOf('<h2>', terms.indexOf('id="use-by-plan"')));
    expect(section, lang).toContain(`<p id="loop-packs">${TERMS_LOOP_LINE[lang]}</p>`);
  }
  expect(TERMS_LOOP_LINE.en).toMatch(/may not be sold or shared again as loops or as a loop pack/);
  expect(TERMS_LOOP_LINE.ar).not.toMatch(/[٠-٩]|باقة/);
  const page = readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'LibraryPage.tsx'), 'utf8');
  expect(page).toContain('{TERMS_LOOP_LINE[l]}');
});

test('the addresses: the index, a page, a pack; nothing else', () => {
  expect(isLibraryPath('/library')).toBe(true);
  expect(libraryIdOf('/library')).toBeNull();
  expect(libraryIdOf('/library/oud-hand-drums-wedding-video')).toBe('oud-hand-drums-wedding-video');
  expect(packMonthOfPath('/loops/2026-11')).toBe('2026-11');
  expect(isLibraryPath('/loops/2026-11.zip')).toBe(false);
  expect(isLibraryPath('/library/../x')).toBe(false);
  expect(isLibraryPath('/libraryx')).toBe(false);
});

test('a card\'s numbers: tempo from the code, length, the zip\'s size; its picture follows the parts that play', () => {
  expect(bpmOf('setcpm(24)\ns("bd")')).toBe(96);
  expect(bpmOf('setcps(0.5)')).toBe(120);
  expect(bpmOf('s("bd")')).toBeNull();
  expect(clock(64)).toBe('1:04');
  expect(megabytes(41_234_567)).toBe('41.2');
  const code = 'setcpm(24)\nconst a = s("bd*4").bank("808")\nconst b = note("c3").s("sine")\narrange([4, a], [4, stack(a, b)])';
  const bars = strip(code, 8);
  expect(bars).toHaveLength(8);
  expect(bars[0]).toBeLessThan(bars[7]);
  for (const h of bars) { expect(h).toBeGreaterThan(0); expect(h).toBeLessThanOrEqual(1); }
});

test('a loop\'s picture is its own bar: higher where more layers start a note, never a flat line of dots', () => {
  // kick and hat on the first step, hats alone on the even ones, a hat and the snare on the ninth
  const bars = loopLevels('s("bd ~ sd ~, hh*8").bank("808")');
  expect(bars).toHaveLength(16);
  expect([bars[0], bars[8]]).toEqual([1, 1]);
  expect(bars[2]).toBeCloseTo(0.6);
  expect(bars[1]).toBeCloseTo(0.2);
  // a held chord starts once and holds, a rest is silent, a group shares its step
  expect(loopLevels('note("<[d3,f3,a3] [c3,e3]>")').map((h) => h.toFixed(1)).join(' ')).toBe(['1.0', ...Array.from({ length: 15 }, () => '0.6')].join(' '));
  expect(loopLevels('note("d4 ~")').filter((h) => h > 0.2)).toHaveLength(8);
  expect(loopLevels('s("[bd bd] ~ cp ~")').flatMap((h, i) => (h > 0.2 ? [i] : []))).toEqual([0, 2, 8]);
});

test('a library page promises no number of tracks (it holds 3 or 4), and asks no question twice', () => {
  for (const p of LIBRARY_PAGES) for (const [l, words] of [['en', en], ['ar', ar]] as const) {
    const w = p.words[l];
    expect([w.blurb, w.description, ...w.lede].join(' '), `${p.id} ${l}`).not.toMatch(/\b(three|four|3|4)\b|أربعة|ثلاثة/i);
    const shared = [(words as Record<string, unknown>)['chat.library.lengthA'], (words as Record<string, unknown>)['chat.library.whoA']];
    expect(shared[0], l).toBeTruthy();
    expect(shared, `${p.id} ${l}`).not.toContain(w.faq.a);
  }
});
