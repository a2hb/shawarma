// "Take this track with you". The stack has the one-time product (POLAR_PRODUCT_TRACK=dev_track: $5, or SAR 19 with
// VAT inside for a visitor in Saudi Arabia).
//   - Free, Download: the wall with two offers, "Take this track" first and chosen, then Pro
//   - Take this track -> the fake Polar's checkout -> back: "It is yours", the right-to-use line, WAV and MP3 download
//   - a second track is still walled (the browser and the server); the Account page lists the receipt
//   - a full refund locks the track again
//   - Saudi Arabic on a phone: SAR 19 once, the sheet from the foot, right to left
//   - /made-for-you: on the production-build server (its switch on) a plain page whose button opens the contact form
//     with the request filled in; on the other server (switch off, the default) a 404; no public page links to it
// SHOTS_DIR=<dir> keeps a picture of each state.
import fs from 'node:fs';
import path from 'node:path';
import type { Browser, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { oidcPort, polarPort, prodUrl, publicUrl, serverPort } from './env';
import { RIGHTS_SHORT } from '../../shared/src/rights';
import { everyRiyalPrice, openTrack, sql } from './phoneKit';

const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36';
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: ANDROID };
const LAPTOP = { viewport: { width: 1440, height: 900 } };
const RIGHT = RIGHTS_SHORT.track.en;
const RIGHT_AR = RIGHTS_SHORT.track.ar;
// short, so the export renders in a few seconds
const CODE = 'setcpm(240)\ns("bd sd")';

