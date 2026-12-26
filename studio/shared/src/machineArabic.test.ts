// The machines' Arabic requests use Arabic mode (machineArabic.ts): every Arabic-led daily request and library page has
// a maqam, so its hint carries the maqam's exact notes (quarter tones as numbers); the words' own names win.
import { expect, test } from 'vitest';
import { arabicHint, maqamOf } from './arabic';
import { DAILY_REQUESTS } from './dailyRequests';
import { ARABIC_SOUNDS, LIBRARY_PAGES } from './library';
import { arabicPicksIn, dailyArabicPicks, DAILY_ARABIC, LIBRARY_ARABIC, libraryArabicPicks, machineArabicIds } from './machineArabic';

const ARABIC = /\b(?:oud|ney|darbuka|riq)\b/i;

test('the words name a maqam, a rhythm and a lead in either language', () => {
  expect(arabicPicksIn('slow oud and soft riq')).toEqual({ lead: 'oud' });
  expect(arabicPicksIn('calm oud and ney with no drums')).toEqual({ lead: 'oud' });
  expect(arabicPicksIn('a lone ney over soft wind')).toEqual({ lead: 'ney' });
  expect(arabicPicksIn('hijaz on the saidi rhythm, ney in front')).toEqual({ maqam: 'hijaz', rhythm: 'saidi', lead: 'ney' });
  expect(arabicPicksIn('مقام بياتي وإيقاع مقسوم والعود في المقدمة')).toEqual({ maqam: 'bayati', rhythm: 'maqsum', lead: 'oud' });
  expect(arabicPicksIn('a journey through the city')).toEqual({});
});

test('every daily request led by an Arabic sound has Arabic mode with a maqam; the others have none', () => {
  const arabic = DAILY_REQUESTS.filter((r) => ARABIC.test(r.en));
  expect(arabic.length * 3).toBeGreaterThanOrEqual(DAILY_REQUESTS.length);
  expect(Object.keys(DAILY_ARABIC).sort()).toEqual(machineArabicIds().daily.sort());
  for (const r of DAILY_REQUESTS) {
    const p = dailyArabicPicks(r);
    if (!ARABIC.test(r.en)) { expect(p, r.id).toBeNull(); continue; }
    expect(p?.maqam, r.id).toBeDefined();
    // a lead only when the words name one, and then that one; a rhythm only when they ask for drums
    if (/\boud\b/i.test(r.en) && !/\bney\b/i.test(r.en)) expect(p!.lead, r.id).toBe('oud');
    if (/\bney\b/i.test(r.en) && !/\boud\b/i.test(r.en)) expect(p!.lead, r.id).toBe('ney');
    if (!/\b(?:darbuka|riq|drums?|beat)\b/i.test(r.en)) expect(p!.rhythm, r.id).toBeUndefined();
  }
});

test('every library page led by an Arabic sound gives its tracks Arabic mode; "no drums" drops the rhythm', () => {
  const arabicPages = LIBRARY_PAGES.filter((p) => ARABIC_SOUNDS.includes(p.sound));
  expect(Object.keys(LIBRARY_ARABIC).sort()).toEqual(arabicPages.map((p) => p.id).sort());
  for (const p of LIBRARY_PAGES) {
    for (const t of p.words.en.tracks) {
      const picks = libraryArabicPicks(p.id, t.request);
      if (!LIBRARY_ARABIC[p.id]) { expect(picks, p.id).toBeNull(); continue; }
      expect(picks?.maqam, `${p.id}: ${t.request}`).toBe(LIBRARY_ARABIC[p.id].maqam);
      if (/\bno drums\b/i.test(t.request)) expect(picks!.rhythm).toBeUndefined();
    }
  }
  expect(libraryArabicPicks('oud-hand-drums-wedding-video', 'calm oud and ney with no drums for a wedding dinner')).toEqual({ maqam: 'rast', lead: 'oud' });
  expect(libraryArabicPicks('ney-strings-ramadan-evening', 'soft oud and strings for a family table in the evening')).toEqual({ maqam: 'saba', lead: 'oud' });
  expect(libraryArabicPicks('no-such-page', 'oud')).toBeNull();
});

test('a machine Arabic request gets the precise hint: the quarter tones as numbers', () => {
  const r = DAILY_REQUESTS.find((x) => x.id === 'market-dusk')!;
  const hint = arabicHint(dailyArabicPicks(r)!);
  expect(hint).toContain('Maqam Bayati on D');
  expect(hint).toMatch(/E half-flat is a quarter tone/);
  expect(hint).toContain('Rhythm Maqsum');
  expect(hint).toContain('s("oud")');
  // a third or more of the Arabic requests have quarter tones in their maqam (Rast, Bayati, Saba)
  const qt = Object.values(DAILY_ARABIC).filter((f) => maqamOf(f.maqam)!.notes.some((n) => !Number.isInteger(n.step)));
  expect(qt.length * 3).toBeGreaterThanOrEqual(Object.keys(DAILY_ARABIC).length);
});

test('"Make your own from this": the picks go in the address and come back; unknown ids are dropped', async () => {
  const { arabicFromParam, arabicToParam, askQuery } = await import('./machineArabic');
  expect(arabicToParam({ maqam: 'bayati', rhythm: 'maqsum', lead: 'oud' })).toBe('bayati,maqsum,oud');
  expect(arabicToParam({ maqam: 'rast', lead: 'oud' })).toBe('rast,,oud');
  expect(arabicFromParam('rast,,oud')).toEqual({ maqam: 'rast', lead: 'oud' });
  expect(arabicFromParam('bayati,maqsum,oud')).toEqual({ maqam: 'bayati', rhythm: 'maqsum', lead: 'oud' });
  expect(arabicFromParam('qanun,x,mizmar')).toBeNull();
  expect(arabicFromParam('')).toBeNull();
  expect(arabicFromParam(null)).toBeNull();
  expect(askQuery('calm oud', { maqam: 'bayati', rhythm: 'maqsum', lead: 'oud' })).toBe('?ask=calm%20oud&arabic=bayati%2Cmaqsum%2Coud');
  expect(askQuery('calm piano')).toBe('?ask=calm%20piano');
  expect(askQuery('calm piano', null)).toBe('?ask=calm%20piano');
});
