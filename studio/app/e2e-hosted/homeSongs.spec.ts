// The home page's tracks to hear (Landing.tsx: "Hear 12 ready tracks", folded, and the short recordings of the three
// jobs), on a phone from TikTok, against the production build: the song box is on the first
// screen, a card plays its recording the moment it is tapped (no typing, no AI), one at a time, a long press plays it
// like a tap on Android, and the iPhone's silent switch does not mute it.
import { expect, test } from './fixtures';
import { prodUrl } from './env';

const SHOTS = process.env.SHOTS_DIR;
const shoot = async (page: import('@playwright/test').Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

const TIKTOK_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_36.5.0 BytedanceWebview/d8a21c6';
/** The ready tracks are folded: a tap on their line opens them. */
const openReady = (page: import('@playwright/test').Page) => page.locator('.hm-ready > summary').tap();
const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: TIKTOK_IPHONE };

test('a ready track plays at once, another takes over, and a job\'s recording takes over from it', async ({ browser }) => {
  const ctx = await browser.newContext({ ...phone, baseURL: prodUrl });
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    const w = window as unknown as { umami: unknown; __tracked: unknown[] };
    w.__tracked = [];
    w.umami = { track: (n: string, d: unknown) => { w.__tracked.push([n, d]); }, identify: () => {} };
  });
  const audio: string[] = [];
  page.on('response', (r) => { if (r.url().includes('/learn-audio/')) audio.push(r.url()); });
  await page.goto('/go/tiktok');
  await openReady(page);
  const hear = page.locator('.hm-rows');
  await expect(hear.getByRole('button', { name: /^Listen: / })).toHaveCount(12);
  const house = hear.getByRole('button', { name: 'Listen: House groove' });
  await house.scrollIntoViewIfNeeded();
  await house.tap();
  await expect(hear.getByRole('button', { name: 'Stop: House groove' })).toBeVisible();
  await expect.poll(() => audio.length).toBeGreaterThan(0);
  await page.waitForTimeout(1200);   // still playing (a failed load would have reset it)
  await expect(hear.getByRole('button', { name: 'Stop: House groove' })).toBeVisible();
  await shoot(page, 'home-songs-1-playing');
  // another card takes over: one at a time
  const tavern = hear.getByRole('button', { name: 'Listen: Tavern at night' });
  await tavern.scrollIntoViewIfNeeded();
  await tavern.tap();
  await expect(hear.getByRole('button', { name: 'Stop: Tavern at night' })).toBeVisible();
  await expect(hear.getByRole('button', { name: 'Listen: House groove' })).toBeVisible();
  // a job's recording plays, and the track stops
  const forest = page.locator('.hm-door').nth(1).locator('[data-listen]').nth(1);
  await forest.scrollIntoViewIfNeeded();
  await forest.tap();
  await expect(forest).toHaveAttribute('data-playing', 'true');
  await expect(hear.getByRole('button', { name: 'Listen: Tavern at night' })).toBeVisible();
  const taps = await page.evaluate(() => (window as unknown as { __tracked: [string, unknown][] }).__tracked.filter((t) => t[0] === 'hear-example').map((t) => t[1]));
  expect(taps).toHaveLength(3);
  expect(taps.slice(0, 2)).toEqual([{ song: 'house' }, { song: 'made-dnd-tavern' }]);
  await ctx.close();
});

// On a phone from TikTok only about 700 px of the page show: the box and its button come before the cards.
test('on a phone from TikTok, the song box and its button are on the first screen', async ({ browser }) => {
  const ctx = await browser.newContext({ ...phone, viewport: { width: 390, height: 700 }, baseURL: prodUrl });
  // a fresh visitor's GET /api/try holds visitor budget: answered here, so tryFirst still finds some
  await ctx.route((u) => u.pathname === '/api/try', (r) => r.fulfill({ json: { available: true } }));
  const page = await ctx.newPage();
  await page.goto('/go/tiktok');
  await expect(page.getByRole('button', { name: 'Make my track' }).first()).toBeInViewport({ ratio: 1 });
  await expect(page.locator('[data-try] textarea')).toBeInViewport({ ratio: 1 });
  await shoot(page, 'home-box-first');
  await ctx.close();
});

