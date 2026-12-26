// The home page's first view: the box is on the first
// screen at every size, with three ideas in one row that PREVIEW (a tap plays 5 seconds and writes a full request to
// edit; a second tap, or the button, makes the track) and the others behind "More". The orb: homeOrb.spec.ts.
// Against the production build, in English and in Arabic. SHOTS_DIR saves the screens.
import fs from 'node:fs';
import { devices, webkit, type Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { packsPort, prodUrl } from './env';
import { assertSilent, silenceContext } from '../e2e/silence';
import { launch } from '../e2e/browsers';

const SHOTS = process.env.SHOTS_DIR;
async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

const TIKTOK_ANDROID = 'Mozilla/5.0 (Linux; Android 14; SM-A156M Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/129.0.6668.100 Mobile Safari/537.36 trill_370104 BytedanceWebview/d8a21c6';
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, baseURL: prodUrl };

const WORDS = {
  '/': { hint: 'Type the music you want', chips: ['Boss fight', 'Tavern', 'Lofi'], more: 'More', rest: ['Maqsum', 'House'], surprise: 'Surprise me', make: 'Make my track', promise: /about 10\sseconds/ },
  '/ar': { hint: 'اكتب وش تبغى تسمع', chips: ['مقسوم', 'الوحش الأخير', 'لوفاي'], more: 'أكثر', rest: ['قهوة الحارة', 'هاوس'], surprise: 'فاجئني', make: 'سوّ لحني', promise: /10\sثواني/ },
} as const;
/** The box with the ideas behind "More" open. */
async function openMore(page: Page) {
  await page.locator('[data-ideas-more] > summary').click();
  await expect(page.locator('[data-ideas-more]')).toHaveAttribute('open', '');
}

