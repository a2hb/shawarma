// An old copy of the home page (TikTok keeps the page it loaded before the tap, and shows it later), against the
// production build: its page script is gone after a deploy, so nothing on it works and seo/staleBuild.ts never
// runs. public/theme.js, outside the bundle and fetched fresh, reloads it once into the current page.
// Also: the current page never reloads itself (build.json names this very build: commit and release).
import { expect, test } from './fixtures';
import { webkit, type BrowserContext, type Page } from '@playwright/test';
import { prodUrl } from './env';
import { launch } from '../e2e/browsers';

const TIKTOK_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_36.5.0 BytedanceWebview/d8a21c6';
const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: TIKTOK_IPHONE, baseURL: prodUrl };

/** The current home page, with its page script renamed to one an older deploy had (the server answers 404). */
async function oldCopy(ctx: BrowserContext): Promise<string> {
  const html = await (await ctx.request.get('/?from=tiktok')).text();
  expect(html).toMatch(/\/assets\/site-[\w-]+\.js/);
  return html.replace(/\/assets\/site-[\w-]+\.js/, '/assets/site-0ld0ld00.js');
}

/**
 * Counts the home page's loads; the first `old` of them get the old copy. The song box's offer (/api/try) is
 * answered "none": each new visitor's offer holds part of the visitors' daily budget, which tryFirst.spec needs.
 */
async function serve(page: Page, html: string, old: number) {
  await page.route((u) => u.pathname === '/api/try', (route) => route.fulfill({ json: { available: false } }));
  let loads = 0;
  await page.route((u) => u.pathname === '/', async (route) => {
    loads += 1;
    if (loads <= old) await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
    else await route.continue();
  });
  return () => loads;
}

test('an old copy whose page script is gone reloads once, and then the songs play', async ({ browser }) => {
  const ctx = await browser.newContext(phone);
  const page = await ctx.newPage();
  const loads = await serve(page, await oldCopy(ctx), 1);
  await page.goto('/?from=tiktok');
  await expect.poll(loads).toBe(2);
  await page.locator('.hm-ready > summary').tap();
  const card = page.locator('.hm-rows').getByRole('button', { name: 'Listen: Ambient pad' });
  await card.scrollIntoViewIfNeeded();
  await card.tap();
  await expect(page.locator('.hm-rows').getByRole('button', { name: 'Stop: Ambient pad' })).toBeVisible();
  await ctx.close();
});

test('a script that stays gone reloads the page once, never again', async ({ browser }) => {
  const ctx = await browser.newContext(phone);
  const page = await ctx.newPage();
  const loads = await serve(page, await oldCopy(ctx), 100);
  await page.goto('/?from=tiktok');
  await expect.poll(loads).toBe(2);
  await page.waitForTimeout(3000);
  expect(loads()).toBe(2);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();   // the page itself still shows
  await ctx.close();
});

test('the current page does not reload itself', async ({ browser }) => {
  const ctx = await browser.newContext(phone);
  const page = await ctx.newPage();
  const loads = await serve(page, '', 0);
  const builds: unknown[] = [];
  page.on('response', async (r) => { if (new URL(r.url()).pathname === '/build.json') builds.push(await r.json()); });
  await page.goto('/?from=tiktok');
  await expect.poll(() => builds.length).toBe(1);
  expect(builds[0]).toEqual({ commit: expect.stringMatching(/^[0-9a-f]{40}$/), version: expect.stringMatching(/^(\d+\.\d+\.\d+)?$/) });
  await page.waitForTimeout(3000);
  expect(loads()).toBe(1);
  await ctx.close();
});

/** The page, told that a newer build is live once `newer` is on. */
async function buildWatch(page: Page) {
  let newer = false;
  await page.route((u) => u.pathname === '/build.json', async (route) => {
    const r = await route.fetch();
    const b = await r.json();
    await route.fulfill({ response: r, json: newer ? { ...b, commit: 'b'.repeat(40) } : b });
  });
  return () => { newer = true; };
}
const comesBack = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

