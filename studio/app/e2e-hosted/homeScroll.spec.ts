// The home page (Landing.tsx, home.css, homeScroll.ts) on the real prerendered page: the track box makes a track at
// laptop and phone size (on a phone it then offers Send to my laptop, with nothing over it); the "Now playing" pill
// keeps the track going from the top of the page to the bottom; nothing pins, the page is a few screens long and
// never turns sideways; with reduced motion nothing moves.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { databaseUrl, prodDbName, prodUrl } from './env';

const LAPTOP = { viewport: { width: 1440, height: 900 }, baseURL: prodUrl };
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, baseURL: prodUrl };

type PgClient = { connect(): Promise<void>; query(sql: string, values?: unknown[]): Promise<{ rows: unknown[] }>; end(): Promise<void> };
const pg = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../server/package.json'))('pg') as {
  Client: new (o: { connectionString: string }) => PgClient;
};
async function prodSql(text: string) {
  const c = new pg.Client({ connectionString: databaseUrl.replace(/\/[^/]+$/, `/${prodDbName}`) });
  await c.connect();
  try { await c.query(text); } finally { await c.end(); }
}

async function open(page: Page, url = '/') {
  await page.addInitScript(() => {
    const w = window as unknown as { umami: unknown; __tracked: unknown[] };
    w.__tracked = [];
    w.umami = { track: (n: string, d: unknown) => { w.__tracked.push([n, d]); }, identify: () => {} };
  });
  await page.goto(url);
  // the moving parts are loaded after the page shows
  await expect(page.locator('.ld-home[data-live]')).toBeAttached();
}
const tracked = (page: Page, name: string) => page.evaluate((n) => (window as unknown as { __tracked: [string, unknown][] }).__tracked.filter((t) => t[0] === n), name);
const scrollWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth);

/** Scrolls from the top of the page to the bottom in steps, checking the song still plays (and nothing is wider than the screen) at each one. */
async function scrollDown(page: Page, width: number, playing: () => Promise<void>) {
  const total = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  for (let i = 1; i <= 12; i++) {
    await page.evaluate((y) => window.scrollTo({ top: y, behavior: 'instant' }), Math.round((total * i) / 12));
    await page.waitForTimeout(120);
    await playing();
    expect(await scrollWidth(page)).toBe(width);
  }
}

/** Opens "Hear 12 ready tracks". */
async function openReady(page: Page) {
  await page.locator('.hm-ready > summary').click();
  await expect(page.locator('.hm-rows')).toBeVisible();
}

test.describe('the song box', () => {
  test.beforeEach(async () => {
    await prodSql(`delete from rate_limits where key like 'tryIp:%'`);
    await prodSql(`update daily_budgets set daily_usd = 20 where pool in ('visitor', 'global')`);
  });
  for (const [size, opts] of [['laptop', LAPTOP], ['phone', PHONE]] as const) {
    test(`${size}: on the first screen, it makes a song that plays`, async ({ browser }) => {
      const ctx = await browser.newContext(opts);
      const page = await ctx.newPage();
      await open(page);
      const box = page.locator('[data-try]');
      await expect(box).toHaveAttribute('data-try-ready', '');
      await expect(box.getByRole('button', { name: 'Make my track' })).toBeInViewport({ ratio: 1 });
      await expect(box.getByRole('textbox', { name: 'What do you want to hear?' })).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Music from one sentence.');
      await box.getByRole('textbox').fill('Calm piano for studying');
      await box.getByRole('button', { name: 'Make my track' }).click();
      const song = page.locator('[data-try-song]');
      await expect(song.getByText('Your track', { exact: true })).toBeVisible({ timeout: 30_000 });
      const play = song.locator('[data-try-play]');
      // it plays by itself, or asks for one tap where the browser wants one
      await expect(play.and(page.locator('[data-playing="true"]')).or(song.getByText('Tap to hear your track'))).toBeVisible({ timeout: 30_000 });
      if (await play.getAttribute('data-playing') !== 'true') await play.click();
      await expect(play).toHaveAttribute('data-playing', 'true', { timeout: 30_000 });
      if (size === 'phone') {
        // Send to my laptop, with the "Now playing" pill out of its way while the card shows
        const send = song.getByRole('button', { name: 'Send to my laptop' });
        await expect(send).toBeVisible();
        await expect(page.locator('[data-mini]')).toBeHidden();
        await send.click();
        await expect(song.getByRole('textbox', { name: 'Your email' })).toBeFocused();
      } else {
        await expect(song.getByRole('button', { name: 'Keep my track' })).toBeVisible();
        // the card is the player while it shows (firstRun.spec.ts)
        await expect(page.locator('[data-mini]')).toBeHidden();
        // scrolled away, the pill is there with its Pause
        await page.evaluate(() => window.scrollTo({ top: document.querySelector('.ld-hero')!.getBoundingClientRect().bottom + scrollY + 200, behavior: 'instant' }));
        await expect(page.locator('[data-mini]')).toBeVisible();
        await expect(play).toHaveAttribute('data-playing', 'true');
      }
      await ctx.close();
    });
  }
});

