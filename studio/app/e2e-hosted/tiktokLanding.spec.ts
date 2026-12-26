// The home page for phones from TikTok: the song box first, then in an app's browser email first with the way out to
// the real browser right under it; the example songs play on a tap, one at a time, nothing loaded before. /go/tiktok
// lands on /?from=tiktok, the same page. Also the tap counts (seo/track.ts) with a stand-in for Umami's
// window.umami: events carry only their own data; the visit's source and experiment side go once as session data
// (umami.identify).
import fs from 'node:fs';
import { expect, test, type Page } from './fixtures';
import { oidcPort, prodUrl } from './env';
import { signInCode } from './mail';

const TIKTOK_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_36.5.0 BytedanceWebview/d8a21c6';
const TIKTOK_ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/129.0 Mobile Safari/537.36 musical_ly_2023605030 BytedanceWebview/d8a21c6';
const SAFARI_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const phone = (userAgent: string) => ({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent });

// headless screenshots for the result write-up (light and dark at 390x844), when SHOTS_DIR is set
const SHOTS = process.env.SHOTS_DIR;
async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(150);
    await page.screenshot({ path: `${SHOTS}/${name}-${scheme}.png` });
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

type Sent = [string, Record<string, string> | undefined];
/** Umami's window.umami, recording what it is sent (Umami itself is off in the e2e). */
async function stubUmami(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { umami: unknown; __sent: unknown[]; __identified: unknown[] };
    w.__sent = [];
    w.__identified = [];
    w.umami = { track: (event: string, data?: unknown) => { w.__sent.push([event, data]); }, identify: (data: unknown) => { w.__identified.push(data); } };
  });
}
// the "seen" count goes out a second after the page shows (tryBox.ts countSeen); tryFirst.spec checks it
const sent = async (page: Page) => page.evaluate(() => (window as unknown as { __sent: Sent[] }).__sent.filter(([e]) => e !== 'seen'));
/** The session data sent, without the experiment's side x (public/x.js draws it at random; inbox.spec checks it). */
const identified = async (page: Page) => (await page.evaluate(() => (window as unknown as { __identified: Record<string, string>[] }).__identified))
  .map(({ x: _x, ...rest }) => rest);
const sentNames = async (page: Page) => (await sent(page)).map(([e]) => e);

// the visible text of the home page's title
const H1 = 'Music from one sentence.';

test('TikTok on iPhone: the song box, then email first with the way out; a song plays its clip, one at a time', async ({ browser }) => {
  const ctx = await browser.newContext(phone(TIKTOK_IPHONE));
  const page = await ctx.newPage();
  await stubUmami(page);
  const clips: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/learn-audio/teaser-')) clips.push(r.url()); });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(H1, { useInnerText: true });
  const hero = page.locator('.ld-hero');
  await expect(hero.getByRole('textbox', { name: 'What do you want to hear?' })).toBeVisible();
  await expect(hero.getByRole('button', { name: 'Make my track' })).toBeVisible();
  // email comes first among the sign-in buttons, the way out right under it
  const price = page.locator('.hm-price');
  const row = price.locator('.ld-cta-quiet');
  await expect(row.locator('.ld-cta-label + .ld-email')).toHaveText('Continue with email');
  await expect(row.getByRole('link', { name: 'Open in Safari' })).toBeVisible();
  await expect(price.getByRole('link', { name: 'Terms' })).toBeVisible();
  await shoot(page, 'tiktok-iphone');
  expect(clips).toEqual([]);

  await page.locator('.hm-ready > summary').click();
  const songs = page.locator('.hm-rows');
  await expect(songs.getByRole('button')).toHaveCount(12);
  const house = songs.getByRole('button', { name: /House groove$/ });
  await house.scrollIntoViewIfNeeded();
  await house.click();
  await expect(house).toHaveAttribute('data-playing', 'true');
  await expect(house).toHaveAccessibleName('Stop: House groove');
  await page.waitForTimeout(1200);   // still playing a moment later (a failed load would have reset it)
  await expect(house).toHaveAttribute('data-playing', 'true');
  expect(clips.length).toBeGreaterThan(0);
  const ambient = songs.getByRole('button', { name: /Ambient pad$/ });
  await ambient.scrollIntoViewIfNeeded();
  await ambient.click();
  await expect(ambient).toHaveAttribute('data-playing', 'true');
  await expect(house).toHaveAttribute('data-playing', 'false');
  await expect(page.locator('[data-playing="true"]')).toHaveCount(1);
  await ambient.click();
  await expect(page.locator('[data-playing="true"]')).toHaveCount(0);
  await row.scrollIntoViewIfNeeded();
  expect(await sent(page)).toEqual([['hear-example', { song: 'house' }], ['hear-example', { song: 'ambient' }]]);
  // where the visit came from: once, as session data
  expect(await identified(page)).toEqual([{ src: 'tiktok' }]);

  await row.getByRole('button', { name: 'Continue with email' }).click();
  const sheet = page.getByRole('dialog', { name: 'Sign in with your email' });
  await expect(sheet.getByRole('textbox', { name: 'Email' })).toBeFocused();
  await expect(sheet.getByRole('link', { name: 'Open in Safari' })).toBeVisible();
  await ctx.close();
});

