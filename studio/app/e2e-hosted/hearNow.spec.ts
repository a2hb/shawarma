// The home page's one strong way in: "Hear a track" (Landing.tsx, orbPlay.ts), on the prerendered production page, in
// Chromium. One tap gives sound, on the first screen at every size; the steps it leaves are the ones the numbers are read
// from (tryBox.ts countPerson). No account and no database: not ./fixtures.
import { expect, test, type Browser, type Page } from '@playwright/test';   // no account and no database: not ./fixtures
import { prodUrl } from './env';
import { silenceContext } from '../e2e/silence';

const SHOTS = process.env.SHOTS_DIR;
type Sent = [string, Record<string, string> | undefined];
async function open(browser: Browser, path: string, o: { width: number; height: number; touch?: boolean; scheme?: 'light' | 'dark'; screen?: { width: number; height: number }; hold?: boolean } ) {
  const ctx = await browser.newContext({ viewport: { width: o.width, height: o.height }, ...(o.screen ? { screen: o.screen } : {}), ...(o.touch ? { isMobile: true, hasTouch: true } : {}), colorScheme: o.scheme ?? 'light', reducedMotion: 'reduce', baseURL: prodUrl });
  await silenceContext(ctx);
  const steps: string[] = [];
  await ctx.route((u) => u.pathname === '/api/try', (r) => r.fulfill({ json: { available: true } }));
  await ctx.route(/\/api\/try\/event$/, (r) => { steps.push(r.request().postDataJSON().step); return r.fulfill({ json: { ok: true } }); });
  // the test browser says it is one (navigator.webdriver), and such a visit counts nothing: here it plays a person's part
  await ctx.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false });
    const w = window as unknown as { umami: unknown; __sent: unknown[] };
    w.__sent = []; w.umami = { track: (e: string, d: unknown) => { w.__sent.push([e, d]); }, identify: () => {} };
  });
  let go = () => {};
  if (o.hold) { const held = new Promise<void>((ok) => { go = ok; }); await ctx.route(/\/assets\/homeScroll.*\.js/, async (r) => { await held; await r.continue(); }); }
  const page = await ctx.newPage();
  await page.goto(path, { waitUntil: o.hold ? 'commit' : 'load' });
  const live = () => expect(page.locator('.ld-home[data-live]')).toBeAttached();
  if (!o.hold) await live();
  const sent = () => page.evaluate(() => (window as unknown as { __sent: Sent[] }).__sent);
  return { ctx, page, steps, sent, live, go: () => go() };
}
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
test.use({ userAgent: UA });

const strong = (page: Page, sel: string) => page.locator(sel).evaluate((el) => getComputedStyle(el).backgroundImage.includes('gradient'));

test('one tap on "Hear a track" plays the whole track; then "Make my track" is the strong button; a second tap stops', async ({ browser }) => {
  const { ctx, page, steps, sent } = await open(browser, '/', { width: 390, height: 844, touch: true });
  const hear = page.locator('[data-hear-now]');
  await expect(hear).toHaveText('Hear a track');
  expect([await strong(page, '[data-hear-now]'), await strong(page, 'form[data-try] .ld-make')]).toEqual([true, false]);
  await hear.tap();
  await expect(hear).toHaveText('Stop the track');
  await expect(page.locator('[data-orb-go]')).toHaveAttribute('data-playing', 'true');
  // it really runs: the hand of the clock turns; and it is the whole track, not one part
  await expect.poll(() => page.locator('[data-orb-hand]').getAttribute('transform'), { timeout: 20_000 }).toMatch(/rotate\((?!0\.00)/);
  expect(await page.locator('[data-orb-parts] li[data-s="on"]').count()).toBe(4);
  expect([await strong(page, '[data-hear-now]'), await strong(page, 'form[data-try] .ld-make')]).toEqual([false, true]);
  // the counts: a hand, a sound and from where, the box in view, each once
  await expect.poll(() => [...steps].sort()).toEqual(['box', 'person', 'seen', 'sound', 'view']);
  expect((await sent()).filter(([e]) => ['person', 'first-sound', 'orb-tap', 'level'].includes(e))).toEqual([['person', { by: 'pointerdown' }], ['orb-tap', { on: 'yes', track: 'road', from: 'button' }], ['first-sound', { from: 'orb' }]]);
  await hear.tap();
  await expect(hear).toHaveText('Hear a track');
  await expect(page.locator('[data-orb]')).toHaveAttribute('data-on', 'false');
  await ctx.close();
});

test('by keyboard: the button is the first thing after the header, Enter plays; the box in use takes the strong colour', async ({ browser }) => {
  const { ctx, page } = await open(browser, '/', { width: 1280, height: 800 });
  await page.locator('[data-hear-now]').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-hear-now]')).toHaveText('Stop the track');
  await page.keyboard.press('Tab');
  await expect(page.locator('form[data-try] textarea')).toBeFocused();
  await ctx.close();
  const b = await open(browser, '/', { width: 1280, height: 800 });
  await b.page.locator('form[data-try] textarea').fill('calm rain');
  expect([await strong(b.page, '[data-hear-now]'), await strong(b.page, 'form[data-try] .ld-make')]).toEqual([false, true]);
  await b.ctx.close();
});

