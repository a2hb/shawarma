import { LANGS, localePath, type Lang } from '@shawarma/shared';
import { developersFaqFor } from '../landing/developersFaq';
import { draftMadePagesFor, madePagesFor } from '../landing/made/pages';
import type { MadeFor } from '../landing/made/types';
import type { Faq } from '../landing/faq';
import { registerCatalogue, tIn as tx } from '../i18n';
import { ar } from '../i18n/ar';
import { guideSeo } from '../landing/learn/content/guideSeo';

// the prerender and the server-side tests read both languages from here
registerCatalogue('ar', ar);

// The public (signed-out, indexable) pages of hosted Shawarma: the one list that the prerender, the
// sitemap, robots.txt, the preview server and the tests all read. The server keeps the same paths in
// server/src/http/appStatic.ts (PUBLIC_PAGES); a test there pins them to this list.
// Every page exists in English (no prefix) and Arabic (/ar/...): publicRoutes(lang). The Arabic files are written
// under dist/site/ar/; the server answers /ar/<page> from there. Each page's <head> links the two (hreflang).

export type PublicPage =
  | 'landing' | 'pricing' | 'privacy' | 'terms' | 'source' | 'contact'
  | 'learn' | 'learn-tutorial' | 'learn-drums' | 'learn-cheat-sheet' | 'learn-examples'
  | 'made'
  | 'make-list'
  | 'table'
  | 'developers'
  | 'api-docs'
  | 'made-for-you'
  | 'not-found';

export interface PublicRoute {
  /** URL path, no trailing slash except the root; Arabic pages start with /ar (the Arabic home page is /ar). */
  path: string;
  /** The page's path without the language prefix: the same for both languages. */
  basePath: string;
  lang: Lang;
  page: PublicPage;
  /** Where the prerendered HTML goes, relative to app/dist. */
  file: string;
  title: string;
  description: string;
  /** The files the page is made from (relative to app/). The sitemap's dates come from its words (scripts/lastmods.mjs). */
  sources: string[];
  /** Short name in the breadcrumb trail (BreadcrumbList JSON-LD and the page's crumb line), for pages under /learn. */
  crumb?: string;
  /** Questions shown in full on the page, also given as FAQPage JSON-LD (the "Made for" pages). */
  faq?: readonly Faq[];
  /** A free tool for the visitor's own files (landing/filetools): WebApplication JSON-LD, and no visit recording (recorder.ts). */
  tool?: boolean;
  /** A draft: prerendered with noindex and no canonical, and in no sitemap, robots.txt or server list. */
  draft?: boolean;
}

const shared = ['src/landing/landing.css', 'src/landing/contact.ts', 'src/landing/proPrices.ts'];
const doc = ['src/landing/DocPage.tsx', ...shared];
const learn = ['src/landing/learn/LearnPage.tsx', 'src/landing/learn/snippets.ts', ...doc];

/** A "Made for" page's route (landing/made): its content file, the template and the world it is drawn in. */
const madeRoute = (lang: Lang, m: MadeFor, draft?: boolean): PublicRoute => ({
  ...at(lang, m.path),
  page: 'made',
  title: m.title,
  description: m.description,
  sources: ['src/landing/made/MadePage.tsx', `src/landing/made/${m.id}.ts`, 'src/landing/made/types.ts', 'src/landing/made/made.css', 'src/landing/worlds.tsx', 'src/landing/worlds.css', 'src/landing/useCase.css', 'src/landing/SongBox.tsx',
    ...(m.tool ? ['src/landing/made/tools.ts', 'src/landing/made/Tool.tsx'] : []), ...(m.fileTool ? ['src/landing/filetools/FileTool.tsx', 'src/landing/filetools/client.ts'] : []), ...doc],
  crumb: m.name,
  faq: m.faq,
  ...(m.fileTool ? { tool: true } : {}),
  ...(draft ? { draft } : {}),
});

/** A page's path, base path, language and prerendered file (site/ar/... for Arabic). */
function at(lang: Lang, basePath: string): Pick<PublicRoute, 'path' | 'basePath' | 'lang' | 'file'> {
  const dir = `site${lang === 'en' ? '' : `/${lang}`}`;
  return { path: localePath(lang, basePath), basePath, lang, file: basePath === '/' ? `${dir}/index.html` : basePath === '/404' ? `${dir}/404.html` : `${dir}${basePath}/index.html` };
}