test('TikTok on Android, the prerendered site: Open in Chrome, and a song plays under the production CSP', async ({ browser }) => {
  const ctx = await browser.newContext({ ...phone(TIKTOK_ANDROID), baseURL: prodUrl });
  const page = await ctx.newPage();
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(H1, { useInnerText: true });
  await expect(page.locator('.hm-price').getByRole('link', { name: 'Open in Chrome' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'It is code, and it is yours.' })).toBeAttached();
  await shoot(page, 'tiktok-android');
  await page.locator('.hm-ready > summary').click();
  const maqam = page.locator('.hm-rows').getByRole('button', { name: /Maqam groove$/ });
  await maqam.scrollIntoViewIfNeeded();
  await maqam.click();
  await expect(maqam).toHaveAttribute('data-playing', 'true');
  await page.waitForTimeout(1200);
  await expect(maqam).toHaveAttribute('data-playing', 'true');
  await ctx.close();
});

// TikTok viewers swipe down for the previous video: at the top of our page that swipe reloaded it (9% on iPhones).
// The prerendered pages scroll the document itself, and the window's pull-to-refresh follows the root element's
// overscroll-behavior.
test('TikTok on Android: a swipe down at the top of a public page does not reach pull-to-refresh', async ({ browser }) => {
  const ctx = await browser.newContext({ ...phone(TIKTOK_ANDROID), baseURL: prodUrl });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  for (const path of ['/', '/make/horror-music', '/pricing']) {
    await page.goto(path);
    await expect(page.locator('.landing').first()).toBeVisible();
    // whatever scrolls the page, the drag past its top ends at the window, which takes the root element's rule
    await cdp.send('Input.synthesizeScrollGesture', { x: 200, y: 600, yDistance: -400, speed: 2000 });
    await expect.poll(() => page.evaluate(() => document.scrollingElement!.scrollTop + document.querySelector('.landing')!.scrollTop), { message: path }).toBeGreaterThan(0);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).overscrollBehaviorY), path).toBe('contain');
  }
  await ctx.close();
});

test('/go/tiktok in mobile Safari: counted, lands on /?from=tiktok, no way out; every visitor gets the same page', async ({ browser }) => {
  const ctx = await browser.newContext({ ...phone(SAFARI_IPHONE), baseURL: prodUrl });
  const page = await ctx.newPage();
  await page.goto('/go/tiktok');
  await expect(page).toHaveURL(/\/\?from=tiktok$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(H1, { useInnerText: true });
  await expect(page.locator('.ld-hero').getByRole('button', { name: 'Make my track' })).toBeVisible();
  // a real browser: no way out, Google works (the header's Sign in)
  await expect(page.locator('.inapp-way')).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Site' }).getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/auth/google');
  await shoot(page, 'go-tiktok-safari');
  const plain = await (await page.request.get('/', { headers: { 'user-agent': TIKTOK_IPHONE } })).text();
  const from = await (await page.request.get('/?from=tiktok')).text();
  for (const html of [plain, from]) expect(html).toMatch(/<h1 id="ld-title"[^>]*>Music from one sentence\.<\/h1>/);
  await ctx.close();
});

