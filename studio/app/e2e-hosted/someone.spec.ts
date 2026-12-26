// "A track for someone", hosted, end to end: a new account's question screen, the For someone card, its steps (the
// occasion, who, how it feels and which sound leads), the track made for ONE free change and kept by itself, the
// share line's own words ("Send it to them"), one tap shares, the public page's line above the title ("Made for a
// friend · Graduation") for a signed-out visitor with "Make one for someone", which brings a new person through
// sign-in straight to the card's sheet. In English on a laptop and Arabic on a phone. And the truth BEFORE the
// questions: at the week's free-change limit and at Free's 3 tracks the sheet says so (with the way to more) and
// nothing is made. Screenshots go to SOMEONE_SHOTS when it is set.
import fs from 'node:fs';
import path from 'node:path';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { oidcPort } from './env';
import { hearAgain, LAPTOP, seededBudgets, signedIn, sql, type Phone } from './phoneKit';
import { launch } from '../e2e/browsers';

const CHROME_ARGS = ['--mute-audio', '--disable-audio-output', '--site-per-process', '--autoplay-policy=document-user-activation-required'];
const PHONE: Phone = { name: 'Phone 390x844 (Chromium)', type: chromium, device: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, args: CHROME_ARGS };
const WIDE: Phone = { ...LAPTOP, name: 'Laptop 1440x900 (Chromium)', device: { viewport: { width: 1440, height: 900 } } };
const LINK = /\/s\/([a-km-np-z2-9]{6})$/;

const shot = async (page: Page, name: string) => {
  const dir = process.env.SOMEONE_SHOTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
};
async function stubLinkOut(context: BrowserContext, sheet: boolean) {
  await context.addInitScript((s) => {
    const w = window as unknown as { __copied: string[]; __sheet: string[] };
    w.__copied = []; w.__sheet = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { w.__copied.push(text); } } });
    Object.defineProperty(navigator, 'share', { configurable: true, value: s ? async (d: { url: string }) => { w.__sheet.push(d.url); } : undefined });
  }, sheet);
}
async function start(size: Phone, baseURL: string | undefined, email: string, lang: 'en' | 'ar') {
  const browser = await launch(size.type, { args: size.args });
  const { context, page } = await signedIn(browser, size, baseURL, email);
  await stubLinkOut(context, size === PHONE);
  await page.addLocatorHandler(page.locator('.view-choice-options'), async (d) => { await d.locator('.view-choice-option').first().click(); });
  if (lang === 'ar') await page.goto('/ar');
  return { browser, context, page };
}
const used = async (email: string) => Number((await sql('select free_taste_replies as n from users where email = $1', [email]))[0].n);
const projects = async (email: string) => (await sql('select p.name from projects p join users u on u.id = p.owner_id where u.email = $1 and p.trashed_at is null', [email])).map((r) => r.name as string);
const shareRow = async (email: string) => (await sql('select s.id, s.for_occasion, s.for_relation from shares s join users u on u.id = s.owner_id where u.email = $1', [email]))[0];

test.afterAll(seededBudgets);

