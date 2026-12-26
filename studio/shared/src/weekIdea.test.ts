import { expect, test } from 'vitest';
import { ideaHeading, ideaWeekOf, isWeekKey, listIdeaFor, tidyIdea, WEEK_IDEA_MAX, WEEK_IDEAS } from './weekIdea';

test('the week starts on Monday 00:00 UTC and ends at the next one', () => {
  expect(ideaWeekOf(new Date('2026-11-15T23:59:59.999Z')).key).toBe('2026-11-09');   // a Sunday, the last moment
  const w = ideaWeekOf(new Date('2026-11-16T00:00:00Z'));                             // the Monday's first moment
  expect(w.key).toBe('2026-11-16');
  expect(w.start.toISOString()).toBe('2026-11-16T00:00:00.000Z');
  expect(w.end.toISOString()).toBe('2026-11-23T00:00:00.000Z');
  expect(ideaWeekOf(new Date('2026-11-18T12:00:00Z')).key).toBe('2026-11-16');
  // over a year's end
  expect(ideaWeekOf(new Date('2027-01-01T05:00:00Z')).key).toBe('2026-12-28');
});

test('a week key is a real Monday', () => {
  expect(isWeekKey('2026-11-16')).toBe(true);
  expect(isWeekKey('2026-11-17')).toBe(false);
  expect(isWeekKey('2026-13-01')).toBe(false);
  expect(isWeekKey('2026-11-16T00:00')).toBe(false);
  expect(isWeekKey(undefined)).toBe(false);
});

test('the list gives one idea a week, goes round after 12 weeks, and holds for weeks before its start', () => {
  expect(WEEK_IDEAS).toHaveLength(12);
  expect(listIdeaFor('2026-11-09')).toEqual(WEEK_IDEAS[0]);
  expect(listIdeaFor('2026-11-09').en).toBe('a beat for rain');
  expect(listIdeaFor('2026-11-16')).toEqual(WEEK_IDEAS[1]);
  expect(listIdeaFor('2027-01-25')).toEqual(WEEK_IDEAS[11]);
  expect(listIdeaFor('2027-02-01')).toEqual(WEEK_IDEAS[0]);
  expect(listIdeaFor('2026-11-02')).toEqual(WEEK_IDEAS[11]);
  // twelve weeks in a row: twelve different ideas
  const seen = new Set<string>();
  for (let i = 0; i < 12; i++) seen.add(listIdeaFor(new Date(Date.UTC(2026, 10, 9 + 7 * i)).toISOString().slice(0, 10)).en);
  expect(seen.size).toBe(12);
});

test('the list keeps the word rules, in both languages', () => {
  const arabicSounds = /\b(oud|ney|darbuka|riq)\b/;
  let arabicLed = 0;
  for (const i of WEEK_IDEAS) {
    for (const s of [i.en, i.ar]) {
      expect(s.length).toBeGreaterThan(5);
      expect(s.length).toBeLessThanOrEqual(WEEK_IDEA_MAX);
      expect(s).toBe(tidyIdea(s));
    }
    expect(i.en).toMatch(/^[a-z0-9 ,'-]+$/);
    expect(i.en).not.toMatch(/\b(song|songs|loop|royalty|strudel|sample|prompt)\b/i);
    // Arabic: Arabic letters only (no Latin word, Western digits), never the forbidden word for a track
    expect(i.ar).toMatch(/^[؀-ۿ0-9 ،]+$/);
    expect(i.ar).not.toMatch(/[٠-٩]/);
    expect(i.ar).not.toMatch(/أغني|أغان|اغني|اغان/);
    if (arabicSounds.test(i.en)) arabicLed += 1;
  }
  expect(new Set(WEEK_IDEAS.map((i) => i.en)).size).toBe(12);
  expect(new Set(WEEK_IDEAS.map((i) => i.ar)).size).toBe(12);
  // a third or more lead with Arabic sounds
  expect(arabicLed).toBeGreaterThanOrEqual(4);
});

test("the owner's words are made tidy", () => {
  expect(tidyIdea('  a beat\n for   rain. ')).toBe('a beat for rain');
  expect(tidyIdea('x'.repeat(200))).toHaveLength(WEEK_IDEA_MAX);
  expect(tidyIdea('   ')).toBe('');
  expect(ideaHeading('a beat for rain')).toBe('A beat for rain');
  expect(ideaHeading('عود لليلة هادية')).toBe('عود لليلة هادية');
});
