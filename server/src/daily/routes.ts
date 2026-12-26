// The daily track's routes. The machine is daily/machine.ts, the public reading daily/store.ts.
//
// Public (no sign-in):
//   GET  /api/daily                     today's track (or, with nothing passed today, the one before) and "Yesterday and
//                                       before"; 404 when no track was ever passed
//   GET  /api/daily/<YYYY-MM-DD>        that day's track; 404 for a day with none, a future day, a track taken down
//   POST /api/daily/<id>/play           a play, counted once per visitor a day (as a shared track's)
//   POST /api/daily/<id>/make-own       a tap on "Make your own from this" or a change idea, once per visitor a day:
//                                       the stop rule's number (daily/machine.ts stopRule)
//   POST /api/daily/<id>/precheck       the pre-flight check browsers without site isolation need (that code only)
//   POST /api/daily/<id>/report         a report to the operator (alert); counted on the track
//   GET  /daily, /daily/<date>          the page (and /ar/daily...): the app shell with the track's title, description,
//                                       social tags, canonical, hreflang and structured data in its head, and its words in
//                                       the body before the app runs. INDEXABLE (unlike a person's shared track): this is
//                                       where machine-made public tracks are found. A missing day is a 404, not indexed
//   GET  /daily.md, /daily/<date>.md    the markdown twin (and /ar/...)
//   GET  /daily/sitemap.xml             every public day in both languages (robots.txt names it next to sitemap.xml)
// Owner only (the admin check of /api/admin/*):
//   POST /api/admin/daily/<id>/take-down { reason }  a passed track leaves the site (the undo)
//   POST /api/admin/daily/<id>/precheck { code }     the Play button's pre-flight check (that track's code only)
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { askQuery, DIRS, isDailyDate, LANGS, localePath, OG_LOCALES, splitLangPath, dailyDayOf, type Lang } from '@shawarma/shared';
import type { AlertSender } from '../alerts';
import type { AppEnv } from '../auth/context';
import { clientIp, hitRate, type Limiter } from '../auth/limits';
import { CheckHangError } from '../check/client';
import type { Db } from '../db';
import { feedLinks } from '../feeds/feed';
import { hostAllowed } from '../http/guard';
import { pageSecurityHeaders, type PolicyOptions } from '../http/securityHeaders';
import { t } from '../i18n';
import { rateLimitedAlert } from '../monitoring';
import { fromMonitor } from '../operator/sources';
import { dailySpend, runDailyTrack, stopRule, STOP_AFTER, STOP_SHARE, type DailyConfig, type DailyRunResult, type Listen, type MachineRunOptions, type MakeTrack } from './machine';
import {
  dailyCalendar, DailyError, DAILY_ID, decidedDaily, earlierDaily, publicDaily, publicDailyById, publicDays, REASON_MAX,
  takeDownDaily, type EarlierDaily, type PublicDaily,
} from './store';

const DAY_RULE = { limit: 1, windowSec: 24 * 3600 };
const REPORT_IP_RULE = { limit: 10, windowSec: 3600 };

/** Public API paths (no sign-in); the routes limit by IP. */
export function isPublicDailyApi(method: string, p: string): boolean {
  if (method === 'GET' || method === 'HEAD') return p === '/api/daily' || /^\/api\/daily\/\d{4}-\d{2}-\d{2}$/.test(p);
  return method === 'POST' && /^\/api\/daily\/[a-z0-9]{12}\/(play|make-own|precheck|report)$/.test(p);
}

export interface DailyRouteDeps {
  db: Db;
  config: DailyConfig;
  limiter: Limiter;
  publicUrl: string;
  packsUrl?: string | undefined;
  precheck: (code: string, who: { user?: string }) => Promise<object>;
  alert: AlertSender;
  now: () => Date;
  make: MakeTrack;
  listen?: Listen | null;
  /** Production: the built app, whose index.html the page is made from. */
  appDist?: string | undefined;
  security?: PolicyOptions | undefined;
  publicHost?: string | undefined;
  /** The public routes' own per-IP report limit (default on; off in local and test runs). */
  limitsOn?: boolean | undefined;
}

