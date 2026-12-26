//   1. the "Now playing" player showed before anything was played; on a phone it covered the last "Make my track" as
//      it scrolled past, on a laptop it hid footer links at the end of the page
//   2. on a laptop "Make your own" and "Your track" printed on top of each other once a track was made
//   3. on a phone the track card ended under the screen (in Arabic its main button was cut)
//   4. /open?try=<id>, signed out, went straight to Google's sign-in page, with no Shawarma page between
//   5. the Arabic "free, no sign-up" line was cut on every phone height
// The track is a stub here, except where the account is made (4), which needs a real one.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { webkit, type BrowserContext, type Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { databaseUrl, oidcPort, prodDbName, prodUrl } from './env';
import { signInCode } from './mail';
import { silenceContext } from '../e2e/silence';
import { launch } from '../e2e/browsers';

type PgClient = { connect(): Promise<void>; query(sql: string, values?: unknown[]): Promise<{ rows: unknown[] }>; end(): Promise<void> };
const pg = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../server/package.json'))('pg') as {
  Client: new (o: { connectionString: string }) => PgClient;
};
async function prodSql(text: string) {
  const c = new pg.Client({ connectionString: databaseUrl.replace(/\/[^/]+$/, `/${prodDbName}`) });
  await c.connect();
  try { await c.query(text); } finally { await c.end(); }
}

const LANGS = [['en', '/'], ['ar', '/ar']] as const;
const LAPTOP = { viewport: { width: 1280, height: 800 }, baseURL: prodUrl };
const phone = (width: number, height: number) => ({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, baseURL: prodUrl });
const PHONES = [[390, 844], [390, 664], [412, 839], [375, 553]] as const;
const REQUEST = { en: 'Lofi study beat', ar: 'إيقاع خليجي حماسي للنادي' } as const;
const SONG = { id: 'firstrun0001', code: 'note("c3 eb3 g3 bb3").s("piano")' };

const SHOTS = process.env.SHOTS_DIR;
async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

/** The song box with no AI and no budget: the box is offered, Make my track answers with a fixed track after `waitMs`. */
async function stubTry(ctx: BrowserContext, waitMs = 0) {
  await ctx.route(/\/api\/try$/, async (route) => {
    const req = route.request();
    if (req.method() === 'GET') return route.fulfill({ json: { available: true } });
    if (waitMs) await new Promise((r) => setTimeout(r, waitMs));
    // WebKit does not always hand over what was posted: then the English request stands in
    let request: string = REQUEST.en;
    try { request = (req.postDataJSON() as { request: string }).request; } catch { /* as above */ }
    return route.fulfill({ json: { song: { ...SONG, request } } });
  });
  await ctx.route(/\/api\/try\/event$/, (route) => route.fulfill({ json: { ok: true } }));
  await ctx.route(/\/api\/try\/[^/]+\/precheck$/, (route) => route.fulfill({ json: { ok: true } }));
}

async function open(page: Page, url: string) {
  await page.goto(url);
  // the moving parts (the player among them) load after the page shows
  await expect(page.locator('.ld-home[data-live]')).toBeAttached();
  await expect(page.locator('[data-try]')).toHaveAttribute('data-try-ready', '');
  await page.evaluate(() => document.fonts.ready);
}

/**
 * Types the request and presses Make my track (`enter`: the keyboard's Go instead, for WebKit, where the engine's
 * see-through frame lies over the button for the finger's tap: tryFirst.spec.ts); the card is there when this returns.
 */
async function makeTrack(page: Page, lang: 'en' | 'ar', enter = false) {
  const box = page.locator('[data-try]');
  await box.locator('textarea').fill(REQUEST[lang]);
  if (enter) await box.locator('textarea').press('Enter');
  else await box.locator('.ld-make').click();
  await expect(page.locator('[data-try-song]')).toBeVisible({ timeout: 30_000 });
}

