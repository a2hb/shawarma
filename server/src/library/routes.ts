// The library pages' and the loop packs' routes. The machines are library/machine.ts, publishing and the public
// reading library/store.ts.
//
// Public (no sign-in), only what is published (anything else: 404, noindex):
//   GET  /api/library                    the published pages and packs (the index)
//   GET  /api/library/<id>               a published page's tracks
//   GET  /api/loops/<YYYY-MM>            a published pack's loops
//   POST /api/library/tracks/<id>/play | make-own | precheck     counted once per visitor a day; the pre-flight check
//   GET  /loops/<YYYY-MM>.zip            the pack's zip (made at publish time), rate-limited per IP, counted once a day
//   GET  /library, /library/<id>, /loops/<YYYY-MM> (and /ar/...)   the app shell with the page's title, description,
//                                        social tags, canonical, hreflang and structured data (no claim of a human
//                                        author), and its words in the body before the app runs. INDEXABLE.
//   GET  /library.md, /library/<id>.md, /loops/<YYYY-MM>.md (and /ar/...)   the markdown twins
//   GET  /library/sitemap.xml            the published pages and packs only (robots.txt names it)
// Owner only (behind the admin check of /api/admin/*):
//   POST /api/admin/library/tracks/<id>/take-down { reason } | precheck { code }
//   POST /api/admin/library/pages/<id>/unpublish { reason } | publish      take a page off; put back one that was taken off
//   POST /api/admin/loops/<YYYY-MM>/unpublish { reason } | publish         the same for a pack
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import {
  DIRS, isPackMonth, LANGS, LIBRARY_MIN_TRACKS, LIBRARY_PAGES, libraryPageById, localePath, OG_LOCALES, packMonthName, packMonthOf, splitLangPath,
  askQuery, TERMS_LOOP_LINE, TERMS_USE_LINE, themeOf, type ArabicPicks, type Lang, type LibraryPage,
} from '@shawarma/shared';
import type { AppEnv } from '../auth/context';
import { clientIp, hitRate, type Limiter } from '../auth/limits';
import { CheckHangError } from '../check/client';
import type { Db } from '../db';
import type { FileStore } from '../files';
import { feedLinks } from '../feeds/feed';
import { hostAllowed } from '../http/guard';
import { publicDaily } from '../daily/store';
import { pageSecurityHeaders, type PolicyOptions } from '../http/securityHeaders';
import { t } from '../i18n';
import { fromMonitor } from '../operator/sources';
import { libraryConfig, loopConfig, machineSpend, runMachine, type MachineConfig, type MachineRunResult, type RenderLoop } from './machine';
import type { Listen, MachineRunOptions, MakeTrack } from '../daily/machine';
import {
  adminDecided, adminPack, adminPages, adminTrackCode, adminTracks, LibraryError, packDownloads, packZip, publicPack, publicPage,
  publicTrackById, publishedPacks, publishedPages, putBackPack, putBackPage, REASON_MAX, takeDownTrack, TRACK_ID, unpublishPack,
  unpublishPage, type PublicPack, type PublicTrack,
} from './store';

const DAY_RULE = { limit: 1, windowSec: 24 * 3600 };
/** Zip downloads per IP an hour (each is tens of MB). */
export const ZIP_IP_RULE = { limit: 10, windowSec: 3600 };

/** Public API paths (no sign-in); the routes limit by IP. */
export function isPublicLibraryApi(method: string, p: string): boolean {
  if (method === 'GET' || method === 'HEAD') return p === '/api/library' || /^\/api\/library\/[a-z0-9-]{3,60}$/.test(p) || /^\/api\/loops\/\d{4}-\d{2}$/.test(p);
  return method === 'POST' && /^\/api\/library\/tracks\/[a-z0-9]{12}\/(play|make-own|precheck)$/.test(p);
}

export interface LibraryRouteDeps {
  db: Db;
  files: FileStore;
  library?: MachineConfig;
  loops?: MachineConfig;
  limiter: Limiter;
  publicUrl: string;
  packsUrl?: string | undefined;
  precheck: (code: string, who: { user?: string }) => Promise<object>;
  now: () => Date;
  makeLibrary: MakeTrack;
  makeLoop: MakeTrack;
  listen?: Listen | null;
  renderLoop?: RenderLoop | null;
  alert?: import('../alerts').AlertSender;
  appDist?: string | undefined;
  security?: PolicyOptions | undefined;
  publicHost?: string | undefined;
  /** The zip route's own per-IP limit (default on; off in local runs). */
  limitsOn?: boolean | undefined;
}

