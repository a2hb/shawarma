// /pricing: "What are you making?" first, then the plans, then what is one payment. One track shows because this
// server sells it; the offers a server may add (billing/passes.ts) are off here, so the page and the built files
// have no word of them, and a card shows only when GET /api/pricing answers with one. SHOTS_DIR=<dir> keeps pictures
// of /pricing and /terms at three widths, light and dark, in both languages.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from './fixtures';
import { oidcPort, prodDist, prodUrl } from './env';

const SIZES = [390, 820, 1440] as const;

test('/pricing: four things to make, each leading to a card on the page; one track is on sale here; it fits every width, in both languages', async ({ browser }) => {
  const context = await browser.newContext({ baseURL: prodUrl });
  const page = await context.newPage();
  for (const lang of ['', '/ar']) {
    for (const width of SIZES) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${lang}/pricing`);
      const track = page.locator('section[data-offer="track"]');
      await expect(track).toContainText('$5');
      const making = page.locator('[data-making]');
      await expect(making).toHaveCount(4);
      await expect(making.first()).toContainText('$5');
      await expect(page.locator('[data-offer="track-row"]')).toHaveCount(2);
      for (const a of await making.locator('a').all()) await expect(page.locator((await a.getAttribute('href'))!)).toHaveCount(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${lang}/pricing at ${width}`).toBe(true);
      const said = await page.locator('body').innerText();
      expect(said).not.toMatch(/Game pass|Season pass|باقة اللعبة|باقة الموسم/);
    }
  }
  await context.close();
});

test('no built file names the passes that are not on sale', () => {
  const files = fs.readdirSync(prodDist, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && /\.(js|html|md|txt|xml|json|css)$/.test(f.name));
  expect(files.length).toBeGreaterThan(50);
  const bad = files.map((f) => path.join(f.parentPath, f.name)).filter((f) => /Game pass|Season pass|باقة اللعبة|باقة الموسم/i.test(fs.readFileSync(f, 'utf8')));
  expect(bad).toEqual([]);
});

test('a card the server answers with is drawn as it is, in dollars; its button asks a signed-out visitor to sign in', async ({ browser }) => {
  const context = await browser.newContext({ baseURL: prodUrl, viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await context.route('**/api/pricing', async (route) => {
    const res = await route.fetch();
    const offers = [{ id: 'x', title: 'Test offer', priceUsd: 7, lines: ['One <b>line</b>'], note: 'A note.', button: 'Get it' }, { id: 'broken' }];
    await route.fulfill({ response: res, json: { ...(await res.json()), offers } });
  });
  await page.goto('/pricing');
  const card = page.locator('section[data-offer="x"]');
  await expect(card).toContainText('$7');
  await expect(card.locator('li')).toHaveText('One <b>line</b>');
  await expect(page.locator('section[data-offer="broken"]')).toHaveCount(0);
  await card.getByRole('button', { name: 'Get it' }).click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await context.close();
});

test('pictures of /pricing and /terms', async ({ browser }) => {
  const dir = process.env.SHOTS_DIR;
  test.skip(!dir, 'only with SHOTS_DIR');
  fs.mkdirSync(dir!, { recursive: true });
  for (const colorScheme of ['light', 'dark'] as const) {
    for (const width of SIZES) {
      const context = await browser.newContext({ baseURL: prodUrl, colorScheme, viewport: { width, height: 900 } });
      const page = await context.newPage();
      for (const lang of ['en', 'ar']) {
        for (const p of ['pricing', 'terms']) {
          await page.goto(`${lang === 'ar' ? '/ar' : ''}/${p}`);
          if (p === 'pricing') await expect(page.locator('section[data-offer="track"]')).toBeVisible();
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${lang} ${p} ${width}`).toBe(true);
          await page.screenshot({ path: path.join(dir!, `${p}-${lang}-${width}-${colorScheme}.png`), fullPage: true, animations: 'disabled' });
        }
      }
      await context.close();
    }
  }
});