// The first view at the sizes people have: the box, its one row of ideas and its button are on the first screen
// everywhere, and nothing is wider than the screen.
const SIZES = [[320, 568], [375, 553], [390, 664], [390, 844], [744, 1133], [820, 1180], [844, 390], [1024, 768], [1280, 800], [1440, 900], [2560, 1440]] as const;
for (const path of ['/', '/ar'] as const) {
  test(`${path}: the first view at every size: the promise, an empty box with three ideas in one row, the button, the orb`, async ({ browser }) => {
    const w = WORDS[path];
    for (const [width, height] of SIZES) {
      const at = `${path} ${width}x${height}`;
      const ctx = await browser.newContext({ viewport: { width, height }, baseURL: prodUrl, reducedMotion: 'reduce', ...(width < 900 ? { isMobile: true, hasTouch: true } : {}) });
      // a fresh visitor's GET /api/try holds visitor budget: answered here, so tryFirst still finds some
      await ctx.route((u) => u.pathname === '/api/try', (r) => r.fulfill({ json: { available: true } }));
      const page = await ctx.newPage();
      await page.goto(path);
      await page.evaluate(() => document.fonts.ready);
      const hero = page.locator('.ld-hero');
      const box = hero.locator('[data-try]');
      await expect(box).toHaveAttribute('data-try-ready', '');
      await expect(hero.locator('.hm-lede')).toHaveText(w.promise);
      const input = box.locator('textarea');
      await expect(input).toHaveValue('');
      await expect(input).toHaveAttribute('placeholder', w.hint);
      await expect(input, at).toBeInViewport({ ratio: 1 });
      const make = box.getByRole('button', { name: w.make });
      await expect(make, at).toBeInViewport({ ratio: 1 });
      // three ideas and "More": one row, each a finger tall, no word cut
      const ideas = box.locator('.hm-ideas [data-style]');
      await expect(ideas).toHaveText([...w.chips]);
      const more = box.locator('[data-ideas-more] > summary');
      await expect(more).toHaveText(w.more);
      const row = await box.locator('.hm-ideas [data-style], [data-ideas-more] > summary').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { top: Math.round(r.top), height: Math.round(r.height), width: Math.round(r.width), left: r.left, right: r.right, cut: e.scrollWidth > e.clientWidth + 1 }; }));
      expect(new Set(row.map((r) => r.top)).size, `${at}: one row`).toBe(1);
      for (const r of row) { expect(r.height, at).toBeGreaterThanOrEqual(44); expect(r.width, at).toBeGreaterThanOrEqual(44); expect(r.cut, at).toBe(false); expect(r.left, at).toBeGreaterThanOrEqual(0); expect(r.right, at).toBeLessThanOrEqual(width); }
      for (const chip of await ideas.all()) {
        await expect(chip, at).toBeInViewport({ ratio: 1 });
        // an idea previews a recording for five seconds; it is never the form's submit
        await expect(chip).toHaveAttribute('type', 'button');
        await expect(chip).toHaveAttribute('data-listen', /^\/learn-audio\/.+\.mp3$/);
        await expect(chip).toHaveAttribute('data-listen-seconds', '5');
      }
      // the orb shows on the first screen, and its Play whole where the screen has the room
      await expect(hero.locator('[data-orb]'), at).toBeInViewport();
      if (height >= 660 || width === 844) await expect(hero.locator('[data-orb-go]'), at).toBeInViewport({ ratio: 1 });
      // nothing plays and no player shows until a tap
      await expect(page.locator('[data-mini]')).toBeHidden();
      await expect(page.locator('[data-playing="true"]')).toHaveCount(0);
      const [h1, nav] = await Promise.all([page.locator('h1').first().boundingBox(), page.locator('.ld-nav').first().boundingBox()]);
      expect(h1!.y, at).toBeGreaterThanOrEqual(nav!.y + nav!.height - 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), at).toBeLessThanOrEqual(width);
      // side by side: the three jobs' last links stand on one line
      if (width >= 960) expect(new Set(await page.locator('.hm-door > a').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().bottom)))).size, at).toBe(1);
      await shoot(page, `home-${width}x${height}${path === '/ar' ? '-ar' : ''}`);
      await ctx.close();
    }
  });

  test(`${path}: "More" opens the other ideas and "Surprise me" under the box, by finger or key; a tap elsewhere and Escape close it`, async ({ browser }) => {
    const { ctx, page, sent } = await visitor(browser, () => ({ fallback: true }));
    await page.goto(path);
    const box = page.locator('.ld-hero [data-try]');
    await expect(box).toHaveAttribute('data-try-ready', '');
    await expect(page.locator('.ld-home[data-live]')).toBeAttached();
    const w = WORDS[path];
    await openMore(page);
    const panel = box.locator('.hm-more-panel');
    await expect(panel.locator('[data-style]')).toHaveText([...w.rest]);
    await expect(panel.locator('[data-try-chip]')).toHaveText([w.surprise]);
    const [p, f] = [(await panel.boundingBox())!, (await box.boundingBox())!];
    expect(p.y).toBeGreaterThanOrEqual(f.y + f.height);
    expect(p.x).toBeGreaterThanOrEqual(0);
    expect(p.x + p.width).toBeLessThanOrEqual(390);
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(box.locator('[data-ideas-more] > summary')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(panel).toBeVisible();
    await page.locator('h1').first().click();
    await expect(panel).toBeHidden();
    expect(await sent('ideas-more')).toHaveLength(2);
    await ctx.close();
  });
}

