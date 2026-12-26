// The rights certificate (src/certificate, server/src/certificates): a Free person gets one after the first download,
// it is on a public page that tells nothing about the account, the public name shows only when they turn it on, and the
// page checks any number. The same page as the production server sends it, words first. Fits 390, 820 and 1440 in both
// languages. Screenshots when GAME_SHOTS names a folder.
import fs from 'node:fs/promises';
import path from 'node:path';
import { expect, test, type Page } from './fixtures';
import { firstSong, oidcPort, prodUrl } from './env';
import { openPanel } from '../e2e/panels';

const SHOTS = process.env.GAME_SHOTS;
async function shot(page: Page, name: string, fullPage = false) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `cert-${name}.png`), animations: 'disabled', fullPage });
}
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

test('Free: a certificate after the first download, its public page, and the name only when it is turned on', async ({ page, browser }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const email = `cert-${Date.now()}@example.com`;
  await page.goto('/');
  await page.getByRole('link', { name: /Google/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('textbox', { name: 'Name' }).fill('Secret Person');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
  await firstSong(page);
  await openPanel(page, 'Downloads');
  const card = page.getByRole('region', { name: 'Rights certificate' });
  await card.getByRole('button', { name: 'Get the certificate' }).click();
  await expect(card.getByRole('alert')).toContainText('Download the track first');
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  await expect(page.locator('.export-item')).toHaveCount(1, { timeout: 120_000 });
  await card.getByRole('button', { name: 'Get the certificate' }).click();
  const link = card.getByRole('link', { name: 'Open its page' });
  await expect(link).toHaveAttribute('href', /^\/certificate\/SH(-[A-Z0-9]{4}){3}$/);
  const at = (await link.getAttribute('href'))!;
  await card.scrollIntoViewIfNeeded();
  await shot(page, 'en-1440-card');

  const ctx = await browser.newContext();
  const anyone = await ctx.newPage();
  for (const l of ['en', 'ar'] as const) {
    for (const width of [390, 820, 1440]) {
      await anyone.setViewportSize({ width, height: 1700 });
      await anyone.goto(`${l === 'ar' ? '/ar' : ''}${at}`);
      await expect(anyone.getByRole('heading', { level: 1 })).toHaveText(l === 'ar' ? 'شهادة حقوق الاستخدام' : 'Rights certificate');
      await expect(anyone.locator('.cert-facts')).toContainText(at.split('/').at(-1)!);
      const said = await anyone.locator('article').innerText();
      expect(said).not.toContain(email);
      expect(said).not.toContain('Secret Person');
      await fits(anyone);
      await shot(anyone, `${l}-${width}`, true);
    }
  }
  await expect(anyone.locator('.cert-facts > div')).toHaveCount(6);

  await card.getByRole('switch', { name: /Show my public name/ }).click();
  await expect(card.getByRole('switch', { name: /Show my public name/ })).toBeChecked();
  await anyone.goto(at);
  await expect(anyone.locator('.cert-facts > div')).toHaveCount(7);
  await card.scrollIntoViewIfNeeded();
  await shot(page, 'en-1440-card-named');
  await expect(anyone.locator('.cert-facts')).toContainText('Made by');
  await expect(anyone.locator('article')).not.toContainText('Secret Person');

  const saving = anyone.waitForEvent('download');
  await anyone.getByRole('link', { name: 'Save as text' }).click();
  expect(await fs.readFile((await (await saving).path())!, 'utf8')).toContain('An AI writes the notes');

  // the box: any way of writing the number
  await anyone.goto('/certificate');
  await expect(anyone.locator('#cert-id')).toBeVisible();
  await fits(anyone);
  await shot(anyone, 'en-1440-box');
  await anyone.setViewportSize({ width: 390, height: 844 });
  await anyone.goto('/ar/certificate');
  await expect(anyone.locator('#cert-id')).toBeVisible();
  await fits(anyone);
  await shot(anyone, 'ar-390-box');
  await anyone.goto('/certificate');
  await anyone.getByRole('textbox', { name: 'The number' }).fill(at.split('/').at(-1)!.toLowerCase().replaceAll('-', ' '));
  await anyone.getByRole('button', { name: 'Check it' }).click();
  await expect(anyone).toHaveURL(new RegExp(`${at}$`));
  await anyone.goto('/certificate/SH-AAAA-AAAA-AAAA');
  await expect(anyone.getByRole('alert')).toContainText('There is no certificate with this number');
  await shot(anyone, 'en-390-none');
  await ctx.close();
});

test('the production server sends the page with its words, out of every search engine, and the app then draws it', async ({ page, request }) => {
  const none = await request.get(`${prodUrl}/certificate/SH-AAAA-AAAA-AAAA`);
  expect(none.status()).toBe(404);
  const box = await request.get(`${prodUrl}/ar/certificate`);
  expect(box.status()).toBe(200);
  expect(box.headers()['x-robots-tag']).toBe('noindex');
  const html = await box.text();
  expect(html).toContain('<html lang="ar"');
  expect(html).toContain('شهادة حقوق الاستخدام');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${prodUrl}/certificate`);
  await expect(page.getByRole('textbox', { name: 'The number' })).toBeVisible();
  await page.goto(`${prodUrl}/certificate/SH-AAAA-AAAA-AAAA`);
  await expect(page.getByRole('alert')).toContainText('There is no certificate with this number');
  expect(errors).toEqual([]);
});

test('the game page: the engines, the badge\'s pictures and snippet, and the certificate; it fits every width in both languages', async ({ page }) => {
  for (const l of ['en', 'ar'] as const) {
    for (const width of [390, 820, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${prodUrl}${l === 'ar' ? '/ar' : ''}/make/game-music`);
      const engines = page.locator('section[aria-labelledby="mf-engines"]');
      const papers = page.locator('section[aria-labelledby="mf-papers"]');
      for (const x of ['Godot', 'Unity', 'Wwise', 'set_level("fight")', 'SetLevel("fight")']) await expect(engines).toContainText(x);
      await expect(engines.locator('.mf-sec-link a')).toHaveAttribute('href', l === 'ar' ? '/game/example.html?lang=ar' : '/game/example.html');
      await expect(papers.locator('.mf-sec-link a')).toHaveAttribute('href', l === 'ar' ? '/ar/certificate' : '/certificate');
      await expect(papers).toContainText('<a href="https://shawarma.example" rel="nofollow">');
      await papers.scrollIntoViewIfNeeded();
      const badges = papers.locator('.mf-badges img');
      await expect(badges).toHaveCount(2);
      for (const b of await badges.all()) { await b.scrollIntoViewIfNeeded(); await expect.poll(() => b.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0); }
      await fits(page);
      if (SHOTS) { await engines.screenshot({ path: path.join(SHOTS, `page-engines-${l}-${width}.png`) }); await papers.screenshot({ path: path.join(SHOTS, `page-papers-${l}-${width}.png`) }); }
      await page.addInitScript(() => { const w = window as unknown as { jump: number }; w.jump = 0; new PerformanceObserver((x) => { for (const e of x.getEntries()) w.jump += (e as unknown as { value: number }).value; }).observe({ type: 'layout-shift', buffered: true }); });
      await page.goto(`${prodUrl}/game/example.html?lang=${l}`);
      await expect(page.locator('main')).toBeVisible();
      // the words and buttons came in two steps and pushed the page down in view
      await expect(page.locator('html')).not.toHaveClass(/wait/);
      expect(await page.evaluate(() => (window as unknown as { jump: number }).jump)).toBeLessThan(0.02);
      await expect(page.locator('#godot')).toContainText('$Music.play_short("win")');
      await expect(page.locator('#unity')).toContainText('music.PlayShort("win");');
      await expect.poll(() => page.locator('.badge img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
      await fits(page);
      await shot(page, `example-${l}-${width}`, true);
    }
  }
});