/** The public pages in one language. */
export const publicRoutes = (lang: Lang): readonly PublicRoute[] => ([
  {
    ...at(lang, '/'),
    page: 'landing',
    title: tx(lang, 'seo.landing.title'),
    description: tx(lang, 'seo.landing.description'),
    sources: ['src/landing/Landing.tsx', 'src/landing/faq.ts', 'src/landing/learn/snippets.ts', ...shared],
  },
  {
    ...at(lang, '/pricing'),
    page: 'pricing',
    title: tx(lang, 'seo.pricing.title'),
    description: tx(lang, 'seo.pricing.description'),
    sources: ['src/landing/Pricing.tsx', 'src/landing/faq.ts', ...doc],
    crumb: tx(lang, 'site.nav.pricing'),
  },
  {
    ...at(lang, '/privacy'),
    page: 'privacy',
    title: tx(lang, 'seo.privacy.title'),
    description: tx(lang, 'seo.privacy.description'),
    sources: ['src/landing/Privacy.tsx', 'src/landing/legal/privacy.en.tsx', ...doc],
  },
  {
    ...at(lang, '/terms'),
    page: 'terms',
    title: tx(lang, 'seo.terms.title'),
    description: tx(lang, 'seo.terms.description'),
    sources: ['src/landing/Terms.tsx', 'src/landing/legal/terms.en.tsx', ...doc],
  },
  {
    ...at(lang, '/contact'),
    page: 'contact',
    title: tx(lang, 'seo.contact.title'),
    description: tx(lang, 'seo.contact.description'),
    sources: ['src/landing/ContactPage.tsx', 'src/landing/SoonForms.tsx', ...doc],
  },
  {
    ...at(lang, '/learn'),
    page: 'learn',
    title: tx(lang, 'seo.learn.title'),
    description: tx(lang, 'seo.learn.description'),
    sources: ['src/landing/learn/LearnIndex.tsx', 'src/landing/learn/content/learnIndex.en.tsx', 'src/seo/commandsList.ts', 'src/seo/commands.json', ...learn],
  },
  {
    ...at(lang, '/learn/tutorial'),
    page: 'learn-tutorial',
    title: guideSeo(lang, 'tutorial').title,
    description: guideSeo(lang, 'tutorial').description,
    sources: ['src/landing/learn/Tutorial.tsx', ...learn],
    crumb: tx(lang, 'seo.tutorial.crumb'),
  },
  {
    ...at(lang, '/learn/drum-patterns'),
    page: 'learn-drums',
    title: guideSeo(lang, 'drums').title,
    description: guideSeo(lang, 'drums').description,
    sources: ['src/landing/learn/DrumPatterns.tsx', ...learn],
    crumb: tx(lang, 'seo.drums.crumb'),
  },
  {
    ...at(lang, '/learn/cheat-sheet'),
    page: 'learn-cheat-sheet',
    title: guideSeo(lang, 'cheatSheet').title,
    description: guideSeo(lang, 'cheatSheet').description,
    sources: ['src/landing/learn/CheatSheet.tsx', ...learn],
    crumb: tx(lang, 'seo.cheatSheet.crumb'),
  },
  {
    ...at(lang, '/learn/examples'),
    page: 'learn-examples',
    title: tx(lang, 'seo.examples.title'),
    description: tx(lang, 'seo.examples.description'),
    sources: ['src/landing/learn/Examples.tsx', 'src/projects/templates.ts', ...learn],
    crumb: tx(lang, 'seo.examples.crumb'),
  },
  // Shawarma for agents: the MCP server and the /v1 API
  {
    ...at(lang, '/developers'),
    page: 'developers',
    title: tx(lang, 'seo.developers.title'),
    description: tx(lang, 'seo.developers.description'),
    sources: ['src/landing/Developers.tsx', 'src/landing/developersFaq.ts', 'src/landing/developers.css', 'src/developer/setup.ts', 'src/landing/worlds.tsx', ...shared],
    crumb: tx(lang, 'seo.developers.crumb'),
    faq: developersFaqFor(lang),
  },
  // the public API reference: every tool and route, from developer/apiReference.ts
  {
    ...at(lang, '/docs/api'),
    page: 'api-docs',
    title: tx(lang, 'seo.apiDocs.title'),
    description: tx(lang, 'seo.apiDocs.description'),
    sources: ['src/landing/ApiDocs.tsx', 'src/developer/apiReference.ts', 'src/developer/setup.ts', 'src/landing/developers.css', 'src/landing/worlds.tsx', ...shared],
    crumb: tx(lang, 'seo.apiDocs.crumb'),
  },
  // "What you can make": the one list of the "Made for" pages and guides
  {
    ...at(lang, '/make'),
    page: 'make-list',
    title: tx(lang, 'seo.list.title'),
    description: tx(lang, 'seo.list.description'),
    sources: ['src/landing/WhatYouCanMake.tsx', 'src/landing/footerLinks.ts', 'src/landing/made/pages.ts', ...doc],
    crumb: tx(lang, 'seo.list.crumb'),
  },
  // the game table (table/): the room to play in, for anyone
  {
    ...at(lang, '/table'),
    page: 'table',
    title: tx(lang, 'seo.table.title'),
    description: tx(lang, 'seo.table.description'),
    sources: ['src/table/TablePage.tsx', 'src/table/Room.tsx', 'src/table/ready/index.ts', ...doc],
    crumb: tx(lang, 'seo.table.crumb'),
  },
  // the "Made for" pages (landing/made), one content file each
  ...madePagesFor(lang).map((m) => madeRoute(lang, m)),
] as PublicRoute[]);