/** Waits until the page has stopped scrolling (a smooth scroll moves it for a while). */
async function settled(page: Page) {
  let last = -1;
  for (let i = 0; i < 40; i++) {
    const y = await page.evaluate(() => Math.round(scrollY));
    if (y === last) return;
    last = y;
    await page.waitForTimeout(150);
  }
}

/** The player's box, or null while it is not shown. */
const miniBox = (page: Page) => page.evaluate(() => {
  const el = document.querySelector<HTMLElement>('[data-mini]')!;
  if (el.hidden) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom } : null;
});
/** How many of the elements the player covers now (any part of them). */
const covered = (page: Page, selector: string) => page.evaluate((sel) => {
  const el = document.querySelector<HTMLElement>('[data-mini]')!;
  if (el.hidden) return [];
  const m = el.getBoundingClientRect();
  return Array.from(document.querySelectorAll<HTMLElement>(sel)).filter((e) => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && !(r.right <= m.left || r.left >= m.right || r.bottom <= m.top || r.top >= m.bottom);
  }).map((e) => (e.textContent ?? '').trim().slice(0, 40));
}, selector);
const scrollTo = async (page: Page, top: number) => {
  await page.evaluate((y) => window.scrollTo({ top: y, behavior: 'instant' }), top);
  await page.waitForTimeout(120);
};
const pageEnd = (page: Page) => page.evaluate(() => document.documentElement.scrollHeight - innerHeight);

// ---------- 1. the player ----------
for (const [lang, url] of LANGS) {
  for (const [size, opts] of [['phone', phone(390, 844)], ['laptop', LAPTOP]] as const) {
    test(`1. ${size} ${lang}: no player before anything is played, from the top of the page to the bottom`, async ({ browser }) => {
      const ctx = await browser.newContext(opts);
      await stubTry(ctx);
      const page = await ctx.newPage();
      await open(page, url);
      const end = await pageEnd(page);
      const step = Math.round(opts.viewport.height / 2);
      for (let y = 0; y <= end + step; y += step) {
        await scrollTo(page, Math.min(y, end));
        expect(await miniBox(page), `scrolled ${Math.min(y, end)} of ${end}`).toBeNull();
      }
      await ctx.close();
    });
  }

  test(`1. phone ${lang}: after a play, the player never covers the last Make my track as it scrolls past`, async ({ browser }) => {
    const ctx = await browser.newContext(phone(390, 844));
    await stubTry(ctx);
    const page = await ctx.newPage();
    await open(page, url);
    const play = page.locator('[data-orb-go]');
    await play.click();
    await expect(play).toHaveAttribute('data-playing', 'true');
    // past the first screen the player is there, with what plays
    await scrollTo(page, await page.evaluate(() => document.querySelector('.ld-hero')!.getBoundingClientRect().bottom + scrollY));
    await expect(page.locator('[data-mini]')).toBeVisible();
    await expect(page.locator('[data-mini]')).toHaveAttribute('data-on', 'true');
    // the last button passes the bottom of the screen, 16 px at a time
    const top = await page.evaluate(() => document.querySelector('.hm-price-make')!.getBoundingClientRect().top + scrollY);
    for (let lift = -40; lift <= 260; lift += 16) {
      await scrollTo(page, Math.min(top - 844 + lift, await pageEnd(page)));
      expect(await covered(page, '.hm-price-make'), `the button's top ${lift} px above the bottom of the screen`).toEqual([]);
    }
    // and at the end of the page the player is back, under the footer's last line
    await scrollTo(page, await pageEnd(page));
    await expect(page.locator('[data-mini]')).toBeVisible();
    expect(await covered(page, '.ld-foot a, .ld-foot p')).toEqual([]);
    await ctx.close();
  });

  test(`1. laptop ${lang}: after a play the pill comes with the end of the first view, and at the page's end covers none of the footer`, async ({ browser }) => {
    const ctx = await browser.newContext(LAPTOP);
    await stubTry(ctx);
    const page = await ctx.newPage();
    await open(page, url);
    const play = page.locator('[data-orb-go]');
    await play.click();
    await expect(play).toHaveAttribute('data-playing', 'true');
    expect(await miniBox(page)).toBeNull();
    await scrollTo(page, await pageEnd(page));
    await expect(page.locator('[data-mini]')).toBeVisible();
    expect(await covered(page, '.ld-foot a, .ld-foot p, .ld-foot h2, .ld-foot h3, .ld-foot button')).toEqual([]);
    await shoot(page, `1-laptop-${lang}-footer-after-play`);
    await ctx.close();
  });
}

