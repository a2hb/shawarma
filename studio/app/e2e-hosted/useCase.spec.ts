// The Halloween look and its party track (landing/made/horror-music.ts), on the production build: the old address
// leads to it, it is Halloween in both themes (night sky, moon clear of the title, at every width), the track plays
// from its card under the page CSP, and "Make it yours" opens it as a track through sign-in.
import { expect, test } from './fixtures';
import { prodUrl } from './env';

test.use({ baseURL: prodUrl });

const PAGE = '/make/horror-music';

test('the Halloween party track: the old address leads to it, it plays, and opens as a track after sign-in', async ({ page }) => {
  const violations: string[] = [];
  page.on('console', (m) => { if (/Content Security Policy|Refused to/.test(m.text())) violations.push(m.text()); });
  const audio: { type: string; status: number }[] = [];
  page.on('response', (r) => { if (r.url().includes('/learn-audio/')) audio.push({ type: r.headers()['content-type'] ?? '', status: r.status() }); });

  await page.goto('/learn/halloween-party-music');
  await expect(page).toHaveURL(`${prodUrl}${PAGE}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Horror music that creeps in');
  await expect(page).toHaveTitle(/horror music/i);

  await page.getByRole('button', { name: 'Listen: Haunted house party' }).click();
  await expect(page.getByRole('button', { name: 'Stop: Haunted house party' })).toBeVisible();
  await expect.poll(() => audio.length).toBeGreaterThan(0);
  expect(audio[0].type).toBe('audio/mpeg');
  expect([200, 206]).toContain(audio[0].status);
  await page.waitForTimeout(1500);   // still playing a moment later (a failed load would have reset it)
  await expect(page.getByRole('button', { name: 'Stop: Haunted house party' })).toBeVisible();
  expect(violations).toEqual([]);

  await page.locator('.mf-more a[href="/open?example=halloween-party"]').click();
  await page.getByRole('textbox', { name: 'Email' }).fill(`halloween-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Name' }).fill('Halloween Tester');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
  const projects = page.getByRole('navigation', { name: 'Your tracks' });
  await expect(projects.getByRole('button', { name: /^Haunted house party/ })).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.cm-content')).toContainText('const ghost = note(');
});

const WIDTHS = [{ name: 'phone', width: 390, height: 844 }, { name: 'tablet', width: 820, height: 1180 }, { name: 'desktop', width: 1440, height: 900 }];
for (const w of WIDTHS) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`looks like Halloween on a ${w.name}, ${scheme} theme: night sky, moon clear of the title, nothing off the side`, async ({ browser }) => {
      const ctx = await browser.newContext({ viewport: { width: w.width, height: w.height }, colorScheme: scheme });
      const page = await ctx.newPage();
      await page.goto(`${prodUrl}${PAGE}`);
      await page.evaluate(() => document.fonts.ready);
      // a night sky whatever the theme
      const bg = await page.locator('.ld-theme-halloween').evaluate((el) => getComputedStyle(el).backgroundColor);
      const [r, g, b] = bg.match(/\d+/g)!.map(Number);
      expect(r + g + b, `background ${bg}`).toBeLessThan(120);
      // the title in its spooky face, loaded
      expect(await page.locator('.uc-title').evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/Creepster/);
      expect(await page.evaluate(() => document.fonts.check('40px Creepster'))).toBe(true);
      // the moon sits clear of the title's words
      const words = await page.locator('.uc-title').evaluate((el) => { const rg = document.createRange(); rg.selectNodeContents(el); return Array.from(rg.getClientRects()).map((x) => ({ x: x.x, y: x.y, w: x.width, h: x.height })); });
      const m = (await page.locator('.uc-moon').boundingBox())!;
      const hit = (a: { x: number; y: number; w: number; h: number }) => a.x < m.x + m.width && a.x + a.w > m.x && a.y < m.y + m.height && a.y + a.h > m.y;
      expect(words.filter(hit), `title words under the moon ${JSON.stringify(m)}`).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), 'no sideways scroll').toBeLessThanOrEqual(w.width);
      await page.screenshot({ path: `/tmp/usecase-shots/halloween-${w.name}-${scheme}.png`, fullPage: true });
      await ctx.close();
    });
  }
}
