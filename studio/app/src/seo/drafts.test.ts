// The GEO answer page (three of them now part of other pages: shared/src/movedPages.ts): a "Made for" page in its
// own world, with the public pages' wording rules. No page is a draft.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { robotsTxt, sitemapXml } from './crawl';
import { renderPage } from './render';
import { ALL_PUBLIC_ROUTES, PUBLIC_ROUTES } from './routes';
import { CLIENTS, MCP_URL, TOOLS } from '../developer/setup';
import { DRAFT_MADE_PAGES, MADE_PAGES } from '../landing/made/pages';
const GEO = (p: string) => MADE_PAGES.find((x) => x.path === p)!;
import { CREDITS, OWN_IT } from '../landing/made/types';

const here = path.dirname(fileURLToPath(import.meta.url));
const template = fs.readFileSync(path.resolve(here, '../../site/index.html'), 'utf8');
const serverPages = fs.readFileSync(path.resolve(here, '../../../../server/src/http/appStatic.ts'), 'utf8');
const BASE = 'https://shawarma.example';
const PAGES = ['/guides/claude-music'];
const decode = (html: string) => html.replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const ld = (html: string) => [...html.matchAll(/<script type="application\/ld\+json">(.+?)<\/script>/g)].map((m) => JSON.parse(m[1]));

test('the GEO page is public: in MADE_PAGES, the sitemap, robots.txt, the server and the list page; no drafts left', () => {
  expect(DRAFT_MADE_PAGES).toEqual([]);
  const lastmods = Object.fromEntries(ALL_PUBLIC_ROUTES.map((x) => [x.path, '2026-10-30']));
  const sitemap = sitemapXml(BASE, lastmods);
  // the footer no longer lists it: its "What you can make" page does
  const home = renderPage(template, PUBLIC_ROUTES.find((x) => x.path === '/')!, BASE);
  expect(home.slice(home.indexOf('<footer class="ld-foot"'))).toContain('href="/make"');
  const list = renderPage(template, PUBLIC_ROUTES.find((x) => x.path === '/make')!, BASE);
  for (const path of PAGES) {
    const r = PUBLIC_ROUTES.find((x) => x.path === path);
    expect(r?.page, path).toBe('made');
    expect(r?.draft, path).toBeFalsy();
    expect(MADE_PAGES.map((x) => x.path), path).toContain(path);
    expect(robotsTxt(BASE), path).toContain(`Allow: ${path}$`);
    expect(sitemap, path).toContain(`${BASE}${path}<`);
    expect(serverPages, path).toContain(`'${path}'`);
    expect(list, path).toContain(`href="${path}"`);
  }
  // its own world, not shared with another page
  for (const p of PAGES) expect(MADE_PAGES.filter((m) => m.theme === GEO(p).theme).map((m) => m.path)).toEqual([p]);
});

describe.each(PAGES)('%s', (path) => {
  const r = PUBLIC_ROUTES.find((x) => x.path === path)!;
  const m = GEO(path);
  const html = renderPage(template, r, BASE, { fontHref: '/assets/Geist-Variable-x.woff2' });
  const head = html.slice(0, html.indexOf('</head>'));
  const text = decode(html);

  test('indexable with a canonical, short title and description, one h1, its world', () => {
    expect(head).not.toContain('noindex');
    expect(head).toContain(`<link rel="canonical" href="${BASE}${path}"`);
    expect(m.title.length, m.title).toBeLessThan(60);
    expect(m.description.length, m.description).toBeLessThan(155);
    expect(m.h1.endsWith(m.h1Tail)).toBe(true);
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(html).toContain(`class="landing ld-usecase ld-made ld-theme-${m.theme}"`);
    expect(html).toContain(`class="uc-sky uc-sky-${m.theme}"`);
  });

  test('its own songs play, the song box has its request, the questions are on the page and in FAQPage', () => {
    expect(m.songs.filter((s) => 'own' in s).length).toBeGreaterThanOrEqual(2);
    for (const s of m.songs) if ('own' in s) expect(s.own.id).toMatch(/^made-[a-z]+-[a-z-]+$/);
    const listens = [...html.matchAll(/data-listen="([^"]+)"/g)].map((x) => x[1]);
    expect(listens).toHaveLength(m.songs.length + (m.more ?? []).reduce((n, x) => n + x.songs.length, 0));
    for (const src of listens) expect(src).toMatch(/^\/learn-audio\/.+\.mp3$/);
    expect(html).toMatch(/href="\/open\?example=made-[a-z-]+"/);
    expect(text).toContain(`>${m.box.request}</textarea>`);
    expect(m.faq.length).toBeGreaterThanOrEqual(3);
    expect(m.asks.length).toBeGreaterThanOrEqual(3);
    const faq = ld(html).find((x) => x['@type'] === 'FAQPage');
    expect(faq.mainEntity).toHaveLength(m.faq.length);
    for (const q of faq.mainEntity) {
      expect(text).toContain(`<dt>${q.name}</dt>`);
      expect(text).toContain(`<dd>${q.acceptedAnswer.text}</dd>`);
    }
  });

  test('the wording rules: never the engine, licences, open source, "royalty-free", vocals or other music tools; ownership in the approved lines', () => {
    const all = `${r.title} ${r.description} ${html}`;
    expect(all).not.toMatch(/strudel/i);
    expect(all).not.toMatch(/open[\s-]*source|\bagpl\b|\bgpl\b|licen[cs]e/i);
    expect(all).not.toMatch(/royalty|copyright[\s-]*free/i);
    expect(all).not.toMatch(/\b(with|add|and) (vocals|lyrics|singing)\b/i);
    const body = html.replace(/<footer[\s\S]*<\/footer>/, '').replace(/<nav class="ld-sec mf-others"[\s\S]*?<\/nav>/, '');
    expect(body).not.toMatch(/\b(suno|udio|bandlab|garageband|aiva|soundraw|mubert|boomy|beatoven|soundful)\b/i);
    expect(text).toContain(OWN_IT);
    expect(text).toContain(CREDITS);
    expect(html).toContain('href="/terms#sound-credits"');
  });
});

test('the agent pages: the MCP address, the setup and the tools from developer/setup.ts', () => {
  const page = (p: string) => decode(renderPage(template, PUBLIC_ROUTES.find((x) => x.path === p)!, BASE));
  const claude = page('/guides/claude-music');
  expect(claude).toContain(MCP_URL);
  expect(claude).toContain('href="/developers"');
  for (const tool of ['make_song', 'change_song', 'export_audio']) expect(claude).toContain(tool);
  expect(claude).toContain('claude mcp add --transport http shawarma https://shawarma.example/mcp');
  // /developers answers "music MCP server": the words, every client, every tool
  const dev = page('/developers');
  expect(dev).toContain('music MCP server');
  expect(dev).toContain(MCP_URL);
  for (const c of CLIENTS) expect(dev, c.name).toContain(c.name);
  for (const t of TOOLS) expect(dev, t.name).toContain(t.name);
});
