// A song before signing up, on a phone from TikTok (landing/tryBox.ts, server demo/tryRoutes.ts), against the
// production build: the box, the song made by the (fake) AI and played by the real engine, "Keep this song"
// through the email sign-in into the editor with the song as the first project. And the graceful side: with the
// visitors' budget spent the same box leads to the sign-up, with no limit message anywhere.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { webkit } from '@playwright/test';
import { expect, test, type Page } from './fixtures';
import { assertSilent, silenceContext } from '../e2e/silence';
import { databaseUrl, prodDbName, prodUrl } from './env';
import { signInCode } from './mail';
import { launch } from '../e2e/browsers';

const TIKTOK_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_36.5.0 BytedanceWebview/d8a21c6';
const TIKTOK_ANDROID = 'Mozilla/5.0 (Linux; Android 14; SM-A156M Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/129.0.6668.100 Mobile Safari/537.36 trill_370104 BytedanceWebview/d8a21c6';
const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: TIKTOK_IPHONE };
type PgClient = { connect(): Promise<void>; query(sql: string, values?: unknown[]): Promise<{ rows: any[] }>; end(): Promise<void> };
const pg = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../server/package.json'))('pg') as {
  Client: new (o: { connectionString: string }) => PgClient;
};
async function prodSql(text: string, values: unknown[] = []) {
  const c = new pg.Client({ connectionString: databaseUrl.replace(/\/[^/]+$/, `/${prodDbName}`) });
  await c.connect();
  try { return (await c.query(text, values)).rows; } finally { await c.end(); }
}
const SHOTS = process.env.SHOTS_DIR;
async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

/** The element's box once it has stayed put for 300 ms (a smooth scroll moves it for a while). */
async function settledBox(page: Page, el: ReturnType<Page['locator']>) {
  let last = '';
  for (let i = 0; i < 40; i++) {
    const box = (await el.boundingBox())!;
    const now = JSON.stringify(box);
    if (now === last) return box;
    last = now;
    await page.waitForTimeout(300);
  }
  return (await el.boundingBox())!;
}

// a few songs per address a day (TRY_PER_IP): every phone here is 127.0.0.1, and the specs before this one made songs
test.beforeEach(async () => { await prodSql(`delete from rate_limits where key like 'tryIp:%'`); });

/** What every visit sends by itself or once (tryBox.ts countSeen, countPerson): hearNow.spec.ts checks those. */
const COUNTS = ['seen', 'person', 'box-view', 'first-sound'];

