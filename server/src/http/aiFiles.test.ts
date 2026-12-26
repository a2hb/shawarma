// The files for AI readers and search engines that the production server sends (http/aiFiles.ts, appStatic.ts): each
// public page's markdown copy, llms.txt, the MCP Registry's domain proof, and IndexNow (off unless its key is set).
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { beforeAll, expect, test } from 'vitest';
import { PUBLIC_ROUTES } from '../../../studio/app/src/seo/routes';
import { DRAFT_ROUTES } from '../../../studio/app/src/seo/routes';
import { registerAppStatic } from './appStatic';
import { googleConnectedAppsTokens, indexNowKey, pingIndexNow, registerAiFiles, sitemapEntries } from './aiFiles';
import { tempDir } from '../testing/tmp';

const H = { host: 'localhost:8890' };
const KEY = '0f3c9a7e5b1d4c2a8e6f0b9d7c5a3e1f';
let dist: string;
const appWith = (key: string | null) => {
  const app = new Hono();
  registerAiFiles(app, { distDir: dist, indexNowKey: key });
  registerAppStatic(app, dist, { isSignedIn: () => false });
  return app;
};
const mdPath = (p: string) => (p === '/' ? '/index.md' : `${p}.md`);

beforeAll(async () => {
  dist = path.join(await tempDir('dist-ai-'), 'dist');
  for (const r of [...PUBLIC_ROUTES, ...DRAFT_ROUTES]) {
    await fs.mkdir(path.dirname(path.join(dist, r.file)), { recursive: true });
    await fs.writeFile(path.join(dist, r.file), `<!doctype html><title>${r.page}</title>`);
  }
  for (const r of PUBLIC_ROUTES) await fs.writeFile(path.join(dist, 'site', mdPath(r.path)), `# ${r.title}\n`);
  await fs.mkdir(path.join(dist, 'site'), { recursive: true });
  await fs.writeFile(path.join(dist, 'site/404.html'), '<!doctype html><title>404</title>');
  await fs.writeFile(path.join(dist, 'index.html'), '<!doctype html><title>app</title>');
  await fs.writeFile(path.join(dist, 'robots.txt'), 'User-agent: *\nAllow: /$\nDisallow: /\n\nSitemap: https://shawarma.example/sitemap.xml\n');
  await fs.writeFile(path.join(dist, 'llms.txt'), '# Shawarma\n');
  await fs.writeFile(path.join(dist, 'llms-full.txt'), '# Shawarma: every page\n');
  await fs.writeFile(path.join(dist, 'sitemap.xml'), '<?xml version="1.0"?>\n<urlset><url><loc>https://shawarma.example/</loc><lastmod>2026-10-30</lastmod></url>'
    + '<url><loc>https://shawarma.example/pricing</loc><lastmod>2026-10-29</lastmod></url></urlset>');
});

test('every public page\'s markdown copy: text/markdown in UTF-8, /index.md for the home page', async () => {
  const app = appWith(null);
  for (const r of PUBLIC_ROUTES) {
    const res = await app.request(mdPath(r.path), { headers: H });
    expect(res.status, r.path).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(res.headers.get('x-robots-tag')).toBeNull();
    expect(await res.text()).toBe(`# ${r.title}\n`);
  }
  // no copy for a draft, an app page or an address that is none of ours
  for (const p of [...DRAFT_ROUTES.map((r) => mdPath(r.path)), '/development.md', '/nope.md']) {
    expect((await app.request(p, { headers: H })).status, p).toBe(404);
  }
});

test('llms.txt and llms-full.txt are plain text in UTF-8', async () => {
  const app = appWith(null);
  for (const p of ['/llms.txt', '/llms-full.txt']) {
    const res = await app.request(p, { headers: H });
    expect(res.status, p).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
  }
});

test('IndexNow off: no key file, robots.txt as built', async () => {
  const app = appWith(null);
  expect((await app.request(`/${KEY}.txt`, { headers: H })).status).toBe(404);
  expect(await (await app.request('/robots.txt', { headers: H })).text()).toBe(await fs.readFile(path.join(dist, 'robots.txt'), 'utf8'));
});

test('IndexNow on: the key file at /<key>.txt, and robots.txt lets crawlers read it', async () => {
  const app = appWith(KEY);
  const res = await app.request(`/${KEY}.txt`, { headers: H });
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
  expect(await res.text()).toBe(KEY);
  const robots = await (await app.request('/robots.txt', { headers: H })).text();
  expect(robots.split('\n').slice(0, 3)).toEqual(['User-agent: *', `Allow: /${KEY}.txt$`, 'Allow: /$']);
  expect(robots).toContain('Disallow: /');
  // another .txt name is not the key
  expect((await app.request('/0f3c9a7e5b1d4c2a8e6f0b9d7c5a3e10.txt', { headers: H })).status).toBe(404);
});

