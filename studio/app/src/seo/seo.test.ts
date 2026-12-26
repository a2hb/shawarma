import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { MOVED_PATHS, robotsTxt, sitemapXml } from './crawl';
import { renderPage } from './render';
import { setLang } from '../i18n';
import { DRAFT_ROUTES, normalizePublicUrl, NOT_FOUND_ROUTE, ALL_PUBLIC_ROUTES, PUBLIC_ROUTES } from './routes';
import { signInErrorMessage } from './signInError';
import { renderBody } from './render';
import { escapeHtml } from './head';
import { MADE_PAGES } from '../landing/made/pages';
import { HOME_ANCHORS, LIST_PATH, MADE_FOR_PATHS } from '../landing/footerLinks';
import { pageMarkdown } from './markdown';
import { faqFor } from '../landing/faq';
import { site as en } from '../i18n/en/site';
import { CREDITS, OWN_IT } from '../landing/made/types';

const template = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../site/index.html'), 'utf8');
const BASE = 'https://shawarma.example';
const head = (html: string) => html.slice(0, html.indexOf('</head>'));
const attr = (html: string, re: RegExp) => html.match(re)?.[1];

describe.each(PUBLIC_ROUTES)('prerendered $path', (route) => {
  const html = renderPage(template, route, BASE, { fontHref: '/assets/Geist-Variable-x.woff2' });
  const h = head(html);
  const url = route.path === '/' ? `${BASE}/` : `${BASE}${route.path}`;

  test('head: title, description, canonical, lang, viewport, theme colour from the theme script', () => {
    expect(html).toMatch(/^<!doctype html>\n<html lang="en"/);
    expect(h).toContain(`<title>${escapeHtml(route.title)}</title>`);
    expect(attr(h, /<meta name="description" content="([^"]+)"/)).toBe(escapeHtml(route.description));
    expect(attr(h, /<link rel="canonical" href="([^"]+)"/)).toBe(url);
    expect(h).toContain('<meta name="viewport" content="width=device-width, initial-scale=1, interactive-widget=resizes-content" />');
    // the colour comes from the theme (public/theme.js fills it from the --bg token before the page draws)
    expect(h).toContain('<meta name="theme-color" />');
    expect(h).toContain('<script src="/theme.js"></script>');
    // the experiment split (public/x.js) runs before the page draws too
    expect(h).toContain('<script src="/x.js"></script>');
    expect(h).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    expect(h).not.toContain('noindex');
    expect(h).toContain('<link rel="preload" href="/assets/Geist-Variable-x.woff2" as="font" type="font/woff2" crossorigin />');
  });

  test('head: Open Graph and Twitter card', () => {
    const og = (p: string) => attr(h, new RegExp(`<meta property="og:${p}" content="([^"]+)"`));
    const tw = (p: string) => attr(h, new RegExp(`<meta name="twitter:${p}" content="([^"]+)"`));
    expect(og('title')).toBe(escapeHtml(route.title));
    expect(og('description')).toBe(escapeHtml(route.description));
    expect(og('url')).toBe(url);
    expect(og('image')).toBe(`${BASE}/og.png`);
    expect(og('type')).toBe('website');
    expect(og('site_name')).toBe('Shawarma');
    expect(tw('card')).toBe('summary_large_image');
    expect(tw('image')).toBe(`${BASE}/og.png`);
  });

  test('body: the page content, no app bundle, slots filled', () => {
    expect(html).not.toContain('<!--seo-');
    expect(html).toMatch(/<div id="root"><div class="landing[ "]/);
    expect(html).toMatch(/<h1[^>]*>(?:[^<]|<br\s*\/?>|<span[^>]*>|<\/span>|<!-- -->)+<\/h1>/);
    expect(html.match(/<h1[\s>]/g), 'one h1').toHaveLength(1);
    expect(html).not.toMatch(/main\.tsx|codemirror|strudel\//i);
    expect(html).toContain('<a href="/privacy">Privacy</a>');
  });
});

const isLearn = (path: string) => path === '/learn' || path.startsWith('/learn/');
/** The "Made for" pages, in MADE_PAGES' order. */
const MADE_PATHS = [
  '/suno-alternative', '/make/dnd-music', '/make/game-music', '/make/chiptune-music', '/make/synthwave-music', '/make/lofi-study-music',
  '/make/horror-music', '/make/cinematic-music', '/make/video-background-music', '/make/music-with-stems',
  '/tools/drum-pattern', '/tools/chord-progression', '/tools/loop-maker', '/guides/claude-music', '/make/arabic-music',
  // the tools for the visitor's own files
  '/tools/seamless-loop', '/tools/music-length', '/tools/loudness',
];

test('titles and descriptions: unique, short enough for results pages, no "REPL"', () => {
  for (const r of PUBLIC_ROUTES) {
    expect(r.title.length, r.title).toBeLessThan(60);
    expect(r.description.length, r.path).toBeLessThan(155);
    expect(r.title).not.toMatch(/repl/i);
  }
  expect(new Set(PUBLIC_ROUTES.map((r) => r.title)).size).toBe(PUBLIC_ROUTES.length);
  expect(new Set(PUBLIC_ROUTES.map((r) => r.description)).size).toBe(PUBLIC_ROUTES.length);
  expect(PUBLIC_ROUTES[0].title).toMatch(/\bAI\b/);
});

test('the three Strudel guides: the name in the title (under 60), description (under 155), h1 and intro', () => {
  for (const path of ['/learn/cheat-sheet', '/learn/drum-patterns', '/learn/tutorial']) {
    const r = PUBLIC_ROUTES.find((x) => x.path === path)!;
    expect(r.title, path).toMatch(/\bStrudel\b/);
    expect(r.title.length, r.title).toBeLessThan(60);
    expect(r.description, path).toMatch(/\bStrudel\b/);
    expect(r.description.length, path).toBeLessThan(155);
    const html = renderPage(template, r, BASE);
    expect(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1], path).toMatch(/\bStrudel\b/);
    expect(html.match(/<p class="ld-lede">([\s\S]*?)<\/p>/)?.[1], path).toMatch(/\bStrudel\b/);
    // a name only: no link to Strudel's site
    expect(html, path).not.toMatch(/href="[^"]*strudel[^"]*"/i);
  }
});