test('from TikTok: type a request, hear your song, keep it: signed in with the song in the editor', async ({ browser }) => {
  // room for the songs the earlier specs in the run made, so this box still offers one
  await prodSql(`update daily_budgets set daily_usd = 20 where pool in ('visitor', 'global')`);
  const ctx = await browser.newContext({ ...phone, baseURL: prodUrl });
  // Umami's window.umami, recording the tap counts (Umami itself is off in the e2e)
  await ctx.addInitScript(() => {
    // a person's browser: vitals.js marks a webdriver as automated, and an automated page counts no steps
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
    const w = window as unknown as { umami: unknown; __sent: string[] };
    w.__sent = [];
    w.umami = { track: (event: string) => { w.__sent.push(event); }, identify: () => {} };
  });
  const page = await ctx.newPage();
  await page.goto('/go/tiktok');
  const box = page.locator('[data-try]');
  await expect(box.getByRole('textbox', { name: 'What do you want to hear?' })).toBeVisible();
  await expect(page.locator('[data-try-note]')).toHaveText('Free. No sign-up for your first track.');
  await shoot(page, 'try-1-box');
  // counted as seen once the screen has been up for a second
  await expect.poll(async () => (await prodSql(`select count(*)::int as n from source_visits where source = 'try-seen'`))[0].n, { timeout: 5000 }).toBeGreaterThan(0);
  await box.getByRole('textbox', { name: 'What do you want to hear?' }).fill('Calm piano for studying');
  await box.getByRole('button', { name: 'Make my track' }).click();
  const song = page.locator('[data-try-song]');
  await expect(song.getByText('Your track', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(song).toContainText('Calm piano for studying');
  // an iPhone whose engine had no tap of its own yet asks for one (the next test); then the real engine plays it
  // (the iPhone path: the server's pre-flight check first)
  await expect(song.getByText('Tap to hear your track')).toBeVisible({ timeout: 30_000 });
  // the page smooth-scrolls the new song into view: tap where the button is once it has stopped moving
  const b = await settledBox(page, song.getByRole('button', { name: 'Play your track' }));
  // what is under the tap, just before it: failed twice in the full hosted run only, never alone
  const under = await page.evaluate(([x, y]) => {
    const el = document.elementFromPoint(x, y);
    const play = document.querySelector<HTMLElement>('[data-try-song] [data-try-play], [data-try-song] button');
    return { at: el ? `${el.tagName.toLowerCase()}.${el.className}` : null, play: play ? { ...play.dataset } : null };
  }, [b.x + b.width / 2, b.y + b.height / 2]);
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await expect(song.getByRole('button', { name: 'Stop your track' }), `under the tap: ${JSON.stringify(under)}; status after: ${await song.locator('[data-try-status]').innerText().catch(() => '?')}`)
    .toBeVisible({ timeout: 30_000 });
  // counted: made, then played (hear-own: whether visitors hear the song made for them)
  expect((await page.evaluate(() => (window as unknown as { __sent: string[] }).__sent)).filter((e) => !COUNTS.includes(e))).toEqual(['make-song', 'song-made', 'hear-own']);
  await shoot(page, 'try-2-song');
  // the visitor's cost is in the visitors' budget, and the steps are counted
  const rows = await prodSql(`select count(*)::int as n from usage_events where audience = 'visitor' and user_id is null`);
  expect(rows[0].n).toBeGreaterThan(0);

  // a reload gets the same song back, with no box
  await page.reload();
  await expect(page.locator('[data-try-song]')).toContainText('Calm piano for studying');
  await expect(page.locator('[data-try]')).toHaveCount(0);

  // on a phone Keep my track is the main button (Send to my laptop is a small link: phoneLaptop.spec.ts): the email
  // sign-in, then the editor with the song
  await expect(page.locator('[data-try-song]').getByRole('button', { name: 'Send to my laptop' })).toBeVisible();
  await page.locator('[data-try-song]').getByRole('button', { name: 'Keep my track' }).click();
  const sheet = page.getByRole('dialog', { name: 'Keep your track' });
  const email = `try-${Date.now()}@example.com`;
  await sheet.getByRole('textbox', { name: 'Email' }).fill(email);
  const since = new Date();
  await sheet.getByRole('button', { name: 'Send code' }).click();
  await sheet.getByRole('textbox', { name: '6-digit code' }).fill(await signInCode(email, since));
  await expect(page.getByText('Saved. Now ask for a change')).toBeVisible({ timeout: 30_000 });
  // the song is the new account's project, named after the request. An iPhone's sound is locked again after the sign-in,
  // so it waits for a tap on Play: the pill says so, with no grey layer
  await expect(page.locator('.composer .play-bar-text strong')).toHaveText('Calm piano for studying');
  await expect(page.locator('.composer').getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await expect(page.locator('.unlock-note')).toBeHidden();
  await shoot(page, 'try-3-editor');
  // and it can be shared at once, with no nickname first: its own page, to post or send, through the phone's share sheet
  await page.evaluate(() => {
    (window as unknown as { __shared: string[] }).__shared = [];
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (d: { url: string }) => { (window as unknown as { __shared: string[] }).__shared.push(d.url); } });
  });
  await page.getByRole('button', { name: 'Share it' }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __shared: string[] }).__shared)).toEqual([expect.stringMatching(/\/s\/[a-z0-9]+$/)]);
  await expect(page.getByRole('dialog', { name: /^Share / })).toHaveCount(0);
  await shoot(page, 'try-5-share');
  const kept = await prodSql(`select kept_by is not null as kept from visitor_songs order by created_at desc limit 1`);
  expect(kept[0].kept).toBe(true);
  const steps = await prodSql(`select source from source_visits where source like 'try-%' order by source`);
  expect(steps.map((r) => r.source)).toEqual(expect.arrayContaining(['try-box', 'try-keep', 'try-made', 'try-seen']));
  await ctx.close();
});

