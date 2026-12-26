// The embed player: a shared track on someone else's site. A maker shares a track on the production build; the
// server renders the SHARED version to an MP3 on the render worker; a page on another origin puts /embed/<id> in an
// iframe; it plays there (counted as an embed play), and "Make your own" opens /go/embed in a new tab, which lands
// on /?from=embed with the source cookie (a sign-up from it gets signup_source 'embed'). The page may be framed by
// anyone (frame-ancestors *, no X-Frame-Options); oEmbed answers for the share link. SHOTS_DIR saves the player in
// both themes, laptop and phone, and the Share box.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Browser, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { databaseUrl, oidcPort, prodDbName, prodUrl } from './env';

type PgClient = { connect(): Promise<void>; query(sql: string, values?: unknown[]): Promise<{ rows: any[] }>; end(): Promise<void> };
const pg = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../server/package.json'))('pg') as {
  Client: new (o: { connectionString: string }) => PgClient;
};
async function prodSql(text: string, values: unknown[] = []) {
  const c = new pg.Client({ connectionString: databaseUrl.replace(/\/[^/]+$/, `/${prodDbName}`) });
  await c.connect();
  try { return (await c.query(text, values)).rows; } finally { await c.end(); }
}
const SHOTS = process.env.SHOTS_DIR;
const shoot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

// synths only: the e2e's render worker has no sound packs
const TRACK = `setcpm(30)
note("c3 e3 g3 c4").s("sawtooth").gain(.2)
`;
const NAME = 'Cave Drip Loop';
const MAKER = 'Embed Fox 27';
const DESKTOP_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36';
const LAPTOP = { viewport: { width: 1280, height: 800 }, baseURL: prodUrl };

test.beforeEach(async () => {
  await prodSql('update users set nickname = null where nickname = $1', [MAKER]);
  await prodSql(`delete from rate_limits where key like 'sharePlay:%' or key like 'shareEmbedPlay:%'`);
});