const JOURNEYS = [
  { size: WIDE, lang: 'en' as const, where: 'laptop' },
  { size: PHONE, lang: 'ar' as const, where: 'phone-ar' },
];
for (const j of JOURNEYS) {
  test(`${j.where}: card → Graduation → three answers → track for one free change, kept → "Send it to them" → the page's line → a visitor's "Make one for someone"`, async ({ baseURL }) => {
    test.setTimeout(300_000);
    const ar = j.lang === 'ar';
    const email = `someone-${j.where}-${Date.now()}@example.com`;
    const { browser, context, page } = await start(j.size, baseURL, email, j.lang);
    try {
      await expect(page.getByRole('heading', { level: 1, name: ar ? 'وش تبغى تسمع؟' : 'What do you want to hear?' })).toBeVisible();
      await page.getByRole('button', { name: ar ? /^لشخص تحبه/ : /^For someone/ }).click();
      const q = page.locator('.someone-panel');
      await expect(q.getByRole('group', { name: ar ? 'وش المناسبة؟' : 'What is the occasion?' })).toBeVisible();
      await shot(page, `hosted-${j.where}-1-occasion`);
      await q.getByRole('button', { name: ar ? /^تخرّج/ : /^Graduation/ }).click();
      await q.getByRole('group', { name: ar ? 'لمين اللحن؟' : 'Who is it for?' }).getByRole('button', { name: ar ? 'صديق' : 'A friend' }).click();
      await expect(q.getByText(ar ? 'الصفحة اللي ترسلها مكتوب فيها «لحن لصديق · تخرّج». بدون أسماء.' : 'The page you send says “Made for a friend · Graduation”. No names.')).toBeVisible();
      await shot(page, `hosted-${j.where}-2-questions`);
      expect(await used(email)).toBe(0);
      await q.getByRole('button', { name: ar ? 'سوّ اللحن' : 'Make the track' }).click();

      // the track, named after the occasion, made by one reply for one free change, kept by itself
      await expect(page.locator('.review-bar').first()).toBeVisible({ timeout: 60_000 });
      await expect.poll(() => used(email)).toBe(1);
      expect(await projects(email)).toEqual([ar ? 'يوم التخرّج' : 'Graduation day']);

      // the share line, in words for the person it is for
      const line = page.locator('.share-ask');
      await hearAgain(page);
      await expect(line).toBeVisible({ timeout: 30_000 });
      const send = line.getByRole('button', { name: ar ? 'أرسله' : 'Send it to them' });
      await expect(send).toBeVisible();
      await expect(line.locator('.share-ask-text')).toHaveText(ar ? 'يقدر يسمعه ويعدّل عليه، بدون تسجيل.' : 'They can play it and change it. No sign-in.');
      await shot(page, `hosted-${j.where}-3-share-line`);
      await send.click();
      const done = page.locator('.share-done');
      await expect(done).toBeVisible();
      const row = await shareRow(email);
      expect(row).toMatchObject({ for_occasion: 'graduation', for_relation: 'friend' });
      const shown = (await done.locator('.share-done-link').textContent())!;
      expect(shown).toMatch(LINK);
      expect(LINK.exec(shown)![1]).toBe(row.id);
      await shot(page, `hosted-${j.where}-4-shared`);

      const visitor = await (await browser.newContext({ baseURL, ...j.size.device })).newPage();
      await visitor.goto(`${ar ? '/ar' : ''}/s/${row.id}`);
      const title = visitor.getByRole('heading', { level: 1, name: ar ? 'يوم التخرّج' : 'Graduation day' });
      await expect(title).toBeVisible();
      const forLine = visitor.locator('.song-for');
      await expect(forLine).toHaveText(ar ? 'لحن لصديق · تخرّج' : 'Made for a friend · Graduation');
      expect((await forLine.boundingBox())!.y).toBeLessThan((await title.boundingBox())!.y);
      const makeOne = visitor.getByRole('link', { name: ar ? 'سوّ لحن لأحد غالي' : 'Make one for someone' });
      await expect(makeOne.first()).toBeVisible();
      await expect(makeOne.first()).toHaveAttribute('href', ar ? '/ar/open?someone=1' : '/open?someone=1');
      // the API carries only the two values, never words
      expect((await (await visitor.request.get(`/api/shares/${row.id}`)).json()).for).toEqual({ occasion: 'graduation', relation: 'friend' });
      expect(await visitor.evaluate(() => document.querySelector('meta[name="robots"]')?.getAttribute('content') ?? 'noindex')).toBe('noindex');
      await shot(visitor, `hosted-${j.where}-5-public-page`);

      // "Make one for someone": sign-in, then the card's sheet is open on the new person's question screen
      await makeOne.first().click();
      await expect(visitor).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
      await visitor.getByRole('textbox', { name: 'Email' }).fill(`someone-friend-${j.where}-${Date.now()}@example.com`);
      await visitor.getByRole('textbox', { name: 'Name' }).fill('Friend Tester');
      await visitor.getByRole('button', { name: 'Sign in as this person' }).click();
      await visitor.addLocatorHandler(visitor.locator('.view-choice-options'), async (d) => { await d.locator('.view-choice-option').first().click(); });
      await expect(visitor.locator('.someone-panel').getByRole('group', { name: ar ? 'وش المناسبة؟' : 'What is the occasion?' })).toBeVisible({ timeout: 30_000 });
      await expect(visitor.getByRole('button', { name: ar ? /^لشخص تحبه/ : /^For someone/ })).toHaveAttribute('aria-pressed', 'true');
      await shot(visitor, `hosted-${j.where}-6-friend-sheet`);
      await visitor.context().close();
    } finally { await context.close(); await browser.close(); }
  });
}

test('the truth before the questions: at the week\'s free-change limit and at Free\'s 3 tracks, the panel says so and nothing is made', async ({ baseURL }) => {
  test.setTimeout(180_000);
  const email = `someone-limits-${Date.now()}@example.com`;
  const { browser, context, page } = await start(PHONE, baseURL, email, 'en');
  try {
    const card = page.getByRole('button', { name: /^For someone/ });
    const sheet = page.locator('.someone-panel');

    // the week's 5 free changes are used: no questions, the limit's own words and the way to more
    await sql('update users set free_taste_replies = 5 where email = $1', [email]);
    await page.reload();
    await card.click();
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('alert')).toContainText(/free changes/i);
    await expect(sheet.getByRole('group')).toHaveCount(0);
    await expect(sheet.getByRole('button', { name: 'Next' })).toHaveCount(0);
    await expect(sheet.getByRole('alert').getByRole('button')).toBeVisible();
    await shot(page, 'hosted-phone-limit-week');
    await page.getByRole('button', { name: /^Describe it/ }).click();
    expect(await projects(email)).toEqual([]);

    // changes back, but Free keeps 3 tracks of its own and there are 3: the track limit's words, before any question
    await sql('update users set free_taste_replies = 0 where email = $1', [email]);
    for (const name of ['One', 'Two', 'Three']) {
      const r = await page.evaluate(async (n) => (await fetch('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: n, code: 'note("c")' }) })).status, name);
      expect(r).toBeLessThan(300);
    }
    await page.goto('/');
    // three tracks: the app opens the last one; "New track" brings the question screen with the card
    await page.locator('.app').waitFor();
    await page.locator('.app > .phone-bar .phone-round').click();
    await page.getByRole('dialog', { name: 'My tracks' }).getByRole('button', { name: 'New track' }).click();
    await card.click();
    await expect(sheet.getByRole('alert')).toContainText('You have 3 projects, the most on the Free plan.');
    await expect(sheet.getByRole('group')).toHaveCount(0);
    await shot(page, 'hosted-phone-limit-tracks');
    // its button opens the way to more (the Upgrade sheet)
    await sheet.getByRole('alert').getByRole('button').click();
    await expect(page.getByRole('dialog').first()).toBeVisible();
    expect((await projects(email)).sort()).toEqual(['One', 'Three', 'Two']);
    expect(await used(email)).toBe(0);
  } finally { await context.close(); await browser.close(); }
});
