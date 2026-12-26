// Pages that were folded into another one or renamed: the old address forwards in one step to a page that exists, in
// the same language; nothing of ours still names it; and crawlers may read the forward (while robots.txt blocked the
// old guide addresses, Google never moved their place in its results to the new ones).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { LANGS, MOVED_PAGES, movedPaths, movedTo } from '@shawarma/shared';
import { MOVED_PATHS, robotsTxt, sitemapXml } from './crawl';
import { llmsFullTxt, llmsTxt } from './markdown';
import { renderPage } from './render';
import { ALL_PUBLIC_ROUTES, notFoundRoute, PUBLIC_ROUTES } from './routes';

const BASE = 'https://shawarma.example';
const here = path.dirname(fileURLToPath(import.meta.url));
const template = fs.readFileSync(path.resolve(here, '../../site', ['index', 'html'].join('.')), 'utf8');
const pages = new Set(ALL_PUBLIC_ROUTES.map((r) => r.path));
const old = movedPaths(LANGS);

test('32 pages in each language, the same ones', () => {
  expect(PUBLIC_ROUTES).toHaveLength(32);
  expect(ALL_PUBLIC_ROUTES.filter((r) => r.lang === 'ar').map((r) => r.basePath)).toEqual(PUBLIC_ROUTES.map((r) => r.path));
});

test('every old address, and its markdown copy, goes in one step to a page that exists in the same language', () => {
  expect(old).toHaveLength(Object.keys(MOVED_PAGES).length * 2);
  for (const from of old) {
    const to = movedTo(from)!;
    expect(pages, `${from} -> ${to}`).toContain(to);
    expect(pages, from).not.toContain(from);
    expect(to.startsWith('/ar'), from).toBe(from.startsWith('/ar/'));
    expect(movedTo(to), to).toBeNull();
    expect(movedTo(`${from}.md`), from).toBe(`${to}.md`);
  }
  for (const p of ['/', '/ar', '/make', '/toString', '/make/game-music', '/make/game-menu-music/x', '/index.md']) expect(movedTo(p), p).toBeNull();
});

test('robots.txt lets crawlers read the forward of every old address, both languages, with a query and as markdown', () => {
  const lines = robotsTxt(BASE).split('\n');
  expect(MOVED_PATHS).toEqual(old);
  for (const p of old) for (const allow of [`${p}$`, `${p}?`, `${p}.md$`]) expect(lines).toContain(`Allow: ${allow}`);
});

test('no old address is in the sitemap or in the files for AI readers', () => {
  const map = sitemapXml(BASE, Object.fromEntries(ALL_PUBLIC_ROUTES.map((r) => [r.path, '2026-12-23'])));
  const ai = llmsTxt(BASE) + llmsFullTxt(BASE);
  for (const p of old) {
    expect(map, p).not.toContain(`${BASE}${p}<`);
    expect(map, p).not.toContain(`${BASE}${p}"`);
    expect(ai, p).not.toMatch(new RegExp(`${BASE}${p}(\\.md)?[)\\s]`));
  }
});

test('no public page links to an old address', () => {
  for (const r of [...ALL_PUBLIC_ROUTES, ...LANGS.map(notFoundRoute)]) {
    const links = [...renderPage(template, r, BASE).matchAll(/href="([^"#?]+)/g)].map((m) => m[1].replace(BASE, ''));
    expect(links.filter((l) => movedTo(l)), r.path).toEqual([]);
  }
});

test('no source file of the app, the server or the mails names an old address', () => {
  const root = path.resolve(here, '../../../..');
  const files = ['studio/app/src', 'studio/shared/src', 'studio/check-service/src', 'server/src', 'studio/app/scripts', 'scripts'].flatMap((d) =>
    fs.readdirSync(path.join(root, d), { recursive: true, encoding: 'utf8' }).filter((f) => /\.(ts|tsx|mjs|sh|css)$/.test(f) && !/node_modules|\.test\./.test(f)).map((f) => path.join(d, f)));
  const bad = files.filter((f) => !f.endsWith('shared/src/movedPages.ts')).flatMap((f) => {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    return Object.keys(MOVED_PAGES).filter((p) => new RegExp(`${p}(?![\\w-])`).test(src)).map((p) => `${f}: ${p}`);
  });
  expect(bad).toEqual([]);
});
