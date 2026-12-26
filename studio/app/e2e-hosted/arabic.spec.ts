// The Arabic site on the real prerendered pages: the Arabic face loads (and only on Arabic pages), no page is wider
// than the screen at phone and laptop size, the switcher goes there and back and is remembered, the font files are
// served as fonts with a long cache, and the dots under a final ي stay in every one-line field (Chromium clipped
// them with an Arabic face's own descent).
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { prodUrl } from './env';

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, baseURL: prodUrl };
const LAPTOP = { viewport: { width: 1280, height: 800 }, baseURL: prodUrl };

/** Every face the page has loaded, as "family weight". */
const loadedFaces = (page: Page) => page.evaluate(async () => {
  await document.fonts.ready;
  return Array.from(document.fonts as unknown as Iterable<FontFace>).filter((f) => f.status === 'loaded').map((f) => `${f.family.replace(/"/g, '')} ${f.weight}`);
});

test('the Arabic home page draws in IBM Plex Sans Arabic; the English one never downloads it', async ({ browser }) => {
  const ctx = await browser.newContext({ ...LAPTOP, locale: 'en-US' });
  const page = await ctx.newPage();
  const fonts: string[] = [];
  page.on('request', (r) => { if (/IBMPlexSansArabic/i.test(r.url())) fonts.push(r.url()); });
  await page.goto('/ar');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  // the head preloads it (Regular, Bold, and the home page's Black)
  expect(await page.locator('link[rel="preload"][as="font"][href*="IBMPlexSansArabic-"]').count()).toBe(3);
  expect(await page.evaluate(async () => { await document.fonts.ready; return document.fonts.check('16px "IBM Plex Sans Arabic"', 'عربي'); })).toBe(true);
  expect(await loadedFaces(page)).toEqual(expect.arrayContaining([expect.stringMatching(/^IBM Plex Sans Arabic /)]));
  // the hero's words are IBM Plex Sans Arabic, Latin words in the same page stay Geist
  const heroFont = await page.locator('.hm-hero h1').evaluate((h) => getComputedStyle(h).fontFamily);
  expect(heroFont).toMatch(/^"?IBM Plex Sans Arabic"?, "?Geist/);
  expect(fonts.length).toBeGreaterThan(0);

  await ctx.close();

  // a fresh visit to the English page (the Arabic page's own late font loads must not count)
  const en = await browser.newContext({ ...LAPTOP, locale: 'en-US' });
  const enPage = await en.newPage();
  const enFonts: string[] = [];
  enPage.on('request', (r) => { if (/IBMPlexSansArabic/i.test(r.url())) enFonts.push(r.url()); });
  await enPage.goto('/');
  await expect(enPage.locator('html')).toHaveAttribute('lang', 'en');
  await enPage.evaluate(() => document.fonts.ready);
  await enPage.waitForTimeout(1000);
  expect(await enPage.locator('link[rel="preload"][href*="IBMPlexSansArabic-"]').count()).toBe(0);
  expect(await loadedFaces(enPage)).not.toEqual(expect.arrayContaining([expect.stringMatching(/Plex Sans Arabic/)]));
  expect(enFonts, 'an English page fetched an Arabic font').toEqual([]);
  await en.close();
});

test('the Arabic fonts are served as fonts, with a year-long cache', async ({ request }) => {
  const html = await (await request.get(`${prodUrl}/ar`)).text();
  const hrefs = [...html.matchAll(/href="(\/assets\/IBMPlexSansArabic-[^"]+\.woff2)"/g)].map((m) => m[1]);
  expect(hrefs.length).toBe(3);
  for (const href of hrefs) {
    const r = await request.get(`${prodUrl}${href}`);
    expect(r.status(), href).toBe(200);
    expect(r.headers()['content-type'], href).toBe('font/woff2');
    expect(r.headers()['cache-control'], href).toContain('max-age=31536000');
  }
});

const PAGES = ['/ar', '/ar/pricing', '/ar/terms', '/ar/privacy', '/ar/contact', '/ar/learn', '/ar/learn/tutorial', '/ar/learn/cheat-sheet',
  '/ar/developers', '/ar/docs/api', '/ar/make/game-music', '/ar/make/arabic-music', '/ar/tools/chord-progression', '/ar/suno-alternative', '/ar/nope'];

for (const [size, opts] of [['phone', PHONE], ['laptop', LAPTOP]] as const) {
  test(`no Arabic page is wider than the screen (${size})`, async ({ browser }) => {
    const ctx = await browser.newContext({ ...opts, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    for (const p of PAGES) {
      await page.goto(p);
      await page.evaluate(() => document.fonts.ready);
      const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
      expect(sw, `${p} is ${sw - cw}px wider than the screen`).toBeLessThanOrEqual(cw);
      expect(await page.locator('html').getAttribute('dir'), p).toBe('rtl');
    }
    await ctx.close();
  });
}

test('the switcher goes to Arabic and back, and the choice is remembered', async ({ browser }) => {
  const ctx = await browser.newContext({ ...LAPTOP, locale: 'en-US' });
  const page = await ctx.newPage();
  await page.goto('/pricing');
  await page.locator('.ld-nav a[data-lang-switch="ar"]').first().click();
  await expect(page).toHaveURL(`${prodUrl}/ar/pricing`);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('h1')).toHaveText('الأسعار');
  // remembered: an English address now goes to its Arabic twin
  await page.goto('/learn');
  await expect(page).toHaveURL(`${prodUrl}/ar/learn`);
  await page.locator('.ld-nav a[data-lang-switch="en"]').first().click();
  await expect(page).toHaveURL(`${prodUrl}/learn`);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  // and English is remembered too
  await page.goto('/pricing');
  await expect(page).toHaveURL(`${prodUrl}/pricing`);
  await ctx.close();
});

/** The field drawn with «عربي» (dotted ي) and with «عربى» (dotless ى): if the dots were clipped, both look the same. */
async function keepsYehDots(field: Locator) {
  await field.scrollIntoViewIfNeeded();
  const shot = async (text: string) => {
    await field.fill(text);
    await field.evaluate((el) => (el as HTMLElement).blur());
    return field.screenshot({ animations: 'disabled', caret: 'hide' });
  };
  const dotted = await shot('عربي');
  const dotless = await shot('عربى');
  expect(dotted.equals(dotless), 'the dots under the final ي are missing').toBe(false);
  // and the same text twice draws the same (the comparison means something)
  expect((await shot('عربي')).equals(dotted)).toBe(true);
}

test('the dots under a final ي stay in the Arabic site\'s text fields', async ({ browser }) => {
  for (const opts of [LAPTOP, PHONE]) {
    const ctx = await browser.newContext({ ...opts, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await page.goto('/ar');
    await page.evaluate(() => document.fonts.ready);
    await keepsYehDots(page.locator('#try-request'));
    // the email sheet's one-line field
    await page.locator('.hm-price').getByRole('button', { name: 'كمّل بالإيميل' }).click();
    const sheet = page.getByRole('dialog');
    await keepsYehDots(sheet.locator('input[type="email"], input[type="text"]').first());
    await page.goto('/ar/contact');
    await page.evaluate(() => document.fonts.ready);
    await keepsYehDots(page.locator('input[type="email"]').first());
    await keepsYehDots(page.locator('textarea').first());
    await ctx.close();
  }
});