/** A maker on the production build with one shared track; their page stays open, signed in. */
async function sharedTrack(browser: Browser) {
  const ctx = await browser.newContext(LAPTOP);
  const page = await ctx.newPage();
  await page.goto('/');
  await page.getByRole('link', { name: /Continue with Google/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill(`embed-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`);
  await page.getByRole('textbox', { name: 'Name' }).fill('Maker Person');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
  await page.waitForURL((u) => u.origin === prodUrl);
  const made = await page.evaluate(async ({ name, code, nickname }) => {
    const call = async (url: string, method: string, body: unknown) => {
      const r = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      if (!r.ok) throw new Error(`${method} ${url}: ${r.status} ${await r.text()}`);
      return r.json();
    };
    const project = await call('/api/projects', 'POST', { name, code });
    await call('/api/account/nickname', 'PUT', { nickname });
    const share = (await call(`/api/projects/${project.id}/share`, 'POST', {})).share;
    return { id: share.id as string, slug: project.id as string };
  }, { name: NAME, code: TRACK, nickname: MAKER });
  return { ...made, maker: page, ctx };
}

/** Waits for the render worker to finish the share's MP3. */
async function audioReady(id: string) {
  await expect.poll(async () => (await prodSql('select status, error from share_audio where share_id = $1', [id]))[0], { timeout: 110_000, intervals: [1000] })
    .toMatchObject({ status: 'done' });
}

/**
 * A page on another origin with the player in an iframe, as a blog puts it: served by a small server of the test's own
 * on 127.0.0.1 (another origin and site than the player's http://localhost:<port>; a real loopback answer, so the
 * browser's local-network rules see a local page framing a local page, as a public site framing the public player).
 */
const hostHtml = (src: string, height: number) => `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{font-family:sans-serif;margin:0;padding:24px;background:#faf6f0}</style></head>
  <body><h2>Level 3 has music now</h2><p>Made this in ten minutes, it plays in the game and here:</p>
  <iframe id="player" src="${src}" width="100%" height="${height}" frameborder="0" allow="autoplay" loading="lazy" title="${NAME} on Shawarma"></iframe></body></html>`;
let site: http.Server;
let siteUrl = '';
let hostPageHtml = '';
test.beforeAll(async () => {
  site = http.createServer((_req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(hostPageHtml); });
  await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
  siteUrl = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
});
test.afterAll(async () => { await new Promise((resolve) => site.close(resolve)); });
async function hostPage(page: Page, src: string, height = 152) {
  hostPageHtml = hostHtml(src, height);
  await page.goto(`${siteUrl}/posts/level-3?${Date.now()}`);
  return page.frameLocator('#player');
}

test('the embed player plays the shared version inside a cross-origin iframe, and its link carries from=embed', async ({ browser }) => {
  test.setTimeout(240_000);
  const { id, ctx } = await sharedTrack(browser);
  await audioReady(id);

  // framed by anyone, never indexed; the song page keeps its own ancestors
  const res = await ctx.request.get(`${prodUrl}/embed/${id}`);
  expect(res.status()).toBe(200);
  expect(res.headers()['content-security-policy']).toContain('frame-ancestors *');
  expect(res.headers()['x-frame-options']).toBeUndefined();
  expect(res.headers()['x-robots-tag']).toBe('noindex');
  expect((await ctx.request.get(`${prodUrl}/s/${id}`)).headers()['content-security-policy']).toContain("frame-ancestors 'self'");
  // oEmbed for the share link
  const o = await (await ctx.request.get(`${prodUrl}/oembed?url=${encodeURIComponent(`${prodUrl}/s/${id}`)}&format=json`)).json();
  expect(o).toMatchObject({ type: 'rich', height: 152, title: NAME, author_name: MAKER });
  expect(o.html).toContain(`src="${prodUrl}/embed/${id}"`);
  // the MP3 has the credit in its tags (ID3)
  const mp3 = await ctx.request.get(`${prodUrl}/api/shares/${id}/audio.mp3`);
  expect(mp3.headers()['content-type']).toBe('audio/mpeg');
  expect((await mp3.body()).toString('latin1')).toContain('Music: made with shawarma.example');

  // a stranger's page on another origin
  // a person's browser (a headless one is not counted as a visit, operator/sources.ts fromMonitor)
  const visitor = await browser.newContext({ viewport: { width: 1280, height: 800 }, userAgent: DESKTOP_UA });
  const page = await visitor.newPage();
  const frame = await hostPage(page, `${prodUrl}/embed/${id}?theme=light`);
  const ep = frame.locator('.ep');
  await expect(ep).toHaveAttribute('data-state', 'idle');
  await expect(frame.locator('.ep-title')).toHaveText(NAME);
  await expect(frame.locator('.ep-by')).toHaveText(`by ${MAKER}`);
  await expect(frame.locator('.ep-time')).toHaveText(/^0:\d\d$/);
  await shoot(page, 'embed-light-desktop');
  await frame.getByRole('button', { name: 'Play' }).click();
  await expect(ep).toHaveAttribute('data-state', 'playing', { timeout: 20_000 });
  await expect.poll(() => frame.locator('audio').evaluate((a: HTMLAudioElement) => a.currentTime), { timeout: 15_000 }).toBeGreaterThan(0.5);
  await expect(frame.locator('.ep-wave b.on').first()).toBeVisible();
  await expect(frame.locator('.ep-time')).toHaveText(/^0:0[1-9] \/ 0:\d\d$/);
  await expect(frame.getByRole('button', { name: 'Pause' })).toBeVisible();
  // the play is counted, as an embed play
  await expect.poll(async () => (await prodSql(`select coalesce(sum(count), 0)::int as n from share_events where share_id = $1 and kind = 'embed_play'`, [id]))[0].n).toBe(1);
  expect((await prodSql('select plays from shares where id = $1', [id]))[0].plays).toBe(1);
  await frame.getByRole('button', { name: 'Pause' }).click();
  await expect(ep).toHaveAttribute('data-state', 'paused');

  // "Make your own": a new tab, /go/embed, then the home page with from=embed and the source cookie
  const make = frame.locator('.ep-make');
  await expect(make).toHaveAttribute('href', `${prodUrl}/go/embed`);
  await expect(make).toHaveAttribute('target', '_blank');
  const [tab] = await Promise.all([visitor.waitForEvent('page'), make.click()]);
  await tab.waitForURL((u) => u.origin === prodUrl && u.searchParams.get('from') === 'embed');
  expect((await visitor.cookies(prodUrl)).find((c) => c.name === 'shawarma_src')?.value).toBe('embed');

  // dark, and a phone-wide page
  const dark = await hostPage(page, `${prodUrl}/embed/${id}?theme=dark`);
  await expect(dark.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(dark.locator('.ep')).toHaveAttribute('data-state', 'idle');
  await shoot(page, 'embed-dark-desktop');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(dark.locator('.ep-make')).toBeVisible();
  // the card fits the frame's 152: nothing is cut off at the bottom
  expect(await dark.locator('.ep-foot').evaluate((el) => el.getBoundingClientRect().bottom <= document.documentElement.clientHeight)).toBe(true);
  await shoot(page, 'embed-dark-phone');
  await visitor.close();
  await ctx.close();
});

test('stop sharing: the embed says the track is not shared any more, and its sound is gone', async ({ browser }) => {
  const { id, slug, maker, ctx } = await sharedTrack(browser);
  await maker.evaluate(async (s) => { await fetch(`/api/projects/${s}/share`, { method: 'DELETE' }); }, slug);
  const res = await ctx.request.get(`${prodUrl}/embed/${id}`);
  expect(res.status()).toBe(404);
  expect(res.headers()['content-security-policy']).toContain('frame-ancestors *');
  expect(await res.text()).toContain('This track isn’t shared any more');
  expect((await ctx.request.get(`${prodUrl}/api/shares/${id}/audio.mp3`)).status()).toBe(404);
  await ctx.close();
});
