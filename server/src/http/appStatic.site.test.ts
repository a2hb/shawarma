// The prerendered public pages (app/src/seo) as the production server serves them.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { beforeAll, expect, test } from 'vitest';
import { PUBLIC_ROUTES } from '../../../studio/app/src/seo/routes';
import { MOVED_PAGES, movedTo } from '@shawarma/shared';
import { FLAG_PAGES, pageFileFor, PUBLIC_PAGES, registerAppStatic } from './appStatic';
import { tempDir } from '../testing/tmp';

const H = { host: 'localhost:8890' };
let dist: string;
let signedIn = false;
let app: Hono;

beforeAll(async () => {
  dist = path.join(await tempDir('dist-site-'), 'dist');
  for (const r of PUBLIC_ROUTES) {
    await fs.mkdir(path.dirname(path.join(dist, r.file)), { recursive: true });
    await fs.writeFile(path.join(dist, r.file), `<!doctype html><title>${r.page}</title>`);
  }
  await fs.writeFile(path.join(dist, 'index.html'), '<!doctype html><title>app</title>');
  await fs.writeFile(path.join(dist, 'robots.txt'), 'User-agent: *\n');
  await fs.writeFile(path.join(dist, 'sitemap.xml'), '<urlset/>');
  await fs.writeFile(path.join(dist, 'manifest.webmanifest'), '{}');
  app = new Hono();
  registerAppStatic(app, dist, { isSignedIn: () => signedIn });
});

test('the server knows the same public pages as the app build', () => {
  expect(PUBLIC_PAGES).toEqual(Object.fromEntries(PUBLIC_ROUTES.map((r) => [r.path, `/${r.file}`])));
});

test('every old address (shared/src/movedPages.ts) answers 301 to a page that answers, in the same language, query kept', async () => {
  for (const [from, to] of Object.entries(MOVED_PAGES)) {
    expect(PUBLIC_PAGES[to], to).toBeDefined();
    expect(PUBLIC_PAGES[from], from).toBeUndefined();
    for (const [old, now] of [[from, to], [`/ar${from}`, `/ar${to}`], [`${from}.md`, `${to}.md`], [`/ar${from}.md`, `/ar${to}.md`]]) {
      for (const method of ['GET', 'HEAD']) {
        const res = await app.request(old, { method, headers: H });
        expect(res.status, `${method} ${old}`).toBe(301);
        expect(res.headers.get('location'), old).toBe(now);
      }
    }
    // one step: the new address is no old one
    expect(movedTo(to), to).toBeNull();
    expect((await app.request(to, { headers: H })).status, to).toBe(200);
    // (this small build has the English pages; that the Arabic twin exists: studio/app/src/seo/movedPages.test.ts)
  }
  const q = await app.request('/ar/make/tiktok-music?utm_source=x', { headers: H });
  expect(q.status).toBe(301);
  expect(q.headers.get('location')).toBe('/ar/make/video-background-music?utm_source=x');
  // the new address serves the page
  expect(await (await app.request('/learn/cheat-sheet', { headers: H })).text()).toContain('<title>learn-cheat-sheet</title>');
  // a host we do not serve still gets 403, not a redirect
  expect((await app.request('/learn/strudel-tutorial', { headers: { host: 'evil.example' } })).status).toBe(403);
});

