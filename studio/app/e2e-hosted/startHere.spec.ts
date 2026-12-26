// The home page's other ways in: today's track (only while the daily machine has one; Play plays it here), a track for
// someone, and the game table (public, no account). Against the production build (the home page is prerendered).
// SHOTS_DIR saves the screens for review.
import fs from 'node:fs';
import { type Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { prodUrl } from './env';
import { silenceContext } from '../e2e/silence';

const SHOTS = process.env.SHOTS_DIR;
async function shoot(page: Page, name: string, full = false) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: full });
}
const DAILY = {
  track: { id: 'd-home', day: '2026-11-11', title: { en: 'Rain on the souq', ar: 'مطر على السوق' }, request: { en: 'oud and darbuka under soft rain', ar: 'عود ودربكة تحت مطر خفيف' }, code: 'setcpm(30)\ns("bd sd")', plays: 3 },
  earlier: [],
};
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, baseURL: prodUrl };
const LAPTOP = { viewport: { width: 1440, height: 900 }, baseURL: prodUrl };

for (const [size, opts] of [['1440', LAPTOP], ['390', PHONE]] as const) {
  test(`${size}: under the first view; today's track only when there is one, and its Play plays it here`, async ({ browser }) => {
    for (const daily of [false, true]) {
      const ctx = await browser.newContext({ ...opts, colorScheme: 'dark', reducedMotion: 'reduce' });
      await silenceContext(ctx);
      // a fresh visitor's GET /api/try holds visitor budget: answered here
      await ctx.route((u) => u.pathname === '/api/try', (r) => r.fulfill({ json: { available: true } }));
      await ctx.route((u) => u.pathname === '/api/site/machines', (r) => r.fulfill({ json: { daily, library: false } }));
      if (daily) await ctx.route((u) => u.pathname === '/api/daily', (r) => r.fulfill({ json: DAILY }));
      const page = await ctx.newPage();
      await page.goto('/');
      const section = page.locator('[data-start-here]');
      // under the hero: after the box
      expect((await section.boundingBox())!.y).toBeGreaterThan((await page.locator('.ld-hero [data-try]').boundingBox())!.y);
      const today = section.locator('[data-start-today]');
      const someone = section.getByRole('link', { name: 'A track for someone' });
      await expect(section.getByRole('link', { name: 'Open the game table' })).toHaveAttribute('href', '/table');
      await expect(someone).toHaveAttribute('href', '/open?someone=1');
      if (!daily) {
        await page.waitForTimeout(800);
        await expect(today).toBeHidden();
        await someone.scrollIntoViewIfNeeded();
        await shoot(page, `home-start-${size}-no-today`);
      } else {
        await expect(today).toBeVisible();
        await expect(today.locator('[data-today-line]')).toHaveText('Rain on the souq · oud and darbuka under soft rain');
        const play = today.getByRole('button', { name: 'Play today’s track: Rain on the souq' });
        await someone.scrollIntoViewIfNeeded();
        await shoot(page, `home-start-${size}`);
        await play.click();
        await expect(play).toHaveAttribute('data-playing', 'true', { timeout: 60_000 });
        await expect(play).toContainText('Stop');
        await play.click();
        await expect(play).toHaveAttribute('data-playing', 'false');
        await page.evaluate(() => window.scrollTo(0, 0));
        await shoot(page, `home-${size}-full`, true);
      }
      await ctx.close();
    }
  });
}

test('"Open the game table": the table opens with no account', async ({ browser }) => {
  const ctx = await browser.newContext(PHONE);
  await ctx.route((u) => u.pathname === '/api/try', (r) => r.fulfill({ json: { available: true } }));
  const page = await ctx.newPage();
  await page.goto('/');
  await page.getByRole('link', { name: 'Open the game table' }).click();
  await expect(page).toHaveURL(`${prodUrl}/table`);
  await expect(page.locator('h1').first()).toBeVisible();
  await ctx.close();
});
