import { expect, test } from 'vitest';
import { dailyAddDays, dailyDayOf, dailyRequestById, DAILY_REQUEST_MAX, DAILY_REQUESTS, DAILY_TITLE_MAX, isDailyDate } from './dailyRequests';

test('40 requests, each with its own id, title and words in both languages', () => {
  expect(DAILY_REQUESTS).toHaveLength(40);
  for (const k of ['id', 'en', 'ar'] as const) expect(new Set(DAILY_REQUESTS.map((r) => r[k])).size).toBe(40);
  expect(new Set(DAILY_REQUESTS.map((r) => r.title.en)).size).toBe(40);
  expect(new Set(DAILY_REQUESTS.map((r) => r.title.ar)).size).toBe(40);
  expect(dailyRequestById('market-dusk')?.title.en).toBe('Market at dusk');
  expect(dailyRequestById('nope')).toBeUndefined();
});

test('the list keeps the word rules, in both languages', () => {
  const arabicSounds = /\b(oud|ney|darbuka|riq)\b/;
  let arabicLed = 0;
  for (const r of DAILY_REQUESTS) {
    expect(r.id).toMatch(/^[a-z0-9-]{3,40}$/);
    for (const s of [r.en, r.ar]) { expect(s.length).toBeGreaterThan(8); expect(s.length).toBeLessThanOrEqual(DAILY_REQUEST_MAX); expect(s).toBe(s.trim()); expect(s).not.toMatch(/\s{2}/); }
    for (const s of [r.title.en, r.title.ar]) { expect(s.length).toBeGreaterThan(2); expect(s.length).toBeLessThanOrEqual(DAILY_TITLE_MAX); }
    expect(r.en).toMatch(/^[a-z0-9 ,'-]+$/);
    expect(r.title.en).toMatch(/^[A-Z][a-z ]+$/);
    // never the banned words; no engine name, no brand, artist, film or game (the words a name would need: capitals)
    expect(`${r.en} ${r.title.en}`).not.toMatch(/\b(song|songs|loop|loops|royalty|strudel|sample|samples|prompt|ai)\b/i);
    for (const s of [r.ar, r.title.ar]) {
      expect(s).toMatch(/^[؀-ۿ0-9 ،]+$/);
      expect(s).not.toMatch(/[٠-٩]/);
      expect(s).not.toMatch(/أغني|أغان|اغني|اغان/);
    }
    if (arabicSounds.test(r.en)) arabicLed += 1;
  }
  // a third or more lead with Arabic sounds
  expect(arabicLed).toBeGreaterThanOrEqual(14);
});

test('a daily date is a real YYYY-MM-DD day', () => {
  expect(isDailyDate('2026-11-10')).toBe(true);
  expect(isDailyDate('2026-02-30')).toBe(false);
  expect(isDailyDate('2026-11-10T00:00')).toBe(false);
  expect(isDailyDate('../etc')).toBe(false);
  expect(isDailyDate(undefined)).toBe(false);
  expect(dailyDayOf(new Date('2026-11-10T23:59:59Z'))).toBe('2026-11-10');
  expect(dailyAddDays('2026-12-31', 1)).toBe('2027-01-01');
  expect(dailyAddDays('2026-11-10', -1)).toBe('2026-11-09');
});
