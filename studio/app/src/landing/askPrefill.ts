// "Make your own from this" on the daily track's page (daily/DailyPage.tsx) and its change ideas lead to the home
// page with the words in the address: /?ask=<words>. Signed out, the home page's box gets them, ready to make (one
// tap on Make my track; nothing is made by itself). Signed in, the app's question screen gets them (App.tsx). Words
// of the person's own (the scene names of a game night: table/night) come after a # instead (/#ask=<words>), the
// part of an address that is never sent to a server. The words leave the address once used, so a reload or a shared
// link does not fill the box again. A track made in Arabic mode adds `&arabic=<maqam>,<rhythm>,<lead>`: the question
// screen then opens with the mode on and those picks (the home page's box takes the words only: it has no Arabic
// mode).
import { arabicFromParam, type ArabicPicks } from '@shawarma/shared';

/** The longest words the box takes (landing/SongBox.tsx maxLength). */
export const ASK_PARAM_MAX = 300;

/** The words of `?ask=`, tidied (one line, at most ASK_PARAM_MAX), or null when there are none. */
export function askParam(search: string, hash = ''): string | null {
  const raw = new URLSearchParams(search).get('ask') ?? (hash.startsWith('#ask=') ? new URLSearchParams(hash.slice(1)).get('ask') : null);
  const words = (raw ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, ASK_PARAM_MAX);
  return words.length >= 3 ? words : null;
}

/** Arabic mode's picks the link brought (`&arabic=`, a track made in Arabic mode), or null. */
export const arabicAskParam = (search: string): ArabicPicks | null => arabicFromParam(new URLSearchParams(search).get('arabic'));

/** The address without `?ask=` and its picks (other parts kept). */
export function withoutAsk(pathname: string, search: string, hash = ''): string {
  const p = new URLSearchParams(search);
  p.delete('ask');
  p.delete('arabic');
  const q = p.toString();
  return `${pathname}${q ? `?${q}` : ''}${hash.startsWith('#ask=') ? '' : hash}`;
}

/** The home page: puts the words of `?ask=` in its box (signed out). Does nothing on a page with no box. */
export function prefillAsk(doc: Document, loc: Pick<Location, 'pathname' | 'search' | 'hash'>, history?: Pick<History, 'replaceState'>): boolean {
  const words = askParam(loc.search, loc.hash);
  const box = doc.querySelector<HTMLTextAreaElement>('[data-try] textarea');
  if (!words || !box) return false;
  box.value = words;
  history?.replaceState(null, '', withoutAsk(loc.pathname, loc.search, loc.hash));
  return true;
}