test('JSON-LD: the app, its FAQ and its operator on the landing page; breadcrumbs on every page with a place in the site; none on the legal pages', () => {
  const pages = PUBLIC_ROUTES.map((r) => [r, renderPage(template, r, BASE)] as const);
  const [, landing] = pages[0];
  for (const [r, d] of pages.filter(([x]) => ['privacy', 'terms', 'contact'].includes(x.page))) expect(d, r.path).not.toContain('application/ld+json');
  // Home > the page
  for (const page of ['pricing', 'developers', 'make-list', 'table']) {
    const [r, d] = pages.find(([x]) => x.page === page)!;
    const crumbs = [...d.matchAll(/<script type="application\/ld\+json">(.+?)<\/script>/g)].map((m) => JSON.parse(m[1])).find((x) => x['@type'] === 'BreadcrumbList');
    expect(crumbs.itemListElement.map((i: { item: string }) => i.item), page).toEqual([`${BASE}/`, `${BASE}${r.path}`]);
  }
  // the API reference: Home > Developers > API reference
  const [, api] = pages.find(([r]) => r.page === 'api-docs')!;
  const apiCrumbs = JSON.parse(api.match(/<script type="application\/ld\+json">(.+?)<\/script>/)![1]);
  expect(apiCrumbs.itemListElement.map((i: { item: string }) => i.item)).toEqual([`${BASE}/`, `${BASE}/developers`, `${BASE}/docs/api`]);
  const json = landing.match(/<script type="application\/ld\+json">(.+?)<\/script>/)?.[1];
  const graph = JSON.parse(json!)['@graph'];
  const appLd = graph.find((n: { '@type': string }) => n['@type'] === 'SoftwareApplication');
  const org = graph.find((n: { '@type': string }) => n['@type'] === 'Organization');
  expect(appLd).toMatchObject({ name: 'Shawarma', applicationCategory: 'MusicApplication', operatingSystem: 'Web', url: `${BASE}/` });
  expect(appLd.description).toBeTruthy();
  expect(appLd.offers.map((o: { name: string; price: string }) => [o.name, o.price])).toEqual([['Free', '0'], ['Pro monthly', '12'], ['Pro yearly', '120']]);
  expect(org).toMatchObject({ name: 'Example Operator', url: `${BASE}/` });
  expect(landing).toContain('href="/auth/google"');
  // FAQPage: every question and answer is also on the page, in full
  const faq = graph.find((n: { '@type': string }) => n['@type'] === 'FAQPage');
  expect(faq.mainEntity.length).toBeGreaterThanOrEqual(4);
  const text = landing.replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  for (const q of faq.mainEntity) {
    expect(text).toContain(`<dt>${q.name}</dt>`);
    expect(text).toContain(`<dd>${q.acceptedAnswer.text}</dd>`);
  }
  // breadcrumbs: Home > Learn > the guide
  for (const [r, d] of pages.filter(([r]) => isLearn(r.path))) {
    const crumbs = JSON.parse(d.match(/<script type="application\/ld\+json">(.+?)<\/script>/)![1]);
    expect(crumbs['@type']).toBe('BreadcrumbList');
    const items = crumbs.itemListElement.map((i: { item: string }) => i.item);
    expect(items.slice(0, 2)).toEqual([`${BASE}/`, `${BASE}/learn`]);
    expect(items.at(-1)).toBe(`${BASE}${r.path}`);
  }
});

test('the learn pages: linked from every page, linked to each other, each with a way to try Shawarma', () => {
  for (const r of PUBLIC_ROUTES) expect(renderPage(template, r, BASE), r.path).toContain('<a href="/learn">Learn the code</a>');
  const guides = PUBLIC_ROUTES.filter((r) => r.path.startsWith('/learn/'));
  expect(guides.map((r) => r.path)).toEqual(['/learn/tutorial', '/learn/drum-patterns', '/learn/cheat-sheet', '/learn/examples']);
  const index = renderPage(template, PUBLIC_ROUTES.find((r) => r.path === '/learn')!, BASE);
  for (const g of guides) {
    expect(index).toContain(`href="${g.path}"`);
    const html = renderPage(template, g, BASE);
    expect(html, g.path).toContain('href="/auth/google"');
    expect(html, g.path).toContain('Try it in Shawarma');
    for (const other of guides.filter((o) => o !== g)) expect(html, g.path).toContain(`href="${other.path}"`);
  }
  // the five lessons and the chat commands are parts of /learn
  expect(index.match(/<h3>Lesson \d/g)).toHaveLength(5);
  expect(index).toMatch(/<h2 id="chat-commands">Chat commands<\/h2>[\s\S]*data-commands[\s\S]*<h3>[^<]+<\/h3><dl class="ld-command-list">/);
  // the home page points at the guides (its step "Open the code", which linked the cheat sheet)
  const home = renderPage(template, PUBLIC_ROUTES[0], BASE);
  expect(home).toContain('href="/learn"');
  expect([...home.matchAll(/<h2[ >]/g)].length).toBeGreaterThanOrEqual(5);
});

test('5 free changes in the chat are on the home page and on /pricing', () => {
  for (const path of ['/', '/pricing']) {
    const html = renderPage(template, PUBLIC_ROUTES.find((r) => r.path === path)!, BASE);
    expect(html, path).toMatch(/5(<!-- -->)? changes in the chat/);
  }
});

test('/pricing puts a number on Pro\'s chat limit and offers the $10 and $20 top-ups, in English and in Arabic', () => {
  const text = (r: (typeof ALL_PUBLIC_ROUTES)[number]) => renderPage(template, r, BASE).replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const en = text(ALL_PUBLIC_ROUTES.find((r) => r.path === '/pricing')!);
  expect(en).toContain('About 50 changes in the chat a month');
  expect(en).not.toContain('fair monthly limit');
  expect(en).toContain('Need more? A top-up of $10 adds about 40 changes, and $20 adds about 80.');
  expect(en).not.toMatch(/\$5\b/);
  const ar = text(ALL_PUBLIC_ROUTES.find((r) => r.path === '/ar/pricing')!);
  expect(ar).toContain('تقريبًا 50 تعديل في الشات كل شهر');
  expect(ar).not.toContain('بحد شهري معقول');
  expect(ar).toMatch(/\$10.*تقريبًا 40 تعديل.*\$20.*تقريبًا 80/);
  setLang('en');
});