// It steps aside while they are under it.
test('a phone: the "Now playing" pill never covers the orb, the box or the levels, and shows once they are gone', async ({ browser }) => {
  for (const viewport of [{ width: 390, height: 844 }, { width: 390, height: 664 }, { width: 375, height: 560 }]) {
    const ctx = await browser.newContext({ ...phone(TIKTOK_IPHONE), viewport, baseURL: prodUrl });
    const page = await ctx.newPage();
    await page.goto('/');
    await expect(page.locator('.ld-hero').getByRole('button', { name: 'Make my track' })).toBeVisible();
    const overlap = () => page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('[data-mini]')!;
      if (el.hidden) return false;
      const m = el.getBoundingClientRect();
      return Array.from(document.querySelectorAll('[data-orb-go], .ld-hero [data-try-slot], .hm-levels, .ld-cta-quiet')).some((e) => {
        const r = e.getBoundingClientRect();
        return !(r.right <= m.left || r.left >= m.right || r.bottom <= m.top || r.top >= m.bottom);
      });
    });
    // the first screen, then a little scrolled (the box moves through the pill's place)
    for (const y of [0, 120, 240]) {
      await page.evaluate((top) => window.scrollTo({ top, behavior: 'instant' }), y);
      await page.waitForTimeout(250);
      expect(await overlap(), `${viewport.height} tall, scrolled ${y}`).toBe(false);
    }
    // past the first screen: still nothing, as nothing was played (firstRun.spec.ts)
    const pastFirst = () => page.evaluate(() => window.scrollTo({ top: document.querySelector('.ld-hero')!.getBoundingClientRect().bottom + scrollY, behavior: 'instant' }));
    await pastFirst();
    await page.waitForTimeout(250);
    await expect(page.locator('[data-mini]')).toBeHidden();
    // the orb plays: the pill stays off the first screen's buttons, and shows once they are gone
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.locator('[data-orb-go]').click();
    await expect(page.locator('[data-orb-go]')).toHaveAttribute('data-playing', 'true');
    for (const y of [0, 120, 240]) {
      await page.evaluate((top) => window.scrollTo({ top, behavior: 'instant' }), y);
      await page.waitForTimeout(250);
      expect(await overlap(), `${viewport.height} tall, playing, scrolled ${y}`).toBe(false);
    }
    await pastFirst();
    await expect(page.locator('[data-mini]')).toBeVisible();
    await ctx.close();
  }
});

test('tap counts in TikTok: open-browser, start-email, code-sent, signed-in; the source once as session data', async ({ browser }) => {
  const ctx = await browser.newContext({ ...phone(TIKTOK_IPHONE), baseURL: prodUrl });
  const page = await ctx.newPage();
  await stubUmami(page);
  await page.goto('/');
  const screen = page.locator('.hm-price');
  await expect(screen).toBeVisible();

  // scrolling is Umami's own now (the scroll heatmap): no event for it
  await page.evaluate(() => window.scrollTo(0, window.innerHeight * 1.5));
  await page.waitForTimeout(200);
  await page.evaluate(() => window.scrollTo(0, 0));
  expect(await sentNames(page)).toEqual([]);

  // Open in Safari (its navigation held back: Chromium knows no x-safari- scheme)
  await page.evaluate(() => window.addEventListener('click', (e) => { if ((e.target as Element).closest('[data-inapp-way] a')) e.preventDefault(); }, true));
  await screen.getByRole('link', { name: 'Open in Safari' }).click();
  await expect.poll(() => sentNames(page)).toContain('open-browser');

  await screen.getByRole('button', { name: 'Continue with email' }).click();
  const sheet = page.getByRole('dialog', { name: 'Sign in with your email' });
  const email = `tiktok-count-${Date.now()}@example.com`;
  await sheet.getByRole('textbox', { name: 'Email' }).fill(email);
  const since = new Date();
  await sheet.getByRole('button', { name: 'Send code' }).click();
  await expect(sheet.getByRole('textbox', { name: '6-digit code' })).toBeFocused();
  const before = await sent(page);
  expect(before).toEqual([['open-browser', undefined], ['start-email', undefined], ['code-sent', undefined]]);
  expect(await identified(page)).toEqual([{ src: 'tiktok' }]);
  // signed-in goes out just before the page leaves for the app
  await page.evaluate(() => {
    const w = window as unknown as { umami: { track: (e: string, d?: unknown) => void } };
    const real = w.umami.track;
    w.umami.track = (e, d) => {
      real(e, d);
      try { sessionStorage.setItem('e2e-sent', JSON.stringify([...JSON.parse(sessionStorage.getItem('e2e-sent') ?? '[]'), [e, d]])); } catch { /* */ }
    };
  });
  const left = page.waitForEvent('framenavigated');
  await sheet.getByRole('textbox', { name: '6-digit code' }).fill(await signInCode(email, since));
  await left;
  await page.waitForLoadState();
  expect(JSON.parse(await page.evaluate(() => sessionStorage.getItem('e2e-sent') ?? '[]'))).toEqual([['signed-in', { method: 'email' }]]);
  await ctx.close();
});