test('the key: 8 to 128 letters, digits or dashes; anything else turns IndexNow off', () => {
  expect(indexNowKey(KEY)).toBe(KEY);
  expect(indexNowKey(`  ${KEY}\n`)).toBe(KEY);
  for (const bad of [undefined, '', 'short', 'has space in it', '../../etc/passwd', 'x'.repeat(129), 'key.txt']) expect(indexNowKey(bad), String(bad)).toBeNull();
});

test('sitemapEntries reads every <loc> and <lastmod>', () => {
  expect(sitemapEntries('<url><loc>https://a.example/</loc><lastmod>2026-10-30</lastmod></url><url><loc>https://a.example/x?a=1&amp;b=2</loc><lastmod>2026-10-01</lastmod></url>'))
    .toEqual([{ url: 'https://a.example/', lastmod: '2026-10-30' }, { url: 'https://a.example/x?a=1&b=2', lastmod: '2026-10-01' }]);
});

test('the release ping: the pages whose lastmod changed since the last ping, once; nothing for a local address', async () => {
  const stateFile = path.join(await tempDir('indexnow-'), 'indexnow.json');
  const sent: { url: string; body: any }[] = [];
  let status = 200;
  const fetch = (async (url: string, init: RequestInit) => { sent.push({ url, body: JSON.parse(String(init.body)) }); return new Response(null, { status }); }) as unknown as typeof globalThis.fetch;
  const opts = { distDir: dist, publicUrl: 'https://shawarma.example', key: KEY, stateFile, fetch };

  // the first ping sends every page
  expect(await pingIndexNow(opts)).toEqual({ sent: 2 });
  expect(sent[0].url).toBe('https://api.indexnow.org/indexnow');
  expect(sent[0].body).toEqual({ host: 'shawarma.example', key: KEY, keyLocation: `https://shawarma.example/${KEY}.txt`, urlList: ['https://shawarma.example/', 'https://shawarma.example/pricing'] });
  // a restart with the same build sends nothing
  expect(await pingIndexNow(opts)).toEqual({ sent: 0, skipped: 'nothing changed' });
  expect(sent).toHaveLength(1);
  // a release that changed /pricing sends only /pricing
  await fs.writeFile(path.join(dist, 'sitemap.xml'), (await fs.readFile(path.join(dist, 'sitemap.xml'), 'utf8')).replace('2026-10-29', '2026-10-31'));
  status = 500;
  expect((await pingIndexNow(opts)).sent).toBe(0);   // refused: kept for the next start
  status = 202;
  expect(await pingIndexNow(opts)).toEqual({ sent: 1 });
  expect(sent.at(-1)!.body.urlList).toEqual(['https://shawarma.example/pricing']);
  // a local or plain-http address is never sent
  const before = sent.length;
  expect(await pingIndexNow({ ...opts, publicUrl: 'http://localhost:8787', stateFile: `${stateFile}.2` })).toEqual({ sent: 0, skipped: 'not a public https address' });
  expect(sent).toHaveLength(before);
});

test('Google Connected Apps domain proof: /.well-known/google-connected-apps lists the tokens, 200 and no redirect; off without them', async () => {
  const app = new Hono();
  registerAiFiles(app, { distDir: dist, indexNowKey: null, googleConnectedAppsTokens: ['tok-one-1234567890', 'tok-two-abcdefghij'] });
  registerAppStatic(app, dist, { isSignedIn: () => false });
  for (const p of ['/.well-known/google-connected-apps', '/.well-known/google-connected-apps.json']) {
    const res = await app.request(p, { headers: H });
    expect(res.status, p).toBe(200);
    expect(res.headers.get('content-type'), p).toMatch(/^application\/json/);
    expect(await res.json(), p).toEqual({ verification_tokens: ['tok-one-1234567890', 'tok-two-abcdefghij'] });
  }
  expect((await app.request('/.well-known/google-connected-apps', { headers: { host: 'evil.example' } })).status).toBe(403);
  expect((await appWith(null).request('/.well-known/google-connected-apps', { headers: H })).status).toBe(404);
  expect(googleConnectedAppsTokens(' tok-one-1234567890 , tok-two-abcdefghij\n')).toEqual(['tok-one-1234567890', 'tok-two-abcdefghij']);
  for (const bad of [undefined, '', '  ', 'short', 'has space', '<script>x</script>xxxx']) expect(googleConnectedAppsTokens(bad), String(bad)).toBeNull();
});