test('robots.txt allows exactly the public pages and disallows the rest', () => {
  const lines = robotsTxt(BASE).split('\n');
  const pageAllows = lines.filter((l) => /^Allow: .*\$$/.test(l) && l !== 'Allow: /sitemap.xml$' && !/\.(md|txt|json)\$$|well-known/.test(l)).map((l) => l.slice('Allow: '.length, -1));
  // every page in both languages (English, then the /ar twins), then the old addresses that forward to one
  expect(pageAllows).toEqual([...ALL_PUBLIC_ROUTES.map((r) => r.path), ...MOVED_PATHS]);
  expect(pageAllows).toContain('/ar');
  expect(pageAllows).toContain('/ar/pricing');
  // the only API a crawler may read: a shared song's public data, which its /s/ page draws from, and the daily track's
  expect(lines.filter((l) => l.startsWith('Allow: ') && !l.endsWith('$')).filter((l) => /^Allow: \/(api|auth|app)\b/.test(l))).toEqual(['Allow: /api/shares/', 'Allow: /api/daily', 'Allow: /api/library', 'Allow: /api/loops/']);
  for (const d of ['/api/', '/auth/', '/app', '/']) expect(lines).toContain(`Disallow: ${d}`);
  expect(lines).toContain(`Sitemap: ${BASE}/sitemap.xml`);
  // the daily track: its pages are indexable and the server lists them in a sitemap of their own
  for (const a of ['Allow: /daily', 'Allow: /ar/daily']) expect(lines).toContain(a);
  expect(lines).toContain(`Sitemap: ${BASE}/daily/sitemap.xml`);
  // the library and the loop packs: published pages are indexable, listed in their own sitemap
  for (const a of ['Allow: /library', 'Allow: /ar/library', 'Allow: /loops/', 'Allow: /ar/loops/']) expect(lines).toContain(a);
  expect(lines).toContain(`Sitemap: ${BASE}/library/sitemap.xml`);
});

test('robots.txt lets crawlers read what the noindex and canonical tags say', () => {
  const lines = robotsTxt(BASE).split('\n');
  // a public page with a query (the /go/ links land on /?from=...): crawled, so its canonical folds it into the page
  for (const r of PUBLIC_ROUTES) expect(lines).toContain(`Allow: ${r.path}?`);
  // shared songs: their pages say noindex until a song has enough plays; blocked, Google indexes the bare URL
  expect(lines).toContain('Allow: /s/');
  // the sitemap itself: Googlebot obeys robots.txt for it too ("Couldn't fetch" in Search Console while blocked)
  expect(lines).toContain('Allow: /sitemap.xml$');
});

test('sitemap.xml lists exactly the public pages with lastmod', () => {
  const lastmods = Object.fromEntries(ALL_PUBLIC_ROUTES.map((r) => [r.path, '2026-10-13']));
  const xml = sitemapXml(BASE, lastmods);
  const en = [
    `${BASE}/`, `${BASE}/pricing`, `${BASE}/privacy`, `${BASE}/terms`, `${BASE}/contact`,
    `${BASE}/learn`, `${BASE}/learn/tutorial`, `${BASE}/learn/drum-patterns`, `${BASE}/learn/cheat-sheet`, `${BASE}/learn/examples`,
    `${BASE}/developers`,
    `${BASE}/docs/api`,
    `${BASE}/make`,
    `${BASE}/table`,
    ...MADE_PATHS.map((p) => `${BASE}${p}`),
  ];
  // the Arabic twins follow, each page with hreflang links to both and x-default (English)
  const ar = en.map((u) => (u === `${BASE}/` ? `${BASE}/ar` : u.replace(BASE, `${BASE}/ar`)));
  expect([...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])).toEqual([...en, ...ar]);
  expect([...xml.matchAll(/<lastmod>2026-10-13<\/lastmod>/g)]).toHaveLength(ALL_PUBLIC_ROUTES.length);
  expect(xml).toContain(`<xhtml:link rel="alternate" hreflang="ar" href="${BASE}/ar/pricing" />`);
  expect(xml).toContain(`<xhtml:link rel="alternate" hreflang="x-default" href="${BASE}/pricing" />`);
  expect(() => sitemapXml(BASE, {})).toThrow(/lastmod/);
});

test('PUBLIC_URL: defaults to the local server, trailing slashes dropped, junk refused', () => {
  expect(normalizePublicUrl(undefined)).toBe('http://localhost:8787');
  expect(normalizePublicUrl(' https://shawarma.example/ ')).toBe('https://shawarma.example');
  expect(() => normalizePublicUrl('shawarma.example')).toThrow(/PUBLIC_URL/);
  expect(() => normalizePublicUrl('ftp://x.example')).toThrow(/PUBLIC_URL/);
});

test('sign-in errors: fixed sentences, never text from the URL', () => {
  expect(signInErrorMessage(null)).toBeNull();
  expect(signInErrorMessage('access_denied')).toMatch(/cancelled/);
  expect(signInErrorMessage('<script>you won a prize</script>')).toBe('Sign-in did not finish. Continue with Google to try again.');
  expect(signInErrorMessage('toString')).toBe('Sign-in did not finish. Continue with Google to try again.');
});

test('coming-soon build: Notify me instead of sign-in on every page; the contact form only on /contact', async () => {
  const { renderBody } = await import('./render');
  const home = renderBody('landing', true);
  expect(home).toContain('action="/interest"');
  expect(home).toContain('name="website"');   // the honeypot
  expect(home).not.toContain('action="/feedback"');
  for (const { page, path } of PUBLIC_ROUTES) {
    const html = renderBody(page, true, path);
    expect(html, page).not.toContain('/auth/google');
    expect(html, page).toContain('Get notified');
    expect(html, page).toContain('href="/contact"');   // the same header everywhere
    expect(html, page).not.toMatch(/mailto:/);   // no address published anywhere
  }
  expect(renderBody('contact', true)).toContain('action="/feedback"');
  expect(renderBody('contact', true)).toContain('value="request"');
  // the normal build keeps sign-in, in the same header on every page
  expect(renderBody('landing', false)).toContain('/auth/google');
  expect(renderBody('terms', false)).toContain('/auth/google');
  expect(renderBody('landing', false)).not.toContain('action="/interest"');
});

