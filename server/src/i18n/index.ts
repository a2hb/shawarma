// The server's languages: which language a request (or a person) gets, the server's own words (en.ts, ar.ts) and the
// translation of answers at the response boundary.
//
// How a request's language is chosen (requestLang): the `x-ui-lang` header the app sends with every API call (its
// page's language), else the visitor's saved choice (the `lang` cookie the switcher sets), else English. A person's
// stored language (users.lang, migration 035) is set when they sign in (when the request says one) and whenever the
// app's header differs from it (GET /api/me); emails that are not an answer to a request (welcome, billing,
// allowance) use it.
//
// Error messages: the code keeps writing them in English. translateAnswers (a middleware around every route) looks at
// each JSON answer of an Arabic request and swaps an `error` or `message` string that is one of the catalogue's
// `error.*` messages for its Arabic text; `{placeholders}` are matched as patterns (`Too many {what} in a short time.
// Wait {wait} and try again.`), and a matched piece that is itself a `phrase.*` ("sign-in codes for this address",
// "3 minutes", in the placeholders named in PIECES) is translated too. Anything else passes through unchanged, so a
// message missing from the catalogue stays English rather than breaking; errors.test.ts keeps the catalogue complete.
//
// Codes: the same middleware gives every error answer (status 400 and up) whose `error` is one of the catalogue's
// `error.*` messages a `code`, its key without "error." ("studio.projectNotFound"), when the route gave none. The app
// shows a coded server sentence as written and puts its own plain words in place of an uncoded one (a guard's
// "forbidden origin", a validation name): studio/app/src/songs/pageError.ts. So a sentence written for people is
// coded by being in the catalogue, which errors.test.ts already requires. Renaming an `error.*` key changes its code:
// the app branches only on the codes routes set themselves (project_limit, allowance, ...), never on these.
import type { Context, MiddlewareHandler } from 'hono';
import { format, formatDate, isLang, LANG_HEADER, savedLang, splitLangPath, type Lang, type Message, type Vars } from '@shawarma/shared';
import type { Queryable } from '../db';
import { en, type Key } from './en';
import { ar } from './ar';

export type { Key } from './en';
export type ServerCatalogue = Readonly<Record<Key, Message>>;
export const CATALOGUES: Readonly<Record<Lang, ServerCatalogue>> = { en, ar };

/** One of the server's messages in `lang`, filled in (English when the language lacks it). */
export function t(lang: Lang, key: Key, vars?: Vars): string {
  return format(lang, CATALOGUES[lang][key] ?? en[key], vars);
}

/** The language the app's page is in (the `x-ui-lang` header), or null when the request does not say. */
export function headerLang(c: Context): Lang | null {
  const v = c.req.header(LANG_HEADER)?.trim().toLowerCase();
  return isLang(v) ? v : null;
}

/**
 * The language a request says it wants, or null: the header, else the saved choice (cookie `lang`), else the
 * language of `returnPath` when given (a sign-in that started on an /ar/ page returns there).
 */
