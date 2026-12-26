// TikTok's in-app browser can't sign in with Google. There the home page's sign-in row puts Continue with email
// first (inAppBrowser.ts, tiktokLanding.spec.ts), and the way out to the real browser sits under it (Open in Chrome on Android, Open in Safari plus the ••• hint on iPhone).
// Google is hidden and every Google link opens the email sheet instead. Someone who stays signs in with a
// code and lands in the app.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from './fixtures';
import { databaseUrl, firstSong, prodDbName, prodUrl } from './env';
import { signInCode } from './mail';

type PgClient = { connect(): Promise<void>; query(sql: string): Promise<unknown>; end(): Promise<void> };
const pg = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../server/package.json'))('pg') as {
  Client: new (o: { connectionString: string }) => PgClient;
};
/** The production build's own database (the prerendered site's server). */
async function prodSql(text: string) {
  const c = new pg.Client({ connectionString: databaseUrl.replace(/\/[^/]+$/, `/${prodDbName}`) });
  await c.connect();
  try { await c.query(text); } finally { await c.end(); }
}

const TIKTOK_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_36.5.0 BytedanceWebview/d8a21c6';
const TIKTOK_ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/129.0 Mobile Safari/537.36 musical_ly_2023605030 BytedanceWebview/d8a21c6';
const phone = (userAgent: string) => ({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent });

async function codeSignIn(page: Page, email: string) {
  const sheet = page.getByRole('dialog', { name: 'Sign in with your email' });
  await expect(sheet.getByRole('textbox', { name: 'Email' })).toBeFocused();
  await sheet.getByRole('textbox', { name: 'Email' }).fill(email);
  const since = new Date();
  await sheet.getByRole('button', { name: 'Send code' }).click();
  await expect(sheet).toContainText(`We sent a code to ${email}.`);
  const code = sheet.getByRole('textbox', { name: '6-digit code' });
  await expect(code).toBeFocused();
  await expect(code).toHaveAttribute('inputmode', 'numeric');
  await expect(code).toHaveAttribute('autocomplete', 'one-time-code');
  await expect(sheet.getByRole('button', { name: /^Send a new code in \d+ s$/ })).toBeDisabled();
  // a full code goes in by itself, as the keyboard's suggestion would
  await code.fill(await signInCode(email, since));
}

test('TikTok on iPhone: email first, Google hidden, Open in Safari and the ••• hint; signs in with a code', async ({ browser }) => {
  const ctx = await browser.newContext(phone(TIKTOK_IPHONE));
  const page = await ctx.newPage();
  await page.goto('/');
  // there, but hidden (a role query skips hidden elements unless asked, so the count raced the hiding)
  const google = page.getByRole('link', { name: /Continue with Google/, includeHidden: true });
  await expect(google).toHaveCount(1);
  await expect(google).toBeHidden();
  const screen = page.locator('.hm-price');
  await expect(screen).toContainText("TikTok's browser can't sign in with Google.");
  await expect(screen.getByRole('link', { name: 'Open in Safari' })).toHaveAttribute('href', /^x-safari-http:\/\/localhost:\d+\/$/);
  await expect(screen).toContainText('Or tap ••• then Open in browser');

  await screen.getByRole('button', { name: 'Continue with email' }).click();
  const sheet = page.getByRole('dialog', { name: 'Sign in with your email' });
  // the way out is in the sheet too
  await expect(sheet.getByRole('link', { name: 'Open in Safari' })).toBeVisible();
  const email = `tiktok-ios-${Date.now()}@example.com`;
  await codeSignIn(page, email);
  await firstSong(page);
  await expect(page.locator('.app')).toBeVisible();
  await ctx.close();
});

