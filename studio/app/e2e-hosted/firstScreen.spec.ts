// The first phone screen says what Shawarma makes: before any scroll, at 390 px, the words a visitor sees include
// "music", "track" or "beat" in English and «لحن», «موسيقى» or «إيقاع» in Arabic. The words themselves are checked
// in i18n/copy.test.ts; this checks they are really on the first screen.
import { expect, test } from './fixtures';
import { prodUrl } from './env';

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, baseURL: prodUrl };

for (const [path, words] of [['/', /\b(music|track|beat)\b/i], ['/ar', /لحن|موسيقى|إيقاع/]] as const) {
  test(`the first phone screen of ${path} says music`, async ({ browser }) => {
    const ctx = await browser.newContext({ ...PHONE, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await page.goto(path);
    await page.evaluate(() => document.fonts.ready);
    // the text of every visible element whose box starts above the fold (placeholders count: people read them)
    const seen = await page.evaluate(() => {
      const out: string[] = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const el = n.parentElement;
        if (!el || !n.textContent?.trim()) continue;
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        if (r.width > 0 && r.height > 0 && r.top < innerHeight && r.bottom > 0 && s.visibility !== 'hidden' && s.opacity !== '0') out.push(n.textContent.trim());
      }
      for (const f of Array.from(document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input[placeholder], textarea[placeholder]'))) {
        const r = f.getBoundingClientRect();
        if (r.width > 0 && r.top < innerHeight && r.bottom > 0) out.push(f.placeholder);
      }
      return out.join(' ');
    });
    expect(seen).toMatch(words);
    // and the heading itself says it
    await expect(page.locator('h1').first()).toHaveText(words);
    // and the box and its button are on that screen too, in both languages (the longer heading must not push them off)
    await expect(page.locator('[data-try] textarea')).toBeInViewport({ ratio: 1 });
    await expect(page.locator('[data-try] .ld-make')).toBeInViewport({ ratio: 1 });
    await ctx.close();
  });
}

// Arabic type is taller: at 1280x800 its heading must stay under the header, not run over the logo and the links
for (const path of ['/', '/ar']) {
  test(`the laptop heading of ${path} stays under the header`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, baseURL: prodUrl, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await page.goto(path);
    await page.evaluate(() => document.fonts.ready);
    const [h1, nav] = await Promise.all([page.locator('h1').first().boundingBox(), page.locator('.ld-nav').first().boundingBox()]);
    expect(h1!.y).toBeGreaterThanOrEqual(nav!.y + nav!.height);
    await ctx.close();
  });
}

// The box and its button are on the first screen at every size: a tablet held upright had the box near the fold, a
// phone held sideways had no button. The "free" line shows too, the orb is never squeezed, and a very wide screen
// keeps the page in the middle.
for (const [width, height] of [[744, 1133], [820, 1180], [1024, 1366], [844, 390], [1280, 720], [2560, 1440]] as const) {
  for (const path of ['/', '/ar']) {
    test(`the box and the orb of ${path} fit at ${width}x${height}`, async ({ browser }) => {
      const ctx = await browser.newContext({ viewport: { width, height }, baseURL: prodUrl, reducedMotion: 'reduce' });
      await ctx.route((u) => u.pathname === '/api/try', (r) => r.fulfill({ json: { available: true } }));
      const page = await ctx.newPage();
      await page.goto(path);
      await page.evaluate(() => document.fonts.ready);
      await expect(page.locator('[data-try] textarea')).toBeInViewport({ ratio: 1 });
      await expect(page.locator('[data-try] .ld-make')).toBeInViewport({ ratio: 1 });
      await expect(page.locator('[data-try-note]')).toBeInViewport({ ratio: 1 });
      const [box, orb] = [(await page.locator('.ld-hero [data-try]').boundingBox())!, (await page.locator('[data-orb]').boundingBox())!];
      expect(orb.width).toBeGreaterThanOrEqual(256);
      expect(Math.abs(orb.width - orb.height)).toBeLessThanOrEqual(1);
      for (const b of [box, orb]) { expect(b.x).toBeGreaterThanOrEqual(0); expect(b.x + b.width).toBeLessThanOrEqual(width); }
      // from one side of the content to the other: never wider than the page's 1880 px
      expect(Math.max(box.x + box.width, orb.x + orb.width) - Math.min(box.x, orb.x)).toBeLessThanOrEqual(1880);
      await ctx.close();
    });
  }
}

// A page for one use lets you hear the music before any scroll, on a small phone and on a phone held sideways too:
// the play button was under the words. One page per kind of world and one tool.
for (const [width, height] of [[320, 568], [844, 390], [390, 844]] as const) {
  test(`the play button is on the first screen of the pages for one use at ${width}x${height}`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width, height }, baseURL: prodUrl, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    for (const path of ['/make/chiptune-music', '/make/arabic-music', '/make/video-background-music', '/make/lofi-study-music']) {
      for (const lang of ['', '/ar']) {
        await page.goto(lang + path);
        await page.evaluate(() => document.fonts.ready);
        await expect(page.locator('.uc-hero .uc-play').first(), lang + path).toBeInViewport({ ratio: 1 });
        const [play, h1] = await Promise.all([page.locator('.uc-hero .uc-play').first().boundingBox(), page.locator('h1').first().boundingBox()]);
        expect(play!.y, `${lang + path}: the player is under the heading`).toBeGreaterThanOrEqual(h1!.y);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${lang + path}: no sideways scroll`).toBe(true);
      }
    }
    await ctx.close();
  });
}

// The Arabic music page explains dum and tek, so its drum grid shows them, in eight steps, by their names (P5)
test('the maqsum drum grid shows the dum and the tek', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, baseURL: prodUrl, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  for (const [path, dum, tek] of [['/make/arabic-music', /^Dum$/i, /^Tek$/i], ['/ar/make/arabic-music', 'دُم', 'تك']] as const) {
    await page.goto(path);
    await expect(page.locator('.uc-hero').getByText(dum, { exact: true }).first()).toBeVisible();
    await expect(page.locator('.uc-hero').getByText(tek, { exact: true }).first()).toBeVisible();
    await expect(page.locator('.uc-hero')).not.toContainText(/darbuka_|riq_/);
  }
  await ctx.close();
});

// A ready track's words and its "Make it mine" never lie over each other, on a tablet either (P4)
test('the words of a ready track and its link do not cover each other at 744 px', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 744, height: 1133 }, baseURL: prodUrl, reducedMotion: 'reduce' });
  await ctx.route((u) => u.pathname === '/api/try', (r) => r.fulfill({ json: { available: true } }));
  const page = await ctx.newPage();
  for (const path of ['/', '/ar']) {
    await page.goto(path);
    await page.evaluate(() => document.fonts.ready);
    await page.locator('.hm-ready > summary').click();
    const rows = await page.locator('.hm-rows > li').evaluateAll((lis) => lis.map((li) => {
      const link = li.querySelector('a')!.getBoundingClientRect();
      const words = document.createRange(); words.selectNodeContents(li.querySelector('[data-listen]')!);
      return Array.from(words.getClientRects()).some((r) => r.width > 0 && r.left < link.right && r.right > link.left && r.top < link.bottom && r.bottom > link.top);
    }));
    expect(rows, path).toHaveLength(12);
    expect(rows.filter(Boolean), path).toEqual([]);
  }
  await ctx.close();
});
