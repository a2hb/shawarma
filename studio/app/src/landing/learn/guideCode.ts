// The code a visitor writes in the guides' live editor (liveCode.ts), kept in this browser only: what they typed comes
// back on the next visit, and "Keep going in Shawarma" hands it to the app through this browser's storage, never in an
// address or a request, until the app saves it as a track of the account (App.tsx, /open?guide=1), where the server's
// normal limits apply. A link cannot put code into someone's account: the address holds no code, only the ask.
import { track, type TrackData } from '../../seo/track';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export const GUIDE_CODE_KEY = 'shawarma.guideCode';
export const GUIDE_CARRY_KEY = 'shawarma.guideCarry';
/** Where "Keep going in Shawarma" leads (projects/openLink.ts), signed in or after signing in. */
export const GUIDE_OPEN = '/open?guide=1';
/** How long code on its way into the app waits for the sign-in. */
export const CARRY_MS = 24 * 3600 * 1000;

const own = (): Store | null => { try { return window.localStorage; } catch { return null; } };
const read = (key: string, store: Store | null): { code: string; at: number } | null => {
  try {
    const v = JSON.parse(store?.getItem(key) ?? 'null') as { code?: unknown; at?: unknown } | null;
    return typeof v?.code === 'string' && v.code.trim() && typeof v.at === 'number' ? { code: v.code, at: v.at } : null;
  } catch { return null; }
};
const write = (key: string, code: string, store: Store | null, now: number): boolean => {
  try {
    if (!store) return false;
    if (code.trim()) store.setItem(key, JSON.stringify({ code, at: now })); else store.removeItem(key);
    return true;
  } catch { return false; }
};

/** What the visitor typed last, on any of the guides; null: nothing. */
export const savedCode = (store = own()): string | null => read(GUIDE_CODE_KEY, store)?.code ?? null;
/** Keeps what the visitor typed (an empty editor forgets it). False: this browser keeps nothing. */
export const saveCode = (code: string, store = own(), now = Date.now()): boolean => write(GUIDE_CODE_KEY, code, store, now);

/** Puts `code` on its way into the app. False: this browser keeps nothing, so it would be lost. */
export const carryCode = (code: string, store = own(), now = Date.now()): boolean => write(GUIDE_CARRY_KEY, code, store, now);
/** The code on its way, for the app to make a track of; it stays until `dropCarried`, so a failed save loses nothing. */
export function carriedCode(store = own(), now = Date.now()): string | null {
  const v = read(GUIDE_CARRY_KEY, store);
  return v && now - v.at < CARRY_MS ? v.code : null;
}
export function dropCarried(store = own()): void { try { store?.removeItem(GUIDE_CARRY_KEY); } catch { /* blocked */ } }

/**
 * The two steps that are counted: the editor opened (once a page), and the code made into a track of an account. In Umami
 * and in the server's count (demo/tryRoutes.ts STEPS). Only the step and the guide's path: never the code.
 */
export function countGuide(event: 'guide-edit' | 'guide-carry', extra: TrackData = {}, win: Window = window): void {
  track(event, extra, win);
  // public/vitals.js marked this page as automated: no count (as tryBox.ts step)
  if ((win as Window & { __shawarmaBot?: boolean | 'screen' }).__shawarmaBot) return;
  try {
    void win.fetch('/api/try/event', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ step: event }) }).then(() => {}, () => {});
  } catch { /* never in the way */ }
}