export function chosenLang(c: Context, returnPath?: string | null): Lang | null {
  const said = headerLang(c) ?? savedLang(c.req.header('cookie'));
  if (said) return said;
  return returnPath && splitLangPath(returnPath.split(/[?#]/)[0]).lang === 'ar' ? 'ar' : null;
}

/** The language to answer a request in. */
export const requestLang = (c: Context): Lang => chosenLang(c) ?? 'en';

/** A stored language value (users.lang) as a language: null (not chosen) and anything unknown is English. */
export const langOf = (stored: unknown): Lang => (isLang(stored) ? stored : 'en');

/** The person's stored language, or null when they never had one. */
export async function storedLang(db: Queryable, userId: string): Promise<Lang | null> {
  const v = (await db.query<{ lang: string | null }>('select lang from users where id = $1', [userId])).rows[0]?.lang;
  return isLang(v) ? v : null;
}

/** Stores the person's language when it changed (one cheap update, nothing when it is the same). */
export async function rememberLang(db: Queryable, userId: string, lang: Lang): Promise<void> {
  await db.query('update users set lang = $2 where id = $1 and lang is distinct from $2', [userId, lang]);
}

// ---- translating English messages --------------------------------------------------------------------------------

interface Pattern { key: Key; re: RegExp; names: string[]; weight: number }

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The regular expression for one English text: its `{name}`s as named groups (a repeated name must repeat). */
function patternFor(text: string): { re: RegExp; names: string[]; weight: number } {
  const names: string[] = [];
  let src = '';
  let weight = 0;
  let last = 0;
  for (const m of text.matchAll(/\{(\w+)\}/g)) {
    const lit = text.slice(last, m.index);
    src += escapeRe(lit);
    weight += lit.length;
    const name = m[1];
    src += names.includes(name) ? `\\k<${name}>` : `(?<${name}>[\\s\\S]+?)`;
    if (!names.includes(name)) names.push(name);
    last = m.index! + m[0].length;
  }
  const tail = text.slice(last);
  src += escapeRe(tail);
  weight += tail.length;
  return { re: new RegExp(`^${src}$`), names, weight };
}

const texts = (m: Message): string[] => (typeof m === 'string' ? [m] : Object.values(m).filter((v): v is string => typeof v === 'string'));

let built: { errors: Pattern[]; phrases: Pattern[] } | null = null;
function patterns() {
  if (built) return built;
  const errors: Pattern[] = [];
  const phrases: Pattern[] = [];
  for (const key of Object.keys(en) as Key[]) {
    const into = key.startsWith('error.') ? errors : key.startsWith('phrase.') ? phrases : null;
    if (!into) continue;
    for (const text of texts(en[key])) into.push({ key, ...patternFor(text) });
  }
  // the most specific first: more fixed words win over a looser pattern
  const order = (a: Pattern, b: Pattern) => b.weight - a.weight;
  built = { errors: errors.sort(order), phrases: phrases.sort(order) };
  return built;
}

/** "January 14" as the English messages write a day (billing/allowance.ts formatDay), in `lang`; anything else as it is. */
function dayIn(lang: Lang, text: string): string {
  const at = /^[A-Z][a-z]+ \d{1,2}$/.test(text) ? Date.parse(`${text}, 2000 UTC`) : NaN;   // 2000: a leap year, so February 29 is a day
  return Number.isNaN(at) ? text : formatDate(lang, at, { month: 'long', day: 'numeric', timeZone: 'UTC' });
}

/** Placeholders filled with one of the catalogue's `phrase.*` pieces (others hold names and numbers, kept as they are). */
const PIECES = new Set(['what', 'wait', 'offer', 'Offer', 'more']);

function translateWith(lang: Lang, target: ServerCatalogue, text: string, list: Pattern[], depth: number): string | null {
  for (const p of list) {
    const m = p.re.exec(text);
    if (!m) continue;
    const vars: Record<string, string | number> = {};
    for (const name of p.names) {
      const v = m.groups![name];
      if (name === 'count' && /^\d[\d,]*$/.test(v)) vars[name] = Number(v.replace(/,/g, ''));
      else if (name === 'date') vars[name] = dayIn(lang, v);
      else vars[name] = PIECES.has(name) && depth < 3 ? translateWith(lang, target, v, patterns().phrases, depth + 1) ?? v : v;
    }
    return format(lang, target[p.key] ?? en[p.key], vars);
  }
  return null;
}

/**
 * An English message a person reads, in `lang`: the catalogue's text when it is one of its `error.*` messages,
 * else the message unchanged. `target` replaces the language's catalogue (tests).
 */
export function translateMessage(lang: Lang, text: string, target: ServerCatalogue = CATALOGUES[lang]): string {
  if (lang === 'en' || !text) return text;
  return translateWith(lang, target, text, patterns().errors, 0) ?? text;
}

/** The code of an English error message written for people: its `error.*` key without "error.", else null (technical). */
export function errorCode(text: string): string | null {
  if (!text) return null;
  const p = patterns().errors.find((x) => x.re.test(text));
  return p ? p.key.slice('error.'.length) : null;
}

/** Gives an error answer's people-written `error` its code when the route gave none; true when it did. */
export function codeAnswer(status: number, value: unknown): boolean {
  if (status < 400 || !value || typeof value !== 'object' || Array.isArray(value)) return false;
  const o = value as Record<string, unknown>;
  if (typeof o.error !== 'string' || o.code !== undefined) return false;
  const code = errorCode(o.error);
  if (!code) return false;
  o.code = code;
  return true;
}

/** Whether an English text is one of the catalogue's messages (errors.test.ts). */
export const isCatalogued = (text: string) => patterns().errors.some((p) => p.re.test(text)) || patterns().phrases.some((p) => p.re.test(text));

const KEYS = new Set(['error', 'message']);
/** Answers longer than this (in characters, so at least as many bytes) are passed through untranslated. */
export const MAX_TRANSLATED_CHARS = 512 * 1024;

/**
 * Translates the `error` and `message` strings in a JSON answer (in nested objects a few levels deep, such as /api/me's
 * `billing.error`), in place; true when one changed. Lists are never entered: they hold what people stored (version
 * messages, chat, the data export), which keeps their own words.
 */
export function translateJson(lang: Lang, value: unknown, target: ServerCatalogue = CATALOGUES[lang], depth = 0): boolean {
  if (lang === 'en' || depth > 4 || !value || typeof value !== 'object' || Array.isArray(value)) return false;
  let changed = false;
  const o = value as Record<string, unknown>;
  for (const [k, v] of Object.entries(o)) {
    if (KEYS.has(k) && typeof v === 'string') {
      const out = translateMessage(lang, v, target);
      if (out !== v) { o[k] = out; changed = true; }
    } else if (v && typeof v === 'object') changed = translateJson(lang, v, target, depth + 1) || changed;
  }
  return changed;
}

/** Error answers: their people-written messages coded; answers of requests in another language than English: their
 *  messages translated (see the top of this file). */
export function translateAnswers(): MiddlewareHandler {
  return async (c, next) => {
    await next();
    const lang = requestLang(c);
    const res = c.res;
    if (lang === 'en' && res.status < 400) return;
    if (!(res.headers.get('content-type') ?? '').startsWith('application/json')) return;
    // measured on the text: c.json sets no Content-Length. Large answers (a track with its versions, the data
    // export) are never error answers, and are not parsed a second time
    let text: string;
    try { text = await res.clone().text(); } catch { return; }
    if (text.length > MAX_TRANSLATED_CHARS) return;
    let body: unknown;
    try { body = JSON.parse(text); } catch { return; }
    // the code first: it is read from the English words
    const coded = codeAnswer(res.status, body);
    if (!translateJson(lang, body) && !coded) return;
    const headers = new Headers(res.headers);
    headers.delete('content-length');
    // a new answer, not merged with the old one's headers (Hono would copy its Content-Length)
    c.res = undefined as unknown as Response;
    c.res = new Response(JSON.stringify(body), { status: res.status, statusText: res.statusText, headers });
  };
}
