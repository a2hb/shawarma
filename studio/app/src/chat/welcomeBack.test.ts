import { afterEach, beforeAll, describe, expect, test } from 'vitest';
import { loadLang, setLang } from '../i18n';
import { freeLimitCard } from '../account/billingCopy';
import { changedAgo, dayOf, freeChangesLine, keepsWelcome, opensWithWelcome, seenDayKey, takeSeen, welcomeIdeas, AWAY_MS, type WelcomeFacts } from './welcomeBack';

// local times (no Z): "day" is the person's own clock, whatever zone the test machine is in
const at = (s: string) => new Date(s);
const NOW = at('2026-11-12T09:00:00');
const seen = (s: string) => ({ day: dayOf(at(s)), at: at(s).getTime() });
const facts = (over: Partial<WelcomeFacts> = {}): WelcomeFacts => ({
  now: NOW, signedIn: true, seen: seen('2026-11-11T20:00:00'), tracks: [{ updatedAt: at('2026-11-11T20:00:00').toISOString() }], byLink: false, ...over,
});

beforeAll(() => loadLang('ar'));
afterEach(() => setLang('en'));

describe('when the welcome-back block shows', () => {
  test('on the first open of a new day, to a signed-in person with a track', () => {
    expect(opensWithWelcome(facts())).toBe(true);
  });
  test('the day is the person\'s own clock: 23:30 and 08:00 the next morning are two days, 00:30 and 23:30 are one', () => {
    expect(dayOf(at('2026-11-11T23:30:00'))).toBe('2026-11-11');
    expect(dayOf(at('2026-11-12T00:30:00'))).toBe('2026-11-12');
    expect(opensWithWelcome(facts({ now: at('2026-11-12T08:00:00'), seen: seen('2026-11-11T23:30:00') }))).toBe(true);
    expect(opensWithWelcome(facts({ now: at('2026-11-12T23:30:00'), seen: seen('2026-11-12T00:30:00') }))).toBe(false);
  });
  test('not a second time on the same day', () => {
    expect(opensWithWelcome(facts({ seen: seen('2026-11-12T07:00:00') }))).toBe(false);
    expect(opensWithWelcome(facts({ seen: seen('2026-11-12T00:05:00') }))).toBe(false);
  });
  test('not to someone still at work across midnight (a reload a few minutes into the new day)', () => {
    expect(opensWithWelcome(facts({ now: at('2026-11-12T00:10:00'), seen: seen('2026-11-11T23:50:00') }))).toBe(false);
    expect(opensWithWelcome(facts({ now: new Date(at('2026-11-11T23:50:00').getTime() + AWAY_MS), seen: seen('2026-11-11T23:50:00') }))).toBe(true);
  });
  test('not signed in, or with no track: never', () => {
    expect(opensWithWelcome(facts({ signedIn: false }))).toBe(false);
    expect(opensWithWelcome(facts({ tracks: [] }))).toBe(false);
  });
  test('a link to something (a track, a shared track, a mail link, /open) goes straight there', () => {
    expect(opensWithWelcome(facts({ byLink: true }))).toBe(false);
  });
  test('a brand-new account in its first session: this device has not seen it, and its track was made today', () => {
    expect(opensWithWelcome(facts({ seen: null, tracks: [{ updatedAt: at('2026-11-12T08:55:00').toISOString() }] }))).toBe(false);
    // made just before midnight, still the first session
    expect(opensWithWelcome(facts({ now: at('2026-11-12T00:10:00'), seen: null, tracks: [{ updatedAt: at('2026-11-11T23:55:00').toISOString() }] }))).toBe(false);
  });
  test('an account this device has not seen, with a track from an earlier day (a new phone): it shows', () => {
    expect(opensWithWelcome(facts({ seen: null, tracks: [{ updatedAt: at('2026-11-06T10:00:00').toISOString() }] }))).toBe(true);
  });
  test('a clock set back (the stored day is ahead of today): no block', () => {
    expect(opensWithWelcome(facts({ seen: seen('2026-11-13T07:00:00') }))).toBe(false);
  });
  test('a reply still running on the server, or a finished change waiting to be kept, ends it', () => {
    expect(keepsWelcome({ replying: false, changeWaiting: false })).toBe(true);
    expect(keepsWelcome({ replying: true, changeWaiting: false })).toBe(false);
    expect(keepsWelcome({ replying: false, changeWaiting: true })).toBe(false);
  });
});

