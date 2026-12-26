// A scene of the game table tapped while the page's script is still on its way (a slow line): the cards are there
// from the first moment, so the tap must count. A link to one table (/table#sea) shows the first table's cards until
// the script runs: the tap then plays the scene in the same place of the table the link is for.
import { expect, test } from './fixtures';
import { prodUrl } from './env';

for (const [path, scene] of [['/table', 'tavern/brawl'], ['/table#sea', null], ['/ar/table', 'tavern/brawl']] as const) {
  test(`${path}: a scene tapped before the page script runs lights up at once and plays`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    await page.route(/\/assets\/site-[^/]+\.js$/, async (route) => { await new Promise((r) => setTimeout(r, 2500)); await route.continue(); });
    await page.goto(`${process.env.TABLE_TAP_URL ?? prodUrl}${path}`, { waitUntil: 'commit' });
    const card = page.locator('[data-table-room] [data-scene="tavern/brawl"]');
    const place = await card.evaluate((el) => Array.from(document.querySelectorAll('[data-table-room] [data-scene]')).indexOf(el));
    await card.click();
    await expect(card).toHaveClass(/coming/);
    const on = page.locator('.tb-scene.on');
    await expect(on).toHaveCount(1, { timeout: 40_000 });
    if (scene) await expect(on).toHaveAttribute('data-scene', scene);
    else {
      await expect(on).toHaveAttribute('data-scene', /^sea\//);
      expect(await on.evaluate((el) => Array.from(document.querySelectorAll('[data-table-room] [data-scene]')).indexOf(el))).toBe(place);
    }
    await ctx.close();
  });
}

for (const path of ['/table', '/ar/table']) test(`${path}: its own styles are there with no script, and on no other page`, async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, javaScriptEnabled: false });
  const page = await ctx.newPage();
  const base = process.env.TABLE_TAP_URL ?? prodUrl;
  await page.goto(`${base}${path}`);
  const line = (await page.locator('.tbp-ai').boundingBox())!;
  expect(line.x).toBeGreaterThanOrEqual(16);
  expect(line.x + line.width).toBeLessThanOrEqual(390 - 16);
  const [a, b] = [await page.locator('.tb-scene').nth(0).boundingBox(), await page.locator('.tb-scene').nth(1).boundingBox()];
  expect(a!.y).toBe(b!.y);   // the room is laid out in the first paint, not a list of buttons
  const styles = page.locator('link[rel=stylesheet]');
  const n = await styles.count();
  await page.goto(`${base}/pricing`);
  expect(await styles.count()).toBe(n - 1);
  await ctx.close();
});
