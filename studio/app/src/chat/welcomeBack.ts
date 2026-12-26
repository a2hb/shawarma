// The welcome-back block: a returning person used to land on the old chat, silent. On the first open of a new day
// the chat's place shows "Welcome back", the last track as a card with its own Play, three ideas to tap, a way to a
// new track, and the free changes left. The old chat is one tap away. Here: the rule for when it shows, the
// last-seen day kept on the device, and its words. Pure, so tests can read it.
import { formatDate, t } from '../i18n';

/** A person seen less than this long ago is still at work (a reload a few minutes after midnight is not a return). */
export const AWAY_MS = 3 * 60 * 60 * 1000;

export function dayOf(d: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** When this device last saw the account open the app. */
export interface Seen { day: string; at: number }

export interface WelcomeFacts {
  now: Date;
  /** An account is signed in (the block is never for a visitor). */
  signedIn: boolean;
  /** What this device stored at the account's last open (null: never seen here). */
  seen: Seen | null;
  /** The account's tracks, newest change first. */
  tracks: readonly { updatedAt: string }[];
  /** The page was opened for something: a track's link, a shared track, a mail link, any /open address, a payment's return. */
  byLink: boolean;
}

/**
 * Whether the app opens with the welcome-back block: a signed-in person with a track, on the first open of a new day
 * by their own clock, and not when a link asked for something. An account this device has never seen counts from
 * its newest track instead: made today, it is a new account in its first session (no block); from an earlier day, a
 * returning person on a new device.
 */
export function opensWithWelcome(f: WelcomeFacts): boolean {
  if (!f.signedIn || f.byLink || !f.tracks.length) return false;
  let last = f.seen;
  if (!last) {
    const changed = new Date(f.tracks[0].updatedAt);
    if (!Number.isFinite(changed.getTime())) return false;
    last = { day: dayOf(changed), at: changed.getTime() };
  }
  return last.day < dayOf(f.now) && f.now.getTime() - last.at >= AWAY_MS;
}

/**
 * Once the track's chat is read: the block stays unless a reply is still running on the server (the person is
 * mid-reply: the wait shows) or a finished change was waiting (it is kept now, and its review bar is the next step).
 */
export function keepsWelcome(c: { replying: boolean; changeWaiting: boolean }): boolean {
  return !c.replying && !c.changeWaiting;
}

export const seenDayKey = (userId: string) => `shawarma-seen-day:${userId}`;

/**
 * Reads what this device stored at the account's last open, and stores this open in its place. Called once per page
 * load, for every open (a link too: the person has been here today). A day and a time only; it never leaves the device.
 */
export function takeSeen(userId: string, now: Date, storage: Pick<Storage, 'getItem' | 'setItem'> | null): Seen | null {
  let before: Seen | null = null;
  try {
    const m = /^(\d{4}-\d{2}-\d{2})\|(\d{1,16})$/.exec(storage?.getItem(seenDayKey(userId)) ?? '');
    if (m) before = { day: m[1], at: Number(m[2]) };
  } catch { /* blocked: as if never seen */ }
  try { storage?.setItem(seenDayKey(userId), `${dayOf(now)}|${now.getTime()}`); } catch { /* full or blocked */ }
  return before;
}

/** The ideas to tap: the product's own suggestions for the track (chatModel quickActions), the first three. */
export const welcomeIdeas = (chips: readonly string[]): string[] => chips.slice(0, 3);

/** "changed 6 days ago": whole days between the change and now, on the person's clock. Empty for a bad date. */
export function changedAgo(updatedAt: string, now = new Date()): string {
  const d = new Date(updatedAt);
  if (!Number.isFinite(d.getTime())) return '';
  const midnight = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.max(0, Math.round((midnight(now) - midnight(d)) / (24 * 60 * 60 * 1000)));
  if (days === 0) return t('chat.welcome.changedToday');
  if (days === 1) return t('chat.welcome.changedYesterday');
  return t('chat.welcome.changedDays', { count: days });
}

/**
 * Free's changes of this week as the block reads them: the numbers the chat's own counter reads (`billing.freeReplies`,
 * the server's freeChangesThisWeek: 5 a week, `renewsAt` = the next Monday 00:00 UTC as an ISO time). The release
 * before the weekly one sends no `renewsAt`.
 */
export interface FreeChanges { total: number; left: number; renewsAt?: string | null }

/**
 * The one line about free changes under the box while the block shows (in the place of the chat's counter). Null on a
 * paid plan (nothing is passed). "You have 5 free changes this week."; with none left, the day the new ones come, on
 * the person's own clock: "0 of 5 free changes left this week. 5 new ones come on Monday, November 16." (in Los Angeles the same
 * moment is a Sunday). From a server that sends no renewal date: the counter's own words. `timeZone` is for tests.
 */
export function freeChangesLine(f: FreeChanges | null | undefined, timeZone?: string): string | null {
  if (!f) return null;
  if (!f.renewsAt) return f.left > 0 ? t('account.billing.freeLeft', { left: f.left, count: f.total }) : t('account.billing.freeUsed', { count: f.total });
  if (f.left > 0) return t('chat.welcome.freeWeek', { count: f.left });
  return t('chat.welcome.freeBack', { count: f.total, day: formatDate(new Date(f.renewsAt), { weekday: 'long', month: 'long', day: 'numeric', timeZone }) });
}