// What could print over the card now is the ideas, the "free" line, and the orb with its levels.
for (const [lang, url] of LANGS) {
  test(`2. laptop ${lang}: nothing of the first view prints over the card of the track, while it is made or after`, async ({ browser }) => {
    const ctx = await browser.newContext(LAPTOP);
    await stubTry(ctx, 1500);
    const page = await ctx.newPage();
    await open(page, url);
    /** What of the first view overlaps the card in the box's place (shown parts only). */
    const over = () => page.evaluate(() => {
      const shown = (e: Element | null): DOMRect | null => {
        if (!e) return null;
        const s = getComputedStyle(e);
        const r = e.getBoundingClientRect();
        return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0 ? r : null;
      };
      const card = shown(document.querySelector('[data-try-slot] .ld-prompt:not(form)'));
      if (!card) return ['no card'];
      return ['[data-style]', '[data-try-note]', '.hm-orb', '.hm-deck', '.hm-lede'].filter((sel) => Array.from(document.querySelectorAll(sel)).some((el) => {
        const r = shown(el);
        return r && Math.min(r.right, card.right) - Math.max(r.left, card.left) > 0 && Math.min(r.bottom, card.bottom) - Math.max(r.top, card.top) > 0;
      }));
    });
    const box = page.locator('[data-try]');
    await box.locator('textarea').fill(REQUEST[lang]);
    await box.locator('.ld-make').click();
    await expect(page.locator('[data-try-making]')).toBeVisible();
    expect(await over(), 'while the track is made').toEqual([]);
    await shoot(page, `2-laptop-${lang}-making`);
    await expect(page.locator('[data-try-song]')).toBeVisible({ timeout: 30_000 });
    expect(await over(), 'with the track made').toEqual([]);
    await shoot(page, `2-laptop-${lang}-card`);
    await ctx.close();
  });
}

// ---------- 3. the phone card ----------
for (const [lang, url] of LANGS) {
  for (const [width, height] of [[390, 844], [390, 664]] as const) {
    test(`3. phone ${width}x${height} ${lang}: the whole card of the track is on the screen, its buttons too`, async ({ browser }) => {
      const ctx = await browser.newContext(phone(width, height));
      await stubTry(ctx);
      const page = await ctx.newPage();
      await open(page, url);
      await makeTrack(page, lang);
      await settled(page);
      const card = page.locator('[data-try-song]');
      // (polled for a moment: the page scrolls the card into place after it is drawn; one read right behind the
      // scroll was 14 px short once in a full run)
      const fits = async (what: string) => {
        await expect.poll(() => card.evaluate((el) => { const b = el.getBoundingClientRect(); return Math.round(b.bottom) <= innerHeight && Math.round(b.top) >= 0 ? 'on screen' : `${Math.round(b.top)}..${Math.round(b.bottom)} of ${innerHeight}`; }),
          { message: `${what}: the whole card is on the screen`, timeout: 3000 }).toBe('on screen');
      };
      await fits('just made');
      await expect(card.locator('[data-laptop-open]')).toBeInViewport({ ratio: 1 });
      await expect(card.locator('[data-try-keep]')).toBeInViewport({ ratio: 1 });
      await shoot(page, `3-phone-${width}x${height}-${lang}-card`);
      // Send to my laptop opens the address field in the card: still all on the screen
      await card.locator('[data-laptop-open]').click();
      await settled(page);
      await fits('the address field open');
      await expect(card.locator('[data-laptop-send]')).toBeInViewport({ ratio: 1 });
      await ctx.close();
    });
  }
}

