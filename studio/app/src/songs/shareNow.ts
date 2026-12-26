// Sharing in one tap ("Share after Keep"): no nickname is asked first. The server gives an account with no nickname
// a made-up default name with its first share ("Quiet Fox 27") and says it in its answer. Used by the line under a
// kept change (chat/ShareLine.tsx), the Share box (ShareDialog.tsx) and a phone's "Share a link" (App.tsx).
import { ServerError } from '../api';
import { track } from '../seo/track';
import { shareSong, type OwnShare } from './api';
import { shareForSomeone } from '../someone/someone';

export interface Shared { share: OwnShare; nickname: string | null }
/** Where the tap was: the line under a kept change, the Share box, a phone's "Share a link". */
export type ShareFrom = 'line' | 'dialog' | 'more';
/** How the link went out: the phone's share sheet, copied, or neither (the link is on the screen to copy). */
export type LinkSent = 'sheet' | 'copied' | 'none';
/** What the line's three buttons hand over: the link, the link with the title for a chat app, the player's code. */
export type LineWhat = 'link' | 'discord' | 'embed';

/** The message for Discord: the title in bold (its own marks and pings switched off), then the link alone, which plays there. */
export function discordText(name: string, url: string): string {
  const title = name.replace(/\s+/g, ' ').trim().replace(/[\\*_~`|>#[\]()<-]/g, '\\$&').replace(/@/g, '@\u200b');
  return `**${title}**\n${url}`;
}

/** Copies `text`; 'none' when the browser refused. */
export async function copyText(text: string, deps: Pick<LinkDeps, 'copy'> = browser()): Promise<LinkSent> {
  try { await deps.copy(text); return 'copied'; } catch { return 'none'; }
}

/** Shares the saved track (same link every time), or brings a shared one up to date (`update`). */
export async function shareNow(projectId: string, update = false, share: typeof shareSong = shareSong, forSomeone: typeof shareForSomeone = shareForSomeone): Promise<Shared> {
  let done: Shared;
  try {
    const r = await share(projectId, update);
    done = { share: r.share, nickname: r.nickname ?? null };
  } catch (e) {
    if (!(e instanceof ServerError) || e.code !== 'nickname_required') throw e;
    done = { share: (await share(projectId, update, true)).share, nickname: null };
  }
  // a track made from "A track for someone" in this browser: its page's one line ("Made for a friend · Graduation"),
  // before the link goes out (never throws: an older server leaves the page without it)
  if (!update) await forSomeone(projectId);
  return done;
}

export interface LinkDeps {
  /** The system's share sheet, when the browser has one. */
  sheet?: ((data: { url: string }) => Promise<void>) | undefined;
  copy(text: string): Promise<void>;
}
const browser = (): LinkDeps => ({
  sheet: typeof navigator.share === 'function' ? (d) => navigator.share(d) : undefined,
  copy: (text) => navigator.clipboard.writeText(text),
});

/**
 * Hands the link over: a phone opens its share sheet (closing it is fine: the link stays on the screen), anything else
 * copies it. A sheet the browser refuses (too long after the tap) falls back to the copy; a refused copy leaves the
 * link on the screen with its own Copy button ("none"). Never throws.
 */
export async function sendLink(url: string, phone: boolean, deps: LinkDeps = browser()): Promise<LinkSent> {
  if (phone && deps.sheet) {
    try { await deps.sheet({ url }); return 'sheet'; } catch (e) { if ((e as Error).name === 'AbortError') return 'sheet'; }
  }
  try { await deps.copy(url); return 'copied'; } catch { return 'none'; }
}

/** Counts a track shared in one tap (shares per kept change: beside 'share-ask'). Nothing about the track or the person. */
export const countShare = (from: ShareFrom, how: LinkSent) => track('share-track', { from, how });

/**
 * What the line under a kept change remembers for this visit (a page load), per track: the person shared from it or
 * said "Not now", so it does not ask again. `at`: the change it was answered on (the result stays under that one).
 */
export interface LineAnswer { answer: 'shared' | 'not-now'; at: string }
const answers = new Map<string, LineAnswer>();
export const lineAnswer = (projectId: string): LineAnswer | null => answers.get(projectId) ?? null;
export const setLineAnswer = (projectId: string, a: LineAnswer): void => { answers.set(projectId, a); };
/** Tests only. */
export const forgetLineAnswers = (): void => answers.clear();

/** The change each track's line was shown under, kept in the browser: the line shows once per track, closed or not. */
const ASKED_KEY = 'shawarma.shareAsked';
const ASKED_MAX = 300;
const askedList = (s: Pick<Storage, 'getItem'>): [string, string][] => {
  try { const v = JSON.parse(s.getItem(ASKED_KEY) ?? '[]') as unknown; return Array.isArray(v) ? v.filter((x): x is [string, string] => Array.isArray(x) && x.length === 2) : []; } catch { return []; }
};
const store = (): Storage | null => { try { return window.localStorage; } catch { return null; } };
export const askedAt = (projectId: string, s: Pick<Storage, 'getItem'> | null = store()): string | null => (s ? askedList(s).find(([p]) => p === projectId)?.[1] ?? null : null);
export const setAsked = (projectId: string, changeId: string, s: Pick<Storage, 'getItem' | 'setItem'> | null = store()): void => {
  if (!s || askedAt(projectId, s)) return;
  try { s.setItem(ASKED_KEY, JSON.stringify([...askedList(s), [projectId, changeId]].slice(-ASKED_MAX))); } catch { /* no storage: this visit only */ }
};

/** A kept change that goes on playing this long was heard again, as much as one played again. */
export const HEARD_AGAIN_MS = 20_000;

/** The link as the line shows it: no "https://". */
export const shortLink = (url: string) => url.replace(/^https?:\/\//, '');
