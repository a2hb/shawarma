// The footer of every public page (landing/DocPage.tsx Footer). The footer listed every "Made for" page by job (31
// links, 879 px on a phone); those pages now live on one list page, "What you can make" (LIST_PATH,
// landing/WhatYouCanMake.tsx), so each stays 2 clicks from home. The pages' names come from the pages themselves.
// footerLinks.test.ts checks the 12 links and that the list page reaches every page exactly once.
import { SOURCE_URL, type LandingLinks } from './contact';
import { href, lang, t } from '../i18n';
import { MADE_PAGES, madePagesFor } from './made/pages';

/** `machine`: a page a machine makes; the server takes the link out while the page does not exist (server/src/machines/presence.ts). */
export interface FooterLink { href: string; name: string; external?: boolean; machine?: 'daily' | 'library' }
export interface FooterGroup { title: string; links: FooterLink[] }
export interface ListGroup extends FooterGroup { id: string; line: string }

/** Every page the list page must reach. */
export const MADE_FOR_PATHS: readonly string[] = MADE_PAGES.map((p) => p.path);

/** "What you can make": the list of those pages. */
export const LIST_PATH = '/make';

/** The home page's parts the footer jumps to (ids in landing/Landing.tsx; a test in seo/seo.test.ts keeps them real). */
export const HOME_ANCHORS = { make: 'ld-title', examples: 'hm-hear', how: 'hm-how', questions: 'faq' } as const;

function pages(...paths: string[]): FooterLink[] {
  // the pages' names in the page's language (read while rendering, never at import)
  const names = new Map<string, string>(madePagesFor(lang()).map((p) => [p.path, p.name]));
  return paths.map((path) => {
    const name = names.get(path);
    if (!name) throw new Error(`no "Made for" page at ${path}`);
    return { href: href(path), name };
  });
}

/** The footer's four groups: 14 links. */
export function footerGroups(links: LandingLinks): FooterGroup[] {
  const home = (id: string) => `${links.home}#${id}`;
  return [
    { title: t('site.foot.make'), links: [
      { href: home(HOME_ANCHORS.make), name: t('site.foot.makeTrack') },
      { href: href(LIST_PATH), name: t('site.list.title') },
      { href: links.pricing, name: t('site.nav.pricing') },
    ] },
    { title: t('site.foot.learn'), links: [
      { href: home(HOME_ANCHORS.how), name: t('site.foot.how') },
      { href: links.learn, name: t('site.nav.learn') },
      { href: links.developers, name: t('site.foot.developers') },
    ] },
    // the daily track and the library grow by themselves: people and search engines reach each new track from every page
    { title: t('site.foot.listen'), links: [
      { href: home(HOME_ANCHORS.examples), name: t('site.foot.examples') },
      { href: href('/daily'), name: t('site.foot.daily'), machine: 'daily' },
      { href: href('/library'), name: t('site.foot.library'), machine: 'library' },
    ] },
    { title: t('site.foot.help'), links: [
      { href: home(HOME_ANCHORS.questions), name: t('site.foot.questions') },
      { href: links.contact, name: t('site.nav.contact') },
      { href: links.privacy, name: t('site.nav.privacy') },
      { href: links.terms, name: t('site.nav.terms') },
      { href: SOURCE_URL, name: t('site.foot.source'), external: true },
    ] },
  ];
}

/** Six pages to go on to from a page: its group's next ones on the list page (five at most), one of our tools that fits it,
 *  and music pages of the other groups to fill up. Every page gets links from its neighbours, and no two pages carry the same list (the whole list on every page made them half alike). */
export function relatedPaths(path: string): string[] {
  const groups = listGroups().map((g) => ({ id: g.id, paths: g.links.map((l) => l.href) }));
  const own = groups.find((g) => g.paths.includes(href(path))) ?? groups[0];
  const at = Math.max(0, own.paths.indexOf(href(path)));
  const near = [...own.paths.slice(at + 1), ...own.paths.slice(0, at)].filter((p) => p !== href(path));
  // the rest from the other music groups, in turns, so a small group's pages are reached from the big ones too
  const music = groups.filter((g) => g.id !== 'tools' && g !== own);
  const turn = (i: number) => music[(at + i) % music.length].paths;
  const next = Array.from({ length: 6 }, (_, i) => turn(i)[(at + Math.floor(i / music.length)) % turn(i).length]);
  const tool = { games: '/tools/seamless-loop', moods: '/tools/drum-pattern', tools: '/table' }[own.id] ?? '/tools/music-length';
  return [...new Set([...near.filter((p) => p !== href(tool)).slice(0, 5), href(tool), ...next])].filter((p) => p !== href(path)).slice(0, 6);
}

/** The list page's four groups. A new "Made for" page goes into one of them (the test fails until it does). */
export function listGroups(): ListGroup[] {
  return [
    { id: 'videos', title: t('site.list.videos'), line: t('site.list.videosLine'), links: pages('/make/video-background-music', '/make/cinematic-music') },
    { id: 'games', title: t('site.list.games'), line: t('site.list.gamesLine'), links: [{ href: href('/table'), name: t('table.name') }, ...pages('/make/game-music', '/make/chiptune-music', '/make/dnd-music', '/make/horror-music')] },
    { id: 'moods', title: t('site.list.moods'), line: t('site.list.moodsLine'), links: pages('/make/lofi-study-music', '/make/synthwave-music', '/make/arabic-music') },
    { id: 'tools', title: t('site.list.tools'), line: t('site.list.toolsLine'), links: pages('/tools/seamless-loop', '/tools/music-length', '/tools/loudness', '/tools/drum-pattern', '/tools/chord-progression', '/tools/loop-maker', '/make/music-with-stems', '/guides/claude-music', '/suno-alternative') },
  ];
}
