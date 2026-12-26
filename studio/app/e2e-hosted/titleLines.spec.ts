// A public page must not jump when its title's face arrives: with the stand-in (seo/site.css) the title takes as
// many lines as with the real one. the home page's title went from one line to two at 1280, and seven themed pages
// moved by 80 to 120 px, one to four seconds after they opened.
import { expect, test } from '@playwright/test';
import { prodUrl } from './env';

test('every English page: the title has the same lines before and after its face comes', async ({ browser, request }) => {
  test.setTimeout(400_000);
  const map = await (await request.get(`${prodUrl}/sitemap.xml`)).text();
  const paths = [...map.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]!).pathname).filter((p) => !/^\/ar(\/|$)/.test(p) && !/\/(library|s|daily)\/./.test(p));
  expect(paths.length).toBeGreaterThan(30);
  const ctx = await browser.newContext();
  let faces = false;
  await ctx.route(/\.woff2/, (r) => (faces ? r.continue() : r.abort()));
  await ctx.route(/\/assets\/.*\.js/, (r) => r.fulfill({ contentType: 'text/javascript', body: '' }));   // (a failed script makes the page load again)
  await ctx.route(/\/api\//, (r) => r.abort());
  const page = await ctx.newPage();
  const sizes = [[1280, 720], [1440, 900], [1920, 1080]] as const;
  const heights = async (path: string) => {
    // (without its scripts the home page never reaches `load`)
    await page.goto(prodUrl + path, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]')).every((l) => l.sheet), null, { timeout: 10_000 });
    const out: number[] = [];
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      if (faces) await page.evaluate(() => document.fonts.ready);
      out.push(await page.evaluate(() => new Promise<number>((ok) => requestAnimationFrame(() => ok(document.querySelector('h1')?.getBoundingClientRect().height ?? 0)))));
    }
    return out;
  };
  const jumps: string[] = [];
  for (const path of paths) {
    faces = false; const before = await heights(path);
    faces = true; const after = await heights(path);
    before.forEach((h, i) => { if (Math.abs(h - after[i]!) > 14) jumps.push(`${path} at ${sizes[i]![0]}: ${Math.round(h)} to ${Math.round(after[i]!)} px`); });
  }
  expect(jumps).toEqual([]);
});
