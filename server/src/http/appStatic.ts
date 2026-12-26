import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { Context, Env, Hono } from 'hono';
import { langRedirect, movedTo, nullOriginVerdict, preferredLang, savedLang, splitLangPath } from '@shawarma/shared';
import { archivedFile } from './assetArchive';
import { setting } from '../appSettings/store';
import type { SettingKey } from '../appSettings/registry';
import { hostAllowed } from './guard';
import { pageSecurityHeaders, type PolicyOptions } from './securityHeaders';

// Production: the API server also serves the built app (app/dist, incl. the song runtime page), so
// `pnpm build && pnpm start` needs no Vite. Same rules as the dev server:
//  - Host must be localhost / 127.0.0.1 (as for the API);
//  - `Origin: null` requests (the opaque-origin runtime loading its modules) are served only with the
//    runtime page's own Referer, for script destinations, from app/dist (see shared/src/runtimeGate.ts);
//    any other null-origin request is 403;
//  - only files inside `distDir` are served; nothing else on disk is reachable.
// Public pages: `/`, `/pricing`, `/privacy`, `/terms` and the guides are prerendered at build into dist/site/**,
// each with a markdown copy (`/<page>.md`, `/index.md` for the home page; markdownFileFor). `/` is the landing page
// for signed-out visitors and the app shell for signed-in ones (`pageFileFor`); the others are the same static page
// for everyone. Every other HTML file (the app shell, the runtime) is sent with `X-Robots-Tag: noindex`. An address
// that is none of these and has no file extension (a page someone typed or an old link) gets the prerendered 404
// page (dist/site/404.html, noindex) with status 404; a missing file (`/assets/x.js`) gets a plain 404. Arabic:
// every page also lives under /ar (/ar, /ar/pricing, /ar/learn/tutorial, the studio at /ar), its prerendered file
// under dist/site/ar/. A page request moves to the other language when the visitor's saved choice (cookie `lang`,
// set by the switcher) says so, or, without a choice, from an English page to /ar when the browser prefers Arabic
// (Accept-Language); langRedirectFor.

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  // the public pages' markdown copies (studio/app/src/seo/markdown.ts)
  '.md': 'text/markdown; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.mp3': 'audio/mpeg',
};

/** Files whose names change with their content (Vite's hashed assets, the guides' recordings): cached for good. */
const IMMUTABLE_DIRS = ['/assets/', '/learn-audio/'];

/**
 * The byte range a `Range: bytes=…` header asks for (one range only), 'unsatisfiable', or null to send the
 * whole file. Safari plays <audio> only from a server that answers ranges.
 */
export function byteRange(header: string | undefined, size: number): { start: number; end: number } | 'unsatisfiable' | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '');
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start: number, end: number;
  if (m[1] === '') { start = Math.max(0, size - Number(m[2])); end = size - 1; }   // the last N bytes
  else { start = Number(m[1]); end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1); }
  if (start >= size || start > end || size === 0) return 'unsatisfiable';
  return { start, end };
}

/** URL path of a public page -> its prerendered file in dist (kept equal to app/src/seo/routes.ts by a test). */
export const PUBLIC_PAGES: Readonly<Record<string, string>> = {
  '/': '/site/index.html',
  '/privacy': '/site/privacy/index.html',
  '/terms': '/site/terms/index.html',
  '/pricing': '/site/pricing/index.html',
  '/contact': '/site/contact/index.html',
  '/learn': '/site/learn/index.html',
  '/learn/tutorial': '/site/learn/tutorial/index.html',
  '/learn/drum-patterns': '/site/learn/drum-patterns/index.html',
  '/learn/cheat-sheet': '/site/learn/cheat-sheet/index.html',
  // Shawarma for agents
  '/developers': '/site/developers/index.html',
  // the API reference
  '/docs/api': '/site/docs/api/index.html',
  '/learn/examples': '/site/learn/examples/index.html',
  // "What you can make": the list of the pages below (the footer links it)
  '/make': '/site/make/index.html',
  // the game table (studio/app/src/table)
  '/table': '/site/table/index.html',
  // the "Made for" pages (studio/app/src/landing/made)
  '/suno-alternative': '/site/suno-alternative/index.html',
  '/make/dnd-music': '/site/make/dnd-music/index.html',
  '/make/game-music': '/site/make/game-music/index.html',
  '/make/chiptune-music': '/site/make/chiptune-music/index.html',
  '/make/synthwave-music': '/site/make/synthwave-music/index.html',
  '/make/lofi-study-music': '/site/make/lofi-study-music/index.html',
  '/make/horror-music': '/site/make/horror-music/index.html',
  '/make/cinematic-music': '/site/make/cinematic-music/index.html',
  '/make/video-background-music': '/site/make/video-background-music/index.html',
  '/make/music-with-stems': '/site/make/music-with-stems/index.html',
  '/tools/drum-pattern': '/site/tools/drum-pattern/index.html',
  '/tools/chord-progression': '/site/tools/chord-progression/index.html',
  '/tools/loop-maker': '/site/tools/loop-maker/index.html',
  '/guides/claude-music': '/site/guides/claude-music/index.html',
  '/make/arabic-music': '/site/make/arabic-music/index.html',
  '/tools/seamless-loop': '/site/tools/seamless-loop/index.html',
  '/tools/music-length': '/site/tools/music-length/index.html',
  '/tools/loudness': '/site/tools/loudness/index.html',
};