export interface DailyTrackMachine { config: DailyConfig; run(o?: MachineRunOptions): Promise<DailyRunResult> }

/** Words in quotes as each language writes them: “…” / «…». */
const quoted = (s: string, lang: Lang) => (lang === 'ar' ? `«${s}»` : `“${s}”`);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
/** JSON for a <script type="application/ld+json">: no "</script", no line separators that end a script. */
const ldJson = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
/** "10 November 2026" / «10 نوفمبر 2026» (Western digits), in UTC: the page's day. */
export const longDate = (day: string, lang: Lang) => new Date(`${day}T00:00:00Z`).toLocaleDateString(lang === 'ar' ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** The page's address in a language: /daily (today) or /daily/<date>. */
const pagePath = (lang: Lang, date: string | null) => localePath(lang, date ? `/daily/${date}` : '/daily');

/**
 * The app shell with the daily track's head and body. `date`: the address's date (null: /daily). `track` null: a 404
 * (not indexed). The page is indexable: the shell's own noindex is taken out.
 */
export function dailyPageHtml(shell: string, track: PublicDaily | null, earlier: EarlierDaily[], publicUrl: string, lang: Lang, date: string | null, anyDaily = false): string {
  const base = publicUrl.replace(/\/+$/, '');
  // one canonical address per track: its dated page (/daily is today's, so it points at the day it shows)
  const url = (l: Lang) => `${base}${pagePath(l, track ? track.day : date)}`;
  const title = track ? t(lang, 'daily.title', { name: track.title[lang] }) : t(lang, 'daily.notFoundTitle');
  const description = track ? t(lang, 'daily.description', { request: track.request[lang] }) : t(lang, 'daily.missingAbout');
  const ld = track ? {
    '@context': 'https://schema.org', '@type': 'MusicRecording', name: track.title[lang], url: url(lang), datePublished: track.day, inLanguage: lang,
    description: `${t(lang, 'daily.machine')}. ${t(lang, 'daily.request')}: ${track.request[lang]}`,
    isPartOf: { '@type': 'WebSite', name: 'Shawarma', url: `${base}/` },
  } : null;
  const tags = [
    `<meta name="description" content="${esc(description)}">`,
    `<meta property="og:type" content="music.song">`,
    `<meta property="og:site_name" content="Shawarma">`,
    `<meta property="og:locale" content="${OG_LOCALES[lang]}">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    track ? `<meta property="og:url" content="${esc(url(lang))}">` : '',
    `<meta property="og:image" content="${esc(`${base}/og.png`)}">`,
    `<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    track ? '' : `<meta name="robots" content="noindex">`,
    track ? `<link rel="canonical" href="${esc(url(lang))}">` : '',
    ...(track ? LANGS.map((l) => `<link rel="alternate" hreflang="${l}" href="${esc(url(l))}">`) : []),
    track ? `<link rel="alternate" hreflang="x-default" href="${esc(url('en'))}">` : '',
    ...(track ? feedLinks(base, lang) : []),
    track ? `<link rel="alternate" type="text/markdown" href="${esc(`${url(lang)}.md`)}">` : '',
    ld ? `<script type="application/ld+json">${ldJson(ld)}</script>` : '',
  ].filter(Boolean).join('\n    ');
  let page = shell.replace(/\s*<meta name="robots" content="noindex"\s*\/?>/, '');
  page = page.replace(/<html\b[^>]*>/, `<html lang="${lang}" dir="${DIRS[lang]}">`);
  const withTitle = /<title>[\s\S]*?<\/title>/.test(page) ? page.replace(/<title>[\s\S]*?<\/title>/, () => `<title>${esc(title)}</title>`) : page;
  return withTitle.replace('</head>', () => `    ${tags}\n  </head>`).replace('<div id="root"></div>', () => `<div id="root">${dailyPageBody(track, earlier, base, lang, anyDaily)}</div>`);
}

/**
 * The page's words before the app runs (crawlers and link previews do not run it): the day, the title, the honest
 * label, the request, the main button and "Yesterday and before", the same words studio/app/src/daily/DailyPage.tsx
 * then draws in their place. Every word is escaped.
 */
/** `anyDaily` (a 404 only): a daily track is public, so the 404 points to today's; else to home (never to itself). */
export function dailyPageBody(track: PublicDaily | null, earlier: EarlierDaily[], base: string, lang: Lang, anyDaily = false): string {
  const home = (q?: string) => `${base}${localePath(lang, '/')}${q ? askQuery(q, track?.arabic) : ''}`;
  if (!track) {
    const link = anyDaily ? `<a href="${esc(`${base}${localePath(lang, '/daily')}`)}">${esc(t(lang, 'daily.today'))}</a>` : `<a href="${esc(home())}">${esc(t(lang, 'library.home'))}</a>`;
    return `<div class="song-page daily-page"><main class="song-main"><div class="song-missing"><h1>${esc(t(lang, 'daily.missingHeading'))}</h1>`
      + `<p class="song-about">${esc(t(lang, anyDaily ? 'daily.missingAbout' : 'daily.missingSoon'))}</p><p>${link}</p></div></main></div>`;
  }
  const list = earlier.map((e) => `<li><a href="${esc(`${base}${localePath(lang, `/daily/${e.day}`)}`)}">${esc(e.title[lang])}</a> <span>${esc(quoted(e.request[lang], lang))}</span> <time datetime="${e.day}">${esc(longDate(e.day, lang))}</time></li>`).join('');
  return `<div class="song-page daily-page"><main class="song-main">`
    + `<p class="daily-kicker">${esc(t(lang, 'daily.kicker', { date: longDate(track.day, lang) }))}</p>`
    + `<div class="song-head big"><div class="song-title"><h1>${esc(track.title[lang])}</h1><p>${esc(t(lang, 'daily.machine'))}</p></div></div>`
    + `<p class="daily-label">${esc(t(lang, 'daily.request'))}</p><p class="daily-request">${esc(track.request[lang])}</p>`
    + `<p><a class="btn btn-primary" href="${esc(home(track.request[lang]))}">${esc(t(lang, 'daily.makeOwn'))}</a></p>`
    + (list ? `<h2>${esc(t(lang, 'daily.earlier'))}</h2><ul class="daily-earlier">${list}</ul>` : '')
    + `</main></div>`;
}

/** The markdown twin of a daily page. */
export function dailyMarkdown(track: PublicDaily, earlier: EarlierDaily[], base: string, lang: Lang): string {
  const md = (s: string) => s.replace(/[\\`*_[\]<>#|]/g, (c) => `\\${c}`).replace(/[\r\n\u2028\u2029]+/g, ' ');
  return [
    `# ${md(track.title[lang])}`,
    '',
    `${md(t(lang, 'daily.kicker', { date: longDate(track.day, lang) }))}. ${md(t(lang, 'daily.machine'))}.`,
    '',
    `${md(t(lang, 'daily.request'))}: ${quoted(md(track.request[lang]), lang)}`,
    '',
    `${md(t(lang, 'daily.makeOwn'))}: ${base}${localePath(lang, '/')}${askQuery(track.request[lang], track.arabic)}`,
    '',
    md(t(lang, 'daily.mdIntro')),
    ...(earlier.length ? ['', `## ${md(t(lang, 'daily.earlier'))}`, '', ...earlier.map((e) => `- [${md(e.title[lang])}](${base}${localePath(lang, `/daily/${e.day}`)}): ${quoted(md(e.request[lang]), lang)}`)] : []),
    '',
  ].join('\n');
}

/** The sitemap of the daily pages: /daily and every public day, each with its language twins. */
export function dailySitemap(days: string[], base: string): string {
  const entry = (p: string, lastmod: string) => {
    const alts = LANGS.map((l) => `\n    <xhtml:link rel="alternate" hreflang="${l}" href="${esc(`${base}${localePath(l, p)}`)}" />`).join('');
    return `  <url>\n    <loc>${esc(`${base}${p}`)}</loc>${alts}\n    <lastmod>${lastmod}</lastmod>\n  </url>`;
  };
  const urls = days.length ? [entry('/daily', days[0]), ...days.map((d) => entry(`/daily/${d}`, d))] : [];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join('\n')}\n</urlset>\n`;
}

const reasonBody = z.object({ reason: z.string().max(REASON_MAX * 2).optional() }).strict();
const precheckBody = z.object({ code: z.string().max(200_000) }).strict();
const reportBody = z.object({ reason: z.string().max(500) }).strict();

export function registerDaily(app: Hono<AppEnv>, deps: DailyRouteDeps): DailyTrackMachine {
  const { db } = deps;
  const byIp = deps.limiter.rate('songPage');
  const limitsOn = deps.limitsOn ?? true;
  const base = deps.publicUrl.replace(/\/+$/, '');
  // the visitor, for counting once a day: a hash of the IP (no address kept)
  const visitor = (c: Context) => createHash('sha256').update(`shawarma-daily:${clientIp(c)}`).digest('hex').slice(0, 16);
  const reportAlert = rateLimitedAlert(deps.alert);
  const packs = deps.packsUrl ? { packsUrl: deps.packsUrl } : {};
  const prechecked = new Map<string, object>();
  const view = async (date?: string) => {
    const track = await publicDaily(db, deps.now(), date);
    return track ? { track, earlier: await earlierDaily(db, track.day) } : null;
  };

  // ---- public ----------------------------------------------------------------------------------------------------
  app.get('/api/daily', byIp, async (c) => {
    const v = await view();
    c.header('Cache-Control', 'no-store');
    return v ? c.json({ ...v, ...packs }) : c.json({ error: 'No daily track yet.', code: 'not_found' }, 404);
  });
  app.get('/api/daily/:date{\\d{4}-\\d{2}-\\d{2}}', byIp, async (c) => {
    const date = c.req.param('date');
    const v = isDailyDate(date) ? await view(date) : null;
    c.header('Cache-Control', 'no-store');
    return v ? c.json({ ...v, ...packs }) : c.json({ error: 'No daily track on this day.', code: 'not_found' }, 404);
  });
  const once = async (c: Context, kind: string, id: string) => (await hitRate(db, `daily${kind}:${id}:${visitor(c)}`, DAY_RULE)).ok;
  app.post('/api/daily/:id/play', byIp, async (c) => {
    const id = c.req.param('id');
    if (!(await publicDailyById(db, id, deps.now()))) return c.json({ error: 'No such daily track.', code: 'not_found' }, 404);
    if (!fromMonitor(c) && await once(c, 'Play', id)) await db.query('update daily_tracks set plays = plays + 1 where id = $1', [id]);
    return c.json({ ok: true });
  });
  app.post('/api/daily/:id/make-own', byIp, async (c) => {
    const id = c.req.param('id');
    if (!(await publicDailyById(db, id, deps.now()))) return c.json({ error: 'No such daily track.', code: 'not_found' }, 404);
    if (!fromMonitor(c) && await once(c, 'Own', id)) await db.query('update daily_tracks set make_own = make_own + 1 where id = $1', [id]);
    return c.json({ ok: true });
  });
  app.post('/api/daily/:id/precheck', byIp, async (c) => {
    let code = '';
    try { code = precheckBody.parse(await c.req.json()).code; } catch { /* bad body */ }
    const track = await publicDailyById(db, c.req.param('id'), deps.now());
    if (!track) return c.json({ error: 'No such daily track.', code: 'not_found' }, 404);
    if (code !== track.code) return c.json({ ok: false, error: 'Only the daily track can be checked here.' }, 400);
    // a daily track's code never changes: one answer each, kept (a page a crowd opens asks the check service once)
    const hit = prechecked.get(track.id);
    if (hit) return c.json(hit);
    try {
      const answer = { ok: true, ...(await deps.precheck(code, { user: 'public-daily' })) };
      if (prechecked.size >= 200) prechecked.delete(prechecked.keys().next().value!);
      prechecked.set(track.id, answer);
      return c.json(answer);
    } catch (e) {
      if (e instanceof CheckHangError) return c.json({ ok: false, hang: true, error: e.message });
      return c.json({ error: 'The track check is busy. Try again in a moment.', code: 'check_unavailable' }, 503);
    }
  });
  app.post('/api/daily/:id/report', byIp, async (c) => {
    let reason = '';
    try { reason = reportBody.parse(await c.req.json()).reason; } catch { return c.json({ error: 'Invalid request.', code: 'bad_request' }, 400); }
    const id = c.req.param('id');
    const track = await publicDailyById(db, id, deps.now());
    if (!track) return c.json({ error: 'No such daily track.', code: 'not_found' }, 404);
    if (limitsOn && !(await hitRate(db, `dailyReport:ip:${clientIp(c)}`, REPORT_IP_RULE)).ok) return c.json({ error: 'Too many reports. Try again later.', code: 'rate_limited' }, 429);
    // one report per visitor per track a day: a repeat is thanked, not counted again
    if (!(await once(c, 'Report', id))) return c.json({ ok: true });
    await db.query('update daily_tracks set reports = reports + 1 where id = $1', [id]);
    const said = reason.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim().slice(0, 140) || 'no reason';
    void reportAlert(`daily track reported: ${base}/daily/${track.day} (${said}); take it down in /admin/activity if needed`);
    return c.json({ ok: true });
  });

  // ---- the owner's view and take-down ------------------------------------------------------------------------------
  const handle = (fn: (c: Context<AppEnv>) => Promise<Response>) => async (c: Context<AppEnv>) => {
    try { return await fn(c); } catch (e) {
      if (e instanceof DailyError) return c.json({ error: e.message, code: e.code }, e.status);
      throw e;
    }
  };
  const reasonOf = async (c: Context) => {
    try { return reasonBody.parse(await c.req.json().catch(() => ({}))).reason; } catch { throw new DailyError('Invalid request.', 400, 'bad_request'); }
  };
  const report = async () => {
    const now = deps.now();
    const today = dailyDayOf(now);
    const decided = await decidedDaily(db);
    const counts = (await db.query<{ passed_later: number; posted: number }>(
      `select count(*) filter (where state = 'passed' and day > $1::date)::int as passed_later,
              count(*) filter (where state = 'passed' and day <= $1::date)::int as posted from daily_tracks`, [today])).rows[0];
    const rule = await stopRule(db, now);
    return {
      on: deps.config.on, perDay: deps.config.perDay, capUsd: deps.config.capUsd, today,
      decided,
      calendar: await dailyCalendar(db, now),
      counts: { passedNotPosted: counts.passed_later, posted: counts.posted },
      spend: await dailySpend(db, now),
      stopRule: { after: STOP_AFTER, share: STOP_SHARE, posted: rule.posted, plays: rule.plays, makeOwn: rule.makeOwn, weekly: rule.weekly },
    };
  };
  app.get('/api/admin/daily', handle(async (c) => c.json(await report())));
  const decide = (fn: (id: string, by: string, reason: string | undefined) => Promise<unknown>) => handle(async (c) => {
    const id = c.req.param('id') ?? '';
    if (!DAILY_ID.test(id)) throw new DailyError('No such daily track.', 404, 'not_found');
    await fn(id, c.get('user').email, await reasonOf(c));
    return c.json(await report());
  });
  // the admin's Play: the pre-flight check of a track's own code (browsers without site isolation)
  app.post('/api/admin/daily/:id/precheck', handle(async (c) => {
    let code = '';
    try { code = precheckBody.parse(await c.req.json()).code; } catch { /* bad body */ }
    const row = (await db.query<{ code: string }>('select code from daily_tracks where id = $1', [c.req.param('id') ?? ''])).rows[0];
    if (!row) throw new DailyError('No such daily track.', 404, 'not_found');
    if (code !== row.code) return c.json({ ok: false, error: 'Only that track can be checked here.' }, 400);
    try { return c.json({ ok: true, ...(await deps.precheck(code, { user: 'admin-daily' })) }); } catch (e) {
      if (e instanceof CheckHangError) return c.json({ ok: false, hang: true, error: e.message });
      return c.json({ error: 'The track check is busy. Try again in a moment.', code: 'check_unavailable' }, 503);
    }
  }));
  app.post('/api/admin/daily/:id/take-down', decide((id, by, reason) => takeDownDaily(db, id, by, reason, deps.now())));

  // ---- the pages -------------------------------------------------------------------------------------------------
  let shell: { mtimeMs: number; html: string; headers: Record<string, string> | null } | null = null;
  const shellFile = deps.appDist ? path.join(path.resolve(deps.appDist), 'index.html') : null;
  const loadShell = async () => {
    const { mtimeMs } = await fs.stat(shellFile!);
    if (shell?.mtimeMs !== mtimeMs) {
      const html = await fs.readFile(shellFile!, 'utf8');
      shell = { mtimeMs, html, headers: deps.security ? pageSecurityHeaders(deps.security, html, false) : null };
    }
    return shell;
  };
  const hostOk = (c: Context) => hostAllowed(c.req.header('host') ?? new URL(c.req.url).host, deps.publicHost);
  // `date` null: an address that is not a real day (never read from the database: a 404 at once)
  const markdown = async (c: Context, lang: Lang, date?: string | null) => {
    const v = date === null ? null : await view(date);
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Cache-Control', 'no-cache');
    if (!v) { c.header('X-Robots-Tag', 'noindex'); return c.text('No daily track on this day.\n', 404); }
    c.header('Content-Type', 'text/markdown; charset=utf-8');
    return c.body(dailyMarkdown(v.track, v.earlier, base, lang), 200);
  };
  const page = async (c: Context, lang: Lang, date: string | null) => {
    const v = date === null ? await view() : isDailyDate(date) ? await view(date) : null;
    c.header('Content-Type', 'text/html; charset=utf-8');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Cache-Control', 'no-cache');
    if (!v) c.header('X-Robots-Tag', 'noindex');
    // a 404: whether a daily track is public at all (then it points to today's; else home)
    const anyDaily = !v && date !== null && Boolean(await view());
    if (!shellFile) return c.html(dailyPageBody(v?.track ?? null, v?.earlier ?? [], base, lang, anyDaily), v ? 200 : 404);
    const { html: shellHtml, headers } = await loadShell();
    if (headers) for (const [k, val] of Object.entries(headers)) c.header(k, val);
    if (c.req.method === 'HEAD') return c.body(null, v ? 200 : 404);
    return c.html(dailyPageHtml(shellHtml, v?.track ?? null, v?.earlier ?? [], base, lang, date, anyDaily), v ? 200 : 404);
  };
  app.on(['GET', 'HEAD'], ['/daily', '/ar/daily', '/daily.md', '/ar/daily.md', '/daily/:rest', '/ar/daily/:rest'], byIp, async (c) => {
    if (!hostOk(c)) return c.text('forbidden host', 403);
    const { lang } = splitLangPath(c.req.path);
    const rest = c.req.param('rest');
    if (rest === undefined) return c.req.path.endsWith('.md') ? markdown(c, lang) : page(c, lang, null);
    if (rest === 'sitemap.xml' && lang === 'en') {
      c.header('Content-Type', 'application/xml; charset=utf-8');
      c.header('Cache-Control', 'no-cache');
      return c.body(dailySitemap(await publicDays(db, deps.now()), base), 200);
    }
    if (rest.endsWith('.md')) { const d = rest.slice(0, -3); return isDailyDate(d) ? markdown(c, lang, d) : markdown(c, lang, null); }
    return page(c, lang, rest);
  });

  return { config: deps.config, run: (o) => runDailyTrack({ db, config: deps.config, make: deps.make, now: deps.now, listen: deps.listen ?? null, alert: deps.alert }, o ?? {}) };
}