test('a track made, then Sign in from the header: the empty account opens with it; a second account gets no copy', async ({ browser }) => {
  await prodSql(`update daily_budgets set daily_usd = 20 where pool in ('visitor', 'global')`);
  const ctx = await browser.newContext({ ...phone, baseURL: prodUrl });
  const page = await ctx.newPage();
  await page.goto('/go/tiktok');
  const box = page.locator('[data-try]');
  await box.getByRole('textbox', { name: 'What do you want to hear?' }).fill('Sunset oud for my reel');
  await box.getByRole('button', { name: 'Make my track' }).click();
  await expect(page.locator('[data-try-song]').getByText('Your track', { exact: true })).toBeVisible({ timeout: 30_000 });

  const signInAs = async (email: string) => {
    await page.goto('/');
    await page.locator('.ld-nav').getByRole('link', { name: 'Sign in' }).click();
    const sheet = page.getByRole('dialog', { name: 'Sign in with your email' });
    await sheet.getByRole('textbox', { name: 'Email' }).fill(email);
    const since = new Date();
    await sheet.getByRole('button', { name: 'Send code' }).click();
    await sheet.getByRole('textbox', { name: '6-digit code' }).fill(await signInCode(email, since));
  };
  const first = `header-${Date.now()}@example.com`;
  await signInAs(first);
  await expect(page.locator('.composer .play-bar-text strong')).toHaveText('Sunset oud for my reel', { timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'What do you want to hear?', level: 1 })).toHaveCount(0);
  const owner = async (email: string) => (await prodSql(
    `select count(p.*)::int as projects from users u left join projects p on p.owner_id = u.id and p.trashed_at is null where u.email = $1`, [email]))[0].projects;
  expect(await owner(first)).toBe(1);
  await expect.poll(async () => (await prodSql(`select kept_by is not null as kept from visitor_songs where request = 'Sunset oud for my reel'`))[0].kept).toBe(true);

  // the same phone signs out; another empty account on it starts from the chooser, with no second copy of the track
  const phoneCookie = (await ctx.cookies()).filter((c) => c.name === 'sh_visitor');
  await ctx.clearCookies();
  await ctx.addCookies(phoneCookie);
  const second = `header2-${Date.now()}@example.com`;
  await signInAs(second);
  await expect(page.getByRole('heading', { name: 'What do you want to hear?', level: 1 })).toBeVisible({ timeout: 30_000 });
  expect(await owner(second)).toBe(0);
  await ctx.close();
});

test('on an iPhone, the song made plays by itself after a tap in the box, else one tap on the song plays it', async () => {
  await prodSql(`update daily_budgets set daily_usd = 20 where pool in ('visitor', 'global')`);
  const wk = await launch(webkit, { headless: true, args: [] });
  try {
    for (const typed of [true, false]) {
      const ctx = await wk.newContext({ ...phone, baseURL: prodUrl });
      await silenceContext(ctx);
      await ctx.addInitScript(() => {
        const w = window as unknown as { umami: unknown; __sent: [string, unknown][] };
        w.__sent = [];
        w.umami = { track: (event: string, data: unknown) => { w.__sent.push([event, data]); }, identify: () => {} };
      });
      const page = await ctx.newPage();
      await page.goto('/go/tiktok');
      const box = page.locator('[data-try]');
      await expect(box).toHaveAttribute('data-try-ready', '');
      const song = page.locator('[data-try-song]');
      if (typed) {
        // typing loads the engine; on an iPhone it lies over Make my song, so that tap counts for its sound
        await box.getByRole('textbox', { name: 'What do you want to hear?' }).tap();
        await box.getByRole('textbox', { name: 'What do you want to hear?' }).fill('Calm piano for studying');
        await expect(page.locator('.runtime-frame.prime')).toHaveCount(1, { timeout: 30_000 });
        // the visitor's finger on the button: the engine's see-through frame over it takes the tap
        const b = (await box.getByRole('button', { name: 'Make my track' }).boundingBox())!;
        await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
        await expect(song.getByRole('button', { name: 'Stop your track' })).toBeVisible({ timeout: 30_000 });
        await expect(song.getByText('Playing', { exact: true })).toBeVisible();
        expect(await page.evaluate(() => (window as unknown as { __sent: [string, unknown][] }).__sent.find(([e]) => e === 'hear-own'))).toEqual(['hear-own', { how: 'auto' }]);
      } else {
        // Make my song at once, the engine not there yet: the song asks for one tap, and that tap plays it
        await box.getByRole('button', { name: 'Make my track' }).tap();
        await expect(song.getByText('Tap to hear your track')).toBeVisible({ timeout: 30_000 });
        await expect(page.locator('.unlock-note')).toBeHidden();
        await shoot(page, 'try-6-tap-to-hear');
        await expect(page.locator('.runtime-frame.prime')).toHaveCount(1, { timeout: 30_000 });
        const b = (await song.getByRole('button', { name: 'Play your track' }).boundingBox())!;
        await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
        await expect(song.getByRole('button', { name: 'Stop your track' })).toBeVisible({ timeout: 30_000 });
        await expect(page.locator('.unlock-note')).toBeHidden();
        expect(await page.evaluate(() => (window as unknown as { __sent: [string, unknown][] }).__sent.find(([e]) => e === 'hear-own'))).toEqual(['hear-own', { how: 'tap' }]);
      }
      await assertSilent(page);
      await ctx.close();
    }
  } finally { await wk.close(); }
});

