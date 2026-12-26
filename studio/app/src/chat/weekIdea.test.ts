import { afterEach, beforeAll, describe, expect, test } from 'vitest';
import { loadLang, setLang } from '../i18n';
import { handOffWeek, nextIdeaLine, takeWeekAsk, weekAskIn, weekChip, weekOutLine, weekRequest, weekTrackName, WEEK_ASK_KEY, type WeekNow } from './weekIdea';

const WEEK: WeekNow = { week: '2026-11-09', idea: { en: 'a beat for rain', ar: 'إيقاع للمطر' }, nextAt: '2026-11-16T00:00:00.000Z', made: null };
const store = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
};

beforeAll(() => loadLang('ar'));
afterEach(() => setLang('en'));

describe('this week\'s idea in the app', () => {
  test('the chip and the request are written in the page\'s language', () => {
    expect(weekChip(WEEK)).toEqual({ label: 'This week:', idea: 'a beat for rain' });
    expect(weekRequest(WEEK)).toBe('This week: a beat for rain');
    // the new track is named after the idea itself
    expect(weekTrackName(WEEK)).toBe('A beat for rain');
    setLang('ar');
    expect(weekChip(WEEK)).toEqual({ label: 'هالأسبوع:', idea: 'إيقاع للمطر' });
    expect(weekRequest(WEEK)).toBe('هالأسبوع: إيقاع للمطر');
    expect(weekTrackName(WEEK)).toBe('إيقاع للمطر');
  });

  test('the line in the chat says the day the next idea comes, on the person\'s own clock', () => {
    expect(nextIdeaLine(WEEK, 'UTC')).toBe('Next idea on Monday, November 16.');
    // the same moment is Sunday evening in Los Angeles
    expect(nextIdeaLine(WEEK, 'America/Los_Angeles')).toBe('Next idea on Sunday, November 15.');
    expect(nextIdeaLine({ ...WEEK, nextAt: 'nonsense' }, 'UTC')).toBeNull();
    setLang('ar');
    expect(nextIdeaLine(WEEK, 'Asia/Riyadh')).toBe('الفكرة الجاية يوم الاثنين، 16 نوفمبر.');
  });

  test('with no free changes left the chip cannot be tapped, and a line says when the new ones come, with a new idea', () => {
    expect(weekOutLine(WEEK, { total: 5, left: 0, renewsAt: '2026-11-16T00:00:00.000Z' }, 'UTC'))
      .toBe('No free changes left this week. 5 new ones come on Monday, November 16, with a new idea.');
    expect(weekOutLine(WEEK, { total: 1, left: 0, renewsAt: '2026-11-16T00:00:00.000Z' }, 'UTC'))
      .toBe('No free changes left this week. 1 new one comes on Monday, November 16, with a new idea.');
    // changes left, a paid plan, or a server that sends no date: no such line
    expect(weekOutLine(WEEK, { total: 5, left: 2, renewsAt: '2026-11-16T00:00:00.000Z' }, 'UTC')).toBeNull();
    expect(weekOutLine(WEEK, null, 'UTC')).toBeNull();
    expect(weekOutLine(WEEK, { total: 5, left: 0 }, 'UTC')).toBeNull();
    setLang('ar');
    expect(weekOutLine(WEEK, { total: 5, left: 0, renewsAt: '2026-11-16T00:00:00.000Z' }, 'Asia/Riyadh'))
      .toBe('ما باقي لك تعديلات مجانية هالأسبوع. تجيك 5 تعديلات جديدة يوم الاثنين، 16 نوفمبر، ومعها فكرة جديدة.');
  });
});

describe('the weekly mail\'s button', () => {
  test('the mail link\'s page reads the week from its own address, only a real week', () => {
    expect(weekAskIn('?link=abc&week=2026-11-09')).toBe('2026-11-09');
    expect(weekAskIn('?link=abc')).toBeNull();
    expect(weekAskIn('?link=abc&week=2026-11-10')).toBeNull();     // not a Monday
    expect(weekAskIn('?link=abc&week=<script>')).toBeNull();
  });

  test('the week is handed to the app only by the link page, once, and only for a short time', () => {
    const s = store();
    const now = new Date('2026-11-09T10:00:00Z');
    expect(takeWeekAsk(s, now)).toBeNull();
    handOffWeek(s, '2026-11-09', now);
    expect(s.getItem(WEEK_ASK_KEY)).toBe(`2026-11-09|${now.getTime()}`);
    expect(takeWeekAsk(s, new Date(now.getTime() + 30_000))).toBe('2026-11-09');
    // once: a reload does not make a second track
    expect(takeWeekAsk(s, new Date(now.getTime() + 31_000))).toBeNull();
    // stale (the tab was left for an hour), or not ours
    handOffWeek(s, '2026-11-09', now);
    expect(takeWeekAsk(s, new Date(now.getTime() + 60 * 60_000))).toBeNull();
    s.setItem(WEEK_ASK_KEY, 'junk');
    expect(takeWeekAsk(s, now)).toBeNull();
    expect(s.getItem(WEEK_ASK_KEY)).toBeNull();
    // blocked storage never throws
    expect(takeWeekAsk(null, now)).toBeNull();
    handOffWeek(null, '2026-11-09', now);
  });
});
