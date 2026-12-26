// Renders the public pages to static HTML at build time (scripts/prerender.mjs loads this through Vite).
// The pages need no JavaScript: links are plain anchors and the sign-in button goes to the server.
import { renderToString } from 'react-dom/server';
import { defaultLinks } from '../landing/contact';
import { Landing } from '../landing/Landing';
import { Contact } from '../landing/ContactPage';
import { Pricing } from '../landing/Pricing';
import { Privacy } from '../landing/Privacy';
import { Terms } from '../landing/Terms';
import { NotFound } from '../landing/NotFound';
import { WhatYouCanMake } from '../landing/WhatYouCanMake';
import { TablePage } from '../table/TablePage';
import { Developers } from '../landing/Developers';
import { ApiDocs } from '../landing/ApiDocs';
import { CheatSheet } from '../landing/learn/CheatSheet';
import { DrumPatterns } from '../landing/learn/DrumPatterns';
import { Examples } from '../landing/learn/Examples';
import { LearnIndex } from '../landing/learn/LearnIndex';
import { Tutorial } from '../landing/learn/Tutorial';
import { MadePage } from '../landing/made/MadePage';
import { MadeForYou } from '../landing/MadeForYou';
import { draftMadePagesFor, madePagesFor } from '../landing/made/pages';
import { setLang } from '../i18n';
import { localePath, type Lang } from '@shawarma/shared';
import { SiteContext } from '../landing/site';
import { headTags, type HeadOptions } from './head';
import { ALL_DRAFT_ROUTES, ALL_PUBLIC_ROUTES, SIGN_IN_HREF, type PublicPage, type PublicRoute } from './routes';

export { ALL_DRAFT_ROUTES, ALL_PUBLIC_ROUTES, DRAFT_ROUTES, NOT_FOUND_ROUTE, PUBLIC_ROUTES, notFoundRoute, normalizePublicUrl } from './routes';
export { robotsTxt, sitemapXml } from './crawl';

/**
 * SHAWARMA_COMING_SOON=1 at build time: the pages before the editor opens (served on their own, no
 * server): "Notify me" instead of sign-in (landing/SoonForms.tsx).
 */
export const comingSoonBuild = (env: NodeJS.ProcessEnv = process.env) => env.SHAWARMA_COMING_SOON === '1';

/** One page's body. `path` is the page's path without /ar; `lang` sets the words (one language per render). */
export function renderBody(page_: PublicPage, comingSoon = comingSoonBuild(), path?: string, lang: Lang = 'en'): string {
  setLang(lang);
  const links = defaultLinks;
  // an Arabic page's sign-in comes back to the Arabic studio
  const signIn = lang === 'en' ? SIGN_IN_HREF : `${SIGN_IN_HREF}?return=${encodeURIComponent(localePath(lang, '/'))}`;
  const site = { comingSoon, signInHref: signIn, path: path === undefined ? undefined : localePath(lang, path) };
  const page = (() => {
    switch (page_) {
      case 'landing': return <Landing signInHref={signIn} links={links} comingSoon={comingSoon} />;
      case 'pricing': return <Pricing signInHref={signIn} links={links} comingSoon={comingSoon} />;
      case 'privacy': return <Privacy links={links} />;
      case 'terms': return <Terms links={links} />;
      case 'contact': return <Contact links={links} />;
      case 'learn': return <LearnIndex links={links} />;
      case 'learn-tutorial': return <Tutorial links={links} />;
      case 'learn-drums': return <DrumPatterns links={links} />;
      case 'learn-cheat-sheet': return <CheatSheet links={links} />;
      case 'learn-examples': return <Examples links={links} />;
      case 'made': {
        const m = [...madePagesFor(lang), ...draftMadePagesFor(lang)].find((x) => x.path === path);
        if (!m) throw new Error(`no "Made for" page at ${path}`);
        return <MadePage page={m} links={links} />;
      }
      case 'make-list': return <WhatYouCanMake links={links} />;
      case 'table': return <TablePage links={links} />;
      case 'developers': return <Developers links={links} />;
      case 'api-docs': return <ApiDocs links={links} />;
      case 'made-for-you': return <MadeForYou links={links} />;
      case 'not-found': return <NotFound links={links} />;
    }
  })();
  return renderToString(<SiteContext.Provider value={site}>{page}</SiteContext.Provider>);
}

export const HEAD_SLOT = '<!--seo-head-->';
export const BODY_SLOT = '<!--seo-body-->';

/** The built site template (dist/site/index.html before prerendering) filled in for one route. */
export function renderPage(template: string, route: PublicRoute, publicUrl: string, opts: HeadOptions = {}): string {
  if (!template.includes(HEAD_SLOT) || !template.includes(BODY_SLOT)) throw new Error('site template is missing the <!--seo-head--> or <!--seo-body--> slot');
  return template
    .replace(/<html lang="en"/, `<html lang="${route.lang}" dir="${route.lang === 'ar' ? 'rtl' : 'ltr'}"`)
    .replace(HEAD_SLOT, () => headTags(route, publicUrl, opts))
    .replace(BODY_SLOT, () => renderBody(route.page, comingSoonBuild(), route.basePath, route.lang));
}

export const routeFor = (path: string) => [...ALL_PUBLIC_ROUTES, ...ALL_DRAFT_ROUTES].find((r) => r.path === path);