for (const [size, opts] of [['phone', PHONE], ['laptop', LAPTOP]] as const) {
  test(`${size}: the "Now playing" pill follows what plays from the end of the first view to the bottom; the page never scrolls sideways`, async ({ browser }) => {
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    await open(page);
    const mini = page.locator('[data-mini]');
    await expect(mini).toBeHidden();
    // the orb plays; while the first view shows, its own button is the player
    const orb = page.locator('[data-orb-go]');
    await orb.click();
    await expect(orb).toHaveAttribute('data-playing', 'true');
    await expect(mini).toBeHidden();
    await page.evaluate(() => window.scrollTo({ top: document.querySelector('#faq')!.getBoundingClientRect().top + scrollY, behavior: 'instant' }));
    await expect(mini).toBeVisible();
    await expect(mini.locator('[data-mini-name]')).toHaveText('The long road');
    await expect(mini).toHaveAttribute('data-on', 'true');
    // its button is the track's own: pause, then play again
    await mini.getByRole('button', { name: 'Pause: The long road' }).click();
    await expect(orb).toHaveAttribute('data-playing', 'false');
    await expect(mini).toHaveAttribute('data-on', 'false');
    await mini.getByRole('button', { name: 'Play: The long road' }).click();
    await expect(orb).toHaveAttribute('data-playing', 'true');
    // a ready track takes over
    await openReady(page);
    const ambient = page.locator('.hm-rows [data-song-tile="ambient"]');
    await ambient.click();
    await expect(ambient).toHaveAttribute('data-playing', 'true');
    await expect(ambient.locator('[data-secs]')).toHaveText(/^0:\d\d \/ 0:14$/);
    await expect(orb).toHaveAttribute('data-playing', 'false');
    await expect(mini.locator('[data-mini-name]')).toHaveText('Ambient pad');
    await scrollDown(page, opts.viewport.width, async () => { await expect(ambient).toHaveAttribute('data-playing', 'true'); });
    await expect(mini).toBeVisible();
    await expect(mini.locator('[data-mini-state]')).toHaveText('Now playing');
    const box = (await mini.boundingBox())!;
    expect(box.height).toBeLessThan(90);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(Math.round(box.y + box.height)).toBeGreaterThanOrEqual(opts.viewport.height - 48);
    await mini.getByRole('button', { name: 'Pause: Ambient pad' }).click();
    await expect(mini.locator('[data-mini-state]')).toHaveText('Paused');
    expect(await tracked(page, 'mini-play')).toEqual([['mini-play', { action: 'pause' }], ['mini-play', { action: 'play' }], ['mini-play', { action: 'pause' }]]);
    await ctx.close();
  });

  test(`${size}: a short page; nothing pins; the jobs, the code, the twelve tracks folded, the price, the questions, in that order`, async ({ browser }) => {
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    await open(page);
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThan(size === 'phone' ? 5600 : 4 * 900);
    expect(await page.evaluate(() => Array.from(document.querySelectorAll('.ld-home *')).filter((e) => getComputedStyle(e).position === 'sticky').length)).toBe(0);
    const order = await page.evaluate(() => ['.ld-hero', '.hm-doors', '#hm-how', '#hm-hear', '#hm-price', '#faq', '.ld-foot'].map((s) => document.querySelector(s)!.getBoundingClientRect().top + scrollY));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    await expect(page.locator('.hm-door h3')).toHaveText(['Games', 'Game nights', 'Videos']);
    await expect(page.locator('.hm-door > a')).toHaveText(['Music for games', 'Open the game table', 'Music for videos']);
    await expect(page.locator('.hm-door > a.ld-pill')).toHaveAttribute('href', '/table');   // the one button: it plays with no account
    // the tracks are folded: a tap on the line opens them, twelve, each with "Make it mine"
    await expect(page.locator('.hm-rows')).toBeHidden();
    await openReady(page);
    await expect(page.locator('.hm-rows [data-listen]')).toHaveCount(12);
    await expect(page.locator('.hm-rows').getByRole('link', { name: 'Make it mine' })).toHaveCount(12);
    expect(new Set(await page.locator('.hm-row').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().left)))).size).toBe(size === 'phone' ? 1 : 3);
    await expect(page.locator('.hm-price')).toContainText(/Pro is \$\d+ a month/);
    await expect(page.locator('.hm-price')).toContainText('5 changes in the chat');
    await expect(page.locator('#faq dt').first()).toHaveText('Is it free?');
    // works in Claude: folded under the code, the address and three steps inside
    const claude = page.locator('.hm-claude');
    await claude.locator('summary').click();
    await expect(claude).toContainText('https://shawarma.example/mcp');
    await expect(claude.locator('li')).toHaveCount(3);
    expect(await scrollWidth(page)).toBe(opts.viewport.width);
    await ctx.close();
  });
}