/** The English pages (the server's PUBLIC_PAGES are pinned to these paths). */
export const PUBLIC_ROUTES: readonly PublicRoute[] = publicRoutes('en');
/** Every public page in every language: the prerender, the sitemap and robots.txt. */
export const ALL_PUBLIC_ROUTES: readonly PublicRoute[] = LANGS.flatMap((l) => publicRoutes(l));

/**
 * Drafts: prerendered so they can be looked at (vite preview, screenshots), but not public yet. They are not in
 * PUBLIC_ROUTES, so the sitemap, robots.txt and the server's PUBLIC_PAGES leave them out, and their head says
 * noindex. Now: the GEO answer pages on the "Made for" template (landing/made/pages.ts DRAFT_MADE_PAGES), while they
 * are being made.
 */
export const draftRoutes = (lang: Lang): readonly PublicRoute[] => [...draftMadePagesFor(lang).map((m) => madeRoute(lang, m, true)), madeForYouRoute(lang)];

/**
 * "A track made for your next video" (landing/MadeForYou.tsx): the by-hand offer. Prerendered like a draft (noindex,
 * in no sitemap, robots.txt or public list) and answered only while the server's switch is on
 * (SHAWARMA_MADE_FOR_YOU=on, server/src/http/appStatic.ts FLAG_PAGES); with it off the address is a 404.
 */
export const MADE_FOR_YOU_PATH = '/made-for-you';
export function madeForYouRoute(lang: Lang): PublicRoute {
  return {
    ...at(lang, MADE_FOR_YOU_PATH),
    page: 'made-for-you',
    title: tx(lang, 'seo.madeForYou.title'),
    description: tx(lang, 'seo.madeForYou.description'),
    sources: ['src/landing/MadeForYou.tsx', 'src/landing/madeForYou.css', ...doc],
    draft: true,
  };
}
export const DRAFT_ROUTES: readonly PublicRoute[] = draftRoutes('en');
export const ALL_DRAFT_ROUTES: readonly PublicRoute[] = LANGS.flatMap((l) => draftRoutes(l));

/**
 * The page the server sends, with a 404 status, for an address that is none of ours. Not a public route:
 * no sitemap entry, no canonical, and noindex.
 */
export const notFoundRoute = (lang: Lang): PublicRoute => ({
  ...at(lang, '/404'),
  page: 'not-found',
  title: tx(lang, 'seo.notFound.title'),
  description: tx(lang, 'seo.notFound.description'),
  sources: ['src/landing/NotFound.tsx', ...doc],
});
export const NOT_FOUND_ROUTE: PublicRoute = notFoundRoute('en');

export const SITE_NAME = 'Shawarma';
/** The public site's paper (landing.css): theme-color, manifest colours and the social image background. */
export const DEFAULT_PUBLIC_URL = 'http://localhost:8787';
/** Where "Continue with Google" goes on the prerendered landing page (part 5's route). */
export const SIGN_IN_HREF = '/auth/google';
export const OG_IMAGE = { path: '/og.png', width: 1200, height: 630 };
export const ogImageAlt = (lang: Lang) => tx(lang, 'seo.ogImage.alt');

/** PUBLIC_URL as an origin (plus optional base path) without a trailing slash; throws on a bad value. */
export function normalizePublicUrl(raw: string | undefined): string {
  const value = raw?.trim() || DEFAULT_PUBLIC_URL;
  let u: URL;
  try { u = new URL(value); } catch { throw new Error(`PUBLIC_URL is not a URL: "${value}". Set it to the site's address, e.g. https://shawarma.example`); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error(`PUBLIC_URL must start with https:// (got "${value}")`);
  if (u.search || u.hash) throw new Error(`PUBLIC_URL must not have a query or fragment (got "${value}")`);
  return `${u.origin}${u.pathname}`.replace(/\/+$/, '');
}

/** The absolute URL of a site path under the normalised PUBLIC_URL. */
export function absoluteUrl(publicUrl: string, path: string): string {
  return path === '/' ? `${publicUrl}/` : `${publicUrl}${path}`;
}