test('form status lines come from fixed text keyed by the code in the URL', async () => {
  const { showFormStatus, FORM_STATUS } = await import('../landing/SoonForms');
  const els: Record<string, { textContent: string; dataset: Record<string, string> }> = {
    notify: { textContent: '', dataset: {} }, feedback: { textContent: '', dataset: {} },
  };
  const doc = { querySelector: (sel: string) => els[/"(\w+)"/.exec(sel)![1]] } as unknown as Document;
  showFormStatus(doc, '?notify=ok&feedback=<script>');
  expect(els.notify).toEqual({ textContent: FORM_STATUS.notify.ok, dataset: { tone: 'ok' } });
  expect(els.feedback.textContent).toBe('');
});

test('the 404 page: the site header and footer, the ways on, noindex, and in no sitemap or route list', () => {
  const html = renderPage(template, NOT_FOUND_ROUTE, BASE);
  expect(html).toContain('<title>Page not found · Shawarma</title>');
  expect(html).toContain('<meta name="robots" content="noindex" />');
  expect(html).not.toContain('rel="canonical"');
  expect(html).not.toContain('og:url');
  for (const href of ['/', '/learn', '/pricing']) expect(html).toContain(`href="${href}"`);
  expect(html).toContain('class="ld-nav"');
  expect(html).toContain('class="ld-foot"');
  expect(PUBLIC_ROUTES.map((r) => r.path)).not.toContain(NOT_FOUND_ROUTE.path);
});

