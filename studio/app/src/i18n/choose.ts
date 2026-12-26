// Which language a visitor sees, in the browser (the server does the same for the pages it sends: appStatic.ts):
//  - a saved choice (the switcher; cookie `lang` for the server, localStorage for the app) always wins;
//  - without one, a browser that prefers Arabic (navigator.languages) goes from an English page to its /ar/ twin;
//  - otherwise the page's own language (an English browser on an /ar/ link stays in Arabic).
import { LANG_COOKIE, LANG_STORAGE_KEY, isLang, langRedirect, localePath, preferredLang, sitePath, splitLangPath, type Lang } from '@shawarma/shared';

/** One year, in seconds. */
const YEAR = 365 * 24 * 60 * 60;

/**
 * The visitor's saved choice. The cookie wins, because the server decides by it alone (appStatic.ts): a page that
 * followed a different localStorage value would be sent back by the server, for ever. The two are brought back in
 * line here: a stored choice whose cookie is gone (Safari keeps cookies written by scripts for 7 days) writes the
 * cookie again, and a cookie that differs from the stored choice replaces it.
 */
export function savedChoice(doc: Document = document, storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeStorage()): Lang | null {
  const m = new RegExp(`(?:^|;\\s*)${LANG_COOKIE}=(en|ar)(?:;|$)`).exec(doc.cookie);
  const fromCookie = m ? (m[1] as Lang) : null;
  let stored: string | null | undefined = null;
  try { stored = storage?.getItem(LANG_STORAGE_KEY); } catch { /* private mode */ }
  if (fromCookie) {
    if (stored !== fromCookie) { try { storage?.setItem(LANG_STORAGE_KEY, fromCookie); } catch { /* private mode */ } }
    return fromCookie;
  }
  if (isLang(stored)) { saveChoice(stored, doc, null); return stored; }
  return null;
}

/** Remember a choice (cookie for the server, localStorage for the app). */
export function saveChoice(l: Lang, doc: Document = document, storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  const secure = typeof location !== 'undefined' && location.protocol === 'https:';
  doc.cookie = `${LANG_COOKIE}=${l}; path=/; max-age=${YEAR}; samesite=lax${secure ? '; secure' : ''}`;
  try { storage?.setItem(LANG_STORAGE_KEY, l); } catch { /* private mode: the cookie is enough */ }
}

function safeStorage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}

/** Addresses that are never moved: the admin view is English only. */
const STAYS = /^\/(admin)(\/|$)/;

/** Where this page should go instead, or null (see the top of this file). */
export function redirectTarget(loc: Pick<Location, 'pathname' | 'search' | 'hash'> = location, saved: Lang | null = savedChoice(), languages: readonly string[] = navigator.languages ?? [navigator.language]): string | null {
  if (STAYS.test(splitLangPath(loc.pathname).path)) return null;
  const to = langRedirect(loc.pathname, saved, preferredLang(languages));
  // only ever to a page of this site (location.replace of '//evil.com/x' would leave it)
  return to === null || !sitePath(to) ? null : to + loc.search + loc.hash;
}

/** The same page in the other language (the switcher's link); the language's home page for an address that is not ours. */
export function otherLangHref(l: Lang, loc: Pick<Location, 'pathname' | 'search' | 'hash'> = location): string {
  const { path } = splitLangPath(loc.pathname);
  if (!sitePath(path)) return localePath(l, '/');
  return localePath(l, path) + loc.search + loc.hash;
}

/**
 * The switcher links (`<a data-lang-switch="ar">`) on prerendered pages, which have no React: a click saves the
 * choice before the link is followed. The React switcher (LangSwitch.tsx) does the same itself.
 */
export function installLangSwitch(doc: Document = document): () => void {
  const onClick = (e: MouseEvent) => {
    const a = (e.target as Element | null)?.closest?.('a[data-lang-switch]');
    const l = a?.getAttribute('data-lang-switch');
    if (isLang(l)) saveChoice(l, doc);
  };
  doc.addEventListener('click', onClick, true);
  return () => doc.removeEventListener('click', onClick, true);
}
