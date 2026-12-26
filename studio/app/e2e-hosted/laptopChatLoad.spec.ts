// A laptop opens a track whose chat comes in late: the box under the chat keeps its height from its first paint (its
// suggestions came only with the chat, the box grew 66 px and pushed the player's rows up: layout shift 0.03-0.08 in
// stress.spec). The player's rows then moved twice more: the waiting change and the track's map came after them.
import { expect, test } from './fixtures';
import { home, LAPTOP, openTrack, seededBudgets, signedIn } from './phoneKit';
import { CODE, chatEntries } from './stressFixture';

// signedIn raises the budgets for its replies: back to the seeded ones for the specs after this (money.spec)
test.afterAll(seededBudgets);

test('a chat that loads late does not grow the box under it', async ({ browser, baseURL }) => {
  const { context, page } = await signedIn(browser, LAPTOP, baseURL, `chatload-${Date.now()}@example.com`);
  try {
    await page.evaluate(async () => { await fetch('/api/view', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ showCode: false }) }); });
    await openTrack(page, 'en', 'Late chat', CODE, chatEntries('en'), { visit: false });   // its first open is the one measured below
    // every read of a track is late: the app's own, then the chat's
    await page.route(/\/api\/projects\/[^/?]+$/, async (route) => {
      if (route.request().method() === 'GET') await new Promise((r) => setTimeout(r, 800));
      await route.continue();
    });
    await page.addInitScript(() => {
      const w = window as unknown as { __heights: number[] };
      w.__heights = [];
      const watch = () => {
        const el = document.querySelector('.composer');
        if (!el) return requestAnimationFrame(watch);
        new ResizeObserver(() => { const h = Math.round(el.getBoundingClientRect().height); if (w.__heights.at(-1) !== h) w.__heights.push(h); }).observe(el);
      };
      watch();
    });
    await page.goto(home('en'));
    await page.locator('.chat .msg').first().waitFor();
    await page.waitForTimeout(500);
    const heights = await page.evaluate(() => (window as unknown as { __heights: number[] }).__heights);
    expect(heights.length, `the box's heights: ${heights.join(' -> ')}`).toBe(1);
    // the player beside it paints its parts once: the change found waiting (kept by itself as the chat loads, with
    // its review bar) and the track's map came after its rows
    await expect(page.locator('.player-change')).toBeVisible();
    await page.waitForTimeout(1500);
    const { cls, shifts } = await page.evaluate(() => { const w = window as unknown as { __cls: number; __shifts: string[] }; return { cls: w.__cls, shifts: w.__shifts }; });
    expect(cls, `no layout shift; the shifts:\n${shifts.join('\n')}`).toBeLessThan(0.005);
  } finally { await context.close(); }
});
