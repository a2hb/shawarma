// The app's words: `t('key')` for a plain string, `rich('key', …)` (rich.tsx) for words with links or bold in them.
// Every user-facing word lives in a catalogue: en.ts (the source of truth; its keys are the MessageKey type) and
// ar.ts (Arabic, same keys; i18n.test.ts checks they match). The engine (placeholders, plurals, Intl numbers and
// dates with Western digits) is studio/shared/src/i18n.ts, shared with the server.
//
// One language per page load: /ar/... is Arabic, every other address English (choose.ts moves a visitor whose saved
// choice or browser says otherwise). Switching language is a navigation, so nothing re-renders in place.
//
// Rules for callers:
//  - never call t() at a module's top level (in a constant): the language is set after modules load, and the
//    prerender renders both languages from one module instance. Call it while rendering, or in a function.
//  - links to our own pages go through href('/pricing'), which adds /ar in Arabic.
import { DIRS, LANG_HEADER, format, formatDate as fmtDate, formatNumber as fmtNumber, localePath, LOCALES, splitLangPath, type Catalogue, type Lang, type Message, type Vars } from '@shawarma/shared';
import { en } from './en';

export type { Lang } from '@shawarma/shared';
export type MessageKey = keyof typeof en;
/** A catalogue for another language: every English key, nothing else. */
export type Messages = Record<MessageKey, Message>;

const catalogues: Partial<Record<Lang, Catalogue>> = { en };

let current: Lang = typeof window !== 'undefined' && typeof location !== 'undefined' ? splitLangPath(location.pathname).lang : 'en';

/** The page's language. */
export const lang = (): Lang => current;
export const dir = (): 'ltr' | 'rtl' => DIRS[current];
export const locale = (): string => LOCALES[current];

/** Set the language (and, in a browser, <html lang dir>). The prerender calls it before each page. */
export function setLang(l: Lang): void {
  current = l;
  if (typeof document !== 'undefined') {
    document.documentElement.lang = l;
    document.documentElement.dir = DIRS[l];
  }
}

/** Make a catalogue available (the prerender registers both; the browser loads Arabic on demand). */
export function registerCatalogue(l: Lang, cat: Catalogue): void { catalogues[l] = cat; }

/** Load the catalogue of `l` (Arabic is its own chunk, fetched only by Arabic pages). */
export async function loadLang(l: Lang): Promise<void> {
  if (catalogues[l]) return;
  if (l === 'ar') registerCatalogue('ar', (await import('./ar')).ar);
}

/** The message for `key` in the page's language (English when missing), filled with `vars`. */
export function t(key: MessageKey, vars?: Vars): string {
  const msg = catalogues[current]?.[key] ?? en[key];
  return format(current, msg, vars);
}

/** The same, in a given language (emails rendered in the app, tests). */
export function tIn(l: Lang, key: MessageKey, vars?: Vars): string {
  return format(l, catalogues[l]?.[key] ?? en[key], vars);
}

/** Our own page in the page's language: href('/pricing') is /ar/pricing on Arabic pages. */
export const href = (path: string): string => localePath(current, path);

/** The page's own path without the language prefix (/ar/pricing -> /pricing). */
export const appPath = (pathname: string = typeof location === 'undefined' ? '/' : location.pathname): string => splitLangPath(pathname).path;

export const formatNumber = (n: number, opts?: Intl.NumberFormatOptions) => fmtNumber(current, n, opts);
export const formatDate = (d: Date | number, opts?: Intl.DateTimeFormatOptions) => fmtDate(current, d, opts);

/** Headers for our own API calls: the page's language (server words, emails, the assistant's replies). */
export const langHeaders = (): Record<string, string> => ({ [LANG_HEADER]: current });