test('TikTok on Android, the prerendered site: Open in Chrome, and Sign in opens the email sheet, not Google', async ({ browser }) => {
  const ctx = await browser.newContext({ ...phone(TIKTOK_ANDROID), baseURL: prodUrl });
  const page = await ctx.newPage();
  await page.goto('/');
  const screen = page.locator('.hm-price');
  await expect(screen.getByRole('link', { name: /Continue with Google/ })).toBeHidden();
  await expect(screen.getByRole('link', { name: 'Open in Chrome' })).toHaveAttribute('href', /^intent:\/\/localhost:\d+\/#Intent;scheme=http;package=com\.android\.chrome;/);
  await page.getByRole('navigation', { name: 'Site' }).getByRole('link', { name: 'Sign in' }).click();
  const sheet = page.getByRole('dialog', { name: 'Sign in with your email' });
  await expect(sheet).toContainText("TikTok's browser can't sign in with Google.");
  await expect(sheet.getByRole('link', { name: 'Open in Chrome' })).toBeVisible();
  expect(page.url()).not.toContain('/authorize');
  await sheet.getByRole('button', { name: 'Not now' }).click();
  await expect(sheet).toHaveCount(0);
  // the server sends a Google sign-in from here straight back, with the sheet open
  await page.goto('/auth/google?return=%2Fpricing');
  await expect(page).toHaveURL(/\/pricing\?inapp=1$/);
  await expect(page.getByRole('dialog', { name: 'Sign in with your email' })).toBeVisible();
  await ctx.close();
});

test('Open in Shawarma from a guide, signed out in TikTok: the email sheet, not a loop back to Google', async ({ browser }) => {
  const ctx = await browser.newContext(phone(TIKTOK_IPHONE));
  const page = await ctx.newPage();
  await page.goto('/open?example=house');
  const sheet = page.getByRole('dialog', { name: 'Sign in with your email' });
  await expect(sheet).toBeVisible();
  await page.waitForTimeout(500);
  expect(new URL(page.url()).pathname).toBe('/open');
  await ctx.close();
});

// The sheet stays fixed to the screen (.ld-home's children are position: relative, which would beat the sheet's fixed).
test('TikTok on iPhone, the home page: Sign in at the top opens the sheet on the screen, the page stays put', async ({ browser }) => {
  const ctx = await browser.newContext({ ...phone(TIKTOK_IPHONE), viewport: { width: 390, height: 700 } });
  const page = await ctx.newPage();
  await page.goto('/');
  await page.locator('.ld-nav').getByRole('link', { name: 'Sign in' }).tap();
  const sheet = page.getByRole('dialog', { name: 'Sign in with your email' });
  await expect(sheet.getByRole('textbox', { name: 'Email' })).toBeFocused();
  const at = await page.evaluate(() => {
    const card = document.querySelector('.signin-card')!.getBoundingClientRect();
    return { position: getComputedStyle(document.querySelector('.signin-sheet')!).position, top: card.top, bottom: card.bottom, height: innerHeight, scrollY };
  });
  expect(at.position).toBe('fixed');
  expect(at.top).toBeGreaterThanOrEqual(0);
  expect(at.bottom).toBeLessThanOrEqual(at.height + 1);
  expect(at.scrollY).toBeLessThan(50);
  await expect(sheet.getByRole('button', { name: 'Send code' })).toBeInViewport();
  await ctx.close();
});

// A sheet that moves up as the keyboard comes makes the tap on Send code land beside it: it stands still.
test('the sheet stays where it is while the soft keyboard comes and goes', async ({ browser }) => {
  const ctx = await browser.newContext({ ...phone(TIKTOK_ANDROID), baseURL: prodUrl });
  const page = await ctx.newPage();
  await page.goto('/');
  await page.locator('.ld-nav').getByRole('link', { name: 'Sign in' }).tap();
  const send = page.getByRole('dialog', { name: 'Sign in with your email' }).getByRole('button', { name: 'Send code' });
  await expect(send).toBeVisible();
  const before = (await send.boundingBox())!;
  // interactive-widget=resizes-content: a keyboard makes the page itself shorter
  await page.setViewportSize({ width: 390, height: 500 });
  await page.waitForTimeout(200);
  const typing = (await send.boundingBox())!;
  expect(typing.y).toBe(before.y);
  await expect(send).toBeInViewport();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  expect((await send.boundingBox())!.y).toBe(before.y);
  await ctx.close();
});

test('the way out in the sheet opens the track, when the sheet came from Keep', async ({ browser }) => {
  const ctx = await browser.newContext({ ...phone(TIKTOK_IPHONE), baseURL: prodUrl });
  const page = await ctx.newPage();
  await page.route((u) => u.pathname === '/api/try', (route) => route.fulfill({ json: { available: false, kept: false, song: { id: 'abc123def456', request: 'Calm piano', code: 'note("c3")' } } }));
  await page.goto('/?from=tiktok');
  await page.locator('[data-try-song]').getByRole('button', { name: 'Keep my track' }).click();
  const sheet = page.getByRole('dialog', { name: 'Keep your track' });
  await expect(sheet.getByRole('link', { name: 'Open in Safari' })).toHaveAttribute('href', /^x-safari-http:\/\/localhost:\d+\/open\?try=abc123def456$/);
  await ctx.close();
});

// The code on its way is kept for the tab.
const SNAPCHAT_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Snapchat/13.20.0.41 (like Safari/8619.1.26.30.5, panda)';
test("Snapchat on iPhone: the page reloads while the person reads the code's email; the sheet is back at the code, and the first code signs in", async ({ browser }) => {
  const ctx = await browser.newContext({ ...phone(SNAPCHAT_IPHONE), baseURL: prodUrl });
  const page = await ctx.newPage();
  await page.route((u) => u.pathname === '/api/try', (route) => route.fulfill({ json: { available: false } }));
  await page.route((u) => u.pathname === '/api/try/event', (route) => route.fulfill({ json: { ok: true } }));
  await page.goto('/?from=snapchat');
  const screen = page.locator('.hm-price');
  await expect(screen).toContainText("Snapchat's browser can't sign in with Google.");
  await screen.getByRole('button', { name: 'Continue with email' }).click();
  let sheet = page.getByRole('dialog', { name: 'Sign in with your email' });
  const email = `snap-${Date.now()}@example.com`;
  await sheet.getByRole('textbox', { name: 'Email' }).fill(email);
  const since = new Date();
  await sheet.getByRole('button', { name: 'Send code' }).click();
  await expect(sheet).toContainText(`We sent a code to ${email}.`);
  const first = await signInCode(email, since);

  // back from the mail app: Snapchat loads the page again
  await page.reload();
  sheet = page.getByRole('dialog', { name: 'Sign in with your email' });
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText(`We sent a code to ${email}.`);
  const code = sheet.getByRole('textbox', { name: '6-digit code' });
  await expect(code).toBeVisible();
  await expect(code).toBeFocused();
  await expect(sheet.getByRole('textbox', { name: 'Email' })).toBeHidden();
  // the way out is still on offer, and no second email went out
  await expect(sheet.getByRole('link', { name: 'Open in Safari' })).toBeVisible();
  expect(await signInCode(email, since)).toBe(first);
  await code.fill(first);
  await firstSong(page);
  await expect(page.locator('.app')).toBeVisible();

  // "Not now" forgets it: a reload after that shows the page, with no sheet
  const other = await ctx.browser()!.newContext({ ...phone(SNAPCHAT_IPHONE), baseURL: prodUrl });
  const page2 = await other.newPage();
  await page2.route((u) => u.pathname === '/api/try', (route) => route.fulfill({ json: { available: false } }));
  await page2.route((u) => u.pathname === '/api/try/event', (route) => route.fulfill({ json: { ok: true } }));
  await page2.goto('/');
  await page2.locator('.hm-price').getByRole('button', { name: 'Continue with email' }).click();
  const sheet2 = page2.getByRole('dialog', { name: 'Sign in with your email' });
  await sheet2.getByRole('textbox', { name: 'Email' }).fill(`snap-b-${Date.now()}@example.com`);
  await sheet2.getByRole('button', { name: 'Send code' }).click();
  await expect(sheet2.getByRole('textbox', { name: '6-digit code' })).toBeVisible();
  await sheet2.getByRole('button', { name: 'Not now' }).click();
  await page2.reload();
  await expect(page2.locator('.hm-price').getByRole('button', { name: 'Continue with email' })).toBeVisible();
  await expect(page2.getByRole('dialog', { name: 'Sign in with your email' })).toHaveCount(0);
  await other.close();
  await ctx.close();
  // its two codes must not count against the specs after it (10 codes an hour per address: every phone here is 127.0.0.1)
  await prodSql(`delete from rate_limits where key like 'emailCode%'`);
});

test('an email that gets no code is counted, with why and without the address', async ({ browser }) => {
  const ctx = await browser.newContext({ ...phone(TIKTOK_IPHONE), baseURL: prodUrl });
  await ctx.addInitScript(() => {
    const w = window as unknown as { umami: unknown; __sent: [string, unknown][] };
    w.__sent = [];
    w.umami = { track: (event: string, data: unknown) => { w.__sent.push([event, data]); }, identify: () => {} };
  });
  const page = await ctx.newPage();
  await page.goto('/');
  await page.locator('.ld-nav').getByRole('link', { name: 'Sign in' }).tap();
  const sheet = page.getByRole('dialog', { name: 'Sign in with your email' });
  await sheet.getByRole('textbox', { name: 'Email' }).fill('not-an-address');
  await sheet.getByRole('button', { name: 'Send code' }).click();
  const failed = () => page.evaluate(() => (window as unknown as { __sent: [string, unknown][] }).__sent.filter(([e]) => e === 'email-failed'));
  await expect.poll(failed).toEqual([['email-failed', { why: 'typed' }]]);
  await page.route('**/auth/email/start', (route) => route.fulfill({ status: 429, json: { error: 'Too many', code: 'rate_limited' } }));
  await sheet.getByRole('textbox', { name: 'Email' }).fill('someone@example.com');
  await sheet.getByRole('button', { name: 'Send code' }).click();
  await expect.poll(failed).toEqual([['email-failed', { why: 'typed' }], ['email-failed', { why: 'rate_limited' }]]);
  await ctx.close();
});
