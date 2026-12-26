// The experiment switch (public/x.js) on the public pages of the production build.
import { expect, test } from './fixtures';
import { prodUrl } from './env';

test('the experiment switch ships on the public pages of the production build: no experiment runs, everyone sees the hear-first top', async ({ browser, request }) => {
  for (const path of ['/', '/learn', '/pricing']) {
    const html = await (await request.get(`${prodUrl}${path}`)).text();
    // no experiment: the build leaves the split out (no blocking request); vitals.js is deferred (audit F10)
    expect(html, path).not.toContain('/x.js');
    expect(html, path).toContain('<script defer src="/vitals.js"></script>');
  }
  const js = await (await request.get(`${prodUrl}/x.js`)).text();
  expect(js).toContain('var EXPERIMENT = null;');
  // a visitor who was on side A keeps no side: the old key changes nothing
  for (const side of [null, 'a']) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.route((u) => u.pathname === '/api/try', (r) => r.fulfill({ json: { available: false } }));
    if (side) await page.addInitScript((v) => localStorage.setItem('shawarma-x-hear-first', v), side);
    // Umami's stand-in: with no experiment and no source, nothing goes to Umami as session data
    await page.addInitScript(() => {
      const w = window as unknown as { umami: unknown; __identified: unknown[] };
      w.__identified = [];
      w.umami = { track: () => {}, identify: (d: unknown) => { w.__identified.push(d); } };
    });
    await page.goto(`${prodUrl}/`);
    await expect(page.locator('[data-try]')).toBeVisible();
    await expect(page.locator('h1')).toHaveText('Music from one sentence.', { useInnerText: true });
    await expect(page.locator('.ld-hero-side')).toHaveCount(0);
    await expect(page.locator('[data-x]')).toHaveCount(0);
    expect(await page.evaluate(() => [document.documentElement.getAttribute('data-x-variant'), (window as unknown as { __shawarmaX?: string }).__shawarmaX ?? null, (window as unknown as { __identified: unknown[] }).__identified])).toEqual([null, null, []]);
    await ctx.close();
  }
});