test('a phone keyboard slip in the address still sends the code; a wrong address says what is missing', async ({ browser }) => {
  const ctx = await browser.newContext({ ...phone(TIKTOK_ANDROID), baseURL: prodUrl });
  const page = await ctx.newPage();
  await stubUmami(page);
  await page.goto('/');
  await page.locator('.hm-price').getByRole('button', { name: 'Continue with email' }).click();
  const sheet = page.getByRole('dialog', { name: 'Sign in with your email' });
  const box = sheet.getByRole('textbox', { name: 'Email' });
  await box.fill('slipgmail.com');
  await sheet.getByRole('button', { name: 'Send code' }).click();
  await expect(sheet.getByText('Your email address needs an @, like you@gmail.com.')).toBeVisible();
  const name = `slip-${Date.now()}`;
  await box.fill(`${name} @example,com`);
  const since = new Date();
  await sheet.getByRole('button', { name: 'Send code' }).click();
  await expect(sheet.getByRole('textbox', { name: '6-digit code' })).toBeFocused();
  await expect(sheet.getByText(`We sent a code to ${name}@example.com.`)).toBeVisible();
  expect(await signInCode(`${name}@example.com`, since)).toMatch(/^\d{6}$/);
  // the address the first tap refused is counted too: the gap between start-email and code-sent
  expect(await sentNames(page)).toEqual(['start-email', 'email-failed', 'code-sent']);
  await ctx.close();
});

test('tap counts in a desktop browser: Continue with email, and signed-in when Google brings the visitor back', async ({ page }) => {
  await stubUmami(page);
  await page.goto('/');
  await page.locator('.hm-price').getByRole('button', { name: 'Continue with email' }).click();
  await expect(page.getByRole('dialog', { name: 'Sign in with your email' })).toBeVisible();
  expect(await sent(page)).toEqual([['start-email', undefined]]);
  // no source, no session data (the experiment's side aside)
  expect(await identified(page)).toEqual(await page.evaluate(() => ((window as unknown as { __shawarmaX?: string }).__shawarmaX ? [{}] : [])));
  await page.getByRole('button', { name: 'Not now' }).click();

  await page.locator('.hm-price').getByRole('link', { name: /Continue with Google/ }).click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill(`google-count-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Name' }).fill('Count Tester');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
  // (chat/weekIdea.ts)
  const WEEK_CHIP = ['week-idea-shown', { place: 'ask', state: 'open' }];
  await expect.poll(async () => (await sent(page)).filter(([name]) => name === 'signed-in')).toEqual([['signed-in', { method: 'google' }]]);
  await expect.poll(() => sent(page)).toEqual(expect.arrayContaining([['signed-in', { method: 'google' }], WEEK_CHIP]));
  expect(await sent(page)).toHaveLength(2);
  // counted once: a reload does not count the sign-in again (the chip on the screen is shown again, and counted as shown)
  await page.reload();
  await expect.poll(() => sent(page)).toEqual([WEEK_CHIP]);
  await page.waitForTimeout(500);
  expect(await sent(page)).toEqual([WEEK_CHIP]);
});

test('TikTok on iPhone loads the page hidden and shows it with no visibilitychange: the first tap counts it as seen', async ({ browser }) => {
  const ctx = await browser.newContext({ ...phone(TIKTOK_IPHONE), baseURL: prodUrl });
  const page = await ctx.newPage();
  await stubUmami(page);
  // a fresh visitor's GET /api/try holds visitor budget, which tryFirst.spec needs later
  await page.route((u) => u.pathname === '/api/try', (r) => r.fulfill({ json: { available: false } }));
  await page.addInitScript(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    (window as unknown as { __show: () => void }).__show = () => Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(H1, { useInnerText: true });
  await page.waitForTimeout(1500);
  const all = async () => page.evaluate(() => (window as unknown as { __sent: Sent[] }).__sent);
  // a preload nobody opened sends nothing (Umami still counts its page view: the real visits are those with seen)
  expect(await all()).toEqual([]);
  await page.evaluate(() => (window as unknown as { __show: () => void }).__show());
  await page.waitForTimeout(1500);
  expect(await all()).toEqual([]);
  await page.getByRole('heading', { level: 1 }).tap();
  await expect.poll(all).toEqual([['seen', { via: 'touch' }]]);
  await ctx.close();
});
