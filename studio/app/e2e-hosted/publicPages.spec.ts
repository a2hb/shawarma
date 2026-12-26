//  - the footer of every public page: 14 links in 4 groups, the name with one line, the language and the year;
//    shorter than one phone screen (it was 879 px)
//  - "What you can make" (/make): the 19 pages for one use in 4 groups, each 2 clicks from home
//  - the Suno-alternative page, corrected: three dated facts on the first screen, one table for Suno and one for
//    Udio, tracks with Arabic sounds that play
// SHOTS_DIR saves the screens for review.
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { prodUrl } from './env';

const SHOTS = process.env.SHOTS_DIR;
const SIZES = {
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  laptop: { viewport: { width: 1440, height: 900 } },
} as const;
type Size = keyof typeof SIZES;
type Lang = 'en' | 'ar';
const at = (lang: Lang, p: string) => (lang === 'en' ? p : p === '/' ? '/ar' : `/ar${p}`);
const WORDS = {
  en: { groups: ['Make', 'Learn', 'Listen', 'Help'], list: 'What you can make', line: 'Music from one sentence.', here: 'English', other: 'العربية', questions: 'Questions', dnd: 'D&D music', facts: 'Three facts', arabic: 'Tracks with Arabic sounds', them: 'Suno', other2: 'Udio' },
  ar: { groups: ['ابدأ', 'تعلّم', 'اسمع', 'مساعدة'], list: 'وش تقدر تسوي', line: 'اكتب جملة، يطلع لك لحن.', here: 'العربية', other: 'English', questions: 'أسئلة', dnd: '', facts: 'ثلاث حقائق', arabic: 'ألحان بأصوات عربية', them: 'في Suno', other2: 'في Udio' },
} as const;

async function open(browser: import('@playwright/test').Browser, size: Size, lang: Lang) {
  const ctx = await browser.newContext({ ...SIZES[size], baseURL: prodUrl, reducedMotion: 'reduce', locale: lang === 'ar' ? 'ar-SA' : 'en-US' });
  // a fresh visitor on a page with the track box must not use the visitors' daily budget
  await ctx.route('**/api/try', (r) => r.fulfill({ status: 503, body: '{}' }));
  await ctx.route('**/api/try/event', (r) => r.fulfill({ status: 204, body: '' }));
  const page = await ctx.newPage();
  return { ctx, page };
}
async function shoot(page: Page, name: string, fullPage = false) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage, animations: 'disabled' });
}
const noSideways = async (page: Page, what: string) => {
  const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  expect(sw, `${what} is ${sw - cw}px wider than the screen`).toBeLessThanOrEqual(cw);
};
/** To the end of the page, where the footer is. */
const toEnd = (page: Page) => page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));

// the footer is shared: the home page, a plain page, a guide, a "Made for" page and the new list page
const FOOTER_PAGES = ['/', '/pricing', '/learn/tutorial', '/make/game-music', '/make'];