// A finger held on a card about half a second: Android then fires "contextmenu" and
// cancels the touch, so no click comes. A long press on a Listen
// button now plays it like a tap, and the click that may follow does not stop it again.
const TIKTOK_ANDROID = 'Mozilla/5.0 (Linux; Android 14; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36 musical_ly_2023605030 BytedanceWebview/d8a21c6';
test('on Android, a long press on a card plays it like a tap', async ({ browser }) => {
  const ctx = await browser.newContext({ ...phone, userAgent: TIKTOK_ANDROID, baseURL: prodUrl });
  const page = await ctx.newPage();
  await page.goto('/go/tiktok');
  await openReady(page);
  const hear = page.locator('.hm-rows');
  const card = hear.getByRole('button', { name: 'Listen: Ambient pad' });
  await card.scrollIntoViewIfNeeded();
  await expect(card).toBeVisible();
  const held = await card.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const at = { clientX: r.x + 20, clientY: r.y + 20, bubbles: true, cancelable: true, composed: true };
    el.dispatchEvent(new TouchEvent('touchstart', { ...at, touches: [], changedTouches: [] }));
    const menu = new PointerEvent('contextmenu', { ...at, pointerType: 'touch' });
    el.dispatchEvent(menu);
    return menu.defaultPrevented;
  });
  expect(held).toBe(true);   // no menu, no text selection over the card
  await expect(hear.getByRole('button', { name: 'Stop: Ambient pad' })).toBeVisible();
  // some phones still send the click when the finger lifts: the song keeps playing
  await card.dispatchEvent('click');
  await expect(hear.getByRole('button', { name: 'Stop: Ambient pad' })).toBeVisible();
  // a mouse's right click is not a press
  const other = hear.locator('[data-song-tile="maqam"]');
  await page.waitForTimeout(2100);
  const menu = await other.evaluate((el) => el.dispatchEvent(new PointerEvent('contextmenu', { bubbles: true, cancelable: true, pointerType: 'mouse' })));
  expect(menu).toBe(true);
  await expect(other).toHaveAttribute('aria-label', 'Listen: Maqam groove');
  await expect(hear.getByRole('button', { name: 'Stop: Ambient pad' })).toBeVisible();
  await ctx.close();
});

// A long press on an iPhone selects a button's words instead of pressing it. The big buttons of the home page, like the cards, select no text when held.
test('a long press on Make my song selects no text', async ({ browser }) => {
  const ctx = await browser.newContext({ ...phone, baseURL: prodUrl });
  const page = await ctx.newPage();
  await page.goto('/');
  const make = page.getByRole('button', { name: 'Make my track' });
  await expect(make).toBeVisible();
  expect(await make.evaluate((el) => getComputedStyle(el).userSelect)).toBe('none');
  await ctx.close();
});

// The iPhone's
// silent switch mutes a page in the "ambient" audio session; the songs of the public pages ask for "playback" before
// they sound, as the song editor does (audio/audioSession.ts).
test('on an iPhone, a song of the home page asks for the "playback" audio session, so the silent switch does not mute it', async ({ browser }) => {
  const ctx = await browser.newContext({ ...phone, baseURL: prodUrl });
  // Playwright's Linux WebKit has no navigator.audioSession (Safari has): a stand-in with Safari's default
  await ctx.addInitScript(() => {
    if (!('audioSession' in navigator)) Object.defineProperty(navigator, 'audioSession', { value: { type: 'auto' }, configurable: true });
  });
  const page = await ctx.newPage();
  await page.goto('/go/tiktok');
  expect(await page.evaluate(() => (navigator as any).audioSession.type)).toBe('auto');
  await openReady(page);
  const house = page.locator('.hm-rows [data-song-tile="house"]');
  await house.scrollIntoViewIfNeeded();
  await house.tap();
  await expect(house).toHaveAttribute('data-playing', 'true');
  expect(await page.evaluate(() => (navigator as any).audioSession.type)).toBe('playback');
  await ctx.close();
});