test('pageFileFor: the landing page for visitors, the app shell for signed-in users', () => {
  expect(pageFileFor('/', false)).toBe('/site/index.html');
  expect(pageFileFor('/', true)).toBe('/index.html');
  for (const signed of [true, false]) {
    expect(pageFileFor('/privacy', signed)).toBe('/site/privacy/index.html');
    expect(pageFileFor('/terms', signed)).toBe('/site/terms/index.html');
    // no public source page any more: /source is an unknown path (the 404 page)
    expect(pageFileFor('/source', signed)).toBe('/source');
    expect(pageFileFor('/assets/x.js', signed)).toBe('/assets/x.js');
    expect(pageFileFor('/privacy/', signed)).toBe('/privacy/');
    // Polar's return page is a page of the app
    expect(pageFileFor('/billing/success', signed)).toBe('/index.html');
    // so are the emails' Manage billing link and the admin view
    expect(pageFileFor('/billing/manage', signed)).toBe('/index.html');
    expect(pageFileFor('/admin', signed)).toBe('/index.html');
    // with its tabs and a user's page (the back button and a reload land on the same view)
    for (const p of ['/admin/users', '/admin/spend', '/admin/funnel', '/admin/songs', '/admin/users/0b5c3f6e-1d7a-4c58-9f0e-2a6b8c4d1e3f']) expect(pageFileFor(p, signed)).toBe('/index.html');
    expect(pageFileFor('/admin/x.js', signed)).toBe('/admin/x.js');
    // and the guides' Open in Shawarma (the app sends a signed-out visitor to sign in)
    expect(pageFileFor('/open', signed)).toBe('/index.html');
    // Shawarma for agents: the Development page (keys) and the connectors' consent screen are the app's
    expect(pageFileFor('/development', signed)).toBe('/index.html');
    expect(pageFileFor('/consent', signed)).toBe('/index.html');
    // and /developers is a public page
    expect(pageFileFor('/developers', signed)).toBe('/site/developers/index.html');
  }
});

test('the runtime gate accepts the hosted domain only over https and only when configured', async () => {
  const { nullOriginVerdict } = await import('@shawarma/shared');
  const req = (referer: string, host: string) => ({ url: '/assets/a.js', headers: { origin: 'null', referer, host, 'sec-fetch-dest': 'script' } });
  expect(nullOriginVerdict(req('https://shawarma.example/runtime.html', 'shawarma.example'))).toBe('deny');
  expect(nullOriginVerdict(req('https://shawarma.example/runtime.html', 'shawarma.example'), { publicHostname: 'shawarma.example' })).toBe('allow');
  expect(nullOriginVerdict(req('http://shawarma.example/runtime.html', 'shawarma.example'), { publicHostname: 'shawarma.example' })).toBe('deny');
  expect(nullOriginVerdict(req('https://evil.example/runtime.html', 'shawarma.example'), { publicHostname: 'shawarma.example' })).toBe('deny');
});

test('serves the prerendered pages, robots and sitemap with the right types', async () => {
  signedIn = false;
  const home = await app.request('/', { headers: H });
  expect(await home.text()).toContain('<title>landing</title>');
  expect(home.headers.get('x-robots-tag')).toBeNull();
  signedIn = true;
  const shell = await app.request('/', { headers: H });
  expect(await shell.text()).toContain('<title>app</title>');
  expect(shell.headers.get('x-robots-tag')).toBe('noindex');
  const terms = await app.request('/terms', { headers: H });
  expect(terms.headers.get('content-type')).toMatch(/^text\/html/);
  expect(await terms.text()).toContain('<title>terms</title>');
  expect((await app.request('/robots.txt', { headers: H })).headers.get('content-type')).toMatch(/^text\/plain/);
  expect((await app.request('/sitemap.xml', { headers: H })).headers.get('content-type')).toMatch(/^application\/xml/);
  expect((await app.request('/manifest.webmanifest', { headers: H })).headers.get('content-type')).toBe('application/manifest+json');
});

test('an address that is none of ours gets the 404 page with status 404; a missing file a plain 404', async () => {
  // before the build has a 404 page: plain text
  expect(await (await app.request('/no-such-page', { headers: H })).text()).toBe('not found');
  await fs.writeFile(path.join(dist, 'site/404.html'), '<!doctype html><title>not found page</title>');
  for (const p of ['/no-such-page', '/learn/old-guide', '/pricing/', '/old.html']) {
    const r = await app.request(p, { headers: H });
    expect(r.status, p).toBe(404);
    expect(r.headers.get('content-type'), p).toMatch(/^text\/html/);
    expect(r.headers.get('x-robots-tag'), p).toBe('noindex');
    expect(await r.text(), p).toContain('<title>not found page</title>');
  }
  expect((await app.request('/no-such-page', { method: 'HEAD', headers: H })).status).toBe(404);
  const asset = await app.request('/assets/gone.js', { headers: H });
  expect(asset.status).toBe(404);
  expect(await asset.text()).toBe('not found');
  // the real pages are still themselves
  expect((await app.request('/pricing', { headers: H })).status).toBe(200);
});

