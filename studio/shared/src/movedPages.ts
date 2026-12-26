import { localePath, splitLangPath, type Lang } from './i18n';

/**
 * Old addresses of public pages -> where they live now. One list for the server, which answers each with a 301
 * (server/src/http/appStatic.ts), and for robots.txt, which must let crawlers in to see it (studio/app/src/seo/crawl.ts).
 * The paths are without the language: /ar/<old> goes to /ar/<new>, and <old>.md to <new>.md (movedTo). Never take one
 * out: links and search results keep old addresses for years. Never let one point at another old address.
 */
export const MOVED_PAGES: Readonly<Record<string, string>> = {
  '/learn/strudel-tutorial': '/learn/tutorial',
  '/learn/strudel-drum-patterns': '/learn/drum-patterns',
  '/learn/strudel-cheat-sheet': '/learn/cheat-sheet',
  // near-equal pages folded into the strongest one of their group (50 pages a language became 32)
  '/make/game-menu-music': '/make/game-music',
  '/make/level-complete-music': '/make/game-music',
  '/make/youtube-video-music': '/make/video-background-music',
  '/make/tiktok-music': '/make/video-background-music',
  '/make/ramadan-video-music': '/make/video-background-music',
  '/make/podcast-intro-music': '/make/video-background-music',
  '/make/ambient-music': '/make/lofi-study-music',
  '/make/meditation-music': '/make/lofi-study-music',
  '/make/study-with-me-music': '/make/lofi-study-music',
  '/make/maqsum-beat': '/make/arabic-music',
  '/make/khaleeji-beat': '/make/arabic-music',
  '/make/hijaz-melody': '/make/arabic-music',
  '/guides/change-one-instrument': '/make/music-with-stems',
  '/guides/download-ai-music': '/suno-alternative',
  '/udio-alternative': '/suno-alternative',
  '/guides/music-mcp-server': '/developers',
  '/learn/halloween-party-music': '/make/horror-music',
  '/learn/course': '/learn',
  '/learn/commands': '/learn',
};

/** Where an old address lives now, in the same language and form (a page, or its markdown copy); null when it never moved. */
export function movedTo(pathname: string): string | null {
  const md = pathname.endsWith('.md') ? '.md' : '';
  const { lang, path } = splitLangPath(md ? pathname.slice(0, -md.length) : pathname);
  if (!Object.hasOwn(MOVED_PAGES, path)) return null;
  return localePath(lang, MOVED_PAGES[path]) + md;
}

/** Every old address in every language, without the markdown copies. */
export const movedPaths = (langs: readonly Lang[]): string[] => langs.flatMap((l) => Object.keys(MOVED_PAGES).map((p) => localePath(l, p)));