describe('the last-seen day, kept on the device', () => {
  const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, m }; };
  test('each open returns what was stored and stores now; one key per account', () => {
    const s = store();
    expect(takeSeen('u1', at('2026-11-11T20:00:00'), s)).toBeNull();
    expect(takeSeen('u1', NOW, s)).toEqual(seen('2026-11-11T20:00:00'));
    expect(takeSeen('u1', NOW, s)).toEqual({ day: '2026-11-12', at: NOW.getTime() });
    expect(takeSeen('u2', NOW, s)).toBeNull();
    expect([...s.m.keys()]).toEqual([seenDayKey('u1'), seenDayKey('u2')]);
  });
  test('no storage, or a broken value: as if never seen, and nothing throws', () => {
    expect(takeSeen('u1', NOW, null)).toBeNull();
    const s = store();
    s.setItem(seenDayKey('u1'), 'what');
    expect(takeSeen('u1', NOW, s)).toBeNull();
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); } };
    expect(takeSeen('u1', NOW, broken)).toBeNull();
  });
});

describe('the words', () => {
  test('three ideas, the product\'s own, in their order', () => {
    expect(welcomeIdeas(['a', 'b', 'c', 'd'])).toEqual(['a', 'b', 'c']);
    expect(welcomeIdeas(['a'])).toEqual(['a']);
  });
  test('when the track last changed, in whole days of the person\'s clock', () => {
    expect(changedAgo(at('2026-11-12T08:00:00').toISOString(), NOW)).toBe('changed today');
    expect(changedAgo(at('2026-11-11T23:00:00').toISOString(), NOW)).toBe('changed yesterday');
    expect(changedAgo(at('2026-11-06T12:00:00').toISOString(), NOW)).toBe('changed 6 days ago');
    expect(changedAgo('nonsense', NOW)).toBe('');
  });
  test('the free-changes line: none on a paid plan; from a server with no renewal date, the counter\'s own words', () => {
    expect(freeChangesLine(null)).toBeNull();
    expect(freeChangesLine(undefined)).toBeNull();
    expect(freeChangesLine({ total: 5, left: 3 })).toBe('3 of 5 free changes left this week.');
    expect(freeChangesLine({ total: 5, left: 0 })).toBe("You've used your 5 free changes for this week.");
  });
  test('with the week\'s renewal date (billing.freeReplies): this week\'s count, and with none left the day the new ones come', () => {
    const renewsAt = '2026-11-16T00:00:00.000Z';
    expect(freeChangesLine({ total: 5, left: 5, renewsAt })).toBe('You have 5 free changes this week.');
    expect(freeChangesLine({ total: 5, left: 1, renewsAt })).toBe('You have 1 free change this week.');
    expect(freeChangesLine({ total: 5, left: 0, renewsAt }, 'Asia/Riyadh')).toBe('0 of 5 free changes left this week. 5 new ones come on Monday, November 16.');
  });
  test('the day is the person\'s own: Monday 00:00 UTC is still Sunday in Los Angeles, and the limit card says the same day', () => {
    const f = { total: 5, left: 0, renewsAt: '2026-11-16T00:00:00.000Z' };
    expect(freeChangesLine(f, 'America/Los_Angeles')).toBe('0 of 5 free changes left this week. 5 new ones come on Sunday, November 15.');
    const now = Date.parse('2026-11-12T12:00:00Z');
    expect(freeLimitCard({ plan: 'free', freeReplies: f }, now, 'America/Los_Angeles')!.next).toBe('5 new free changes come on Sunday, November 15.');
    expect(freeLimitCard({ plan: 'free', freeReplies: f }, now, 'Asia/Riyadh')!.next).toBe('5 new free changes come on Monday, November 16.');
  });
  test('Arabic has every line', () => {
    setLang('ar');
    expect(changedAgo(at('2026-11-06T12:00:00').toISOString(), NOW)).toBe('تغيّر قبل 6 أيام');
    expect(freeChangesLine({ total: 5, left: 5, renewsAt: '2026-11-16T00:00:00.000Z' })).toBe('عندك 5 تعديلات مجانية هالأسبوع.');
    expect(freeChangesLine({ total: 5, left: 0, renewsAt: '2026-11-16T00:00:00.000Z' }, 'Asia/Riyadh')).toMatch(/^باقي لك 0 من 5 تعديلات مجانية هالأسبوع\. تجيك 5 جديدة يوم /);
  });
});