// ---------- 4. /open?try=<id>, signed out ----------
test.describe('4. /open?try=<id>, signed out', () => {
  test.beforeEach(async () => {
    await prodSql(`delete from rate_limits where key like 'tryIp:%'`);
    await prodSql(`update daily_budgets set daily_usd = 20 where pool in ('visitor', 'global')`);
  });
  // the code this asks for must not count against the specs after it (10 codes an hour per address: every phone here is 127.0.0.1)
  test.afterAll(async () => { await prodSql(`delete from rate_limits where key like 'emailCode%'`); });

  /** A real track, made on another device (its own context); returns its id. */
  async function realTrack(browser: import('@playwright/test').Browser, request: string) {
    const ctx = await browser.newContext(LAPTOP);
    const page = await ctx.newPage();
    await open(page, '/');
    await page.locator('[data-try] textarea').fill(request);
    await page.locator('[data-try] .ld-make').click();
    const card = page.locator('[data-try-song]');
    await expect(card).toBeVisible({ timeout: 30_000 });
    const id = (await card.getAttribute('data-try-song'))!;
    await ctx.close();
    return id;
  }

  test('a laptop: a Shawarma page with the track, not Google; Keep this track signs in and the track is in the account', async ({ browser }) => {
    const id = await realTrack(browser, 'Boss fight game music');
    const ctx = await browser.newContext(LAPTOP);
    const page = await ctx.newPage();
    const left: string[] = [];
    page.on('framenavigated', (f) => { if (f === page.mainFrame() && !f.url().startsWith(prodUrl)) left.push(f.url()); });
    await page.goto(`/open?try=${id}`);
    const card = page.locator(`[data-try-song="${id}"]`);
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect(card).toContainText('Boss fight game music');
    await expect(card.getByRole('button', { name: 'Play your track' })).toBeVisible();
    // never left for the sign-in provider (the e2e's stand-in for Google)
    expect(left, 'pages outside Shawarma').toEqual([]);
    expect(page.url()).not.toContain(`:${oidcPort}`);
    expect(new URL(page.url()).pathname).toBe('/open');
    // Google is one tap away for who wants it, and comes back to this track
    await expect(page.locator('.hm-price').getByRole('link', { name: 'Continue with Google' })).toHaveAttribute('href', `/auth/google?return=${encodeURIComponent(`/open?try=${id}`)}`);
    await shoot(page, '4-laptop-open-try-signed-out');
    // Keep this track: the email code, then the editor with the track as the account's project
    await card.getByRole('button', { name: 'Keep this track' }).click();
    const sheet = page.getByRole('dialog', { name: 'Keep your track' });
    const email = `firstrun-open-${Date.now()}@example.com`;
    await sheet.getByRole('textbox', { name: 'Email' }).fill(email);
    const since = new Date();
    await sheet.getByRole('button', { name: 'Send code' }).click();
    await sheet.getByRole('textbox', { name: '6-digit code' }).fill(await signInCode(email, since));
    await expect(page.locator('.app')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Boss fight game music').first()).toBeVisible({ timeout: 30_000 });
    await ctx.close();
  });

  for (const [lang, prefix] of [['en', ''], ['ar', '/ar']] as const) {
    test(`a phone's own browser ${lang}: the track with Keep this track as the main button, all on the screen`, async ({ browser }) => {
      const id = await realTrack(browser, 'Calm piano for studying');
      const ctx = await browser.newContext(phone(390, 844));
      const page = await ctx.newPage();
      await page.goto(`${prefix}/open?try=${id}`);
      const card = page.locator(`[data-try-song="${id}"]`);
      await expect(card).toBeVisible({ timeout: 30_000 });
      await expect(card).toContainText('Calm piano for studying');
      expect(new URL(page.url()).pathname).toBe(`${prefix}/open`);
      // the person came for this track: keeping it is the one button (no Send to my laptop here)
      await expect(card.locator('[data-try-keep]')).toBeInViewport({ ratio: 1 });
      await expect(card.locator('[data-laptop-open]')).toHaveCount(0);
      await expect(card.locator('[data-try-keep]')).toHaveAttribute('data-return', `${prefix}/open?try=${id}`);
      await settled(page);
      await expect(card).toBeInViewport({ ratio: 1 });
      await shoot(page, `4-phone-${lang}-open-try-signed-out`);
      await ctx.close();
    });
  }

  test('a track that is gone: the home page with its box, still no jump to Google', async ({ browser }) => {
    const ctx = await browser.newContext(LAPTOP);
    await stubTry(ctx);
    const page = await ctx.newPage();
    await page.goto('/open?try=nosuchtrack0');
    await expect(page.locator('[data-try]')).toHaveAttribute('data-try-ready', '');
    await expect(page.locator('[data-try-song]')).toHaveCount(0);
    expect(new URL(page.url()).origin).toBe(new URL(prodUrl).origin);
    await ctx.close();
  });
});

// ---------- 5. the "free, no sign-up" line ----------
for (const [lang, url] of LANGS) {
  for (const [width, height] of PHONES) {
    test(`5. phone ${width}x${height} ${lang}: the "free, no sign-up" line is whole on the first screen`, async ({ browser }) => {
      const ctx = await browser.newContext(phone(width, height));
      await stubTry(ctx);
      const page = await ctx.newPage();
      await open(page, url);
      const note = page.locator('[data-try-note]');
      await expect(note).not.toBeEmpty();
      const r = await note.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const b = range.getBoundingClientRect();
        return { top: Math.round(b.top), bottom: Math.round(b.bottom), screen: innerHeight };
      });
      expect(r.bottom, 'the line ends on the screen').toBeLessThanOrEqual(r.screen);
      expect(r.top).toBeGreaterThan(0);
      // and nothing above it went missing: the ideas, the box and its button are whole too
      for (const chip of await page.locator('[data-try] .hm-ideas [data-style]').all()) await expect(chip).toBeInViewport({ ratio: 1 });
      await expect(page.locator('[data-try] textarea')).toBeInViewport({ ratio: 1 });
      await expect(page.locator('[data-try] .ld-make')).toBeInViewport({ ratio: 1 });
      await expect(page.locator('h1').first()).toBeInViewport({ ratio: 1 });
      await shoot(page, `5-phone-${width}x${height}-${lang}-first-screen`);
      await ctx.close();
    });
  }
}

