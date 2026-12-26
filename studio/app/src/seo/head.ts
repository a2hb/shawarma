// The per-page <head> tags of the prerendered public pages: title, description, canonical, Open Graph,
// Twitter card, the font preload and JSON-LD (the app and its FAQ on the landing page, breadcrumbs under /learn). Pure strings, so tests can read them.
import { LANGS, localePath, OG_LOCALES, splitLangPath, type Lang } from '@shawarma/shared';
import { faqFor } from '../landing/faq';
import { DEFAULT_PRICES } from '../landing/proPrices';
import { OPERATOR } from '../landing/operator';
import { tIn } from '../i18n';
import { absoluteUrl, OG_IMAGE, ogImageAlt, SITE_NAME, type PublicRoute } from './routes';

/** The address of a page's markdown copy (seo/markdown.ts writes it): /index.md for the home page, /ar/index.md for the Arabic one. */
export const markdownPath = (path: string) => (path === '/' ? '/index.md' : path === '/ar' ? '/ar/index.md' : `${path}.md`);

/**
 * The page in every language, for <link rel="alternate" hreflang>: en, ar, and x-default (English, where a visitor
 * whose language is neither lands).
 */
export function alternates(route: PublicRoute, publicUrl: string): { hreflang: string; href: string }[] {
  const of = (l: Lang) => absoluteUrl(publicUrl, localePath(l, route.basePath));
  return [...LANGS.map((l) => ({ hreflang: l, href: of(l) })), { hreflang: 'x-default', href: of('en') }];
}

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]);

const meta = (attr: 'name' | 'property', key: string, content: string) =>
  `<meta ${attr}="${key}" content="${escapeHtml(content)}" />`;

/** schema.org data for the landing page: the app (Free, and Pro monthly or yearly) and who makes it. */
export function landingJsonLd(publicUrl: string, description: string, lang: Lang = 'en'): object {
  const home = absoluteUrl(publicUrl, localePath(lang, '/'));
  const pricing = absoluteUrl(publicUrl, localePath(lang, '/pricing'));
  const org = { '@type': 'Organization', '@id': `${absoluteUrl(publicUrl, '/')}#organization`, name: OPERATOR, url: absoluteUrl(publicUrl, '/') };
  return {
    '@context': 'https://schema.org',
    '@graph': [
      org,
      {
        '@type': 'SoftwareApplication',
        '@id': `${home}#app`,
        name: SITE_NAME,
        url: home,
        description,
        applicationCategory: 'MusicApplication',
        operatingSystem: 'Web',
        inLanguage: lang,
        browserRequirements: tIn(lang, 'seo.jsonld.browser'),
        image: absoluteUrl(publicUrl, OG_IMAGE.path),
        offers: [
          { '@type': 'Offer', name: 'Free', description: tIn(lang, 'seo.jsonld.free'), price: '0', priceCurrency: 'USD', url: home },
          { '@type': 'Offer', name: tIn(lang, 'seo.jsonld.proMonthly'), description: tIn(lang, 'seo.jsonld.pro'), price: String(DEFAULT_PRICES.month), priceCurrency: 'USD', url: pricing },
          { '@type': 'Offer', name: tIn(lang, 'seo.jsonld.proYearly'), description: tIn(lang, 'seo.jsonld.pro'), price: String(DEFAULT_PRICES.year), priceCurrency: 'USD', url: pricing },
        ],
        publisher: { '@id': org['@id'] },
      },
      // the questions and answers shown in full on the page (landing/faq.ts)
      {
        '@type': 'FAQPage',
        '@id': `${home}#faq`,
        mainEntity: faqFor(lang).map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
      },
    ],
  };
}

/** Home > Learn (> the guide) for the pages under /learn, Home > Developers > API reference for /docs/api, Home > the page
 *  for every other page with a short name (`crumb`); null for the rest (home, the legal pages, contact). */
export function breadcrumbJsonLd(route: PublicRoute, publicUrl: string): object | null {
  const api = route.page === 'api-docs';
  const learn = route.basePath === '/learn' || route.basePath.startsWith('/learn/');
  if (!learn && !route.crumb) return null;
  const l = route.lang;
  const trail = [
    { name: tIn(l, 'seo.crumb.home'), path: localePath(l, '/') },
    ...(api ? [{ name: tIn(l, 'seo.crumb.developers'), path: localePath(l, '/developers') }] : learn ? [{ name: tIn(l, 'seo.crumb.learn'), path: localePath(l, '/learn') }] : []),
    ...(route.basePath === '/learn' ? [] : [{ name: route.crumb ?? route.title, path: route.path }]),
  ];
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: trail.map((t, i) => ({ '@type': 'ListItem', position: i + 1, name: t.name, item: absoluteUrl(publicUrl, t.path) })),
  };
}

/** A page's questions as FAQPage (the "Made for" pages show every one in full). */
export function faqJsonLd(route: PublicRoute, publicUrl: string): object | null {
  if (!route.faq?.length) return null;
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    '@id': `${absoluteUrl(publicUrl, route.path)}#faq`,
    mainEntity: route.faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
  };
}

/** A file tool (landing/filetools) as what it is: a free web app that runs in the browser. Nothing here that the page does not say. */
export function toolJsonLd(route: PublicRoute, publicUrl: string): object | null {
  if (!route.tool) return null;
  const url = absoluteUrl(publicUrl, route.path);
  return {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    '@id': `${url}#tool`,
    name: route.crumb,
    url,
    description: route.description,
    applicationCategory: 'MultimediaApplication',
    operatingSystem: 'Any',
    browserRequirements: tIn(route.lang, 'seo.jsonld.browser'),
    inLanguage: route.lang,
    isAccessibleForFree: true,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
  };
}

