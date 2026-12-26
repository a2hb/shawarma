// The home page's rules (landing/homeScrollLogic.ts): the three requests behind "Surprise me" and the ready tracks.
import { afterEach, describe, expect, test } from 'vitest';
import { clock, readyTracks, requestChips } from './homeScrollLogic';
import { timeText } from './readyTracks';
import { MADE_SONGS } from './made/pages';
import { TEASERS, teaserKey } from './teasers';
import { CLIP_FILES, clipSrc } from './learn/audio';
import { registerCatalogue, setLang } from '../i18n';
import { ar } from '../i18n/ar';

// The first view and the short page: what is on the page is real.
describe('the one-tap requests', () => {
  afterEach(() => setLang('en'));
  test('three chips; in English the study\'s order, in Arabic the Arabic sound first', () => {
    expect(requestChips('en').map((c) => c.text)).toEqual(['Lofi to study', 'Boss fight', 'Khaleeji groove']);
    registerCatalogue('ar', ar);
    setLang('ar');
    expect(requestChips('ar').map((c) => c.id)).toEqual(['khaleeji', 'lofi', 'boss']);
    expect(requestChips('ar')[0].text).toBe('إيقاع خليجي');
  });
  test('a chip is a request the server takes (3 to 300 letters) and fits a phone\'s row', () => {
    registerCatalogue('ar', ar);
    for (const l of ['en', 'ar'] as const) {
      setLang(l);
      for (const c of requestChips(l)) {
        expect(c.text.length, c.text).toBeGreaterThanOrEqual(3);
        expect(c.text.length, c.text).toBeLessThanOrEqual(16);
      }
    }
  });
});

describe('the ready tracks', () => {
  afterEach(() => setLang('en'));
  test('twelve, each a recording the site ships, named as its source names it; no two the same', () => {
    const all = readyTracks();
    expect(all).toHaveLength(12);
    expect(new Set(all.map((r) => r.clip)).size).toBe(12);
    for (const r of all) {
      expect(clipSrc(r.clip), r.clip).toBeTruthy();
      expect(CLIP_FILES[r.clip].seconds, r.clip).toBeGreaterThanOrEqual(14);
      const src = TEASERS.find((t) => teaserKey(t.id) === r.clip) ?? MADE_SONGS.find((m) => m.id === r.clip);
      expect(src, r.clip).toBeDefined();
      expect(r.name, r.clip).toBe(src!.name);
    }
  });
  test('each has a sentence to start from, short enough for the box, in both languages', () => {
    registerCatalogue('ar', ar);
    for (const l of ['en', 'ar'] as const) {
      setLang(l);
      for (const r of readyTracks()) {
        expect(r.ask.length, `${l} ${r.id}`).toBeGreaterThan(10);
        expect(r.ask.length, `${l} ${r.id}`).toBeLessThanOrEqual(60);
        expect(r.name.length, `${l} ${r.id}`).toBeGreaterThan(2);
      }
    }
  });
  test('a row\'s time: minutes and seconds', () => {
    expect(clock(0)).toBe('0:00');
    expect(clock(14)).toBe('0:14');
    expect(clock(20.4)).toBe('0:20');
    expect(clock(61)).toBe('1:01');
    expect(timeText(7.2, '0:20')).toBe('0:07 / 0:20');
    expect(timeText(4, undefined)).toBe('0:04');
  });
});