async function shot(page: Page, name: string, o: { fullPage?: boolean } = {}) {
  const dir = process.env.SHOTS_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`), fullPage: o.fullPage ?? false, animations: 'disabled' });
}

const SAUDI = { 'x-forwarded-for': '2.88.0.1' };
/** The wall on a laptop: Free's Download gives an MP3, so it is the WAV that asks (Download options, Get the WAV). */
async function askForWav(page: Page) {
  await page.getByLabel('Download options').click();
  await page.getByRole('button', { name: 'Get the WAV' }).click();
}
/** Whether the server counts this track as paid for (its WAV open). */
const taken = async (page: Page, slug: string) => (((await (await page.request.get('/api/billing/status')).json()) as { tracksTaken?: string[] }).tracksTaken ?? []).includes(slug);
/** A new Free account through the fake Google, on this size (and country), with one short track open. */
async function account(browser: Browser, size: object, email: string, o: { country?: 'SA'; lang?: 'en' | 'ar'; track?: string } = {}) {
  const context = await browser.newContext({ ...size, baseURL: publicUrl, ...(o.country ? { extraHTTPHeaders: SAUDI } : {}) });
  // riyals only when every price on the wall has them (Pro's yearly has none yet)
  if (o.country) await everyRiyalPrice(context);
  await sql(`delete from rate_limits where key like 'signIn:%' or key like 'billing:%'`);
  const page = await context.newPage();
  await page.goto('/');
  await page.getByRole('link', { name: /Continue with Google/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('textbox', { name: 'Name' }).fill('Take Tester');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
  await page.getByRole('heading', { name: 'What do you want to hear?', level: 1 }).or(page.locator('.app')).first().waitFor();
  await openTrack(page, o.lang ?? 'en', o.track ?? 'Tavern night', CODE);
  await expect(page.locator('.app')).toBeVisible();
  return { context, page };
}

const slugOf = async (email: string, name: string) => (await sql(
  'select p.slug from projects p join users u on u.id = p.owner_id where u.email = $1 and p.name = $2', [email, name]))[0].slug as string;

test('laptop: the wall with two offers, a one-time payment, "It is yours" with WAV and MP3, a second track still walled, a refund locks it again', async ({ browser }) => {
  const email = `take-${Date.now()}@example.com`;
  const { context, page } = await account(browser, LAPTOP, email);
  const slug = await slugOf(email, 'Tavern night');

  // ---- the wall: two offers side by side, "Take this track" first and chosen
  await askForWav(page);
  const wall = page.getByRole('dialog', { name: 'Take this track with you' });
  await expect(wall).toBeVisible();
  const offers = wall.locator('.upgrade-option');
  await expect(offers).toHaveCount(2);
  await expect(offers.first()).toContainText('Take this track');
  await expect(offers.first()).toContainText('$5 once');
  await expect(offers.nth(1)).toContainText('Every track: Pro');
  await expect(offers.nth(1)).toContainText('7 days free, then each month');
  await expect(offers.nth(1)).toContainText('$12 a month');
  await expect(wall.getByRole('radio', { name: /Take this track/ })).toBeChecked();
  await expect(wall.locator('.take-right')).toContainText(RIGHT);
  await expect(wall.getByRole('link', { name: 'Full terms' })).toHaveAttribute('href', '/terms#use-by-plan');
  await expect(wall).toContainText('every later version of it too');
  await expect(wall).not.toContainText(/royalty/i);
  const [a, b] = await Promise.all([offers.first().boundingBox(), offers.nth(1).boundingBox()]);
  expect(Math.abs(a!.y - b!.y), 'side by side').toBeLessThan(2);
  expect(a!.x).toBeLessThan(b!.x);
  await shot(page, 'wall-laptop');
  // nothing is unlocked before the payment
  expect(await taken(page, slug)).toBe(false);

  // ---- the one-time checkout at $5, carrying the track
  await wall.getByRole('button', { name: 'Take this track · $5' }).click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${polarPort}/checkout/`));
  await expect(page.locator('main')).toContainText('$5.00 once');
  await expect(page.locator('main')).not.toContainText(/trial|SAR/);
  await shot(page, 'checkout-laptop');
  await page.getByRole('button', { name: 'Pay (test)' }).click();

  // ---- back: "It is yours" (after the signed webhook), with the right-to-use line and the two downloads
  const yours = page.getByRole('dialog', { name: 'It is yours' });
  await expect(yours).toBeVisible({ timeout: 40_000 });
  await expect(page).not.toHaveURL(/took=/);
  await expect(yours).toContainText('Tavern night is yours to download, for good');
  await expect(yours.locator('.take-paid')).toHaveText('Paid · $5');
  await expect(yours.locator('.take-right')).toContainText(RIGHT);
  await shot(page, 'yours-laptop');
  expect(await sql('select tp.currency, tp.amount, tp.refunded_at from track_purchases tp join users u on u.id = tp.user_id where u.email = $1', [email]))
    .toEqual([{ currency: 'usd', amount: 500, refunded_at: null }]);

  const wav = page.waitForEvent('download', { timeout: 90_000 });
  await yours.getByRole('button', { name: 'Download WAV' }).click();
  expect((await wav).suggestedFilename()).toMatch(/\.wav$/);
  await expect(yours.getByRole('status')).toContainText(/\.wav/);
  const mp3 = page.waitForEvent('download', { timeout: 90_000 });
  await yours.getByRole('button', { name: 'Download MP3' }).click();
  expect((await mp3).suggestedFilename()).toMatch(/\.mp3$/);
  await yours.getByRole('button', { name: 'Close' }).click();
  await expect(yours).toBeHidden();
  // the toolbar's Download now downloads (no wall)
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  await expect(page.getByText(/Ready: .*\.(wav|mp3)/)).toBeVisible({ timeout: 90_000 });
  await expect(wall).toHaveCount(0);

  // ---- the Account page lists the receipt
  await page.getByRole('button', { name: /^Account: / }).click();
  await page.getByRole('dialog', { name: 'Account' }).getByRole('button', { name: 'Account', exact: true }).click();
  const receipts = page.getByRole('region', { name: 'Tracks you paid for' });
  await expect(receipts).toBeVisible();
  await expect(receipts).toContainText(/Tavern night · \$5 · /);
  await expect(receipts).toContainText(/Order ord_dev_/);
  await shot(page, 'receipts-laptop');
  await page.keyboard.press('Escape');
  await expect(receipts).toBeHidden();

  // ---- a second track is still walled, in the page and on the server; buying the first again is refused
  await openTrack(page, 'en', 'Second track', CODE);
  const second = await slugOf(email, 'Second track');
  await askForWav(page);
  await expect(page.getByRole('dialog', { name: 'Take this track with you' })).toBeVisible();
  await page.getByRole('dialog', { name: 'Take this track with you' }).getByRole('button', { name: 'Not now' }).click();
  expect(await taken(page, second)).toBe(false);
  expect(await taken(page, slug)).toBe(true);
  const again = await page.request.post('/api/billing/track', { data: { project: slug, currency: 'USD', amount: 5 }, headers: { origin: new URL(page.url()).origin } });
  expect(again.status()).toBe(409);
  expect((await again.json()).code).toBe('owned');

  // ---- a full refund (from the provider) locks the first track again
  const orders = await context.newPage();
  const orderId = (await sql('select tp.polar_order_id as id from track_purchases tp join users u on u.id = tp.user_id where u.email = $1', [email]))[0].id as string;
  await orders.goto(`http://127.0.0.1:${polarPort}/orders`);
  // this order's own Refund (the fake provider lists every spec's orders)
  await orders.locator(`form[action="/orders/${orderId}/refund"]`).getByRole('button', { name: 'Refund' }).click();
  await expect(orders.getByText(`${orderId} · refunded`)).toBeVisible();
  await orders.close();
  await expect.poll(async () => (await sql('select refunded_at is not null as r from track_purchases tp join users u on u.id = tp.user_id where u.email = $1', [email]))[0].r, { timeout: 30_000 }).toBe(true);
  expect(await taken(page, slug)).toBe(false);
  await context.close();
});