test('"Make it mine" puts the track\'s sentence in the box and brings the box onto the screen; sent as it is, it counts as ready', async ({ browser }) => {
  for (const opts of [LAPTOP, PHONE]) {
    const ctx = await browser.newContext(opts);
    const posted: unknown[] = [];
    await ctx.route((u) => u.pathname === '/api/try', async (r) => {
      if (r.request().method() === 'POST') { posted.push(r.request().postDataJSON()); await r.fulfill({ json: { fallback: true } }); } else await r.fulfill({ json: { available: true } });
    });
    await ctx.route(/\/api\/try\/event$/, (route) => route.fulfill({ json: { ok: true } }));
    const page = await ctx.newPage();
    await open(page);
    await expect(page.locator('[data-try]')).toHaveAttribute('data-try-ready', '');
    await openReady(page);
    await page.locator('.hm-rows > li').nth(2).getByRole('link', { name: 'Make it mine' }).click();
    const input = page.locator('[data-try] textarea');
    await expect(input).toHaveValue('boss fight for my game, fast strings');
    await expect(input).toBeFocused();
    await expect(input).toBeInViewport({ ratio: 1 });
    await expect(page.locator('[data-try] .ld-make')).toBeInViewport({ ratio: 1 });
    await page.locator('[data-try] .ld-make').click();
    await expect.poll(() => posted.length).toBe(1);
    expect(posted[0]).toEqual({ request: 'boss fight for my game, fast strings' });
    expect(await tracked(page, 'make-mine')).toEqual([['make-mine', { track: 'boss' }]]);
    expect(await tracked(page, 'make-song')).toEqual([['make-song', { from: 'ready' }]]);
    await ctx.close();
  }
});