test('the language redirect is private: never stored by a shared cache, and a crawler without a language is never moved', async () => {
  const moved = await app.request('/pricing', { headers: { ...H, 'accept-language': 'ar-SA,ar;q=0.9' } });
  expect(moved.status).toBe(302);
  expect(moved.headers.get('location')).toBe('/ar/pricing');
  // a 302 chosen by Accept-Language and the cookie: a cache in front would send everyone to one language
  expect(moved.headers.get('cache-control')).toBe('private, no-store');
  expect(moved.headers.get('vary')).toMatch(/Accept-Language/);
  expect(moved.headers.get('vary')).toMatch(/Cookie/);
  // a crawler sends no Accept-Language and no cookie: English, where it asked, with the page's own Vary
  const crawler = await app.request('/pricing', { headers: H });
  expect(crawler.status).toBe(200);
  expect(crawler.headers.get('vary')).toBe('Origin, Cookie, Accept-Language');
  // the old addresses move permanently, to the same language
  const old = await app.request('/ar/learn/strudel-tutorial', { headers: H });
  expect(old.status).toBe(301);
  expect(old.headers.get('location')).toBe('/ar/learn/tutorial');
});

test('a page behind a switch (the by-hand "made for you" offer): 404 while the switch is off, in both languages and by its file', async () => {
  const BEFORE = process.env.SHAWARMA_MADE_FOR_YOU;
  expect(FLAG_PAGES).toEqual({ '/made-for-you': { file: '/site/made-for-you/index.html', setting: 'madeForYou' } });
  // it is no public page: not in the server's list (so in no sitemap either)
  expect(PUBLIC_PAGES['/made-for-you']).toBeUndefined();
  for (const dir of ['site/made-for-you', 'site/ar/made-for-you']) {
    await fs.mkdir(path.join(dist, dir), { recursive: true });
    await fs.writeFile(path.join(dist, dir, 'index.html'), '<!doctype html><title>made-for-you</title>');
  }
  await fs.mkdir(path.join(dist, 'site/ar'), { recursive: true });
  try {
    for (const off of [undefined, '', 'off', '1', 'true']) {
      if (off === undefined) delete process.env.SHAWARMA_MADE_FOR_YOU; else process.env.SHAWARMA_MADE_FOR_YOU = off;
      for (const p of ['/made-for-you', '/ar/made-for-you', '/made-for-you/', '/site/made-for-you/index.html', '/site/ar/made-for-you/index.html', '/site/made-for-you', '/site/made-for-you.md']) {
        const res = await app.request(p, { headers: H });
        expect(res.status, `${String(off)} ${p}`).toBe(404);
        expect(await res.text()).not.toContain('made-for-you');
      }
    }
    process.env.SHAWARMA_MADE_FOR_YOU = ' ON ';
    for (const p of ['/made-for-you', '/ar/made-for-you']) {
      const res = await app.request(p, { headers: H });
      expect(res.status, p).toBe(200);
      expect(await res.text()).toContain('<title>made-for-you</title>');
    }
    // its file is never an address of its own, on or off
    expect((await app.request('/site/made-for-you/index.html', { headers: H })).status).toBe(404);
    expect(pageFileFor('/made-for-you', true, { SHAWARMA_MADE_FOR_YOU: 'on' })).toBe('/site/made-for-you/index.html');
    expect(pageFileFor('/ar/made-for-you', false, { SHAWARMA_MADE_FOR_YOU: 'on' })).toBe('/site/ar/made-for-you/index.html');
    expect(pageFileFor('/made-for-you', true, {})).not.toContain('made-for-you');
  } finally {
    if (BEFORE === undefined) delete process.env.SHAWARMA_MADE_FOR_YOU; else process.env.SHAWARMA_MADE_FOR_YOU = BEFORE;
  }
});