/** JSON for a <script> element: no "</script>" or "<!--" can end it early. */
export const scriptJson = (data: unknown) => JSON.stringify(data).replace(/</g, '\\u003c');

export interface HeadOptions {
  /** Built URL of the Geist woff2 to preload (dist/assets/...), when known. */
  fontHref?: string;
  /** Arabic pages: the built URLs of the IBM Plex Sans Arabic weights to preload (tokens.css): `text` on every Arabic page (the
   *  body and the titles), `hero` too on the home page (its big first words). English pages preload none of them. */
  arFonts?: { text: readonly string[]; hero: readonly string[] };
  /** A page's own style file (its built URL), for a page whose styles are not in the site's one: the game table. */
  styles?: Partial<Record<PublicRoute['page'], string>>;
}

const preload = (href: string) => `<link rel="preload" href="${escapeHtml(href)}" as="font" type="font/woff2" crossorigin />`;

/** The font preloads of a page: the Latin face, and on Arabic pages the Arabic faces its first screen uses. */
export function fontPreloads(route: Pick<PublicRoute, 'lang' | 'page'>, opts: HeadOptions): string[] {
  const ar = route.lang === 'ar' && opts.arFonts ? [...opts.arFonts.text, ...(route.page === 'landing' ? opts.arFonts.hero : [])] : [];
  return [opts.fontHref, ...ar].filter((h): h is string => Boolean(h)).map(preload);
}

export function headTags(route: PublicRoute, publicUrl: string, opts: HeadOptions = {}): string {
  const font = fontPreloads(route, opts).join('\n    ');
  if (route.page === 'not-found') {
    // not a page of ours: no canonical, no social card, kept out of search results
    return [`<title>${escapeHtml(route.title)}</title>`, meta('name', 'description', route.description), meta('name', 'robots', 'noindex'), font]
      .filter(Boolean).join('\n    ');
  }
  const url = absoluteUrl(publicUrl, route.path);
  const image = absoluteUrl(publicUrl, OG_IMAGE.path);
  const crumbs = breadcrumbJsonLd(route, publicUrl);
  const faq = faqJsonLd(route, publicUrl);
  const tool = toolJsonLd(route, publicUrl);
  const tags = [
    `<title>${escapeHtml(route.title)}</title>`,
    meta('name', 'description', route.description),
    // a draft is kept out of search until it goes live: noindex, and no canonical
    route.draft ? meta('name', 'robots', 'noindex') : `<link rel="canonical" href="${escapeHtml(url)}" />`,
    // the page's markdown copy, for AI readers (a draft has none until it goes live)
    !route.draft && `<link rel="alternate" type="text/markdown" href="${escapeHtml(absoluteUrl(publicUrl, markdownPath(route.path)))}" />`,
    // the daily track's feed (server/src/feeds/), named on the home pages; the daily and library pages name it themselves
    (route.path === '/' || route.path === '/ar') && `<link rel="alternate" type="application/rss+xml" title="${escapeHtml(tIn(splitLangPath(route.path).lang, 'seo.feedTitle'))}" href="${escapeHtml(absoluteUrl(publicUrl, localePath(splitLangPath(route.path).lang, '/daily/feed.xml')))}" />`,
    // the same page in the other language (and x-default: English)
    ...(route.draft ? [] : alternates(route, publicUrl).map((a) => `<link rel="alternate" hreflang="${a.hreflang}" href="${escapeHtml(a.href)}" />`)),
    font,
    opts.styles?.[route.page] && `<link rel="stylesheet" crossorigin href="${escapeHtml(opts.styles[route.page]!)}" />`,
    meta('property', 'og:type', 'website'),
    meta('property', 'og:site_name', SITE_NAME),
    meta('property', 'og:title', route.title),
    meta('property', 'og:description', route.description),
    meta('property', 'og:url', url),
    meta('property', 'og:image', image),
    meta('property', 'og:image:type', 'image/png'),
    meta('property', 'og:image:width', String(OG_IMAGE.width)),
    meta('property', 'og:image:height', String(OG_IMAGE.height)),
    meta('property', 'og:image:alt', ogImageAlt(route.lang)),
    meta('property', 'og:locale', OG_LOCALES[route.lang]),
    ...LANGS.filter((l) => l !== route.lang).map((l) => meta('property', 'og:locale:alternate', OG_LOCALES[l])),
    meta('name', 'twitter:card', 'summary_large_image'),
    meta('name', 'twitter:title', route.title),
    meta('name', 'twitter:description', route.description),
    meta('name', 'twitter:image', image),
    meta('name', 'twitter:image:alt', ogImageAlt(route.lang)),
    route.page === 'landing' &&
      `<script type="application/ld+json">${scriptJson(landingJsonLd(publicUrl, route.description, route.lang))}</script>`,
    crumbs && `<script type="application/ld+json">${scriptJson(crumbs)}</script>`,
    faq && `<script type="application/ld+json">${scriptJson(faq)}</script>`,
    tool && `<script type="application/ld+json">${scriptJson(tool)}</script>`,
  ];
  return tags.filter(Boolean).join('\n    ');
}
