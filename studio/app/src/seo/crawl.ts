// robots.txt and sitemap.xml, generated at build from PUBLIC_ROUTES.
import { LANGS, movedPaths } from '@shawarma/shared';
import { alternates, escapeHtml, markdownPath } from './head';
import { absoluteUrl, ALL_PUBLIC_ROUTES, type PublicRoute } from './routes';

/** Files the public pages need to render (crawlers fetch CSS, fonts and images to render a page). */
export const PUBLIC_ASSET_ALLOWS = [
  '/assets/', '/og.png', '/favicon.svg', '/favicon-32.png', '/apple-touch-icon.png', '/icon-192.png', '/icon-512.png',
  '/icon-maskable-512.png', '/manifest.webmanifest', '/brand/',
];

/** The files for AI readers (seo/markdown.ts), and the MCP Registry's and Google Connected Apps' proofs that this domain is ours (server). */
export const AI_FILE_ALLOWS = ['/llms.txt$', '/llms-full.txt$', '/openapi.json$', '/skill.md$', '/.well-known/google-connected-apps$'];

/** Old addresses the server forwards (shared/src/movedPages.ts: the server reads the same list), in both languages. A crawler
 * must be let in to see the 301: while these were blocked, Google kept the old cheat sheet and never moved its place to the new one. */
export const MOVED_PATHS = movedPaths(LANGS);

/**
 * Allow the public pages (exact paths, `$`-anchored, and the same paths with a query, which their canonical tag
 * folds into the page), their markdown copies and llms.txt, shared songs' pages (/s/: noindex until a song has enough plays, so a crawler must be let
 * in to read that) with the public share data they draw from, and the pages' assets; disallow everything else,
 * naming the API, sign-in and app paths explicitly for crawlers that ignore `Allow`.
 */
export function robotsTxt(publicUrl: string, routes: readonly PublicRoute[] = ALL_PUBLIC_ROUTES): string {
  return [
    '# Shawarma: only the public pages are for crawlers; the signed-in app is not.',
    'User-agent: *',
    ...routes.map((r) => `Allow: ${r.path}$`),
    ...routes.map((r) => `Allow: ${r.path}?`),
    // each page's markdown copy, and the map of them (llms.txt); not in the sitemap, which lists the pages
    ...routes.map((r) => `Allow: ${markdownPath(r.path)}$`),
    ...MOVED_PATHS.flatMap((p) => [`Allow: ${p}$`, `Allow: ${p}?`, `Allow: ${markdownPath(p)}$`]),
    ...AI_FILE_ALLOWS.map((p) => `Allow: ${p}`),
    'Allow: /s/',
    'Allow: /api/shares/',
    // the daily track (server/src/daily/routes.ts): its pages, their markdown twins, its sitemap and the data they draw from
    'Allow: /daily',
    'Allow: /ar/daily',
    'Allow: /api/daily',
    // the library pages and the loop packs (server/src/library/routes.ts): published ones only; the rest answer 404
    'Allow: /library',
    'Allow: /ar/library',
    'Allow: /loops/',
    'Allow: /ar/loops/',
    'Allow: /api/library',
    'Allow: /api/loops/',
    // the sitemap: Googlebot obeys robots.txt for it too, and the Disallow below would block it
    'Allow: /sitemap.xml$',
    ...PUBLIC_ASSET_ALLOWS.map((p) => `Allow: ${p}`),
    'Disallow: /api/',
    'Disallow: /auth/',
    'Disallow: /app',
    'Disallow: /',
    '',
    `Sitemap: ${absoluteUrl(publicUrl, '/sitemap.xml')}`,
    // the daily pages change every day: the server lists them itself
    `Sitemap: ${absoluteUrl(publicUrl, '/daily/sitemap.xml')}`,
    // the published library pages and loop packs
    `Sitemap: ${absoluteUrl(publicUrl, '/library/sitemap.xml')}`,
    '',
  ].join('\n');
}

/** lastmod per route path, as YYYY-MM-DD. */
export type Lastmods = Record<string, string>;

/** Every page in both languages, each with its hreflang alternates (Google reads them from the sitemap too). */
export function sitemapXml(publicUrl: string, lastmods: Lastmods, routes: readonly PublicRoute[] = ALL_PUBLIC_ROUTES): string {
  const urls = routes.map((r) => {
    const lastmod = lastmods[r.path];
    if (!lastmod || !/^\d{4}-\d{2}-\d{2}$/.test(lastmod)) throw new Error(`sitemap: no lastmod (YYYY-MM-DD) for ${r.path}`);
    const alts = alternates(r, publicUrl).map((a) => `\n    <xhtml:link rel="alternate" hreflang="${a.hreflang}" href="${escapeHtml(a.href)}" />`).join('');
    return `  <url>\n    <loc>${escapeHtml(absoluteUrl(publicUrl, r.path))}</loc>${alts}\n    <lastmod>${lastmod}</lastmod>\n  </url>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join('\n')}\n</urlset>\n`;
}