for (const size of ['phone', 'laptop'] as const) {
  for (const lang of ['en', 'ar'] as const) {
    test(`the footer, ${size} ${lang}: 14 links in 4 groups, the name and one line, language and year, on 5 pages`, async ({ browser }) => {
      const { ctx, page } = await open(browser, size, lang);
      const w = WORDS[lang];
      for (const p of FOOTER_PAGES) {
        await page.goto(at(lang, p));
        await page.evaluate(() => document.fonts.ready);
        const foot = page.locator('footer.ld-foot');
        await expect(foot.locator('.ld-foot-groups h2')).toHaveText([...w.groups]);
        await expect(foot.locator('.ld-foot-groups a')).toHaveCount(14);
        await expect(foot.locator('.ld-foot-brand p')).toHaveText(w.line);
        await expect(foot.locator('.ld-foot-groups a', { hasText: w.list })).toHaveAttribute('href', at(lang, '/make'));
        await expect(foot.locator('.ld-foot-lang b')).toHaveText(w.here);
        await expect(foot.locator('.ld-foot-lang a')).toHaveText(w.other);
        await expect(foot.locator('.ld-foot-lang a')).toHaveAttribute('href', at(lang === 'en' ? 'ar' : 'en', p));
        await expect(foot.locator('.ld-foot-copy')).toContainText(`© ${new Date().getFullYear()} Shawarma`);
        // no "Made for" page is in it any more
        await expect(foot.locator('.ld-foot-groups').locator('a[href*="/make/"], a[href*="-alternative"], a[href*="/tools/"], a[href*="/guides/"]')).toHaveCount(0);
        await noSideways(page, `${at(lang, p)} (${size})`);
        // every link is inside the screen's width and none is cut by its column
        const cut = await foot.locator('a').evaluateAll((as) => as.filter((a) => {
          const r = a.getBoundingClientRect();
          return r.left < 0 || r.right > document.documentElement.clientWidth || a.scrollWidth > a.clientWidth + 1;
        }).map((a) => a.textContent));
        expect(cut, `${at(lang, p)} (${size})`).toEqual([]);
        // shorter than a phone screen (it was 879 px). The home page's own footer keeps room under its last line for the
        // phone's player, so it is measured apart.
        const box = (await foot.boundingBox())!;
        const pad = await foot.evaluate((el) => parseFloat(getComputedStyle(el).paddingBottom));
        if (size === 'phone') expect(box.height - pad, `${at(lang, p)} footer height`).toBeLessThanOrEqual(640);
        else expect(box.height - pad, `${at(lang, p)} footer height`).toBeLessThanOrEqual(340);
        if (lang === 'ar') expect(await page.locator('html').getAttribute('dir')).toBe('rtl');
        await toEnd(page);
        await shoot(page, `footer-${size}-${lang}-${p === '/' ? 'home' : p.slice(1).replace(/\//g, '-')}`);
      }
      await ctx.close();
    });

    test(`"What you can make", ${size} ${lang}: 2 clicks from home to any of the 19 pages`, async ({ browser }) => {
      const { ctx, page } = await open(browser, size, lang);
      const w = WORDS[lang];
      await page.goto(at(lang, '/'));
      // click 1: the footer's link
      await page.locator('footer.ld-foot .ld-foot-groups a', { hasText: w.list }).click();
      await expect(page).toHaveURL(`${prodUrl}${at(lang, '/make')}`);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(w.list);
      const links = page.locator('article .ld-list-group a');
      await expect(links).toHaveCount(19);
      await expect(page.locator('article .ld-list-group')).toHaveCount(4);
      await expect(page.locator('article .ld-list-line')).toHaveCount(4);
      // each link is a full row, tall enough for a thumb
      const short = await links.evaluateAll((as) => as.filter((a) => a.getBoundingClientRect().height < 44).map((a) => a.textContent));
      expect(short).toEqual([]);
      await noSideways(page, `${at(lang, '/make')} (${size})`);
      await shoot(page, `list-${size}-${lang}`, true);
      // every one of them answers
      const hrefs = await links.evaluateAll((as) => as.map((a) => a.getAttribute('href')!));
      expect(new Set(hrefs).size).toBe(19);
      for (const h of hrefs) expect((await page.request.get(h)).status(), h).toBe(200);
      // click 2: one of them
      await page.locator(`article .ld-list-group a[href="${at(lang, '/make/dnd-music')}"]`).click();
      await expect(page).toHaveURL(`${prodUrl}${at(lang, '/make/dnd-music')}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await ctx.close();
    });

    test(`the Suno page, ${size} ${lang}: three dated facts first, a table for each tool, tracks with Arabic sounds`, async ({ browser }) => {
      const { ctx, page } = await open(browser, size, lang);
      const w = WORDS[lang];
      await page.goto(at(lang, '/suno-alternative'));
      await page.evaluate(() => document.fonts.ready);
      const facts = page.getByRole('list', { name: w.facts }).locator('li');
      await expect(facts).toHaveCount(3);
      await expect(page.locator('.uc-hero .mf-checked')).toContainText('2026');
      // on a laptop the three facts and the line under them are on the first screen; on a phone the first fact is
      if (size === 'laptop') expect((await page.locator('.uc-hero .mf-checked').boundingBox())!.y + (await page.locator('.uc-hero .mf-checked').boundingBox())!.height).toBeLessThanOrEqual(900);
      else expect((await facts.first().boundingBox())!.y + (await facts.first().boundingBox())!.height).toBeLessThanOrEqual(844);
      // the facts sit above the story of one track
      expect((await page.locator('.mf-facts').boundingBox())!.y).toBeLessThan((await page.locator('.mf-story').boundingBox())!.y);
      await shoot(page, `suno-${size}-${lang}-first`);
      // Suno's table: six rows, three dated cells, nothing about Udio; then Udio's: three rows, one dated cell
      const [suno, udio] = [page.locator('.mf-compare').nth(0), page.locator('.mf-compare').nth(1)];
      await expect(page.locator('.mf-compare')).toHaveCount(2);
      await expect(suno.locator('thead th').nth(1)).toHaveText(w.them);
      await expect(suno.locator('tbody tr')).toHaveCount(6);
      await expect(suno.locator('.mf-since')).toHaveCount(3);
      await expect(suno).not.toContainText('Udio');
      await expect(udio.locator('thead th').nth(1)).toHaveText(w.other2);
      await expect(udio.locator('tbody tr')).toHaveCount(3);
      await expect(udio.locator('.mf-since')).toHaveCount(1);
      await expect(udio).not.toContainText('Suno');
      await expect(udio.locator('.mf-checked')).toContainText('2026');
      // tracks with Arabic sounds: two cards, and one plays
      const row = page.locator('.mf-more');
      await expect(row.getByRole('heading', { level: 2 })).toHaveText(w.arabic);
      await expect(row.locator('.uc-song')).toHaveCount(2);
      const play = row.locator('button[data-listen]').first();
      await play.scrollIntoViewIfNeeded();
      await play.click();
      await expect(play).toHaveAttribute('data-playing', 'true');
      await play.click();
      await noSideways(page, `${at(lang, '/suno-alternative')} (${size})`);
      if (lang === 'ar') expect(await page.locator('html').getAttribute('dir')).toBe('rtl');
      await shoot(page, `suno-${size}-${lang}-full`, true);
      await ctx.close();
    });
  }
}

test('the footer on the home page: "Questions" and "How it works" jump to those parts; the language link goes to the twin', async ({ browser }) => {
  const { ctx, page } = await open(browser, 'laptop', 'en');
  await page.goto('/');
  for (const [name, id] of [['Questions', 'faq'], ['How it works', 'hm-how'], ['Hear examples', 'hm-hear']] as const) {
    await toEnd(page);
    await page.locator('footer.ld-foot .ld-foot-groups a', { hasText: name }).click();
    await expect(page).toHaveURL(`${prodUrl}/#${id}`);
    await expect(page.locator(`#${id}`)).toBeInViewport();
  }
  // from another page the same links go to the home page's part
  await page.goto('/pricing');
  await expect(page.locator('footer.ld-foot .ld-foot-groups a', { hasText: 'Questions' })).toHaveAttribute('href', '/#faq');
  await page.locator('footer.ld-foot .ld-foot-lang a').click();
  await expect(page).toHaveURL(`${prodUrl}/ar/pricing`);
  await expect(page.locator('footer.ld-foot .ld-foot-lang b')).toHaveText('العربية');
  await ctx.close();
});

test('an old address goes to its new page in the browser too, and the page it lands on is the one named', async ({ browser }) => {
  const { ctx, page } = await open(browser, 'laptop', 'en');
  for (const [old, now, h1] of [
    ['/udio-alternative', '/suno-alternative', 'The Suno and Udio alternative for instrumentals you can edit'],
    ['/make/maqsum-beat', '/make/arabic-music', 'Arabic music, on a real oud, ney and darbuka'],
    ['/learn/commands', '/learn', null],
  ] as const) {
    await page.goto(old);
    await expect(page).toHaveURL(`${prodUrl}${now}`);
    if (h1) await expect(page.getByRole('heading', { level: 1 })).toHaveText(h1);
  }
  await page.goto('/ar/udio-alternative');
  await expect(page).toHaveURL(`${prodUrl}/ar/suno-alternative`);
  await ctx.close();
});
