// The language engine shared by the app, the prerender and the server (no dependency: Intl only).
// Messages live in catalogues (studio/app/src/i18n/en.ts and ar.ts, server/src/i18n): a message is a string with
// `{name}` placeholders, or a plural set chosen by `Intl.PluralRules` on the `count` value (Arabic has six forms:
// zero, one, two, few, many, other). Numbers and dates use `Intl` with Western digits in both languages.
// Arabic pages live under /ar/... (public pages and the studio); English pages have no prefix.

export type Lang = 'en' | 'ar';
export const LANGS: readonly Lang[] = ['en', 'ar'];
export const DEFAULT_LANG: Lang = 'en';

/** Plural forms (Intl.PluralRules categories). `other` is always needed. */
export interface PluralMessage { zero?: string; one?: string; two?: string; few?: string; many?: string; other: string }
export type Message = string | PluralMessage;
export type Catalogue = Readonly<Record<string, Message>>;
export type Vars = Readonly<Record<string, string | number>>;

/** The cookie (read by the server) and localStorage key (read by the app) that keep the visitor's own choice. */
export const LANG_COOKIE = 'lang';
export const LANG_STORAGE_KEY = 'shawarma.lang';
/** The request header the app sends with every API call: the language its page is in (server errors, emails, the assistant). */
export const LANG_HEADER = 'x-ui-lang';

/** BCP 47 locale for Intl: Arabic as written in Saudi Arabia, with Western (Latin) digits and the Gregorian calendar
 *  (Safari gives ar-SA the Umm al-Qura calendar by default; the emails, invites and Admin use Gregorian dates). */
export const LOCALES: Readonly<Record<Lang, string>> = { en: 'en-US', ar: 'ar-SA-u-ca-gregory-nu-latn' };
export const DIRS: Readonly<Record<Lang, 'ltr' | 'rtl'>> = { en: 'ltr', ar: 'rtl' };
/** Open Graph locale names. */
export const OG_LOCALES: Readonly<Record<Lang, string>> = { en: 'en_US', ar: 'ar_SA' };
/** What the switcher shows for each language, always in that language. */
export const LANG_NAMES: Readonly<Record<Lang, string>> = { en: 'English', ar: 'العربية' };

export const isLang = (v: unknown): v is Lang => v === 'en' || v === 'ar';

const rules = new Map<Lang, Intl.PluralRules>();
const pluralRules = (lang: Lang) => {
  let r = rules.get(lang);
  if (!r) { r = new Intl.PluralRules(LOCALES[lang]); rules.set(lang, r); }
  return r;
};

/** The placeholder names in a message (every plural form), sorted, for the catalogue tests. */
export function placeholders(msg: Message): string[] {
  const texts = typeof msg === 'string' ? [msg] : Object.values(msg).filter((v): v is string => typeof v === 'string');
  const names = new Set<string>();
  for (const s of texts) for (const m of s.matchAll(/\{(\w+)\}/g)) names.add(m[1]);
  return [...names].sort();
}

/** The form of a plural message for `count` in `lang` (falls back to `other`). */
export function pluralForm(lang: Lang, msg: PluralMessage, count: number): string {
  const cat = pluralRules(lang).select(count) as keyof PluralMessage;
  return msg[cat] ?? msg.other;
}

/** Fill a message: `{name}` from `vars` (numbers through Intl), the plural form from `vars.count`. Unknown names stay as written. */
export function format(lang: Lang, msg: Message, vars: Vars = {}): string {
  const text = typeof msg === 'string' ? msg : pluralForm(lang, msg, Number(vars.count ?? 0));
  if (!text.includes('{')) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const v = vars[name];
    if (v === undefined) return whole;
    return typeof v === 'number' ? formatNumber(lang, v) : v;
  });
}

export const formatNumber = (lang: Lang, n: number, opts?: Intl.NumberFormatOptions) => new Intl.NumberFormat(LOCALES[lang], opts).format(n);
export const formatDate = (lang: Lang, d: Date | number, opts?: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(LOCALES[lang], opts).format(d);

/**
 * The language a browser prefers, from `Accept-Language` or `navigator.languages`: the first of ours in the
 * visitor's order (q values respected), English when neither is listed.
 */
export function preferredLang(accept: string | readonly string[] | null | undefined): Lang {
  const list = typeof accept === 'string'
    ? accept.split(',').map((part, i) => {
      const [tag, ...params] = part.trim().split(';');
      const q = params.map((p) => /^\s*q=([\d.]+)\s*$/.exec(p)?.[1]).find(Boolean);
      return { tag: tag.trim().toLowerCase(), q: q === undefined ? 1 : Number(q), i };
    }).filter((x) => x.tag && x.q > 0).sort((a, b) => b.q - a.q || a.i - b.i).map((x) => x.tag)
    : (accept ?? []).map((s) => s.toLowerCase());
  for (const tag of list) {
    const base = tag.split('-')[0];
    if (base === 'ar') return 'ar';
    if (base === 'en') return 'en';
  }
  return DEFAULT_LANG;
}

/** A path's language and the path without the language prefix (`/ar/pricing` -> ar, `/pricing`; `/ar` -> ar, `/`). */
export function splitLangPath(pathname: string): { lang: Lang; path: string } {
  if (pathname === '/ar' || pathname === '/ar/') return { lang: 'ar', path: '/' };
  if (pathname.startsWith('/ar/')) return { lang: 'ar', path: pathname.slice(3) };
  return { lang: 'en', path: pathname || '/' };
}

/** The same page in `lang`: `/pricing` -> `/ar/pricing`, `/` -> `/ar`. Leaves other origins, /api/ and /auth/ alone. */
export function localePath(lang: Lang, path: string): string {
  if (!path.startsWith('/') || path.startsWith('//') || /^\/(api|auth)(\/|$)/.test(path)) return path;
  const { path: bare } = splitLangPath(path);
  if (lang === 'en') return bare;
  return bare === '/' ? '/ar' : bare.startsWith('/?') || bare.startsWith('/#') ? `/ar${bare.slice(1)}` : `/ar${bare}`;
}

/** The value of one cookie in a Cookie header (a badly encoded value is skipped, never an error). */
export function cookieValue(header: string | null | undefined, name: string): string | null {
  for (const part of (header ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k !== name) continue;
    try { return decodeURIComponent(v.join('=')); } catch { /* not ours to fail on: the next one, or none */ }
  }
  return null;
}

/** The visitor's own saved choice (cookie), if any. */
export const savedLang = (cookieHeader: string | null | undefined): Lang | null => {
  const v = cookieValue(cookieHeader, LANG_COOKIE);
  return isLang(v) ? v : null;
};

/**
 * Where a page request should go, or null to stay: a saved choice always wins; without one, a browser that
 * prefers Arabic goes from an English page to its /ar/ twin. An English browser on an /ar/ link stays (a shared
 * Arabic link keeps working for everyone).
 */
export function langRedirect(pathname: string, saved: Lang | null, preferred: Lang): string | null {
  const { lang, path } = splitLangPath(pathname);
  // '//evil.com/x' (or '/ar//evil.com/x') is not a page of this site: its "twin" would be another origin
  if (!sitePath(path)) return null;
  const want = saved ?? (preferred === 'ar' ? 'ar' : lang);
  return want === lang ? null : localePath(want, path);
}

/** A path of this site: one leading '/', not '//' or '/\\' (a browser reads those as another origin). */
export const sitePath = (path: string): boolean => path.startsWith('/') && !/^\/[/\\]/.test(path) && !path.includes('\\');
