// This week's idea in the app: one chip on the welcome-back block and one more on the question screen, "This week: a
// beat for rain". A tap makes a NEW track from those words through the same path as an idea on the question screen
// (it costs what any first request costs: on Free, one of the week's changes). Once made, the chip's place shows the
// person's track: "Your track for this week". The idea is the same for everyone and comes from the server (GET
// /api/week): the owner's, else the list's. Here: its words, and the hand-off from the weekly mail's button. Pure,
// so tests can read it.
import { ideaHeading, isWeekKey, type WeekIdea } from '@shawarma/shared/src/weekIdea';
import { formatDate, lang, t } from '../i18n';
import type { FreeChanges } from './welcomeBack';

/** What GET /api/week answers. */
export interface WeekNow {
  week: string;
  idea: WeekIdea;
  /** ISO time: the next Monday 00:00 UTC (the next idea, and Free's new changes). */
  nextAt: string;
  /** The track this person made from the idea (null: none yet). */
  made: { id: string; name: string } | null;
}

/** Where the chip is: the welcome-back block, the question screen, or the weekly mail's button. */
export type WeekPlace = 'welcome' | 'ask' | 'mail';

const ideaOf = (w: Pick<WeekNow, 'idea'>) => (lang() === 'ar' ? w.idea.ar : w.idea.en);

/** The chip's two parts: the mark ("This week:") and the idea. */
export const weekChip = (w: Pick<WeekNow, 'idea'>) => ({ label: t('chat.week.label'), idea: ideaOf(w) });

/** The new track's name: the idea itself, as a title ("A beat for rain"). */
export const weekTrackName = (w: Pick<WeekNow, 'idea'>) => (lang() === 'ar' ? ideaOf(w) : ideaHeading(ideaOf(w)));

/** The words a tap sends as the new track's first request: the chip's own words. */
export const weekRequest = (w: Pick<WeekNow, 'idea'>) => t('chat.week.request', { idea: ideaOf(w) });

const day = (iso: string, timeZone?: string): string | null => {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? formatDate(d, { weekday: 'long', month: 'long', day: 'numeric', timeZone }) : null;
};

/** The quiet line in the chat of this week's track: "Next idea on Monday, November 16." (the person's own clock). */
export function nextIdeaLine(w: Pick<WeekNow, 'nextAt'>, timeZone?: string): string | null {
  const d = day(w.nextAt, timeZone);
  return d ? t('chat.week.next', { day: d }) : null;
}

/**
 * Under the chip when Free has no changes left (the chip cannot be tapped then): when the new ones come. A new idea
 * comes at the same moment, and the line says so. Null with changes left, on a paid plan, or with no date.
 */
export function weekOutLine(_w: Pick<WeekNow, 'week'>, free: FreeChanges | null | undefined, timeZone?: string): string | null {
  if (!free || free.left > 0 || !free.renewsAt) return null;
  const d = day(free.renewsAt, timeZone);
  return d ? t('chat.week.out', { count: free.total, day: d }) : null;
}

// ---- the weekly mail's button -------------------------------------------------------------------------------------
// The button's address is the sign-in link's page with the week: /open?link=<secret>&week=<Monday>. That page signs
// the person in (its own button; nothing happens on load) and then hands the week to the app, which makes the
// week's track once. The hand-off is this tab's session storage, written only after a real link was opened: an
// address somebody made up (/open?song=x&week=...) can never make a track and use one of a person's free changes.

export const WEEK_ASK_KEY = 'shawarma-week-ask';
/** The hand-off holds for this long (the page reloads into the app in a second or two). */
export const WEEK_ASK_MS = 5 * 60 * 1000;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** The week in the link page's own address, or null. */
export function weekAskIn(search: string): string | null {
  const w = new URLSearchParams(search).get('week');
  return isWeekKey(w) ? w : null;
}

/** The link page, after the link signed the person in: the app is to make this week's track. */
export function handOffWeek(storage: Store | null, week: string, now = new Date()): void {
  try { storage?.setItem(WEEK_ASK_KEY, `${week}|${now.getTime()}`); } catch { /* blocked: the app opens the track only */ }
}

/** The app, once per page load: the week the mail's button asked for, or null. It is taken away as it is read. */
export function takeWeekAsk(storage: Store | null, now = new Date()): string | null {
  let raw: string | null = null;
  try { raw = storage?.getItem(WEEK_ASK_KEY) ?? null; storage?.removeItem(WEEK_ASK_KEY); } catch { return null; }
  const m = /^(\d{4}-\d{2}-\d{2})\|(\d{1,16})$/.exec(raw ?? '');
  if (!m || !isWeekKey(m[1])) return null;
  const age = now.getTime() - Number(m[2]);
  return age >= 0 && age <= WEEK_ASK_MS ? m[1] : null;
}
