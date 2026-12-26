// The navbar's light / dark switch on the public pages: they are prerendered without React, so public/theme.js
// does the work. The choice is remembered and is the same one the app's Settings use.
import { expect } from '@playwright/test';
import { plainTest as test } from './fixtures';
import { prodUrl } from './env';

test('the navbar switch turns the public pages dark and back, remembered across pages', async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: prodUrl, colorScheme: 'light' });
  const page = await ctx.newPage();
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
  await page.goto('/pricing');
  expect(await theme()).toBe('light');
  const toggle = page.getByRole('navigation', { name: 'Site' }).getByRole('button', { name: 'Dark mode' });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  expect(await theme()).toBe('dark');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  // the page really is dark: the paper colour comes from the dark tokens
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('.landing')!).backgroundColor)).toBe('rgb(13, 10, 9)');
  await page.goto('/terms');
  expect(await theme()).toBe('dark');
  await page.goto('/');
  expect(await theme()).toBe('dark');
  await page.getByRole('navigation', { name: 'Site' }).getByRole('button', { name: 'Dark mode' }).click();
  expect(await theme()).toBe('light');
  await page.reload();
  expect(await theme()).toBe('light');
  await ctx.close();
});

test('with nothing picked, the pages follow the system', async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: prodUrl, colorScheme: 'dark' });
  const page = await ctx.newPage();
  await page.goto('/learn');
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
  await ctx.close();
});

// Every item in the header shares one centre line, on each public page, at desktop, tablet and phone widths, in both
// themes (the row's links one by one).
for (const width of [1440, 860, 390]) {
  test(`the header's items line up at ${width}px`, async ({ browser }) => {
    for (const colorScheme of ['light', 'dark'] as const) {
      const ctx = await browser.newContext({ baseURL: prodUrl, colorScheme, viewport: { width, height: 900 } });
      const page = await ctx.newPage();
      for (const path of ['/', '/pricing', '/learn', '/contact', '/terms']) {
        await page.goto(path);
        const centres = await page.locator('header.ld-nav').evaluate((h) =>
          [h.querySelector(".ld-brand"), ...Array.from(h.querySelectorAll("nav > :not(.ld-navrow), nav > .ld-navrow > *"))]
            .filter((e): e is HTMLElement => e instanceof HTMLElement && e.offsetParent !== null)
            .map((e) => { const r = e.getBoundingClientRect(); return { what: e.className || e.tagName, mid: r.top + r.height / 2 }; }));
        expect(centres.length, `${path}: header items`).toBeGreaterThan(2);
        for (const c of centres) expect(Math.abs(c.mid - centres[0].mid), `${path} ${colorScheme}: ${c.what}`).toBeLessThanOrEqual(1);
      }
      await ctx.close();
    }
  });
}

// The header mark: three solid slices in the brand's colours on a skewer in the text's colour, the same on light and
// dark, so nothing of the page shows through a slice and none can turn into a dark blob.
test('the header mark is three solid slices in the brand colours, in both themes', async ({ browser }) => {
  const seen: string[][] = [];
  for (const colorScheme of ['light', 'dark'] as const) {
    const ctx = await browser.newContext({ baseURL: prodUrl, colorScheme });
    const page = await ctx.newPage();
    for (const path of ['/', '/pricing']) {
      await page.goto(path);
      const m = await page.locator('header .ld-brand-tile').evaluate((el) => {
        const [skewer, ...slices] = Array.from(el.querySelectorAll('svg path')).map((s) => getComputedStyle(s));
        return { page: getComputedStyle(document.querySelector('.landing')!).backgroundColor, skewer: skewer.stroke, slices: slices.map((s) => s.fill) };
      });
      expect(new Set(m.slices).size, `${path} ${colorScheme}: three colours`).toBe(3);
      for (const c of [...m.slices, m.skewer]) { expect(c, `${path} ${colorScheme}`).toMatch(/^rgb\(/); expect(c, `${path} ${colorScheme}: not the page's colour`).not.toBe(m.page); }
      seen.push(m.slices);
    }
    await ctx.close();
  }
  for (const s of seen) expect(s).toEqual(seen[0]);
});

// Every mark on the page, measured in the browser: its drawing plus half its stroke lies inside its viewBox on all
// sides.
test('the mark is never clipped (header tile and footer)', async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: prodUrl });
  const page = await ctx.newPage();
  for (const path of ['/', '/pricing']) {
    await page.goto(path);
    const marks = await page.locator('header .ld-brand svg, footer .wordmark svg').evaluateAll((svgs) => svgs.map((svg) => {
      const s = svg as SVGSVGElement;
      const vb = s.viewBox.baseVal;
      const sides = Array.from(s.querySelectorAll<SVGGraphicsElement>('path')).map((e) => {
        const half = Number(e.getAttribute('stroke-width')) / 2, b = e.getBBox();
        return { left: b.x - half - vb.x, top: b.y - half - vb.y, right: vb.x + vb.width - (b.x + b.width + half), bottom: vb.y + vb.height - (b.y + b.height + half) };
      });
      const least = (k: 'left' | 'top' | 'right' | 'bottom') => Math.min(...sides.map((x) => x[k]));
      return { left: least('left'), top: least('top'), right: least('right'), bottom: least('bottom') };
    }));
    expect(marks.length, path).toBe(2);
    for (const m of marks) for (const [side, room] of Object.entries(m)) expect(room, `${path}: room on the ${side}`).toBeGreaterThanOrEqual(0);
  }
  await ctx.close();
});