// ---------- 3 and 5 again in WebKit ----------
test('3 and 5. iPhone Safari (WebKit), Arabic and English: the "free" line on the first screen, then the whole card of the track', async () => {
  const wk = await launch(webkit, { headless: true, args: [] });
  try {
    for (const [lang, url] of LANGS) {
      for (const [width, height] of PHONES) {
        const ctx = await wk.newContext(phone(width, height));
        await silenceContext(ctx);
        await stubTry(ctx);
        const page = await ctx.newPage();
        await open(page, url);
        const note = await page.locator('[data-try-note]').evaluate((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return { bottom: Math.round(range.getBoundingClientRect().bottom), screen: innerHeight };
        });
        expect(note.bottom, `${lang} ${width}x${height}: the "free" line ends on the screen`).toBeLessThanOrEqual(note.screen);
        await makeTrack(page, lang, true);
        await settled(page);
        const card = await page.locator('[data-try-song]').evaluate((el) => { const b = el.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), screen: innerHeight }; });
        expect(card.bottom, `${lang} ${width}x${height}: the card's bottom`).toBeLessThanOrEqual(card.screen);
        expect(card.top, `${lang} ${width}x${height}: the card's top`).toBeGreaterThanOrEqual(0);
        await shoot(page, `3-webkit-${width}x${height}-${lang}-card`);
        await ctx.close();
      }
    }
  } finally { await wk.close(); }
});