test('a tap before the script is there is kept: the whole track plays once it can', async ({ browser }) => {
  const { ctx, page, live, go } = await open(browser, '/', { width: 390, height: 844, touch: true, hold: true });
  await page.locator('[data-hear-now]').tap();
  await expect(page.locator('[data-orb]')).toHaveAttribute('data-asked', 'hear');
  go();
  await live();
  await expect(page.locator('[data-hear-now]')).toHaveText('Stop the track');
  await expect(page.locator('[data-orb]')).toHaveAttribute('data-level', '2');
  await ctx.close();
});

test('a visit nobody touches is a page load and no person; a random square-ish screen counts nothing, and a hand there says so', async ({ browser }) => {
  const idle = await open(browser, '/', { width: 1280, height: 800 });
  await idle.page.waitForTimeout(2500);
  expect([...idle.steps].sort()).toEqual(['box', 'seen', 'view']);
  await idle.ctx.close();
  const farm = await open(browser, '/', { width: 1200, height: 900, screen: { width: 1213, height: 1119 } });
  await farm.page.waitForTimeout(2500);
  expect(farm.steps).toEqual([]);
  await farm.page.locator('[data-hear-now]').click();
  await expect.poll(() => farm.steps).toEqual(['odd']);
  await farm.ctx.close();
});

test('the first screen at every size, both languages: the button and the box with its own button are on it, and nothing runs off', async ({ browser }) => {
  test.setTimeout(240_000);
  for (const [width, height] of [[320, 568], [360, 640], [375, 667], [390, 664], [390, 844], [820, 1180], [844, 390], [1280, 720], [1440, 900], [1920, 1080], [2560, 1440]] as const) {
    for (const [lang, path] of [['en', '/'], ['ar', '/ar']] as const) {
      for (const scheme of width === 390 || width === 1280 ? ['light', 'dark'] as const : ['light'] as const) {
        const at = `${path} ${width}x${height}`;
        const { ctx, page } = await open(browser, path, { width, height, touch: width < 1000, scheme });
        await page.evaluate(() => document.fonts.ready);
        await expect(page.locator('[data-hear-now]'), at).toBeInViewport({ ratio: 1 });
        expect((await page.locator('[data-hear-now]').boundingBox())!.height, at).toBeGreaterThanOrEqual(44);
        await expect(page.locator('form[data-try] textarea'), at).toBeInViewport({ ratio: 1 });
        await expect(page.locator('form[data-try] .ld-make'), at).toBeInViewport({ ratio: 1 });
        if (width >= 744) await expect(page.locator('[data-try-note]'), at).toBeInViewport({ ratio: 1 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), at).toBe(true);
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/home-${lang}-${width}x${height}${scheme === 'dark' ? '-dark' : ''}.png` });
        await ctx.close();
      }
    }
  }
});