describe('the "Made for" pages (landing/made)', () => {
  const made = PUBLIC_ROUTES.filter((r) => r.page === 'made');
  const decode = (html: string) => html.replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const ld = (html: string) => [...html.matchAll(/<script type="application\/ld\+json">(.+?)<\/script>/g)].map((m) => JSON.parse(m[1]));

  test('every page, each a content file in MADE_PAGES, with the server and sitemap paths', () => {
    expect(made.map((r) => r.path)).toEqual(MADE_PAGES.map((m) => m.path));
    expect(made.map((r) => r.path)).toEqual(MADE_PATHS);
    for (const m of MADE_PAGES) {
      expect(m.title.length, m.id).toBeLessThan(60);
      expect(m.description.length, m.id).toBeLessThan(155);
      expect(m.songs.length, m.id).toBeGreaterThanOrEqual(2);
      expect(m.songs.length, m.id).toBeLessThanOrEqual(3);
      expect(m.faq.length, m.id).toBeGreaterThanOrEqual(3);
      expect(m.asks.length, m.id).toBeGreaterThanOrEqual(3);
      expect(m.points.items.length, m.id).toBe(3);
      expect(m.h1.endsWith(m.h1Tail), m.id).toBe(true);
    }
    // part 2: each page has songs of its own (checked and recorded), not only borrowed ones
    for (const path of MADE_PATHS.slice(1)) {
      const m = MADE_PAGES.find((x) => x.path === path)!;
      if (['/make/dnd-music', '/make/game-music', '/make/lofi-study-music', '/make/video-background-music', '/make/music-with-stems', '/tools/drum-pattern', '/tools/seamless-loop', '/tools/music-length', '/tools/loudness'].includes(path)) continue;
      expect(m.songs.filter((s) => 'own' in s).length, path).toBeGreaterThanOrEqual(2);
    }
  });

  test('the tools: pick two things, hear the pair at once, hand its request to the song box', () => {
    for (const path of ['/tools/chord-progression', '/tools/loop-maker']) {
      const m = MADE_PAGES.find((x) => x.path === path)!;
      expect(m.tool, path).toBeTruthy();
      const tool = m.tool!;
      const html = renderPage(template, PUBLIC_ROUTES.find((r) => r.path === path)!, BASE);
      const text = decode(html);
      expect(html).toContain(`data-tool="${tool.kind}"`);
      // the choices are real radio buttons in two groups, the first pair checked
      for (const g of tool.groups) {
        expect(text).toContain(`<legend>${g.label}</legend>`);
        for (const c of g.choices) expect(html).toMatch(new RegExp(`<input type="radio" name="tool-${g.id}"( checked="")? value="${c.id}"/>`));
      }
      // every pair is in the page's data with its recording; the first one plays with no script at all
      const data = JSON.parse(text.match(/<script type="application\/json" data-tool-data="">(.+?)<\/script>/)![1]);
      expect(data).toHaveLength(tool.combos.length);
      for (const d of data) expect(d.src, d.key).toMatch(/^\/learn-audio\/.+\.mp3$/);
      const first = tool.combos.find((c) => c.pick.join() === tool.first.join())!;
      const play = html.match(/<button[^>]*data-tool-play[^>]*>/)![0];
      expect(play).toContain(`data-listen="${data.find((d: { key: string }) => d.key === first.key).src}"`);
      // and the song box starts with the first pair's request
      expect(m.box.request).toBe(first.request);
      expect(html).toContain('href="#mf-box" data-tool-make');
    }
    // the chord tool shows the chords of the first pair
    const chords = renderBody('made', false, '/tools/chord-progression');
    for (const c of ['C', 'G', 'Am', 'F']) expect(chords).toContain(`<b data-tool-chord="">${c}</b>`);
  });

  test.each(made)('$path: songs that play, the song box with its request typed in, FAQ and breadcrumbs, links on', (r) => {
    const m = MADE_PAGES.find((x) => x.path === r.path)!;
    const html = renderPage(template, r, BASE);
    const text = decode(html);
    // every song has its recording and a way to open it
    const listens = [...html.matchAll(/data-listen="([^"]+)"/g)].map((x) => x[1]);
    expect(listens.length).toBe(m.songs.length + (m.tool ? 1 : 0) + (m.more ?? []).reduce((n, x) => n + x.songs.length, 0));   // a tool's own Listen button too; the rows of tracks further down
    for (const src of listens) expect(src).toMatch(/^\/learn-audio\/.+\.mp3$/);
    expect(html).toMatch(/href="\/open\?(example|snippet)=[A-Za-z0-9-]+"/);
    // the home page's song box (tryBox.ts wires [data-try-slot]), with this page's request already in it
    expect(html).toContain('data-try-slot');
    expect(html).toMatch(/<form class="ld-prompt" data-try/);
    expect(text).toContain(`>${m.box.request}</textarea>`);
    expect(html).toContain('class="ld-pill ld-pill-line ld-email"');   // the sign-up the box falls back to
    // FAQPage: each question and answer on the page in full; BreadcrumbList: Home > the page
    const [crumbs, faq] = ld(html);
    expect(crumbs['@type']).toBe('BreadcrumbList');
    expect(crumbs.itemListElement.map((i: { item: string }) => i.item)).toEqual([`${BASE}/`, `${BASE}${r.path}`]);
    expect(faq['@type']).toBe('FAQPage');
    expect(faq.mainEntity).toHaveLength(m.faq.length);
    for (const q of faq.mainEntity) {
      expect(text).toContain(`<dt>${q.name}</dt>`);
      expect(text).toContain(`<dd>${q.acceptedAnswer.text}</dd>`);
    }
    // a few related pages, the list of all of them, and Learn
    const others = html.match(/<nav class="ld-sec mf-others"[\s\S]*?<\/nav>/)![0];
    const links = [...others.matchAll(/href="([^"]+)"/g)].map((x) => x[1]);
    expect(links).toHaveLength(8);
    expect(new Set(links).size).toBe(8);
    expect(links).not.toContain(r.path);
    expect(links.slice(6)).toEqual([LIST_PATH, '/learn']);
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
  });

  test('every page is linked from at least three other pages besides the list', () => {
    const from = new Map<string, number>();
    for (const r of made) for (const [, h] of renderPage(template, r, BASE).match(/<nav class="ld-sec mf-others"[\s\S]*?<\/nav>/)![0].matchAll(/href="([^"]+)"/g)) from.set(h, (from.get(h) ?? 0) + 1);
    for (const p of [...MADE_FOR_PATHS, '/table']) expect(from.get(p) ?? 0, p).toBeGreaterThanOrEqual(3);
  });

  test('the file tools: the place to drop a file, the promise that it stays, and the tool as free WebApplication data', () => {
    for (const [path, kind] of [['/tools/seamless-loop', 'loop'], ['/tools/music-length', 'length'], ['/tools/loudness', 'level']]) {
      for (const lang of ['', '/ar']) {
        const route = ALL_PUBLIC_ROUTES.find((x) => x.path === lang + path)!;
        const html = renderPage(template, route, BASE);
        expect(html).toContain(`data-file-tool="${kind}"`);
        expect(html).toMatch(/<input type="file"[^>]*data-ft-input/);
        expect(decode(html)).toContain(lang ? 'ملفك يبقى على جهازك.' : 'Your file stays on your device.');
        const tool = ld(html).find((x) => x['@type'] === 'WebApplication');
        expect(tool).toMatchObject({ name: route.crumb, url: `${BASE}${route.path}`, isAccessibleForFree: true, offers: { price: '0' } });
        // nobody has rated it: no rating is claimed
        expect(JSON.stringify(ld(html))).not.toMatch(/aggregateRating|ratingValue|"Review"/);
      }
    }
  });

  test('the legal wording: never "royalty-free" or "copyright-free"; where ownership comes up, the approved lines', () => {
    for (const r of [...PUBLIC_ROUTES, NOT_FOUND_ROUTE]) {
      const html = `${r.title} ${r.description} ${renderPage(template, r, BASE)}`;
      expect(html, r.path).not.toMatch(/royalty|copyright[\s-]*free/i);
    }
    for (const path of ['/make/game-music', '/make/video-background-music', '/suno-alternative', '/make/arabic-music', '/make/lofi-study-music', '/make/cinematic-music', '/make/horror-music']) {
      const text = decode(renderPage(template, PUBLIC_ROUTES.find((r) => r.path === path)!, BASE));
      expect(text, path).toContain(OWN_IT);
      expect(text, path).toContain(CREDITS);
      expect(text, path).toContain('href="/terms#sound-credits"');
    }
  });

  test('the Claude guide: "Works in Claude" first under the tracks, with the address and the custom connector steps', () => {
    const html = decode(renderPage(template, PUBLIC_ROUTES.find((r) => r.path === '/guides/claude-music')!, BASE));
    expect(html).toContain('<h2 id="mf-claude-setup">Works in Claude: add Shawarma in a minute</h2>');
    const sec = html.slice(html.indexOf('id="mf-claude-setup"'));
    expect(sec).toContain('https://shawarma.example/mcp');
    expect(sec).toContain('Choose Add custom connector and paste the address above.');
    const ar = decode(renderPage(template, ALL_PUBLIC_ROUTES.find((r) => r.path === '/ar/guides/claude-music')!, BASE));
    expect(ar).toContain('<h2 id="mf-claude-setup">يشتغل داخل Claude، أضف شاورما في دقيقة</h2>');
  });

  // The Suno and Udio page: one page true to both (each had its own, and the downloads guide a third). The rules stay
  // from then: about another tool, only what its own pages said (or a named news report), with the day it was read.
  describe('the Suno and Udio page says only dated facts about them', () => {
    const page = (path: string) => decode(renderPage(template, ALL_PUBLIC_ROUTES.find((r) => r.path === path)!, BASE));
    const en = page('/suno-alternative');
    const ar = page('/ar/suno-alternative');
    const body = (html: string) => html.slice(html.indexOf('<section class="uc-hero"'), html.indexOf('<nav class="ld-sec mf-others"'));
    const rowsOf = (html: string, who: string) => [...html.matchAll(new RegExp(`<tr><th scope="row">([^<]+)</th><td data-who="${who}">(.*?)</td><td class="mf-us" data-who="Shawarma">([^<]+)</td></tr>`, 'g'))].map((m) => [m[1], m[2], m[3]]);
    const SUNO_LINE = 'Suno’s own pages were read on 10 November 2026, and its downloads on 17 November 2026.';
    const UDIO_LINE = 'Udio’s prices were read on its pricing page on 10 November 2026. Its downloads were read on its help center on 17 November 2026.';

    // Suno's v6 made "you make the whole track again" untrue
    test('the out-of-date claims are gone, in English and in Arabic', () => {
      expect(en).not.toMatch(/whole track again|After a new track is made/i);
      expect(en).not.toMatch(/(Udio and Suno|Suno and Udio) make (a finished|whole) track/);
      expect(ar).not.toMatch(/تعيد المقطع كله|تسوي المقطع كله من جديد|بعد ما يطلع مقطع جديد/);
    });

    test('nothing about how Udio works: its prices and its downloads, dated, and where they were read', () => {
      const about = body(en).replace(/<[^>]+>/g, '\n').split(/\n|(?<=[.?!])\s/).map((x) => x.trim()).filter((x) => /\budio/i.test(x));
      for (const line of about) expect(line, line).toMatch(/^(Udio|Suno and Udio alternative|The Suno and Udio alternative for|Udio and Shawarma side by side|Udio turned off downloads at the end of October 2025, after its deal with Universal Music\.|Udio’s prices were read on its pricing page on 10 November 2026\.)$/);
      expect(en).toContain('<h2 id="mf-compare-2">Udio and Shawarma side by side</h2>');
      expect(en).toContain('In November 2025 they came back for 48 hours, then they were turned off again.');
      expect(en).toContain('href="https://www.digitalmusicnews.com/2025/10/31/udio-umg-deal-downloads-resumed-48-hours/"');
      expect(rowsOf(en, 'Udio')).toEqual([
        ['Free plan', '10 credits a day, 100 a month', 'Make, edit and share tracks, with 5 free changes in the chat every week'],
        ['Paid plans', 'Standard $10 a month, Pro $30 a month', 'Pro $12 a month, Studio $29 a month'],
        ['Downloads', 'Turned off since the end of October 2025<span class="mf-since">still off on 17 November 2026</span>', 'WAV and MP3 with Pro, kept for good'],
      ]);
      expect(en).toContain(`<p class="mf-checked">${UDIO_LINE}</p>`);
      expect(ar).toContain('<th scope="col">في Udio</th>');
      for (const n of ['10 نوفمبر 2026', '10$', '30$', '12$', '29$', '17 نوفمبر 2026', 'أكتوبر 2025', '48 ساعة']) expect(ar, n).toContain(n);
    });

    test('the title and description name both tools, no other, and never say how they work', () => {
      for (const path of ['/suno-alternative', '/ar/suno-alternative']) {
        const r = ALL_PUBLIC_ROUTES.find((x) => x.path === path)!;
        const meta = `${r.title}\n${r.description}`;
        for (const [k, words] of Object.entries({ title: r.title, description: r.description })) for (const name of ['Suno', 'Udio']) expect(words, `${path} ${k}`).toContain(name);
        expect(meta, path).not.toMatch(/\b(bandlab|garageband|aiva|soundraw|mubert|boomy|beatoven|soundful|elevenlabs)\b/i);
        expect(meta, path).not.toMatch(/\b(Suno|Udio)( and (Suno|Udio))? (makes?|gives?|needs?|can|cannot|can’t)\b/);
        expect(meta, path).not.toMatch(/تطلّع لك|يطلّع لك/);
      }
    });

    test('three facts on the first screen: no singing, exact changes, price', () => {
      expect(en).toMatch(/<h1 id="mf-title" class="uc-title">The Suno and Udio alternative for(?:<!-- -->)? <span>instrumentals you can edit<\/span><\/h1>/);
      const facts = [...en.matchAll(/<li><b>([^<]+)<\/b><strong>([^<]+)<\/strong><span>([^<]+)<\/span><\/li>/g)].map((m) => [m[1], m[2], m[3]]);
      expect(facts.map((f) => f[0])).toEqual(['1 · No singing', '2 · Exact changes', '3 · Price']);
      expect(facts.map((f) => f[1])).toEqual(['Instrumental only. No vocals.', 'Change one part; the rest stays.', 'Shawarma Pro: $12 a month.']);
      // the facts come before the first track on the page
      expect(en.indexOf('class="mf-facts"')).toBeLessThan(en.indexOf('class="mf-story"'));
      expect([...ar.matchAll(/<ul class="mf-facts"[^>]*>(.*?)<\/ul>/g)][0][1].match(/<li>/g)).toHaveLength(3);
      expect(ar).toContain('باقة Pro في شاورما: 12$ بالشهر.');
    });

    test('every sentence about Suno carries its date, and one line says when the facts were checked', () => {
      expect(en).toContain('Suno can edit one section from a sentence (since 9 September 2026).');
      expect(en).toContain('Suno’s chat helper is in Studio, on its $30 plan (since 13 August 2026). Suno Pro is $10 a month, with 20 downloads a month since 3 September 2026.');
      expect(en).toContain('<p class="mf-checked">Facts checked on 9 and 10 November 2026. Source: Suno’s own pricing page, Studio page and blog.</p>');
      expect(ar).toMatch(/<p class="mf-checked">تأكدنا من هذي الحقائق يوم 9 و 10 نوفمبر 2026[^<]+<\/p>/);
      for (const d of ['9 سبتمبر 2026', '13 أغسطس 2026', '3 سبتمبر 2026']) expect(ar, d).toContain(d);
      // the same numbers in both languages
      for (const n of ['30$', '10$', '20 تنزيل']) expect(ar, n).toContain(n);
    });

    test('Suno\'s table names Suno only, is dated, and has the chat row with its price and the downloads', () => {
      expect(en).toContain('<h2 id="mf-compare">Suno and Shawarma side by side</h2>');
      expect(en).toContain('<th scope="col">Suno</th><th scope="col" class="mf-us">Shawarma</th>');
      const rows = rowsOf(en, 'Suno');
      expect(rows.map((r) => r[0])).toEqual(['What you get', 'Change one part', 'Parts', 'Chat that changes the track', 'Downloads', 'Inside the track']);
      expect(rows[1][1]).toBe('One section is edited, from a sentence<span class="mf-since">since 9 September 2026</span>');
      expect(rows[3][1]).toBe('In Studio, on the $30 plan<span class="mf-since">since 13 August 2026</span>');
      expect(rows[3][2]).toBe('5 free changes a week, then Pro at $12 a month');
      expect(rows[4][1]).toBe('None on Free, 20 a month on Pro, 60 a month on Premier ($30 a month)<span class="mf-since">read on 17 November 2026</span>');
      expect(en).toContain(`<p class="mf-checked">${SUNO_LINE}</p>`);
      expect(ar).toContain('<th scope="col">في Suno</th>');
      expect(ar.match(/<span class="mf-since">/g)).toHaveLength(4);
    });

    test('no third company is named in the page body, nothing says their music is bad, and never "royalty-free"', () => {
      for (const html of [body(en), body(ar)]) {
        expect(html).not.toMatch(/\b(bandlab|garageband|aiva|soundraw|mubert|boomy|beatoven|soundful|elevenlabs)\b/i);
        expect(html).not.toMatch(/royalty|copyright[\s-]*free/i);
      }
      expect(body(en)).not.toMatch(/sounds? (like|bad|fake|generic)|low quality|worse|slop|robotic/i);
    });

    test('a row of tracks with Arabic sounds that the site already has: each plays and opens', () => {
      const row = en.slice(en.indexOf('<h2 id="mf-more">'), en.indexOf('<div class="uc-grid">'));
      expect(row).toContain('<h2 id="mf-more">Tracks with Arabic sounds</h2>');
      expect([...row.matchAll(/data-listen="(\/learn-audio\/(?:example-maqam|maqsum)-[0-9a-f]+\.mp3)"/g)]).toHaveLength(2);
      expect(row).toContain('href="/open?example=maqam"');
      expect(row).toContain('href="/open?snippet=maqsum"');
      expect(ar).toContain('<h2 id="mf-more">ألحان بأصوات عربية</h2>');
    });

    test('the questions: Suno is the better tool for singing; what you can download here and keep', () => {
      expect(en).toContain('If you need singing, Suno is the better tool.');
      expect(en).toContain('Suno can edit one section from a sentence since 9 September 2026.</dd>');
      expect(en).toContain('If you cancel Pro, the files you downloaded stay yours.');
    });
  });

  test('only the Suno and Udio page names other music tools', () => {
    for (const r of made.filter((x) => x.path !== '/suno-alternative')) {
      const body = renderBody('made', false, r.path).replace(/<footer[\s\S]*<\/footer>/, '').replace(/<nav class="ld-sec mf-others"[\s\S]*?<\/nav>/, '');
      expect(`${r.title} ${r.description} ${body}`, r.path).not.toMatch(/\b(suno|udio|bandlab|garageband|aiva|soundraw|mubert|boomy|beatoven|soundful)\b/i);
    }
  });

  // The footer is 12 plain links; those pages are on /make.
  test('the footer of every page: 14 links in four groups, no "Made for" page, then the language and the year', () => {
    for (const r of [...PUBLIC_ROUTES, NOT_FOUND_ROUTE]) {
      const html = renderPage(template, r, BASE);
      const foot = html.slice(html.indexOf('<footer class="ld-foot"'), html.indexOf('</footer>') + 9);
      const groups = foot.slice(foot.indexOf('<nav class="ld-foot-groups"'), foot.indexOf('</nav>'));
      expect(groups.match(/<a /g), r.path).toHaveLength(14);
      for (const title of ['Make', 'Learn', 'Listen', 'Help']) expect(groups, `${r.path} ${title}`).toContain(`>${title}</h2>`);
      expect(groups.match(/<h2/g), r.path).toHaveLength(4);
      for (const m of ['/make', '/pricing', '/learn', '/developers', '/contact', '/privacy', '/terms', '/#ld-title', '/#hm-hear', '/#hm-how', '/#faq']) {
        expect(groups.split(`href="${m}"`).length - 1, `${r.path} ${m}`).toBe(1);
      }
      for (const m of MADE_FOR_PATHS) expect(foot, `${r.path} ${m}`).not.toContain(`href="${m}"`);
      expect(foot, r.path).toContain('<p>Music from one sentence.</p>');
      expect(foot, r.path).toContain(`© ${new Date().getFullYear()} Shawarma`);
      expect(foot, r.path).not.toContain('Made for');
      // the language row: this page's language, and a link to its Arabic twin (the 404 page has no address of its own)
      if (r !== NOT_FOUND_ROUTE) expect(foot, r.path).toMatch(new RegExp(`<b lang="en">English</b><a class="ld-foot-switch" href="${r.path === '/' ? '/ar' : `/ar${r.path}`}" hrefLang="ar"`, 'i'));
    }
  });

  test('the footer jumps to parts of the home page that exist', () => {
    const home = renderPage(template, PUBLIC_ROUTES.find((r) => r.path === '/')!, BASE);
    for (const id of Object.values(HOME_ANCHORS)) expect(home.split(`id="${id}"`).length - 1, id).toBe(1);
  });

  describe('"What you can make" (/make): the list of the pages', () => {
    const list = PUBLIC_ROUTES.find((r) => r.path === LIST_PATH)!;
    const html = renderPage(template, list, BASE);
    const body = html.slice(html.indexOf('<article'), html.indexOf('</article>'));

    test('every "Made for" page and guide is linked once, by its own name, so it is 2 clicks from home', () => {
      for (const m of MADE_FOR_PATHS) expect(body.split(`href="${m}"`).length - 1, m).toBe(1);
      for (const r of made) expect(decode(new RegExp(`<a href="${r.path}"[^>]*>([\\s\\S]*?)</a>`).exec(body)?.[1].replace(/<svg[\s\S]*?<\/svg>|<[^>]+>/g, '') ?? ''), r.path).toBe(r.crumb);
      // click 1: every page's footer (the home page's too) links the list
      const home = renderPage(template, PUBLIC_ROUTES[0], BASE);
      expect(home.slice(home.indexOf('<footer class="ld-foot"'))).toContain(`<a href="${LIST_PATH}">What you can make</a>`);
    });

    test('four groups with a line each; the agent guides and the compare page under "Tools and compare"', () => {
      expect([...body.matchAll(/<h2 id="list-[a-z]+">([^<]+)<\/h2><p class="ld-list-line">[^<]{10,}<\/p>/g)].map((m) => decode(m[1]))).toEqual(['For videos', 'For games', 'Moods and styles', 'Tools and compare']);
      const tools = body.slice(body.indexOf('id="list-tools"'));
      for (const p of ['/guides/claude-music', '/suno-alternative']) expect(tools, p).toContain(`href="${p}"`);
    });

    test('a public page like the others: title, description, one h1, canonical, twins, sitemap, robots, markdown copy', () => {
      expect(list.title.length).toBeLessThan(60);
      expect(list.description.length).toBeLessThan(155);
      expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
      expect(html).toContain('<h1>What you can make</h1>');
      expect(html).toContain(`<link rel="canonical" href="${BASE}/make" />`);
      expect(html).toContain(`<link rel="alternate" hreflang="ar" href="${BASE}/ar/make" />`);
      expect(html).not.toContain('noindex');
      const lastmods = Object.fromEntries(ALL_PUBLIC_ROUTES.map((r) => [r.path, '2026-11-10']));
      const map = sitemapXml(BASE, lastmods);
      expect(map).toContain(`<loc>${BASE}/make</loc>`);
      expect(map).toContain(`<loc>${BASE}/ar/make</loc>`);
      for (const m of MADE_FOR_PATHS) expect(map, m).toContain(`<loc>${BASE}${m}</loc>`);
      expect(robotsTxt(BASE)).toContain('Allow: /make$');
      expect(robotsTxt(BASE)).toContain('Allow: /make.md$');
    });

    test('the Arabic twin: the same links under /ar, Arabic words, right to left', () => {
      const ar = ALL_PUBLIC_ROUTES.find((r) => r.path === '/ar/make')!;
      const page = renderPage(template, ar, BASE);
      const art = page.slice(page.indexOf('<article'), page.indexOf('</article>'));
      for (const m of MADE_FOR_PATHS) expect(art.split(`href="/ar${m}"`).length - 1, m).toBe(1);
      expect(page).toMatch(/<html[^>]*lang="ar"[^>]*dir="rtl"|<html[^>]*dir="rtl"[^>]*lang="ar"/);
      expect(art).toContain('<h1>وش تقدر تسوي</h1>');
      const foot = page.slice(page.indexOf('<footer class="ld-foot"'));
      expect(foot).toContain('<a href="/ar/make">وش تقدر تسوي</a>');
      expect(foot).toMatch(/<b lang="ar">العربية<\/b><a class="ld-foot-switch" href="\/make" hrefLang="en"/i);
    });
  });

  // the redesign (the orb): what is where is landing/home.test.tsx; here, what a search engine and an AI reader get
  // from the prerendered page before any script runs
  test('the home page\'s first view: the box empty with a hint, the first idea what an empty box makes, the orb drawn', () => {
    const text = renderPage(template, PUBLIC_ROUTES[0], BASE).replace(/<!-- -->/g, '');
    expect(text).toMatch(/<textarea[^>]*placeholder="Type the music you want"[^>]*data-try-default="[^"]{20,}"[^>]*><\/textarea>/);
    const form = text.slice(text.indexOf('<form class="ld-prompt"'), text.indexOf('</form>'));
    expect([...form.matchAll(/data-style="([a-z]+)"/g)].map((m) => m[1])).toEqual(['game', 'tavern', 'lofi', 'maqsum', 'house']);
    expect(form).toContain('Pick a style. One tap plays 5 seconds, a second tap makes it.');
    expect([...form.matchAll(/data-try-chip="([a-z]+)"/g)].map((m) => m[1])).toEqual(['surprise']);
    expect(form.match(/type="submit"/g)).toHaveLength(2);
    expect(text).toMatch(/about 10[\u00a0 ]seconds/);
    expect(text).toMatch(/<aside class="hm-mini"[^>]*hidden=""/);
  });

  test('the Arabic home page: the same first view, the Arabic sound first', () => {
    const ar = renderPage(template, ALL_PUBLIC_ROUTES.find((r) => r.path === '/ar')!, BASE).replace(/<!-- -->/g, '');
    expect([...ar.matchAll(/data-style="([a-z]+)"/g)].map((m) => m[1])).toEqual(['maqsum', 'game', 'lofi', 'tavern', 'house']);
    expect(ar).toContain('اختر نوع. ضغطة تشغّل 5 ثواني، وضغطة ثانية تسوّي اللحن.');
    expect(ar).toContain('>فاجئني</button>');
    expect(ar).toMatch(/<textarea[^>]*placeholder="اكتب وش تبغى تسمع"[^>]*data-try-default="إيقاع مقسوم، دربوكة ورق تحت نغمة عود، بسرعة 110 BPM"/);
  });

  test('the home page under the first view: the jobs, the code, twelve ready tracks with "Make it mine", the price, the questions', () => {
    const home = renderPage(template, PUBLIC_ROUTES[0], BASE).replace(/<!-- -->/g, '');
    const ready = home.slice(home.indexOf('id="hm-hear"'), home.indexOf('id="hm-price"'));
    expect([...ready.matchAll(/data-listen="\/learn-audio\/[^"]+"/g)]).toHaveLength(12);
    expect([...ready.matchAll(/data-mine="[^"]{10,}"/g)]).toHaveLength(12);
    expect(home).toMatch(/Pro is <span data-price="month">\$12<\/span> a month/);
    const at = ['id="ld-title"', 'id="hm-how"', 'id="hm-claude"', 'id="hm-hear"', 'id="hm-price"', 'id="faq"', '<footer class="ld-foot"'].map((x) => home.indexOf(x));
    expect(at.every((x) => x > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  test('the home page says it works in Claude: the address, the three connector steps, the guide', () => {
    for (const [r, guide] of [[PUBLIC_ROUTES[0], '/guides/claude-music'], [ALL_PUBLIC_ROUTES.find((x) => x.path === '/ar')!, '/ar/guides/claude-music']] as const) {
      const home = renderPage(template, r, BASE).replace(/<!-- -->/g, '');
      const block = home.slice(home.indexOf('id="hm-claude"'), home.indexOf('</details>', home.indexOf('id="hm-claude"')));
      expect(block, r.path).toContain('https://shawarma.example/mcp');
      expect([...block.matchAll(/<li>/g)], r.path).toHaveLength(3);
      expect([...block.matchAll(new RegExp(`href="${guide}"`, 'g'))].length, r.path).toBe(1);
    }
    const en = renderPage(template, PUBLIC_ROUTES[0], BASE).replace(/<!-- -->/g, '');
    expect(en).toContain('Works in Claude');
    expect(en).toContain('Add custom connector');
  });

  test('the markdown copy of the home page has the same facts: the three jobs, the prices, the questions, no drawing', () => {
    const md = pageMarkdown(PUBLIC_ROUTES[0], BASE);
    for (const k of ['site.home.title', 'site.home.game', 'site.home.night', 'site.home.video', 'site.home.price'] as const) expect(md, k).toContain(en[k]);
    expect(md).toMatch(/\$12/);
    for (const f of faqFor('en')) expect(md, f.q).toContain(f.q);
    expect(md).not.toMatch(/<svg|<path|data-/);
  });
});
