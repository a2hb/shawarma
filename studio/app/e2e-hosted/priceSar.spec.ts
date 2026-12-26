// Prices in Saudi riyals for a visitor in Saudi Arabia. The stack runs with the switch on (SHAWARMA_PRICE_SAR=on)
// and a fake Polar that has SAR 49 with tax inside on Pro monthly. The address is the X-Forwarded-For hop the server
// trusts (TRUST_PROXY=1): live, Caddy writes it from the connection.
//   - one currency on a screen: only Pro monthly and one track have a riyal price today, so /pricing and the upgrade
//     dialog are in dollars in Saudi Arabia too, down to the checkout; the home page names one price: SAR 49
//   - with every riyal price set (everyRiyalPrice), /pricing, the upgrade dialog (laptop) and sheet (phone) are all in
//     riyals with VAT included, and the checkout is SAR 49
//   - every other visitor sees $12 and reaches a checkout of $12, with no riyal or Apple Pay words anywhere
//   - a visitor elsewhere who only SENDS country headers (CF-IPCountry: SA and the like) sees $12 too
// SHOTS_DIR=<dir> keeps a picture of each state.
import fs from 'node:fs';
import path from 'node:path';
import type { Browser, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { oidcPort, polarPort, prodUrl, publicUrl } from './env';
import { everyRiyalPrice, openTrack, sql } from './phoneKit';

/** An address in a Saudi range (2.88.0.0/14, registered 2010; server/src/billing/country.test.ts checks it is in the list). */
const SA = { 'x-forwarded-for': '2.88.0.1' };
/** An address in no Saudi range. */
const ELSEWHERE = { 'x-forwarded-for': '8.8.8.8' };
/** What a visitor elsewhere can send to look Saudi: every header but the one address the proxy writes. */
const FAKE = { ...ELSEWHERE, 'cf-ipcountry': 'SA', 'x-country': 'SA', 'x-vercel-ip-country': 'SA', 'x-real-ip': '2.88.0.1', 'cf-connecting-ip': '2.88.0.1', 'true-client-ip': '2.88.0.1', forwarded: 'for=2.88.0.1' };
type Where = 'SA' | 'elsewhere' | 'fake' | null;
const headersOf = (where: Where) => (where === 'SA' ? SA : where === 'elsewhere' ? ELSEWHERE : where === 'fake' ? FAKE : null);
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36';
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: ANDROID };
const LAPTOP = { viewport: { width: 1440, height: 900 } };
const SIZES = [['phone', PHONE], ['laptop', LAPTOP]] as const;
const PAY = 'Pay with a card, or with Apple Pay in Safari on an iPhone, iPad or Mac.';