/** A person's browser with Umami's calls kept, and POST /api/try answered by `answer` (no AI, no budget). */
async function visitor(browser: import('@playwright/test').Browser, answer: (request: string) => object, waitMs = 0) {
  const ctx = await browser.newContext({ ...PHONE, userAgent: TIKTOK_ANDROID });
  const posted: { request: string }[] = [];
  await ctx.route((u) => u.pathname === '/api/try', async (r) => {
    if (r.request().method() !== 'POST') return r.fulfill({ json: { available: true } });
    const body = r.request().postDataJSON() as { request: string };
    posted.push(body);
    if (waitMs) await new Promise((ok) => setTimeout(ok, waitMs));
    return r.fulfill({ json: answer(body.request) });
  });
  await ctx.route(/\/api\/try\/event$/, (route) => route.fulfill({ json: { ok: true } }));
  await ctx.route(/\/api\/try\/[^/]+\/precheck$/, (route) => route.fulfill({ json: { ok: true } }));
  await ctx.addInitScript(() => {
    // a person's browser: vitals.js marks a webdriver as automated
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
    const w = window as unknown as { umami: unknown; __sent: [string, unknown][] };
    w.__sent = [];
    w.umami = { track: (event: string, data: unknown) => { w.__sent.push([event, data]); }, identify: () => {} };
  });
  const page = await ctx.newPage();
  const sent = (...names: string[]) => page.evaluate((n) => (window as unknown as { __sent: [string, unknown][] }).__sent.filter(([e]) => n.includes(e)), names);
  return { ctx, page, posted, sent };
}

const ASK = {
  maqsum: 'Maqsum groove: darbuka and riq under an oud melody, 110 BPM',
  house: 'House groove: a steady kick, a bouncing bass and piano chords, 124 BPM',
  game: 'Boss fight for my game: fast strings, toms and a lead, 160 BPM',
  maqsumAr: 'إيقاع مقسوم، دربوكة ورق تحت نغمة عود، بسرعة 110 BPM',
} as const;

