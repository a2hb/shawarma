// This week's idea: one short idea a week, the same for everyone, in English and Saudi Arabic: "This week: a beat
// for rain". A tap on it makes a new track from the words. The week is the free changes' week: it starts on Monday
// 00:00 UTC.
//
// Who writes it: the owner, in the admin area (stored on the server, migration 064). For a week he wrote none, the
// product takes the next one of WEEK_IDEAS below. No AI writes an idea.
//
// The list's rules (weekIdea.test.ts keeps them): each idea finishes the sentence "This week: ..." and is a request
// the chat handles well with the sounds the product has (oud, ney, darbuka, riq, piano, synths, drum machines, the
// general instruments; rain is a recorded loop, `rain` and `rain_light`). A third or more lead with Arabic sounds. "track" and "beat", never
// "song"; Arabic in the glossary's style («لحن», «إيقاع»).

export interface WeekIdea { en: string; ar: string }

/** The longest idea (the chip must stay one or two lines on a phone). */
export const WEEK_IDEA_MAX = 60;

export const WEEK_IDEAS: readonly WeekIdea[] = [
  { en: 'a beat for rain', ar: 'إيقاع للمطر' },
  { en: 'oud for a quiet night', ar: 'عود لليلة هادية' },
  { en: 'a slow piano to study with', ar: 'بيانو هادي للمذاكرة' },
  { en: 'a darbuka beat to dance to', ar: 'دربوكة ترقّص' },
  { en: 'a sunrise with soft synths', ar: 'شروق بسنث ناعم' },
  { en: 'ney over soft drums', ar: 'ناي على طبول ناعمة' },
  { en: 'a boss fight for a game', ar: 'معركة الوحش الأخير للعبة' },
  { en: 'riq and darbuka for a night with friends', ar: 'رق ودربوكة لسهرة مع الشباب' },
  { en: 'a lullaby on a music box', ar: 'تهويدة بصندوق موسيقى' },
  { en: 'a track for an old video game', ar: 'لحن للعبة فيديو قديمة' },
  { en: 'a slow beat for morning coffee', ar: 'إيقاع رايق لقهوة الصباح' },
  { en: 'a desert trip with oud and bass', ar: 'مشوار برّ بعود وباص' },
];

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
/** The Monday the list starts from (its first idea is that week's). */
const LIST_START = Date.UTC(2026, 10, 9);

/** The week that holds `now`: [Monday 00:00 UTC, the next Monday 00:00 UTC). `key` is the Monday's date, `YYYY-MM-DD`. */
export function ideaWeekOf(now: Date): { start: Date; end: Date; key: string } {
  const day = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const start = new Date(day - ((now.getUTCDay() + 6) % 7) * DAY_MS);
  return { start, end: new Date(start.getTime() + WEEK_MS), key: start.toISOString().slice(0, 10) };
}

/** Whether `key` is a week's key: a real date that is a Monday. */
export function isWeekKey(key: unknown): key is string {
  if (typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return false;
  const d = new Date(`${key}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === key && d.getUTCDay() === 1;
}

/** The list's idea for the week `key` (a Monday's date): the list goes round, one idea a week. */
export function listIdeaFor(key: string): WeekIdea {
  const weeks = Math.round((new Date(`${key}T00:00:00Z`).getTime() - LIST_START) / WEEK_MS);
  const n = WEEK_IDEAS.length;
  return WEEK_IDEAS[((weeks % n) + n) % n];
}

/** An idea as the owner typed it, made tidy: one line, single spaces, no full stop at its end, at most WEEK_IDEA_MAX. */
export const tidyIdea = (raw: string): string => raw.replace(/\s+/g, ' ').trim().replace(/[.。]+$/, '').trim().slice(0, WEEK_IDEA_MAX).trim();

/** The idea with its first letter large, as a heading says it: "A beat for rain". */
export const ideaHeading = (idea: string): string => idea.charAt(0).toLocaleUpperCase('en') + idea.slice(1);