export interface LibraryMachines {
  library: { config: MachineConfig; run(o?: MachineRunOptions): Promise<MachineRunResult> };
  loops: { config: MachineConfig; held: 'no_render' | null; run(o?: MachineRunOptions): Promise<MachineRunResult> };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const ldJson = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
const md = (s: string) => s.replace(/[\\`*_[\]<>#|]/g, (c) => `\\${c}`).replace(/[\r\n\u2028\u2029]+/g, ' ');
const quoted = (s: string, lang: Lang) => (lang === 'ar' ? `«${s}»` : `“${s}”`);
const mb = (bytes: number) => (Math.round((bytes / 1e6) * 10) / 10).toFixed(1);

/** The page addresses. */
export const libraryPath = (lang: Lang, id?: string) => localePath(lang, id ? `/library/${id}` : '/library');
export const packPath = (lang: Lang, month: string) => localePath(lang, `/loops/${month}`);
const homeAsk = (base: string, lang: Lang, words: string, arabic?: ArabicPicks) => `${base}${localePath(lang, '/')}${askQuery(words, arabic)}`;

interface Head { title: string; description: string; url: ((l: Lang) => string) | null; ld: unknown | null }

/** The app shell with a page's head and body. `head.url` null: a 404 (noindex, no canonical). The page is indexable. */
export function shellHtml(shell: string, head: Head, body: string, lang: Lang, base: string): string {
  const u = head.url;
  const tags = [
    `<meta name="description" content="${esc(head.description)}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="Shawarma">`,
    `<meta property="og:locale" content="${OG_LOCALES[lang]}">`,
    `<meta property="og:title" content="${esc(head.title)}">`,
    `<meta property="og:description" content="${esc(head.description)}">`,
    u ? `<meta property="og:url" content="${esc(u(lang))}">` : '',
    `<meta property="og:image" content="${esc(`${base}/og.png`)}">`,
    `<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    u ? '' : `<meta name="robots" content="noindex">`,
    u ? `<link rel="canonical" href="${esc(u(lang))}">` : '',
    ...(u ? LANGS.map((l) => `<link rel="alternate" hreflang="${l}" href="${esc(u(l))}">`) : []),
    u ? `<link rel="alternate" hreflang="x-default" href="${esc(u('en'))}">` : '',
    ...(u ? feedLinks(base, lang) : []),
    u ? `<link rel="alternate" type="text/markdown" href="${esc(`${u(lang)}.md`)}">` : '',
    head.ld ? `<script type="application/ld+json">${ldJson(head.ld)}</script>` : '',
  ].filter(Boolean).join('\n    ');
  let page = shell.replace(/\s*<meta name="robots" content="noindex"\s*\/?>/, '');
  page = page.replace(/<html\b[^>]*>/, `<html lang="${lang}" dir="${DIRS[lang]}">`);
  const withTitle = /<title>[\s\S]*?<\/title>/.test(page) ? page.replace(/<title>[\s\S]*?<\/title>/, () => `<title>${esc(head.title)}</title>`) : page;
  return withTitle.replace('</head>', () => `    ${tags}\n  </head>`).replace('<div id="root"></div>', () => `<div id="root">${body}</div>`);
}

// ---- a library page ----------------------------------------------------------------------------------------------

export function pageHead(p: LibraryPage, view: { tracks: PublicTrack[] }, base: string, lang: Lang): Head {
  const w = p.words[lang];
  const url = (l: Lang) => `${base}${libraryPath(l, p.id)}`;
  return {
    title: t(lang, 'library.titleSuffix', { title: w.title }), description: w.description, url,
    ld: {
      '@context': 'https://schema.org', '@type': 'CollectionPage', name: w.title, url: url(lang), inLanguage: lang, description: w.description,
      isPartOf: { '@type': 'WebSite', name: 'Shawarma', url: `${base}/` },
      hasPart: view.tracks.map((tr) => ({ '@type': 'MusicRecording', name: tr.title[lang], description: `${t(lang, 'library.machine')}. ${tr.request[lang]}` })),
    },
  };
}

/** A library page's words before the app runs (crawlers and link previews): every word ships in the repo, escaped. */
export function pageBody(p: LibraryPage, view: { tracks: PublicTrack[] }, siblings: LibraryPage[], base: string, lang: Lang): string {
  const w = p.words[lang];
  const tracks = view.tracks.map((tr) => `<li><h3>${esc(tr.title[lang])}</h3><p>${esc(w.tracks[tr.slot]?.sound ?? '')}</p><p><a href="${esc(homeAsk(base, lang, tr.request[lang], tr.arabic))}">${esc(t(lang, 'library.makeOwn'))}</a></p></li>`).join('');
  const more = siblings.map((s) => `<li><a href="${esc(`${base}${libraryPath(lang, s.id)}`)}">${esc(s.words[lang].title)}</a> <span>${esc(s.words[lang].blurb)}</span></li>`).join('');
  const faq: [string, string][] = [[w.faq.q, w.faq.a], [t(lang, 'library.whoQ'), t(lang, 'library.whoA')], [t(lang, 'library.lengthQ'), t(lang, 'library.lengthA')]];
  return `<div class="lib-page"><main class="lib-main">`
    + `<nav><a href="${esc(`${base}${localePath(lang, '/')}`)}">${esc(t(lang, 'library.home'))}</a> / <a href="${esc(`${base}${libraryPath(lang)}`)}">${esc(t(lang, 'library.crumb'))}</a></nav>`
    + `<h1>${esc(w.title)}</h1>${w.lede.map((x) => `<p>${esc(x)}</p>`).join('')}`
    + `<h2>${esc(t(lang, 'library.tracksHeading'))}</h2><p>${esc(t(lang, 'library.machine'))}. ${esc(t(lang, 'library.listened'))}</p><ul>${tracks}</ul>`
    + `<h2>${esc(t(lang, 'library.about'))}</h2><h3>${esc(t(lang, 'library.tempo'))}</h3><p>${esc(w.tempo)}</p><h3>${esc(t(lang, 'library.instruments'))}</h3><p>${esc(w.instruments)}</p>`
    + `<h3>${esc(t(lang, 'library.built'))}</h3><p>${esc(t(lang, 'library.builtText'))}</p>`
    + `<h2>${esc(t(lang, 'library.asks'))}</h2><ul>${w.asks.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>`
    + `<h2>${esc(t(lang, 'library.questions'))}</h2><dl>${faq.map(([q, a]) => `<dt>${esc(q)}</dt><dd>${esc(a)}</dd>`).join('')}</dl>`
    + `<h2>${esc(w.box)}</h2><p><a href="${esc(homeAsk(base, lang, w.request))}">${esc(w.request)}</a></p>`
    + (more ? `<h2>${esc(t(lang, 'library.more'))}</h2><ul>${more}</ul>` : '')
    + `</main></div>`;
}

export function pageMarkdown(p: LibraryPage, view: { tracks: PublicTrack[] }, base: string, lang: Lang): string {
  const w = p.words[lang];
  return [
    `# ${md(w.title)}`, '', ...w.lede.map(md), '', md(t(lang, 'library.mdIntro')), '',
    `## ${md(t(lang, 'library.tracksHeading'))}`, '',
    ...view.tracks.map((tr) => `- ${md(tr.title[lang])}: ${md(w.tracks[tr.slot]?.sound ?? '')}. ${md(t(lang, 'library.makeOwn'))}: ${homeAsk(base, lang, tr.request[lang], tr.arabic)}`),
    '', `## ${md(t(lang, 'library.about'))}`, '', `${md(t(lang, 'library.tempo'))}: ${md(w.tempo)}`, '', `${md(t(lang, 'library.instruments'))}: ${md(w.instruments)}`, '',
    `## ${md(t(lang, 'library.asks'))}`, '', ...w.asks.map((a) => `- ${md(a)}`), '',
    `## ${md(t(lang, 'library.questions'))}`, '', `**${md(w.faq.q)}** ${md(w.faq.a)}`, '', `**${md(t(lang, 'library.whoQ'))}** ${md(t(lang, 'library.whoA'))}`, '',
  ].join('\n');
}

// ---- the index ----------------------------------------------------------------------------------------------------

/** `daily`: a daily track is public (the empty index points to it only then: never a link to a 404). */
export function indexBody(pages: LibraryPage[], packs: { month: string }[], base: string, lang: Lang, daily = false): string {
  const items = pages.map((p) => `<li><a href="${esc(`${base}${libraryPath(lang, p.id)}`)}">${esc(p.words[lang].title)}</a> <span>${esc(p.words[lang].blurb)}</span></li>`).join('');
  const packItems = packs.map((k) => `<li><a href="${esc(`${base}${packPath(lang, k.month)}`)}">${esc(t(lang, 'library.packHeading', { name: themeOf(k.month).words[lang].name }))}</a> <span>${esc(packMonthName(k.month, lang))}</span></li>`).join('');
  return `<div class="lib-page"><main class="lib-main"><h1>${esc(t(lang, 'library.indexHeading'))}</h1><p>${esc(t(lang, 'library.indexAbout'))}</p>`
    + (items ? `<ul>${items}</ul>` : daily ? `<p>${esc(t(lang, 'library.indexEmpty'))} <a href="${esc(`${base}${localePath(lang, '/daily')}`)}">/daily</a></p>` : `<p>${esc(t(lang, 'library.indexSoon'))}</p>`)
    + (packItems ? `<h2>${esc(t(lang, 'library.packsHeading'))}</h2><ul>${packItems}</ul>` : '')
    + `</main></div>`;
}

// ---- a loop pack --------------------------------------------------------------------------------------------------

export function packHead(pack: PublicPack, base: string, lang: Lang): Head {
  const w = themeOf(pack.month).words[lang];
  const url = (l: Lang) => `${base}${packPath(l, pack.month)}`;
  return {
    title: t(lang, 'library.packTitle', { name: w.name, month: packMonthName(pack.month, lang) }), description: w.description, url,
    ld: {
      '@context': 'https://schema.org', '@type': 'CollectionPage', name: t(lang, 'library.packHeading', { name: w.name }), url: url(lang), inLanguage: lang, description: w.description,
      isPartOf: { '@type': 'WebSite', name: 'Shawarma', url: `${base}/` },
      hasPart: pack.loops.map((l) => ({ '@type': 'MusicRecording', name: l.title[lang], description: `${t(lang, 'library.machine')}. ${l.request[lang]}` })),
    },
  };
}

export function packBody(pack: PublicPack, base: string, lang: Lang): string {
  const w = themeOf(pack.month).words[lang];
  const use = TERMS_USE_LINE[lang];
  const loops = pack.loops.map((l) => `<li><h3>${esc(l.title[lang])}</h3><p>${esc(w.loops[l.slot]?.sound ?? '')}</p><p><a href="${esc(homeAsk(base, lang, l.request[lang]))}">${esc(t(lang, 'library.makeOwn'))}</a></p></li>`).join('');
  return `<div class="lib-page"><main class="lib-main">`
    + `<nav><a href="${esc(`${base}${localePath(lang, '/')}`)}">${esc(t(lang, 'library.home'))}</a> / <a href="${esc(`${base}${libraryPath(lang)}`)}">${esc(t(lang, 'library.crumb'))}</a></nav>`
    + `<p>${esc(t(lang, 'library.packKicker', { month: packMonthName(pack.month, lang) }))}</p><h1>${esc(t(lang, 'library.packHeading', { name: w.name }))}</h1>${w.lede.map((x) => `<p>${esc(x)}</p>`).join('')}`
    + `<p><a href="${esc(`${base}/loops/${pack.month}.zip`)}" download>${esc(t(lang, 'library.download'))}</a> ${esc(t(lang, 'library.downloadNote', { files: pack.files, size: mb(pack.zipBytes) }))}</p>`
    + `<h2>${esc(t(lang, 'library.packLoops'))}</h2><p>${esc(t(lang, 'library.machine'))}. ${esc(t(lang, 'library.packListened'))}</p><ul>${loops}</ul>`
    + `<h2>${esc(t(lang, 'library.use'))}</h2><p><strong>${esc(use.label)}</strong> ${esc(use.text)} <a href="${esc(`${base}${localePath(lang, '/terms')}#use-by-plan`)}">${esc(t(lang, 'library.fullTerms'))}</a></p><p>${esc(TERMS_LOOP_LINE[lang])}</p>`
    + `<p><a href="${esc(homeAsk(base, lang, w.request))}">${esc(w.request)}</a></p>`
    + `</main></div>`;
}

export function packMarkdown(pack: PublicPack, base: string, lang: Lang): string {
  const w = themeOf(pack.month).words[lang];
  const use = TERMS_USE_LINE[lang];
  return [
    `# ${md(t(lang, 'library.packHeading', { name: w.name }))}`, '', md(t(lang, 'library.packKicker', { month: packMonthName(pack.month, lang) })), '', ...w.lede.map(md), '',
    `${md(t(lang, 'library.download'))}: ${base}/loops/${pack.month}.zip`, '',
    `## ${md(t(lang, 'library.packLoops'))}`, '', ...pack.loops.map((l) => `- ${md(l.title[lang])}: ${md(w.loops[l.slot]?.sound ?? '')}`), '',
    `## ${md(t(lang, 'library.use'))}`, '', `${md(use.label)} ${md(use.text)} ${md(t(lang, 'library.fullTerms'))}: ${base}${localePath(lang, '/terms')}#use-by-plan`, '', md(TERMS_LOOP_LINE[lang]), '',
  ].join('\n');
}

/** The sitemap of the published pages and packs only, each with its language twins (and the index once one page is up). */
export function librarySitemap(pages: { id: string; publishedAt: string }[], packs: { month: string; publishedAt: string }[], base: string): string {
  const entry = (p: string, lastmod: string) => {
    const alts = LANGS.map((l) => `\n    <xhtml:link rel="alternate" hreflang="${l}" href="${esc(`${base}${localePath(l, p)}`)}" />`).join('');
    return `  <url>\n    <loc>${esc(`${base}${p}`)}</loc>${alts}\n    <lastmod>${lastmod.slice(0, 10)}</lastmod>\n  </url>`;
  };
  const newest = [...pages.map((p) => p.publishedAt), ...packs.map((p) => p.publishedAt)].sort().pop();
  const urls = [
    ...(newest ? [entry('/library', newest)] : []),
    ...pages.map((p) => entry(`/library/${p.id}`, p.publishedAt)),
    ...packs.map((p) => entry(`/loops/${p.month}`, p.publishedAt)),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join('\n')}\n</urlset>\n`;
}

const reasonBody = z.object({ reason: z.string().max(REASON_MAX * 2).optional() }).strict();
const precheckBody = z.object({ code: z.string().max(200_000) }).strict();

/** Siblings for "More from the library": up to 7 other published pages, Arabic-led ones first on an Arabic page. */
function siblingsOf(id: string, published: { id: string }[], lang: Lang): LibraryPage[] {
  const pages = published.map((p) => libraryPageById(p.id)!).filter((p) => p.id !== id);
  const lead = (p: LibraryPage) => (['oud', 'ney', 'darbuka', 'riq'].includes(p.sound) ? 0 : 1);
  return (lang === 'ar' ? pages.toSorted((a, b) => lead(a) - lead(b)) : pages).slice(0, 7);
}

export function registerLibrary(app: Hono<AppEnv>, deps: LibraryRouteDeps): LibraryMachines {
  const { db } = deps;
  const byIp = deps.limiter.rate('songPage');
  const limitsOn = deps.limitsOn ?? true;
  const base = deps.publicUrl.replace(/\/+$/, '');
  const library = deps.library ?? libraryConfig();
  const loops = deps.loops ?? loopConfig();
  const visitor = (c: Context) => createHash('sha256').update(`shawarma-library:${clientIp(c)}`).digest('hex').slice(0, 16);
  const packs = deps.packsUrl ? { packsUrl: deps.packsUrl } : {};
  const prechecked = new Map<string, object>();
  const useLine = `${TERMS_USE_LINE.en.label} ${TERMS_USE_LINE.en.text} ${TERMS_LOOP_LINE.en}`;

  // ---- public ----------------------------------------------------------------------------------------------------
  app.get('/api/library', byIp, async (c) => {
    c.header('Cache-Control', 'no-store');
    const pages = await publishedPages(db);
    return c.json({ pages: pages.map((p) => ({ id: p.id, tracks: p.tracks })), packs: (await publishedPacks(db)).map((p) => ({ month: p.month, theme: p.theme })) });
  });
  app.get('/api/library/:id{[a-z0-9-]{3,60}}', byIp, async (c) => {
    c.header('Cache-Control', 'no-store');
    const id = c.req.param('id');
    const view = await publicPage(db, id);
    if (!view) return c.json({ error: 'No such library page.', code: 'not_found' }, 404);
    const others = (await publishedPages(db)).filter((p) => p.id !== id).map((p) => p.id);
    return c.json({ ...view, others, ...packs });
  });
  app.get('/api/loops/:month{\\d{4}-\\d{2}}', byIp, async (c) => {
    c.header('Cache-Control', 'no-store');
    const view = await publicPack(db, c.req.param('month'));
    if (!view) return c.json({ error: 'No such loop pack.', code: 'not_found' }, 404);
    const others = (await publishedPages(db)).slice(0, 3).map((p) => p.id);
    return c.json({ ...view, others, ...packs });
  });
  const once = async (c: Context, kind: string, id: string) => (await hitRate(db, `library${kind}:${id}:${visitor(c)}`, DAY_RULE)).ok;
  app.post('/api/library/tracks/:id/play', byIp, async (c) => {
    const id = c.req.param('id');
    if (!(await publicTrackById(db, id))) return c.json({ error: 'No such track.', code: 'not_found' }, 404);
    if (!fromMonitor(c) && await once(c, 'Play', id)) await db.query('update machine_tracks set plays = plays + 1 where id = $1', [id]);
    return c.json({ ok: true });
  });
  app.post('/api/library/tracks/:id/make-own', byIp, async (c) => {
    const id = c.req.param('id');
    if (!(await publicTrackById(db, id))) return c.json({ error: 'No such track.', code: 'not_found' }, 404);
    if (!fromMonitor(c) && await once(c, 'Own', id)) await db.query('update machine_tracks set make_own = make_own + 1 where id = $1', [id]);
    return c.json({ ok: true });
  });
  app.post('/api/library/tracks/:id/precheck', byIp, async (c) => {
    let code = '';
    try { code = precheckBody.parse(await c.req.json()).code; } catch { /* bad body */ }
    const tr = await publicTrackById(db, c.req.param('id'));
    if (!tr) return c.json({ error: 'No such track.', code: 'not_found' }, 404);
    if (code !== tr.code) return c.json({ ok: false, error: 'Only this track can be checked here.' }, 400);
    // a passed track's code never changes: one answer each, kept
    const hit = prechecked.get(tr.id);
    if (hit) return c.json(hit);
    try {
      const answer = { ok: true, ...(await deps.precheck(code, { user: 'public-library' })) };
      if (prechecked.size >= 200) prechecked.delete(prechecked.keys().next().value!);
      prechecked.set(tr.id, answer);
      return c.json(answer);
    } catch (e) {
      if (e instanceof CheckHangError) return c.json({ ok: false, hang: true, error: e.message });
      return c.json({ error: 'The track check is busy. Try again in a moment.', code: 'check_unavailable' }, 503);
    }
  });

  // ---- the owner's gate ------------------------------------------------------------------------------------------
  const handle = (fn: (c: Context<AppEnv>) => Promise<Response>) => async (c: Context<AppEnv>) => {
    try { return await fn(c); } catch (e) {
      if (e instanceof LibraryError) return c.json({ error: e.message, code: e.code }, e.status);
      throw e;
    }
  };
  const reasonOf = async (c: Context) => {
    try { return reasonBody.parse(await c.req.json().catch(() => ({}))).reason; } catch { throw new LibraryError('Invalid request.', 400, 'bad_request'); }
  };
  const report = async () => {
    const now = deps.now();
    const libTracks = await adminTracks(db, 'library');
    const loopTracks = await adminTracks(db, 'loop');
    const month = packMonthOf(now);
    const months = [...new Set([month, ...loopTracks.map((x) => x.target)])].sort().reverse();
    return {
      library: {
        on: library.on, perDay: library.perDay, capUsd: library.capUsd, minTracks: LIBRARY_MIN_TRACKS,
        spend: await machineSpend(db, 'library', now),
        pages: await adminPages(db, libTracks),
        decided: await adminDecided(db, 'library'),
      },
      loops: {
        on: loops.on, held: loops.on && !deps.renderLoop ? 'no_render' : null, perDay: loops.perDay, capUsd: loops.capUsd, month,
        spend: await machineSpend(db, 'loop', now),
        packs: await Promise.all(months.map((m) => adminPack(db, m, loopTracks))),
        downloads: await packDownloads(db),
        decided: await adminDecided(db, 'loop'),
      },
    };
  };
  app.get('/api/admin/library', handle(async (c) => c.json(await report())));
  const act = (fn: (c: Context<AppEnv>, by: string) => Promise<unknown>) => handle(async (c) => {
    await fn(c, c.get('user').email);
    return c.json(await report());
  });
  const trackId = (c: Context) => {
    const id = c.req.param('id') ?? '';
    if (!TRACK_ID.test(id)) throw new LibraryError('No such track.', 404, 'not_found');
    return id;
  };
  app.post('/api/admin/library/tracks/:id/take-down', act(async (c, by) => takeDownTrack(db, trackId(c), by, await reasonOf(c), deps.now())));
  app.post('/api/admin/library/tracks/:id/precheck', handle(async (c) => {
    let code = '';
    try { code = precheckBody.parse(await c.req.json()).code; } catch { /* bad body */ }
    const own = await adminTrackCode(db, c.req.param('id') ?? '');
    if (own === null) throw new LibraryError('No such track.', 404, 'not_found');
    if (code !== own) return c.json({ ok: false, error: 'Only that track can be checked here.' }, 400);
    try { return c.json({ ok: true, ...(await deps.precheck(code, { user: 'admin-library' })) }); } catch (e) {
      if (e instanceof CheckHangError) return c.json({ ok: false, hang: true, error: e.message });
      return c.json({ error: 'The track check is busy. Try again in a moment.', code: 'check_unavailable' }, 503);
    }
  }));
  app.post('/api/admin/library/pages/:id/publish', act(async (c, by) => putBackPage(db, c.req.param('id') ?? '', by, deps.now())));
  app.post('/api/admin/library/pages/:id/unpublish', act(async (c, by) => unpublishPage(db, c.req.param('id') ?? '', by, await reasonOf(c), deps.now())));
  app.post('/api/admin/loops/:month/publish', act(async (c, by) => putBackPack(db, deps.files, c.req.param('month') ?? '', by, deps.now(), { publicUrl: base, useLine })));
  app.post('/api/admin/loops/:month/unpublish', act(async (c, by) => unpublishPack(db, c.req.param('month') ?? '', by, await reasonOf(c), deps.now())));

  // ---- the zip -----------------------------------------------------------------------------------------------------
  const zipHostOk = (c: Context) => hostAllowed(c.req.header('host') ?? new URL(c.req.url).host, deps.publicHost);
  app.on(['GET', 'HEAD'], '/loops/:file{\\d{4}-\\d{2}\\.zip}', async (c) => {
    if (!zipHostOk(c)) return c.text('forbidden host', 403);
    const month = c.req.param('file').slice(0, 7);
    const zip = await packZip(db, month);
    if (!zip) { c.header('X-Robots-Tag', 'noindex'); return c.text('No such loop pack.\n', 404); }
    // HEAD counts as GET does: one per-IP budget for both
    if (limitsOn && !(await hitRate(db, `loopZip:ip:${clientIp(c)}`, ZIP_IP_RULE)).ok) {
      c.header('Retry-After', '3600');
      return c.text('Too many downloads from here. Try again in an hour.\n', 429);
    }
    const file = deps.files.path(zip.key);
    const st = await fs.stat(file).catch(() => null);
    if (!st) return c.text('No such loop pack.\n', 404);
    if (c.req.method === 'GET' && !fromMonitor(c) && await once(c, 'Zip', month)) await db.query('update loop_packs set downloads = downloads + 1 where month = $1', [month]);
    c.header('Content-Type', 'application/zip');
    c.header('Content-Length', String(st.size));
    c.header('Content-Disposition', `attachment; filename="shawarma-loops-${month}.zip"`);
    c.header('X-Content-Type-Options', 'nosniff');
    // never kept by a shared cache: "Take the pack off" must be at once, also behind a proxy
    c.header('Cache-Control', 'private, no-store');
    if (c.req.method === 'HEAD') return c.body(null, 200);
    return c.body(Readable.toWeb(createReadStream(file)) as ReadableStream, 200);
  });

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
  const send = async (c: Context, lang: Lang, found: { head: Head; body: string; indexable: boolean } | null) => {
    c.header('Content-Type', 'text/html; charset=utf-8');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Cache-Control', 'no-cache');
    const ok = found !== null;
    const notFound: Head = { title: t(lang, 'library.notFoundTitle'), description: t(lang, 'library.notFoundAbout'), url: null, ld: null };
    const head = found ? (found.indexable ? found.head : { ...found.head, url: null }) : notFound;
    const body = found?.body ?? `<div class="lib-page"><main class="lib-main"><h1>${esc(t(lang, 'library.notFound'))}</h1><p>${esc(t(lang, 'library.notFoundAbout'))}</p><p><a href="${esc(`${base}${libraryPath(lang)}`)}">${esc(t(lang, 'library.crumb'))}</a></p></main></div>`;
    if (!found?.indexable) c.header('X-Robots-Tag', 'noindex');
    if (!shellFile) return c.html(body, ok ? 200 : 404);
    const { html: shellHtmlText, headers } = await loadShell();
    if (headers) for (const [k, v] of Object.entries(headers)) c.header(k, v);
    if (c.req.method === 'HEAD') return c.body(null, ok ? 200 : 404);
    return c.html(shellHtml(shellHtmlText, head, body, lang, base), ok ? 200 : 404);
  };
  const markdown = (c: Context, text: string | null) => {
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Cache-Control', 'no-cache');
    if (text === null) { c.header('X-Robots-Tag', 'noindex'); return c.text('Not here.\n', 404); }
    c.header('Content-Type', 'text/markdown; charset=utf-8');
    return c.body(text, 200);
  };
  const libraryView = async (lang: Lang, id: string) => {
    const p = libraryPageById(id);
    const view = p ? await publicPage(db, id) : null;
    if (!p || !view) return null;
    return { p, view, siblings: siblingsOf(id, await publishedPages(db), lang) };
  };
  app.on(['GET', 'HEAD'], ['/library', '/ar/library', '/library.md', '/ar/library.md', '/library/:rest', '/ar/library/:rest'], byIp, async (c) => {
    if (!hostOk(c)) return c.text('forbidden host', 403);
    const { lang } = splitLangPath(c.req.path);
    const rest = c.req.param('rest');
    if (rest === undefined) {
      const pages = (await publishedPages(db)).map((p) => libraryPageById(p.id)!);
      const packList = await publishedPacks(db);
      if (c.req.path.endsWith('.md')) {
        return markdown(c, [`# ${md(t(lang, 'library.indexHeading'))}`, '', md(t(lang, 'library.indexAbout')), '',
          ...pages.map((p) => `- [${md(p.words[lang].title)}](${base}${libraryPath(lang, p.id)}.md): ${md(p.words[lang].blurb)}`),
          ...packList.map((k) => `- [${md(t(lang, 'library.packHeading', { name: themeOf(k.month).words[lang].name }))}](${base}${packPath(lang, k.month)}.md)`), ''].join('\n'));
      }
      // an empty index answers, but is not indexed (thin): it says the first pages come soon
      const url = (l: Lang) => `${base}${libraryPath(l)}`;
      return send(c, lang, { head: { title: t(lang, 'library.indexTitle'), description: t(lang, 'library.indexAbout'), url, ld: null }, body: indexBody(pages, packList, base, lang, pages.length ? false : Boolean(await publicDaily(db, deps.now()))), indexable: pages.length + packList.length > 0 });
    }
    if (rest === 'sitemap.xml' && lang === 'en') {
      c.header('Content-Type', 'application/xml; charset=utf-8');
      c.header('Cache-Control', 'no-cache');
      return c.body(librarySitemap(await publishedPages(db), await publishedPacks(db), base), 200);
    }
    if (rest.endsWith('.md')) {
      const v = await libraryView(lang, rest.slice(0, -3));
      return markdown(c, v ? pageMarkdown(v.p, v.view, base, lang) : null);
    }
    const v = await libraryView(lang, rest);
    return send(c, lang, v ? { head: pageHead(v.p, v.view, base, lang), body: pageBody(v.p, v.view, v.siblings, base, lang), indexable: true } : null);
  });
  app.on(['GET', 'HEAD'], ['/loops/:rest', '/ar/loops/:rest'], byIp, async (c) => {
    if (!hostOk(c)) return c.text('forbidden host', 403);
    const { lang } = splitLangPath(c.req.path);
    const rest = c.req.param('rest') ?? '';
    if (rest.endsWith('.md')) {
      const pack = isPackMonth(rest.slice(0, -3)) ? await publicPack(db, rest.slice(0, -3)) : null;
      return markdown(c, pack ? packMarkdown(pack, base, lang) : null);
    }
    const pack = isPackMonth(rest) ? await publicPack(db, rest) : null;
    return send(c, lang, pack ? { head: packHead(pack, base, lang), body: packBody(pack, base, lang), indexable: true } : null);
  });

  return {
    library: { config: library, run: (o) => runMachine({ db, kind: 'library', config: library, make: deps.makeLibrary, files: deps.files, now: deps.now, listen: deps.listen ?? null, alert: deps.alert }, o ?? {}) },
    loops: {
      // (a getter: the switch can change on the Settings page while the server runs)
      config: loops, get held() { return loops.on && !deps.renderLoop ? 'no_render' as const : null; },
      run: (o) => runMachine({ db, kind: 'loop', config: loops, make: deps.makeLoop, files: deps.files, now: deps.now, renderLoop: deps.renderLoop ?? null, alert: deps.alert, pack: { publicUrl: base, useLine } }, o ?? {}),
    },
  };
}

/** The ids of every page in the list (tests). */
export const LIBRARY_IDS = LIBRARY_PAGES.map((p) => p.id);