// (before: one tap on a request chip filled the box and made the track)
test('a phone from TikTok: a tap on a style plays 5 seconds and writes its request; nothing is made until Make my track, then that track is', async ({ browser }) => {
  const { ctx, page, posted, sent } = await visitor(browser, (request) => ({ song: { id: 'r2home000001', request, code: 'note("c3 eb3 g3 bb3").s("piano")' } }), 1200);
  const clips: string[] = [];
  page.on('response', (r) => { if (r.url().includes('/learn-audio/')) clips.push(r.url()); });
  await page.goto('/go/tiktok');
  const hero = page.locator('.ld-hero');
  const box = hero.locator('[data-try]');
  await expect(box).toHaveAttribute('data-try-ready', '');
  expect(clips).toEqual([]);   // nothing loads before the tap
  const game = box.locator('[data-style="game"]');
  await expect(game).toHaveAccessibleName('Listen: Boss fight, 5 seconds');
  await game.tap();
  // the preview plays (a real recording) and the full request is in the box, to edit
  await expect(game).toHaveAttribute('data-playing', 'true');
  await expect(game).toHaveAccessibleName('Stop: Boss fight, 5 seconds');
  await expect(box.locator('textarea')).toHaveValue(ASK.game);
  await expect.poll(() => clips.length).toBeGreaterThan(0);
  await shoot(page, 'r5-home-390-style-playing');
  // a chip alone makes nothing: no request to the AI, no wait
  await page.waitForTimeout(1500);
  expect(posted).toEqual([]);
  await expect(hero.locator('[data-try-making]')).toHaveCount(0);
  expect(await sent('style-preview', 'make-song')).toEqual([['style-preview', { style: 'game' }]]);
  // the preview ends by itself after its five seconds
  await expect(game).toHaveAttribute('data-playing', 'false', { timeout: 9000 });
  await expect(box.locator('textarea')).toHaveValue(ASK.game);

  // the second tap, on the button, makes the track from the words in the box
  await box.getByRole('button', { name: 'Make my track' }).tap();
  const making = hero.locator('[data-try-making]');
  await expect(making).toBeVisible();
  await expect(making).toContainText('Making your track');
  await expect(making).toContainText(`“${ASK.game}”`);
  await expect(making).toContainText('About 10 seconds.');
  await shoot(page, 'r2-home-390-making');
  expect(posted).toEqual([{ request: ASK.game }]);
  // then the track card (the state after the first track: homeChange.spec.ts)
  const card = hero.locator('[data-try-song]');
  await expect(card.getByText('Your track', { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(card).toContainText(`“${ASK.game}”`);
  await expect(card.getByRole('button', { name: 'Send to my laptop' })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Keep my track' })).toBeVisible();
  expect(await sent('make-song', 'style-used')).toEqual([['style-used', { style: 'game', edited: 'no' }], ['make-song', { from: 'style' }]]);
  expect((await sent('song-made')).length).toBe(1);
  await ctx.close();
});

test('a style\'s request can be edited before it is made; another chip takes over the sound and the words; a second tap stops and keeps the words', async ({ browser }) => {
  const { ctx, page, posted, sent } = await visitor(browser, () => ({ fallback: true }));
  await page.goto('/');
  const box = page.locator('.ld-hero [data-try]');
  await expect(box).toHaveAttribute('data-try-ready', '');
  const [maqsum, house] = [box.locator('[data-style="maqsum"]'), box.locator('[data-style="house"]')];
  await openMore(page);
  await maqsum.tap();
  await expect(maqsum).toHaveAttribute('data-playing', 'true');
  await expect(box.locator('textarea')).toHaveValue(ASK.maqsum);
  // another chip: one sound at a time, and its words take the box
  await house.tap();
  await expect(house).toHaveAttribute('data-playing', 'true');
  await expect(maqsum).toHaveAttribute('data-playing', 'false');
  await expect(box.locator('[data-playing="true"]')).toHaveCount(1);
  await expect(box.locator('textarea')).toHaveValue(ASK.house);
  // the visitor edits the words; stopping the chip leaves them alone
  await box.locator('textarea').fill(`${ASK.house}, slower`);
  await house.tap();
  await expect(house).toHaveAttribute('data-playing', 'false');
  await expect(box.locator('textarea')).toHaveValue(`${ASK.house}, slower`);
  expect(posted).toEqual([]);
  await box.getByRole('button', { name: 'Make my track' }).tap();
  await expect.poll(() => posted.length).toBe(1);
  expect(posted[0]).toEqual({ request: `${ASK.house}, slower` });
  // counted by the style's id only: never the words
  expect(await sent('style-preview', 'style-used', 'make-song')).toEqual([
    ['style-preview', { style: 'maqsum' }], ['style-preview', { style: 'house' }], ['style-used', { style: 'house', edited: 'yes' }], ['make-song', { from: 'typed' }],
  ]);
  await ctx.close();
});

test('a second tap on the same style chip makes its track (the preview stops); "Surprise me" makes a track with one tap', async ({ browser }) => {
  const { ctx, page, posted, sent } = await visitor(browser, (request) => ({ song: { id: 'r5again00001', request, code: 'note("c3 eb3 g3 bb3").s("piano")' } }), 600);
  await page.goto('/');
  const hero = page.locator('.ld-hero');
  const box = hero.locator('[data-try]');
  await expect(box).toHaveAttribute('data-try-ready', '');
  await openMore(page);
  const house = box.locator('[data-style="house"]');
  await house.tap();
  await expect(house).toHaveAttribute('data-playing', 'true');
  await expect(box.locator('textarea')).toHaveValue(ASK.house);
  expect(posted).toEqual([]);
  // the same chip again, while it plays: the track is made from its words, and the preview stops
  await house.tap();
  await expect.poll(() => posted.length).toBe(1);
  expect(posted[0]).toEqual({ request: ASK.house });
  await expect(hero.locator('[data-try-making]')).toContainText(`“${ASK.house}”`);
  await expect(page.locator('button[data-listen][data-playing="true"]')).toHaveCount(0);
  await expect(hero.locator('[data-try-song]').getByText('Your track', { exact: true })).toBeVisible({ timeout: 15_000 });
  expect(await sent('style-preview', 'style-used', 'make-song')).toEqual([['style-preview', { style: 'house' }], ['style-used', { style: 'house', edited: 'no' }], ['make-song', { from: 'style' }]]);
  await ctx.close();

  // after its 5 seconds a second tap still makes it; "Surprise me" makes one of the three requests at once
  const two = await visitor(browser, () => ({ fallback: true }));
  await two.page.goto('/');
  const box2 = two.page.locator('.ld-hero [data-try]');
  await expect(box2).toHaveAttribute('data-try-ready', '');
  const lofi = box2.locator('[data-style="lofi"]');
  await lofi.tap();
  await expect(lofi).toHaveAttribute('data-playing', 'false', { timeout: 9000 });
  expect(two.posted).toEqual([]);
  await lofi.tap();
  await expect.poll(() => two.posted.length).toBe(1);
  expect(two.posted[0].request).toBe(await box2.locator('textarea').inputValue());
  await two.ctx.close();

  const three = await visitor(browser, () => ({ fallback: true }));
  await three.page.goto('/');
  const box3 = three.page.locator('.ld-hero [data-try]');
  await expect(box3).toHaveAttribute('data-try-ready', '');
  await openMore(three.page);
  await box3.getByRole('button', { name: 'Surprise me' }).tap();
  await expect.poll(() => three.posted.length).toBe(1);
  expect(['Lofi to study', 'Boss fight', 'Khaleeji groove']).toContain(three.posted[0].request);
  expect(await three.sent('make-song')).toEqual([['make-song', { from: 'chip', chip: 'surprise' }]]);
  await three.ctx.close();
});

test('Arabic: the first style is the maqsum; its tap writes the Arabic request, and the button makes it', async ({ browser }) => {
  const { ctx, page, posted, sent } = await visitor(browser, () => ({ fallback: true }));
  await page.goto('/ar');
  const box = page.locator('.ld-hero [data-try]');
  await expect(box).toHaveAttribute('data-try-ready', '');
  await box.locator('[data-style]').first().tap();
  await expect(box.locator('[data-style]').first()).toHaveAttribute('data-playing', 'true');
  await expect(box.locator('textarea')).toHaveValue(ASK.maqsumAr);
  expect(posted).toEqual([]);
  await shoot(page, 'r5-home-390-style-playing-ar');
  await box.locator('.ld-make').tap();
  await expect.poll(() => posted.length).toBe(1);
  expect(posted[0]).toEqual({ request: ASK.maqsumAr });
  expect(await sent('make-song', 'style-used')).toEqual([['style-used', { style: 'maqsum', edited: 'no' }], ['make-song', { from: 'style' }]]);
  await ctx.close();
});

test('Make my track with the box empty makes the first idea, never the hint', async ({ browser }) => {
  const { ctx, page, posted, sent } = await visitor(browser, () => ({ fallback: true }));
  await page.goto('/go/tiktok');
  const box = page.locator('.ld-hero [data-try]');
  await expect(box).toHaveAttribute('data-try-ready', '');
  await box.getByRole('button', { name: 'Make my track' }).tap();
  await expect.poll(() => posted.length).toBe(1);
  expect(posted[0]).toEqual({ request: ASK.game });
  expect(await sent('make-song')).toEqual([['make-song', { from: 'example' }]]);
  await ctx.close();
});

// (before: a request chip tapped early was held and made. A style chip makes nothing by itself, so an early tap on
// one only writes its words; an early tap on the button is held as before)
test('taps before the page script runs are not lost: a style chip writes its request at once, and Make my track is held and made once the box is ready', async ({ browser }) => {
  const { ctx, page, posted, sent } = await visitor(browser, () => ({ fallback: true }));
  let loads = 0;
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) loads += 1; });
  // the page's script arrives late (a slow phone): the prerendered form is all there is
  await ctx.route(/\/assets\/.*\.js$/, async (route) => { await new Promise((ok) => setTimeout(ok, 2500)); await route.continue(); });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const box = page.locator('.ld-hero [data-try]');
  await openMore(page);
  await box.locator('[data-style="house"]').tap();
  await expect(box.locator('textarea')).toHaveValue(ASK.house);
  expect(posted).toEqual([]);
  await box.getByRole('button', { name: 'Make my track' }).tap();
  await expect.poll(() => posted.length, { timeout: 15_000 }).toBe(1);
  expect(posted[0]).toEqual({ request: ASK.house });
  expect(await sent('make-song', 'style-used')).toEqual([['style-used', { style: 'house', edited: 'no' }], ['make-song', { from: 'style' }]]);
  expect(loads).toBe(1);
  await ctx.close();
});

// Once a chip's words are in the box as written, the engine's see-through frame lies over THAT chip, so the second
// tap counts for its sound and the track plays when made.
test('iPhone (WebKit): the second tap on a style chip makes the track, and it plays by itself when made; no "Tap to hear your track"', async () => {
  const iphone = await launch(webkit, { headless: true });
  try {
    const { defaultBrowserType: _bt, ...device } = devices['iPhone 13'];
    const ctx = await iphone.newContext({ ...device, baseURL: prodUrl });
    await silenceContext(ctx);
    const posted: { request: string }[] = [];
    const packsUrl = `http://127.0.0.1:${packsPort}/packs`;
    await ctx.route((u) => u.pathname === '/api/try', async (r) => {
      // the sound packs from the local stand-in, as the server says (SHAWARMA_PACKS_URL): the page's rules refuse any other place
      if (r.request().method() !== 'POST') return r.fulfill({ json: { available: true, packsUrl } });
      posted.push(r.request().postDataJSON() as { request: string });
      await new Promise((ok) => setTimeout(ok, 1500));   // the track takes a while to make: well past the tap
      return r.fulfill({ json: { song: { id: 'r5iphone0001', request: ASK.game, code: 'setcpm(30)\nnote("c3 e3 g3 e3").s("triangle").gain(.2)' } } });
    });
    await ctx.route(/\/api\/try\/event$/, (route) => route.fulfill({ json: { ok: true } }));
    await ctx.route(/\/api\/try\/[^/]+\/precheck$/, (route) => route.fulfill({ json: { ok: true } }));
    const page = await ctx.newPage();
    await page.goto('/');
    const box = page.locator('.ld-hero [data-try]');
    await expect(box).toHaveAttribute('data-try-ready', '');
    const idea = box.locator('[data-style="game"]');
    await idea.tap();
    await expect(box.locator('textarea')).toHaveValue(ASK.game);
    // the engine (loaded by that first touch) lies over the chip whose next tap makes the track
    await expect(page.locator('.runtime-frame.prime')).toHaveCount(1, { timeout: 30_000 });
    await expect.poll(async () => {
      const [f, c] = [await page.locator('.runtime-frame').boundingBox(), await idea.boundingBox()];
      return Boolean(f && c && Math.abs(f.x - c.x) < 1 && Math.abs(f.y - c.y) < 1 && Math.abs(f.width - c.width) < 1);
    }, { timeout: 10_000 }).toBe(true);
    const c = (await idea.boundingBox())!;
    await page.touchscreen.tap(c.x + c.width / 2, c.y + c.height / 2);
    await expect.poll(() => posted.length).toBe(1);
    expect(posted[0]).toEqual({ request: ASK.game });
    const song = page.locator('[data-try-song]');
    await expect(song.getByText('Your track', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(song.getByRole('button', { name: 'Stop your track' }), 'plays by itself when made').toBeVisible({ timeout: 30_000 });
    await expect(song.getByText('Tap to hear your track')).toHaveCount(0);
    await expect(page.locator('.unlock-note')).toBeHidden();
    await shoot(page, 'iphone-style-chip-second-tap-plays');
    await assertSilent(page);
    await ctx.close();
  } finally { await iphone.close(); }
});