async function shot(page: Page, name: string, o: { fullPage?: boolean } = {}) {
  const dir = process.env.SHOTS_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`), fullPage: o.fullPage ?? false, animations: 'disabled' });
}

/** A visitor of the production build; the home page's song box never reaches the AI. */
async function visitor(browser: Browser, size: object, where: Where) {
  const headers = headersOf(where);
  const context = await browser.newContext({ ...size, baseURL: prodUrl, ...(headers ? { extraHTTPHeaders: headers } : {}) });
  await context.route('**/api/try', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"off in this test"}' }));
  await context.route('**/api/try/event', (r) => r.fulfill({ status: 204, body: '' }));
  return { context, page: await context.newPage() };
}

for (const [name, size] of SIZES) {
  test(`${name}: a visitor in Saudi Arabia sees one currency on /pricing: dollars while a riyal price is missing, all riyals once every one is set`, async ({ browser }) => {
    const { context, page } = await visitor(browser, size, 'SA');
    let answered = page.waitForResponse((r) => r.url().endsWith('/api/pricing'));
    await page.goto('/pricing');
    expect((await (await answered).json()).local.amounts).toEqual({ 'pro-month': 49, track: 19 });
    const pro = page.locator('section.ld-plan-pro');
    // one track comes with the same answer: once it shows, the prices are settled
    await expect(page.locator('section[data-offer="track"]')).toContainText('$5');
    await expect(pro.locator('.ld-price')).toHaveText('$12 a month or $120 a year (two months free)');
    await expect(page.locator('body')).not.toContainText(/SAR|Apple Pay|VAT included/);
    await shot(page, `pricing-sa-${name}`, { fullPage: true });

    // the home page names one price, and it has a riyal amount
    await page.goto('/');
    await expect(page.locator('[data-price="month"]').first()).toHaveText('SAR 49');
    await page.locator('[data-price="month"]').first().scrollIntoViewIfNeeded();
    await expect(page.locator('body')).toContainText('Pro is SAR 49 a month, and the first 7 days are free.');
    await shot(page, `home-sa-${name}`);

    await everyRiyalPrice(context);
    await page.goto('/pricing');
    await expect(pro.locator('.ld-price')).toContainText('SAR 49 a month, VAT included');
    await expect(pro.locator('.ld-price')).toContainText('or SAR 490 a year (two months free)');
    await expect(pro.locator('.ld-plan-note')).toHaveText('7 days free, then SAR 49 a month. Cancel any time.');
    await expect(page.locator('section[aria-labelledby="plan-free"] .ld-price')).toHaveText('SAR 0');
    await expect(page.locator('section[data-offer="track"]')).toContainText('SAR 19');
    await expect(page.locator('.ld-lede')).toContainText(PAY);
    await expect(page.locator('.ld-faq')).toContainText('the card pays the price you picked: SAR 49 a month or SAR 490 a year');
    await expect(page.locator('main, body').first()).not.toContainText(/\$\d/);
    await shot(page, `pricing-sa-all-${name}`, { fullPage: true });

    // Saudi Arabic: the number first, then the word, Western digits; the page stays right to left
    await page.goto('/ar/pricing');
    await expect(page.locator('section.ld-plan-pro .ld-price')).toContainText('49 ريال بالشهر، شامل الضريبة');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('.ld-lede')).toContainText('Apple Pay');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll').toBe(true);
    await shot(page, `pricing-sa-ar-${name}`, { fullPage: true });
    await context.close();
  });

  test(`${name}: every other visitor sees $12, with no riyal and no Apple Pay words`, async ({ browser }) => {
    for (const country of ['elsewhere', null] as const) {
      const { context, page } = await visitor(browser, size, country);
      const answered = page.waitForResponse((r) => r.url().endsWith('/api/pricing'));
      await page.goto('/pricing');
      expect((await (await answered).json()).local).toBeUndefined();
      const pro = page.locator('section.ld-plan-pro');
      await expect(pro.locator('.ld-price')).toHaveText('$12 a month or $120 a year (two months free)');
      await expect(pro.locator('.ld-plan-note')).toHaveText('7 days free, then $12 a month. Cancel any time.');
      await expect(page.locator('section[aria-labelledby="plan-free"] .ld-price')).toHaveText('$0');
      await expect(page.locator('.ld-fine')).toContainText('Prices exclude VAT where applicable; Polar, our payment provider, handles tax.');
      await expect(page.locator('body')).not.toContainText(/SAR|Apple Pay|VAT included/);
      if (country === null) await shot(page, `pricing-other-${name}`, { fullPage: true });
      await page.goto('/');
      await expect(page.locator('[data-price="month"]').first()).toHaveText('$12');
      await expect(page.locator('body')).not.toContainText(/SAR \d/);
      await context.close();
    }
  });
}

test('the country is the address, never a header a visitor can send: a Saudi address gets the riyal offer, a faked country header gets $12', async ({ browser }) => {
  // a visitor on a Saudi network
  const sa = await visitor(browser, LAPTOP, 'SA');
  let answered = sa.page.waitForResponse((r) => r.url().endsWith('/api/pricing'));
  await sa.page.goto('/pricing');
  let res = await answered;
  expect((await res.json()).local).toEqual({ currency: 'SAR', vatIncluded: true, amounts: { 'pro-month': 49, track: 19 } });
  // the answer differs by visitor: no cache between them may keep it
  expect(res.headers()['cache-control']).toBe('private, no-store');
  await sa.page.goto('/');
  await expect(sa.page.locator('[data-price="month"]').first()).toHaveText('SAR 49');
  await shot(sa.page, 'home-sa-by-address-laptop');
  await sa.context.close();

  // a visitor elsewhere who says "SA" in every header a proxy passes through
  const fake = await visitor(browser, LAPTOP, 'fake');
  answered = fake.page.waitForResponse((r) => r.url().endsWith('/api/pricing'));
  await fake.page.goto('/pricing');
  res = await answered;
  expect((await res.json()).local).toBeUndefined();
  expect(res.headers()['cache-control']).toBe('private, no-store');
  await expect(fake.page.locator('section.ld-plan-pro .ld-price')).toHaveText('$12 a month or $120 a year (two months free)');
  await expect(fake.page.locator('body')).not.toContainText(/SAR|Apple Pay|VAT included/);
  await shot(fake.page, 'pricing-fake-header-laptop', { fullPage: true });
  await fake.page.goto('/');
  await expect(fake.page.locator('[data-price="month"]').first()).toHaveText('$12');
  await fake.context.close();

  // the same with no address said at all (the connection itself: this machine)
  const plain = await browser.newContext({ baseURL: prodUrl, extraHTTPHeaders: { 'cf-ipcountry': 'SA', 'x-country': 'SA' } });
  const r = await plain.request.get('/api/pricing');
  expect((await r.json()).local).toBeUndefined();
  await plain.close();
});

/** Signed in through the fake Google on this size, with one track open and the free changes used (the limit card shows). */
async function account(browser: Browser, size: object, country: 'SA' | null, email: string, o: { everyRiyal?: boolean } = {}) {
  const context = await browser.newContext({ ...size, baseURL: publicUrl, ...(country ? { extraHTTPHeaders: SA } : {}) });
  if (o.everyRiyal) await everyRiyalPrice(context);
  const page = await context.newPage();
  await page.goto('/');
  await page.getByRole('link', { name: /Continue with Google/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('textbox', { name: 'Name' }).fill('Price Tester');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
  await page.getByRole('heading', { name: 'What do you want to hear?', level: 1 }).or(page.locator('.app')).first().waitFor();
  await sql('update users set free_taste_replies = 5 where email = $1', [email]);
  await openTrack(page, 'en', 'Tavern night', 's("bd sd")');
  return { context, page };
}

for (const [name, size] of SIZES) {
  test(`${name}: with every riyal price set, a buyer in Saudi Arabia sees SAR 49 in the upgrade ${name === 'phone' ? 'sheet' : 'dialog'} and reaches a checkout of SAR 49 with VAT inside`, async ({ browser }) => {
    const email = `sar-${name}-${Date.now()}@example.com`;
    const { context, page } = await account(browser, size, 'SA', email, { everyRiyal: true });
    await page.locator('.chat-limit').getByRole('button', { name: 'Start 7-day free trial' }).click();
    const upgrade = page.getByRole('dialog', { name: 'Start 7-day free trial' });
    await expect(upgrade.locator('.upgrade-option').first()).toContainText('SAR 49 a month');
    await expect(upgrade.locator('.upgrade-option').nth(1)).toContainText('SAR 490 a year (two months free)');
    await expect(upgrade.locator('.upgrade-then')).toHaveText(`7 days free, then SAR 49 a month, VAT included. ${PAY}`);
    await expect(upgrade.locator('.upgrade-fine')).toContainText('Prices in Saudi riyals (SAR) include VAT.');
    await expect(upgrade).not.toContainText('$');
    if (name === 'phone') await expect(upgrade).toHaveClass(/big-sheet/);
    await shot(page, `upgrade-sa-${name}`);

    await upgrade.locator('.upgrade-option').nth(1).click();
    await expect(upgrade.getByRole('radio', { name: /Yearly/ })).toBeChecked();
    await expect(upgrade.locator('.upgrade-then')).toHaveText(`7 days free, then SAR 490 a year, VAT included. ${PAY}`);
    await shot(page, `upgrade-sa-yearly-${name}`);
    await upgrade.locator('.upgrade-option').first().click();
    await expect(upgrade.getByRole('radio', { name: /Monthly/ })).toBeChecked();

    await upgrade.getByRole('button', { name: 'Continue to checkout' }).click();
    await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${polarPort}/checkout/`));
    await expect(page.locator('main')).toContainText('SAR 49.00 / month, VAT included');
    await expect(page.locator('main')).toContainText('7-day free trial: SAR 0.00 today, then SAR 49.00 / month, VAT included when the trial ends.');
    await expect(page.locator('main')).not.toContainText('$');
    await shot(page, `checkout-sa-${name}`);
    // the trial starts, and the plan is Pro
    await page.getByRole('button', { name: 'Start trial (test)' }).click();
    await expect(page).toHaveURL(/\/billing\/success\?checkout_id=/);
    await expect(page.getByRole('heading', { name: 'Your free trial has started.' })).toBeVisible({ timeout: 30_000 });
    // the subscription's own charge is stored from the provider's word (migration 061), and the app names it: SAR 49,
    // never the plan's dollar price
    await expect.poll(() => page.evaluate(async () => (await (await fetch('/api/billing/status')).json()).charge), { timeout: 30_000 }).toEqual({ currency: 'SAR', amount: 49 });
    expect(await sql('select s.charge_currency, s.charge_amount from subscriptions s join users u on u.id = s.user_id where u.email = $1', [email])).toEqual([{ charge_currency: 'sar', charge_amount: 4900 }]);
    if (name !== 'phone') {
      await page.getByRole('button', { name: 'Back to your tracks' }).click();
      await page.getByRole('button', { name: /^Account: .*Pro plan$/ }).click();
      await expect(page.getByText(/^Trial ends .*; you'll be charged SAR 49\.$/)).toBeVisible();
      await shot(page, 'renewal-sa-laptop');
    }
    await context.close();
  });
}