test('on an Android phone, the song made plays by itself', async ({ browser }) => {
  await prodSql(`update daily_budgets set daily_usd = 20 where pool in ('visitor', 'global')`);
  const ctx = await browser.newContext({ ...phone, userAgent: TIKTOK_ANDROID, baseURL: prodUrl });
  await ctx.addInitScript(() => {
    const w = window as unknown as { umami: unknown; __sent: [string, unknown][] };
    w.__sent = [];
    w.umami = { track: (event: string, data: unknown) => { w.__sent.push([event, data]); }, identify: () => {} };
  });
  const page = await ctx.newPage();
  await page.goto('/go/tiktok');
  const box = page.locator('[data-try]');
  await expect(box).toHaveAttribute('data-try-ready', '');
  // Make my song at once, with the example words: the engine loads while the song is made
  await box.getByRole('button', { name: 'Make my track' }).tap();
  const song = page.locator('[data-try-song]');
  await expect(song.getByRole('button', { name: 'Stop your track' })).toBeVisible({ timeout: 30_000 });
  await expect(song.getByText('Playing', { exact: true })).toBeVisible();
  await expect(page.locator('.unlock-note')).toBeHidden();
  await shoot(page, 'try-7-plays-by-itself');
  const sent = (await page.evaluate(() => (window as unknown as { __sent: [string, unknown][] }).__sent)).filter(([e]) => !COUNTS.includes(e));
  expect(sent.map(([e]) => e)).toEqual(['make-song', 'song-made', 'hear-own']);
  expect(sent[2][1]).toEqual({ how: 'auto' });
  // a tap stops it
  await song.getByRole('button', { name: 'Stop your track' }).tap();
  await expect(song.getByRole('button', { name: 'Play your track' })).toBeVisible();
  await ctx.close();
});

test('with the visitors\' budget spent: the box leads to the sign-up, and no limit message anywhere', async ({ browser }) => {
  await prodSql(`update daily_budgets set daily_usd = 0 where pool = 'visitor'`);
  try {
    const ctx = await browser.newContext({ ...phone, baseURL: prodUrl });
    const page = await ctx.newPage();
    await page.goto('/go/tiktok');
    const box = page.locator('[data-try]');
    // the note drops "no sign-up" once the page knows there is no budget
    await expect(page.locator('[data-try-note]')).toHaveText('Free to start. No card.');
    await expect(page.locator('.hm-rows [data-song-tile="house"]')).toBeAttached();
    await box.getByRole('textbox', { name: 'What do you want to hear?' }).fill('a happy song');
    await box.getByRole('button', { name: 'Make my track' }).click();
    await expect(page.getByRole('dialog', { name: 'Sign in with your email' })).toBeVisible();
    await expect(page.getByText(/limit|budget|used up/i)).toHaveCount(0);
    await shoot(page, 'try-4-no-budget');
    await ctx.close();
  } finally {
    await prodSql(`update daily_budgets set daily_usd = 20 where pool = 'visitor'`);
  }
});