/**
 * Pages behind an owner's switch: prerendered in every build, answered only while the switch says `on`. Off (and
 * unset): the address is a 404 like any unknown one, also for the page's own file under /site, and nothing links to
 * it. Now: the by-hand offer "A track made for your next video" (Settings: Made for you; SHAWARMA_MADE_FOR_YOU=on
 * before). Not in the sitemap or robots.txt; its head says noindex.
 */
export const FLAG_PAGES: Readonly<Record<string, { file: string; setting: SettingKey & 'madeForYou' }>> = {
  '/made-for-you': { file: '/site/made-for-you/index.html', setting: 'madeForYou' },
};
/** The switch-page behind a path (its own address in either language, or its file under /site), and whether it is on. */
export function flagPage(pathname: string, env: NodeJS.ProcessEnv = process.env): { path: string; file: string; on: boolean } | null {
  const { path: bare } = splitLangPath(pathname);
  for (const [page, f] of Object.entries(FLAG_PAGES)) {
    const dir = f.file.replace(/\/index\.html$/, '');   // /site/made-for-you
    const own = bare === page || bare === `${page}/`;
    const inSite = [dir, dir.replace(/^\/site\//, '/site/ar/')].some((d) => pathname === d || pathname.startsWith(`${d}/`) || pathname === `${d}.md`);
    if (own || inSite) return { path: page, file: f.file, on: own && setting(f.setting, env) };
  }
  return null;
}

/**
 * The dist path that answers a request: the prerendered landing page at `/` when nobody is signed in
 * (the app shell, dist/index.html, when someone is), the prerendered privacy/terms pages for
 * everyone, and the request path itself for anything else.
 */
export function pageFileFor(pathname: string, signedIn: boolean, env: NodeJS.ProcessEnv = process.env): string {
  const { lang, path: bare } = splitLangPath(pathname);
  const inLang = (file: string) => (lang === 'en' ? file : file.replace(/^\/site\//, `/site/${lang}/`));
  if (bare === '/' || bare === '') return signedIn ? '/index.html' : inLang(PUBLIC_PAGES['/']);
  // a page behind a switch: its file while the switch is on, else nothing (a file that does not exist: the 404 page)
  const flagged = flagPage(pathname, env);
  if (flagged) return flagged.on ? inLang(flagged.file) : '/site/404-switched-off';
  const copy = markdownFileFor(pathname);
  if (copy) return copy;
  if (isAppRoute(bare)) return '/index.html';
  if (lang !== 'en') return PUBLIC_PAGES[bare] ? inLang(PUBLIC_PAGES[bare]) : pathname;
  return PUBLIC_PAGES[pathname] ?? pathname;
}

/** A page whose language follows the visitor (the public pages, the studio and its app pages, in either language). */
export function isLangPage(pathname: string): boolean {
  const { path: bare } = splitLangPath(pathname);
  return bare === '/' || Boolean(PUBLIC_PAGES[bare]) || isAppRoute(bare) || Boolean(flagPage(pathname)?.on);
}

/** Where a page request should go for the visitor's language, or null (see the top of this file). The admin view stays English. */
export function langRedirectFor(pathname: string, cookie: string | undefined, acceptLanguage: string | undefined): string | null {
  if (!isLangPage(pathname) || /^\/admin(\/|$)/.test(splitLangPath(pathname).path)) return null;
  return langRedirect(pathname, savedLang(cookie), preferredLang(acceptLanguage));
}

/**
 * A public page's markdown copy (/developers.md, /make/game-music.md, /index.md for the home page): its file next to
 * the prerendered page in dist/site. Null for any other address, so only the public pages' copies are served (the
 * other files in dist/site are reached only through PUBLIC_PAGES).
 */
export function markdownFileFor(pathname: string): string | null {
  if (!pathname.endsWith('.md')) return null;
  const page = pathname === '/index.md' || pathname === '/ar/index.md' ? '/' : splitLangPath(pathname.slice(0, -'.md'.length)).path;
  return PUBLIC_PAGES[page] ? `/site${pathname}` : null;
}

/**
 * Paths the app shell answers itself (client-side pages): Polar's return page after a checkout, the
 * "Manage billing" link in emails, /pricing's "Get Studio" (/billing/studio), the admin view (its API checks who may see it), the guides'
 * Open in Shawarma (/open, studio/app/src/projects/openLink.ts; also the agent API's links to a song), the
 * Development page (API keys) and the connectors' consent screen (/consent, server/src/agentApi/oauth/server.ts).
 */
export const APP_ROUTES = new Set(['/billing/success', '/billing/manage', '/billing/studio', '/admin', '/open', '/development', '/consent']);

/** An app page: one of APP_ROUTES, or an address inside the admin view (/admin/users, /admin/users/<id>, ...). */
export const isAppRoute = (pathname: string) => APP_ROUTES.has(pathname) || /^\/admin\/[\w/-]*$/.test(pathname)
  // the player link of a game table (studio/app/src/table/link)
  // and a board one game master gave another (table/boards.ts serves it, with its name in the head)
  || /^\/table\/[rb]\/[a-z0-9]{10}$/.test(pathname);

export interface AppStaticOptions<E extends Env = Env> {
  /** Whether the request has a session; decides what `/` serves. Defaults to signed in (local mode). */
  isSignedIn?: (c: Context<E>) => boolean | Promise<boolean>;
  /** Hosted mode: PUBLIC_URL's host, answered besides localhost. */
  publicHost?: string;
  /** Hosted mode: send the Content-Security-Policy, Permissions-Policy and Referrer-Policy with every page (securityHeaders.ts). */
  security?: PolicyOptions;
  /** Old builds' assets (assetArchive.ts): a missing /assets/* file is answered from here. */
  assetArchive?: string;
  /** Hosted mode: a prerendered site page that names the machines' pages, with the links of absent ones taken out (machines/presence.ts). */
  machineLinks?: (html: string) => Promise<string>;
}

/** Absolute file in `distDir` for a URL path, or null when it would leave the directory. */
export function resolveInDist(distDir: string, urlPath: string): string | null {
  let p: string;
  try { p = decodeURIComponent(urlPath); } catch { return null; }
  if (p.includes('\0') || p.includes('..')) return null;
  if (p === '/' || p === '') p = '/index.html';
  const root = path.resolve(distDir);
  const file = path.resolve(root, `.${p}`);
  return file.startsWith(root + path.sep) ? file : null;
}

export function registerAppStatic<E extends Env>(app: Hono<E>, distDir: string, opts: AppStaticOptions<E> = {}) {
  const isSignedIn = opts.isSignedIn ?? (() => true);
  const siteDir = path.join(path.resolve(distDir), 'site') + path.sep;
  const runtimePage = path.join(path.resolve(distDir), 'runtime.html');
  const notFoundPages = { en: path.join(siteDir, '404.html'), ar: path.join(siteDir, 'ar', '404.html') };
  // per page: its headers (the CSP hashes its inline scripts), recomputed when the file changes
  const pageHeaders = new Map<string, { mtimeMs: number; headers: Record<string, string> }>();
  const headersFor = async (file: string, mtimeMs: number, security: PolicyOptions) => {
    const hit = pageHeaders.get(file);
    if (hit?.mtimeMs === mtimeMs) return hit.headers;
    const headers = pageSecurityHeaders(security, await fs.readFile(file, 'utf8'), file === runtimePage);
    pageHeaders.set(file, { mtimeMs, headers });
    return headers;
  };
  app.on(['GET', 'HEAD'], '*', async (c, next) => {
    if (c.req.path === '/api' || c.req.path.startsWith('/api/')) return next();
    if (!hostAllowed(c.req.header('host') ?? new URL(c.req.url).host, opts.publicHost)) return c.text('forbidden host', 403);
    const { lang, path: barePath } = splitLangPath(c.req.path);
    // an old address of a page (shared/src/movedPages.ts), in either language, or its markdown copy
    const moved = movedTo(c.req.path);
    if (moved) return c.redirect(moved + new URL(c.req.url).search, 301);
    // the visitor's language: a saved choice, or an Arabic browser on its first visit (not cached across visitors)
    if (isLangPage(c.req.path)) {
      c.header('Vary', 'Cookie, Accept-Language');
      const to = langRedirectFor(c.req.path, c.req.header('cookie'), c.req.header('accept-language'));
      // chosen per visitor: no shared cache (a CDN in front) may keep it and send everyone to one language
      if (to) { c.header('Cache-Control', 'private, no-store'); return c.redirect(to + new URL(c.req.url).search, 302); }
    }
    // the app page and the runtime load the same chunks; without Vary a cached same-origin copy (no ACAO)
    // would be reused for the runtime's CORS request and fail
    c.header('Vary', isLangPage(c.req.path) ? 'Origin, Cookie, Accept-Language' : 'Origin');
    const u = new URL(c.req.url);
    const verdict = nullOriginVerdict({ url: u.pathname + u.search, headers: Object.fromEntries(c.req.raw.headers) },
      opts.publicHost ? { publicHostname: opts.publicHost.replace(/:\d+$/, '') } : {});
    if (verdict === 'deny') return c.text('forbidden: null-origin request not from the song runtime page', 403);
    const signedIn = barePath === '/' ? await isSignedIn(c) : true; // only `/` (and `/ar`) depends on it
    let file = resolveInDist(distDir, pageFileFor(c.req.path, signedIn));
    if (!file) return c.text('not found', 404);
    let st = await fs.stat(file).catch(() => null);
    // a chunk of an earlier build, asked for by a page loaded (or stored) before the release
    const old = !st?.isFile() && opts.assetArchive ? archivedFile(opts.assetArchive, c.req.path) : null;
    if (old) {
      const ost = await fs.stat(old).catch(() => null);
      if (ost?.isFile()) { file = old; st = ost; }
    }
    if (!st?.isFile()) {
      const notFoundPage = notFoundPages[lang];
      const page = path.extname(c.req.path) === '' || c.req.path.endsWith('.html') ? await fs.stat(notFoundPage).catch(() => null) : null;
      if (!page?.isFile()) return c.text('not found', 404);
      c.header('Content-Type', TYPES['.html']);
      c.header('Content-Length', String(page.size));
      c.header('X-Content-Type-Options', 'nosniff');
      c.header('X-Robots-Tag', 'noindex');
      c.header('Cache-Control', 'no-cache');
      if (opts.security) for (const [k, v] of Object.entries(await headersFor(notFoundPage, page.mtimeMs, opts.security))) c.header(k, v);
      if (c.req.method === 'HEAD') return c.body(null, 404);
      return c.body(Readable.toWeb(createReadStream(notFoundPage)) as ReadableStream, 404);
    }
    if (verdict === 'allow') c.header('Access-Control-Allow-Origin', 'null');
    c.header('Content-Type', TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream');
    c.header('X-Content-Type-Options', 'nosniff');
    if (file.endsWith('.html') && !file.startsWith(siteDir)) c.header('X-Robots-Tag', 'noindex');
    if (file.endsWith('.html') && opts.security) for (const [k, v] of Object.entries(await headersFor(file, st.mtimeMs, opts.security))) c.header(k, v);
    // hashed build assets and recordings never change; pages are revalidated
    c.header('Cache-Control', IMMUTABLE_DIRS.some((d) => c.req.path.startsWith(d)) ? 'public, max-age=31536000, immutable' : 'no-cache');
    // pages are always sent whole; other files answer a byte range (audio seeks, Safari's <audio>)
    const range = file.endsWith('.html') ? null : byteRange(c.req.header('range'), st.size);
    if (!file.endsWith('.html')) c.header('Accept-Ranges', 'bytes');
    if (range === 'unsatisfiable') {
      c.header('Content-Range', `bytes */${st.size}`);
      return c.body(null, 416);
    }
    if (range) {
      c.header('Content-Range', `bytes ${range.start}-${range.end}/${st.size}`);
      c.header('Content-Length', String(range.end - range.start + 1));
      if (c.req.method === 'HEAD') return c.body(null, 206);
      return c.body(Readable.toWeb(createReadStream(file, range)) as ReadableStream, 206);
    }
    // a site page that links the machines' pages ("What you can make"): sent without the links of absent ones
    if (opts.machineLinks && file.startsWith(siteDir) && file.endsWith('.html')) {
      const html = await fs.readFile(file, 'utf8');
      if (html.includes('data-machine="')) {
        const body = await opts.machineLinks(html);
        c.header('Content-Length', String(Buffer.byteLength(body)));
        if (c.req.method === 'HEAD') return c.body(null, 200);
        return c.body(body, 200);
      }
    }
    c.header('Content-Length', String(st.size));
    if (c.req.method === 'HEAD') return c.body(null, 200);
    return c.body(Readable.toWeb(createReadStream(file)) as ReadableStream, 200);
  });
}