test('a page left open reloads into a new build when it comes back on screen, once', async ({ browser }) => {
  const ctx = await browser.newContext(phone);
  const page = await ctx.newPage();
  const loads = await serve(page, '', 0);
  const deploy = await buildWatch(page);
  await page.goto('/?from=tiktok');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.waitForTimeout(500);
  await comesBack(page);
  await page.waitForTimeout(500);
  expect(loads()).toBe(1);
  deploy();
  await comesBack(page);
  await expect.poll(loads).toBe(2);
  await page.waitForLoadState('load');
  await page.waitForTimeout(500);
  await comesBack(page);
  await page.waitForTimeout(500);
  expect(loads()).toBe(2);   // this build is known now: it never loops
  await ctx.close();
});

test('words in the box hold the reload back', async ({ browser }) => {
  const ctx = await browser.newContext(phone);
  const page = await ctx.newPage();
  const loads = await page.route((u) => u.pathname === '/api/try', (route) => route.fulfill({ json: { available: true } })).then(() => {
    let n = 0;
    page.on('request', (r) => { if (r.isNavigationRequest() && new URL(r.url()).pathname === '/') n += 1; });
    return () => n;
  });
  const deploy = await buildWatch(page);
  await page.goto('/?from=tiktok');
  await page.locator('[data-try]').getByRole('textbox', { name: 'What do you want to hear?' }).fill('Calm piano');
  await page.waitForTimeout(500);
  deploy();
  await comesBack(page);
  await page.waitForTimeout(1000);
  expect(loads()).toBe(1);
  await expect(page.locator('[data-try] textarea')).toHaveValue('Calm piano');
  await ctx.close();
});

test('on an iPhone, a tap on Sign in before the page script has loaded still opens the sign-in', async () => {
  // WebKit stops the page's unfinished
  // /assets/ files when a link is followed; their errors must not make the old-copy rule above reload the page, which would
  // cancel the tap. The iPhone's own browser: Chromium does not do it. Its own args (WebKit quits on --mute-audio).
  const wk = await launch(webkit, { headless: true, args: [] });
  try {
    const ctx = await wk.newContext(phone);
    const page = await ctx.newPage();
    await serve(page, '', 0);
    // a slow phone network: the page's scripts arrive 3 s late
    await page.route((u) => u.pathname.startsWith('/assets/') && u.pathname.endsWith('.js'), async (route) => {
      await new Promise((r) => setTimeout(r, 3000));
      await route.continue().catch(() => {});
    });
    await page.goto('/?from=tiktok', { waitUntil: 'commit' });
    const signIn = page.locator('a.ld-pill:visible', { hasText: 'Sign in' }).first();
    await signIn.waitFor();
    const box = (await signIn.boundingBox())!;
    expect(await page.evaluate(() => document.documentElement.dataset.inapp)).toBeUndefined();   // the page script is not there yet
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page).toHaveURL(/[?&]inapp=1/, { timeout: 15_000 });
    await expect(page.locator('.signin-sheet')).toBeVisible({ timeout: 15_000 });
    await ctx.close();
  } finally { await wk.close(); }
});

// only the last failed address was remembered, so two files that both kept failing took turns and the page loaded
// again without end (3,065 times in 40 seconds); an ad blocker or a firewall is enough
for (const path of ['/', '/table', '/make/dnd-music']) test(`${path} with every script blocked loads again once, not for ever, and can be read`, async ({ browser }) => {
  const ctx = await browser.newContext();
  let loads = 0;
  ctx.on('request', (r) => { if (r.isNavigationRequest() && new URL(r.url()).pathname === path) loads++; });
  await ctx.route(/\/assets\/.*\.js/, (r) => r.abort());
  const page = await ctx.newPage();
  await page.goto(prodUrl + path, { waitUntil: 'commit' });
  await page.waitForTimeout(4000);
  expect(loads).toBeLessThanOrEqual(2);
  await expect(page.locator('h1').first()).toBeVisible();
  await ctx.close();
});