test('a song request that fails in the browser falls back to the sign-up and tells our error log why', async ({ browser }) => {
  await prodSql(`update daily_budgets set daily_usd = 1 where pool in ('visitor', 'global')`);
  const ctx = await browser.newContext({ ...phone, baseURL: prodUrl });
  const page = await ctx.newPage();
  // a visitor's song failed 2 s after the tap with nothing in the server's counts, so nothing said why
  await page.route('**/api/try', (route) => (route.request().method() === 'POST'
    ? route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: 'forbidden origin' }) })
    : route.continue()));
  await page.goto('/go/tiktok');
  const box = page.locator('[data-try]');
  await expect(page.locator('[data-try-note]')).toHaveText('Free. No sign-up for your first track.');
  const report = page.waitForRequest((r) => r.url().endsWith('/api/errors') && r.method() === 'POST');
  await box.getByRole('button', { name: 'Make my track' }).click();
  await expect(box.getByRole('button', { name: 'Sign up free' })).toBeVisible();
  const sent = JSON.parse((await report).postData() ?? '{}');
  expect(sent).toMatchObject({ type: 'TrySongError', message: 'The song request failed: status 403: forbidden origin', path: '/' });
  await ctx.close();
});

// an iPhone's request had no answer ("Load failed") as the page reloaded mid-song; the server made the song anyway,
// and the visitor saw the box again and had to type it twice. A lost answer now waits for that song.
test('a song request with no answer still shows the song the server made', async ({ browser }) => {
  await prodSql(`update daily_budgets set daily_usd = 20 where pool in ('visitor', 'global')`);
  const ctx = await browser.newContext({ ...phone, baseURL: prodUrl });
  const page = await ctx.newPage();
  // the server gets the request and makes the song; the page never gets the answer
  await page.route('**/api/try', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    await route.fetch();
    await route.abort('failed');
  });
  await page.goto('/go/tiktok');
  const box = page.locator('[data-try]');
  await expect(page.locator('[data-try-note]')).toHaveText('Free. No sign-up for your first track.');
  await box.getByRole('textbox', { name: 'What do you want to hear?' }).fill('Rainy jazz with no answer');
  await box.getByRole('button', { name: 'Make my track' }).click();
  const song = page.locator('[data-try-song]');
  await expect(song.getByText('Your track', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(song).toContainText('Rainy jazz with no answer');
  await expect(page.getByRole('button', { name: 'Sign up free' })).toHaveCount(0);
  await ctx.close();
});

test('a page that reloads while the song is made shows the song when it is ready', async ({ browser }) => {
  await prodSql(`update daily_budgets set daily_usd = 20 where pool in ('visitor', 'global')`);
  const ctx = await browser.newContext({ ...phone, baseURL: prodUrl });
  const page = await ctx.newPage();
  let made: Promise<unknown> | null = null;
  let reloaded = false;
  let gets = 0;
  await page.route('**/api/try', async (route) => {
    if (route.request().method() === 'POST') { made = route.fetch(); return; }   // no answer: the page reloads first
    // the first look after the reload: the song is not made yet
    if (reloaded && gets++ === 0) return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ available: true }) });
    return route.continue();
  });
  await page.goto('/go/tiktok');
  const box = page.locator('[data-try]');
  await expect(page.locator('[data-try-note]')).toHaveText('Free. No sign-up for your first track.');
  await box.getByRole('textbox', { name: 'What do you want to hear?' }).fill('Desert drums after a reload');
  await box.getByRole('button', { name: 'Make my track' }).click();
  await expect(page.getByText('Making your track')).toBeVisible();
  await expect.poll(() => made !== null).toBe(true);
  await made;
  reloaded = true;
  await page.reload();
  await expect(page.getByText('Making your track')).toBeVisible();
  await expect(page.locator('[data-try-making]')).toContainText('Desert drums after a reload');
  const song = page.locator('[data-try-song]');
  await expect(song.getByText('Your track', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(song).toContainText('Desert drums after a reload');
  expect(gets).toBeGreaterThan(1);
  await ctx.close();
});