for (const country of [null, 'SA'] as const) test(`a buyer ${country ? 'in Saudi Arabia while a riyal price is missing' : 'anywhere else'} sees $12 in the upgrade dialog and reaches a checkout of $12`, async ({ browser }) => {
  const { context, page } = await account(browser, LAPTOP, country, `usd-${country ?? 'other'}-${Date.now()}@example.com`);
  await page.locator('.chat-limit').getByRole('button', { name: 'Start 7-day free trial' }).click();
  const upgrade = page.getByRole('dialog', { name: 'Start 7-day free trial' });
  await expect(upgrade.locator('.upgrade-option').first()).toContainText('$12 a month');
  await expect(upgrade.locator('.upgrade-option').nth(1)).toContainText('$120 a year (two months free)');
  await expect(upgrade.locator('.upgrade-then')).toHaveText('7 days free, then $12 a month.');
  await expect(upgrade.locator('.upgrade-fine')).toContainText('Prices exclude VAT where applicable; Polar, our payment provider, handles tax.');
  await expect(upgrade).not.toContainText(/SAR|Apple Pay|VAT included/);
  await shot(page, `upgrade-${country ?? 'other'}-dollars-laptop`);
  await upgrade.getByRole('button', { name: 'Continue to checkout' }).click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${polarPort}/checkout/`));
  await expect(page.locator('main')).toContainText('$12.00 / month');
  await expect(page.locator('main')).not.toContainText('SAR');
  await context.close();
});

test('the page showed riyals, but the buyer is not in Saudi Arabia at the press: no checkout, and the dialog shows the dollar price to press again', async ({ browser }) => {
  const { context, page } = await account(browser, LAPTOP, 'SA', `moved-${Date.now()}@example.com`, { everyRiyal: true });
  await page.locator('.chat-limit').getByRole('button', { name: 'Start 7-day free trial' }).click();
  const upgrade = page.getByRole('dialog', { name: 'Start 7-day free trial' });
  await expect(upgrade.locator('.upgrade-then')).toContainText('SAR 49 a month, VAT included');
  // from here on the visitor's requests come from another country (a VPN switched off, say)
  await context.setExtraHTTPHeaders(ELSEWHERE);
  await upgrade.getByRole('button', { name: 'Continue to checkout' }).click();
  await expect(upgrade.getByRole('alert')).toContainText('The price on this page has changed. Check the new price, then continue.');
  await expect(page).not.toHaveURL(/checkout/);
  await expect(upgrade.locator('.upgrade-then')).toHaveText('7 days free, then $12 a month.');
  await shot(page, 'upgrade-price-changed-laptop');
  await upgrade.getByRole('button', { name: 'Continue to checkout' }).click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${polarPort}/checkout/`));
  await expect(page.locator('main')).toContainText('$12.00 / month');
  await context.close();
});