test('phone, Saudi Arabic, in Saudi Arabia: SAR 19 once on the sheet from the foot, a checkout of SAR 19, then "صار لك"', async ({ browser }) => {
  const email = `take-sa-${Date.now()}@example.com`;
  const { context, page } = await account(browser, PHONE, email, { country: 'SA', lang: 'ar', track: 'ليلة' });
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await page.locator('.composer').getByRole('button', { name: 'المزيد', exact: true }).click();
  await page.locator('.action-sheet').getByRole('button', { name: /نزّل WAV/ }).click();
  const wall = page.getByRole('dialog', { name: 'خذ هاللحن معك' });
  await expect(wall).toBeVisible();
  await expect(wall).toHaveClass(/big-sheet/);
  const offers = wall.locator('.upgrade-option');
  await expect(offers.first()).toContainText('خذ هاللحن');
  await expect(offers.first()).toContainText('19 ريال مرة وحدة');
  await expect(offers.nth(1)).toContainText('49 ريال');
  await expect(wall.locator('.take-right')).toContainText(RIGHT_AR);
  await expect(wall).not.toContainText('$');
  await expect(wall).not.toContainText('أغنية');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll').toBe(true);
  const box = await wall.boundingBox();
  expect(box!.y + box!.height).toBeGreaterThan(844 - 2);   // from the foot
  await shot(page, 'wall-phone-ar');

  await wall.getByRole('button', { name: /خذ هاللحن · 19 ريال/ }).click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${polarPort}/checkout/`));
  await expect(page.locator('main')).toContainText('SAR 19.00 once, VAT included');
  await expect(page.locator('main')).not.toContainText('$');
  await page.getByRole('button', { name: 'Pay (test)' }).click();
  await expect(page).toHaveURL(/\/ar(\?|$)/);
  const yours = page.getByRole('dialog', { name: 'صار لك' });
  await expect(yours).toBeVisible({ timeout: 40_000 });
  await expect(yours).toHaveClass(/big-sheet/);
  await expect(yours.locator('.take-paid')).toHaveText('مدفوع · 19 ريال');
  await expect(yours.getByRole('button', { name: 'نزّل WAV' })).toBeVisible();
  await expect(yours.getByRole('button', { name: 'نزّل MP3' })).toBeVisible();
  await shot(page, 'yours-phone-ar');
  expect(await sql('select tp.currency, tp.amount from track_purchases tp join users u on u.id = tp.user_id where u.email = $1', [email]))
    .toEqual([{ currency: 'sar', amount: 1900 }]);
  await context.close();
});

test('phone and laptop in English: the wall\'s other states for the pictures (dollars on a phone, riyals on a laptop)', async ({ browser }) => {
  for (const [name, size, country] of [['phone', PHONE, undefined], ['laptop-sa', LAPTOP, 'SA']] as const) {
    const { context, page } = await account(browser, size, `take-${name}-${Date.now()}@example.com`, country ? { country } : {});
    if (name === 'phone') {
      await page.locator('.composer').getByRole('button', { name: 'More', exact: true }).click();
      await page.locator('.action-sheet').getByRole('button', { name: /Download WAV/ }).click();
    } else await askForWav(page);
    const wall = page.getByRole('dialog', { name: 'Take this track with you' });
    await expect(wall).toBeVisible();
    await expect(wall.locator('.upgrade-option').first()).toContainText(country ? 'SAR 19 once' : '$5 once');
    if (name === 'phone') {
      await expect(wall).toHaveClass(/big-sheet/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll').toBe(true);
    }
    await shot(page, `wall-${name}`);
    // choosing Pro and pressing its button: today's upgrade dialog, with today's reason
    await wall.locator('.upgrade-option').nth(1).click();
    await wall.getByRole('button', { name: 'Start 7-day free trial' }).click();
    const upgrade = page.getByRole('dialog', { name: /Start 7-day free trial/ });
    await expect(upgrade).toBeVisible();
    await expect(upgrade.getByText('Every track as WAV and MP3 is part of Pro.')).toBeVisible();
    await context.close();
  }
});

test('/made-for-you: switch on (the production-build server) a plain page, its button opens the contact form with the request filled in; switch off: 404; nothing links to it', async ({ browser }) => {
  for (const [name, size] of [['laptop', LAPTOP], ['phone', PHONE]] as const) {
    const context = await browser.newContext({ ...size, baseURL: prodUrl });
    await context.route('**/api/try', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"off in this test"}' }));
    await context.route('**/api/try/event', (r) => r.fulfill({ status: 204, body: '' }));
    const page = await context.newPage();
    const res = await page.goto('/made-for-you');
    expect(res!.status()).toBe(200);
    await expect(page.getByRole('heading', { name: 'A track made for your next video', level: 1 })).toBeVisible();
    await expect(page.locator('body')).toContainText('SAR 59');
    await expect(page.locator('body')).toContainText('SAR 149');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll').toBe(true);
    await shot(page, `made-for-you-${name}`, { fullPage: true });
    if (name === 'laptop') {
      await page.getByRole('link', { name: 'Ask for a track' }).click();
      await expect(page).toHaveURL(/\/contact\?request=/);
      await expect(page.getByRole('radio', { name: 'A question' })).toBeChecked();
      await expect(page.locator('#contact-message')).toHaveValue(/one \(SAR 59\) or three \(SAR 149\)/);
      await shot(page, 'made-for-you-contact-laptop');
      // Arabic
      expect((await page.goto('/ar/made-for-you'))!.status()).toBe(200);
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
      await expect(page.locator('body')).toContainText('59 ريال');
      await shot(page, 'made-for-you-ar-laptop', { fullPage: true });
      // nothing links to it: not the home page, not the sitemap, not robots.txt, not llms.txt
      for (const p of ['/', '/sitemap.xml', '/robots.txt', '/llms.txt']) {
        expect(await (await page.request.get(p)).text(), p).not.toContain('made-for-you');
      }
    }
    await context.close();
  }
  // the switch off (the default, as on the other server): the address is a 404
  const off = await (await browser.newContext()).request.get(`http://127.0.0.1:${serverPort}/made-for-you`);
  expect(off.status()).toBe(404);
});