test('reduced motion: all the content, nothing moving', async ({ browser }) => {
  const ctx = await browser.newContext({ ...LAPTOP, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await open(page);
  await page.evaluate(() => window.scrollTo({ top: 900, behavior: 'instant' }));
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length)).toBe(0);
  // the orb plays; its core stands still and no note flashes (the hand still says where it is)
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.locator('[data-orb-levels] label').nth(2).click();
  await expect(page.locator('[data-orb-go]')).toHaveAttribute('data-playing', 'true');
  await page.waitForTimeout(1500);
  expect(await page.locator('.hm-orb').evaluate((el) => [el.style.getPropertyValue('--beat'), el.style.getPropertyValue('--r'), el.querySelectorAll('.hit').length])).toEqual(['', '', 0]);
  expect(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length)).toBe(0);
  expect(await scrollWidth(page)).toBe(1440);
  await ctx.close();
});

// Every width between a phone and a wide screen: the short page never turns sideways and its last button is whole.
test('the page fits its column at every width', async ({ browser }) => {
  for (const url of ['/', '/ar']) for (const [width, height] of [[320, 568], [390, 844], [768, 1024], [1024, 768], [1280, 800], [1440, 900], [1920, 1080], [2560, 1440]]) {
    const ctx = await browser.newContext({ viewport: { width, height }, baseURL: prodUrl, ...(width < 700 ? { isMobile: true, hasTouch: true } : {}) });
    const page = await ctx.newPage();
    await open(page, url);
    expect(await scrollWidth(page), `${url} ${width}`).toBe(width);
    // nothing in the first view or the wall is cut by the screen's edge
    await page.locator('[data-ideas-more] > summary').click();   // with the other ideas open too
    const cut = await page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('[data-style], .hm-ideas, .hm-sound, .hm-ask, .hm-lines, .hm-levels, .hm-price-make, [data-try] .ld-make'))
      .filter((e) => { const r = e.getBoundingClientRect(); return e.checkVisibility() && r.width > 0 && (r.left < 0 || r.right > innerWidth + 0.5); }).map((e) => e.className));
    expect(cut, `${url} ${width}`).toEqual([]);
    await ctx.close();
  }
});

/** How far the letters of an element's text reach past its own box (px, top and bottom; 0 = none), measured from the font. */
const inkOutside = (page: Page, selector: string) => page.locator(selector).evaluate((el) => {
  const range = document.createRange();
  range.selectNodeContents(el);
  const line = range.getClientRects()[0];
  const cs = getComputedStyle(el);
  const ctx = document.createElement('canvas').getContext('2d')!;
  ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const m = ctx.measureText(el.textContent ?? '');
  const baseline = line.top + m.fontBoundingBoxAscent;
  const box = el.getBoundingClientRect();
  return { top: Math.max(0, box.top - (baseline - m.actualBoundingBoxAscent)), bottom: Math.max(0, baseline + m.actualBoundingBoxDescent - box.bottom) };
});

// the player's "House groove" lost the tail of its g (the name clips to its box for the "…").
for (const url of ['/', '/ar']) {
  test(`phone ${url}: the "Now playing" pill's track name shows whole letters`, async ({ browser }) => {
    const ctx = await browser.newContext(PHONE);
    const page = await ctx.newPage();
    await open(page, url);
    // the pill shows once something plays (firstRun.spec.ts): a ready track
    const house = page.locator('.hm-rows [data-song-tile="house"]');
    await openReady(page);
    await house.click();
    await expect(house).toHaveAttribute('data-playing', 'true');
    // at the questions no button of the page is in the pill's place (it steps aside for "Make it mine" and "Make my track")
    await page.evaluate(() => window.scrollTo({ top: document.querySelector('#faq')!.getBoundingClientRect().top + scrollY, behavior: 'instant' }));
    await page.waitForTimeout(400);
    await expect(page.locator('[data-mini-name]')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const out = await inkOutside(page, '[data-mini-name]');
    expect(out.top).toBeLessThanOrEqual(0.5);
    expect(out.bottom).toBeLessThanOrEqual(0.5);
    await ctx.close();
  });
}
