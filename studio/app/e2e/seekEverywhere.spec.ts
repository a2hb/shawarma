// Every seek control, with a real pointer at the control's own place (not a typed value): the laptop player's seek
// line (click, drag, arrow keys; from silence and while playing), the phone's play bar and track sheet (a finger's
// tap and drag), and a tap on a part of the phone's picture. Each one again with the review bar showing (After,
// Before), after Undo, after another track was opened, after a reload, and in Arabic. The check is the place that
// plays: the clock reads where the pointer was let go, it counts on from there, and it does not jump back.
import { devices, expect, test, webkit, type APIRequestContext, type Browser, type Locator, type Page } from '@playwright/test';
import { assertSilent, silenceContext } from './silence';
import { launch } from './browsers';

// 24 bars at one bar a second: the clock's seconds are the bar under the pointer
const SONG = `setcpm(60)
const drums = s("bd sd")
const bass = note("c2 g2").s("sawtooth").gain(.2)
arrange(
  [8, drums],                 // intro
  [8, stack(drums, bass)],    // groove
  [8, drums],                 // outro
)
`;
const KEPT = SONG.replace('bd sd', 'bd sd cp');
const TOTAL = 24;
const editorCode = (page: Page) => page.evaluate(() => (window as any).__editor.current.getCode() as string);
const started = (page: Page) => page.evaluate(() => Boolean((window as any).__runtime?.started));
const lastPlayed = (page: Page) => page.evaluate(() => (window as any).__lastPlayed as string | undefined);
const secondsOf = (text: string | null) => { const m = /(\d+):(\d\d)/.exec(text ?? ''); return m ? Number(m[1]) * 60 + Number(m[2]) : NaN; };

test.afterEach(async ({ request }) => { await request.put('/api/view', { data: { showCode: true } }); });

type Lang = 'en' | 'ar';
const WORDS = { en: { path: '/', undo: 'Undo' }, ar: { path: '/ar', undo: 'تراجع' } };

async function makeTrack(request: APIRequestContext, tag: string) {
  const name = `seek-${tag}-${Date.now()}-${Math.round(Math.random() * 1e4)}`;
  const { id } = await (await request.post('/api/projects', { data: { name, code: SONG } })).json() as { id: string };
  return { id, name };
}
async function openLaptop(page: Page, request: APIRequestContext, lang: Lang = 'en') {
  await page.setViewportSize({ width: 1440, height: 900 });
  await request.put('/api/view', { data: { showCode: false } });
  const track = await makeTrack(request, `laptop-${lang}`);
  await page.goto(WORDS[lang].path);
  await page.locator('.sidebar, nav').getByRole('button', { name: new RegExp(`^${track.name}`) }).first().click();
  await expect.poll(() => editorCode(page)).toBe(SONG);
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  await expect(page.locator('.player .player-seek-input')).toBeVisible({ timeout: 30_000 });
  return track;
}
async function openPhone(page: Page, request: APIRequestContext, lang: Lang = 'en') {
  await page.setViewportSize({ width: 390, height: 844 });
  await request.put('/api/view', { data: { showCode: false } });
  const track = await makeTrack(request, `phone-${lang}`);
  await page.goto(WORDS[lang].path);
  await page.locator('.phone-bar .phone-round').click();
  await page.locator('.phone-tracks').getByRole('button', { name: new RegExp(`^${track.name}`) }).click();
  await expect.poll(() => editorCode(page)).toBe(SONG);
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  await expect(page.locator('.composer .play-bar .player-seek-input')).toBeVisible({ timeout: 30_000 });
  return track;
}

/** The point on the seek line for a share of the track (the line runs left to right in every language). */
async function pointOn(seek: Locator, share: number) {
  const b = (await seek.boundingBox())!;
  // the thumb's centre travels from half a thumb inside one end to half a thumb inside the other
  const thumb = 16;
  return { x: b.x + thumb / 2 + (b.width - thumb) * share, y: b.y + b.height / 2 };
}
const mouseClick = async (page: Page, seek: Locator, share: number) => { const p = await pointOn(seek, share); await page.mouse.click(p.x, p.y); };
async function mouseDrag(page: Page, seek: Locator, share: number) {
  const from = await pointOn(seek, Number(await seek.inputValue()) / TOTAL);
  const to = await pointOn(seek, share);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) { await page.mouse.move(from.x + ((to.x - from.x) * i) / 8, to.y); await page.waitForTimeout(40); }
  await page.mouse.up();
}
const fingerTap = async (page: Page, seek: Locator, share: number) => { const p = await pointOn(seek, share); await page.touchscreen.tap(p.x, p.y); };
/** A finger put down on the thumb, moved along the line and lifted (Chromium's own touch events). */
async function fingerDrag(page: Page, seek: Locator, share: number) {
  const from = await pointOn(seek, Number(await seek.inputValue()) / TOTAL);
  const to = await pointOn(seek, share);
  const cdp = await page.context().newCDPSession(page);
  const pt = (x: number, y: number) => [{ x: Math.round(x), y: Math.round(y), id: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt(from.x, from.y) });
  for (let i = 1; i <= 8; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pt(from.x + ((to.x - from.x) * i) / 8, to.y) }); await page.waitForTimeout(40); }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

/**
 * The track plays from `bar` now: the clock reads it (never a place before it, never far past it), the line stands
 * there, and both count on from there: the line passes a bar and a half further within a few seconds, and is never
 * seen to go back (to where it was, or to the start).
 */
async function expectPlaysFrom(page: Page, seek: Locator, clock: Locator, bar: number, what: string, slack = 0.01) {
  await expect.poll(() => started(page), { message: `${what}: it plays`, timeout: 10_000 }).toBe(true);
  await page.waitForTimeout(400);
  let last = -1;
  const until = Date.now() + 8000;
  for (let n = 0; ; n++) {
    const s = secondsOf(await clock.first().textContent());
    const v = Number(await seek.inputValue());
    expect(s, `${what}: the clock (look ${n})`).toBeGreaterThanOrEqual(Math.floor(bar - slack));
    expect(s, `${what}: the clock (look ${n})`).toBeLessThanOrEqual(Math.floor(bar) + 8);
    expect(v, `${what}: the line (look ${n})`).toBeGreaterThanOrEqual(bar - slack);
    if (n === 0) expect(v, `${what}: the line, right after`).toBeLessThanOrEqual(bar + 3);
    expect(v, `${what}: the line never goes back (look ${n})`).toBeGreaterThanOrEqual(last - 0.01);
    last = v;
    if (v >= bar + 1.5 && s >= Math.floor(bar) + 1) return;
    expect(Date.now(), `${what}: the line and the clock count on from there (the line is at ${v}, the clock at ${s})`).toBeLessThan(until);
    await page.waitForTimeout(250);
  }
}
/** What was sent to play from silence starts at that bar (the program is moved earlier by it). */
async function expectSentFrom(page: Page, bar: number, what: string) {
  const m = /\.early\((-?[\d.]+)\)\s*$/.exec((await lastPlayed(page)) ?? '');
  expect(m, `${what}: the program sent to play starts part-way`).not.toBeNull();
  expect(Math.abs(Number(m![1]) - bar), `${what}: the program starts at bar ${bar}`).toBeLessThan(0.6);
}
/**
 * Something else started the track (a change landed, Before, After): it plays on the runtime's own clock, and the line
 * and the clock show that place, not the place the last seek left.
 */
async function expectShowsWhatPlays(page: Page, seek: Locator, what: string) {
  await expect.poll(async () => {
    const [heard, shown] = await Promise.all([
      page.evaluate(() => Math.max(...((window as any).__runtime.lastHaps as { begin: number }[]).map((h) => h.begin))),
      seek.inputValue().then(Number),
    ]);
    const d = Math.abs((((shown - heard) % TOTAL) + TOTAL) % TOTAL);
    return Math.min(d, TOTAL - d);
  }, { message: `${what}: the line is where the sound is (bars apart)`, timeout: 5000 }).toBeLessThan(1.6);
}
const bar = (page: Page) => page.locator('.review-bar');
async function ask(page: Page, phone: boolean) {
  await page.locator('.composer textarea').fill('add a clap');
  await page.locator(phone ? '.composer .send-round' : '.composer .send').click();
  await expect(bar(page)).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => editorCode(page)).toBe(KEPT);
  await expect.poll(() => started(page), { timeout: 15_000 }).toBe(true);   // it plays as it lands
}

for (const lang of ['en', 'ar'] as Lang[]) {
  test(`laptop, ${lang}: the seek line plays from where the mouse lets go: click, drag and arrow keys, from silence and while playing`, async ({ page, request }) => {
    await openLaptop(page, request, lang);
    const player = page.locator('section.player');
    const seek = player.locator('.player-seek-input');
    const clock = player.locator('.player-clock');
    const stop = async () => { await player.locator('.player-play').click(); await expect.poll(() => started(page)).toBe(false); };

    // from silence: a click on the line
    await mouseClick(page, seek, 0.5);
    await expectPlaysFrom(page, seek, clock, 12, 'a click from silence');
    // while it plays: a drag forward, a drag back, a click
    await mouseDrag(page, seek, 0.75);
    await expectPlaysFrom(page, seek, clock, 18, 'a drag forward while playing');
    await mouseDrag(page, seek, 0.25);
    await expectPlaysFrom(page, seek, clock, 6, 'a drag back while playing');
    await mouseClick(page, seek, 0.6);
    await expectPlaysFrom(page, seek, clock, 14.4, 'a click while playing');
    await mouseDrag(page, seek, 0.1);
    await expectPlaysFrom(page, seek, clock, 2.4, 'a drag back after the click');
    // the arrow keys: a bar at a time
    await seek.focus();
    const at = Math.floor(Number(await seek.inputValue()));
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
    await expectPlaysFrom(page, seek, clock, at + 3, 'three arrow keys forward');
    await stop();
    // from silence: a drag
    await mouseDrag(page, seek, 0.4);
    await expectSentFrom(page, 9.6, 'a drag from silence');
    await expectPlaysFrom(page, seek, clock, 9.6, 'a drag from silence');
    await stop();
    if (lang === 'ar') await page.goto('/');
  });

  test(`laptop, ${lang}: the seek line still seeks with a change landed (After, Before) and after Undo`, async ({ page, request }) => {
    await openLaptop(page, request, lang);
    const player = page.locator('section.player');
    const seek = player.locator('.player-seek-input');
    const clock = player.locator('.player-clock');
    // a seek, then Stop: the change that lands next plays from the start, and the line says so
    await mouseClick(page, seek, 0.5);
    await expectPlaysFrom(page, seek, clock, 12, 'a click before the change');
    await player.locator('.player-play').click();
    await expect.poll(() => started(page)).toBe(false);
    // a change landed: the review bar shows, the new version plays
    await ask(page, false);
    await expect(seek).toBeVisible({ timeout: 15_000 });
    await expect(player.locator('.player-badge').first()).toBeVisible({ timeout: 15_000 });
    await expectShowsWhatPlays(page, seek, 'the change landed and plays');
    expect(secondsOf(await clock.textContent()), 'the change plays from the start: the clock is not at the old seek').toBeLessThan(10);
    await mouseClick(page, seek, 0.5);
    await expectPlaysFrom(page, seek, clock, 12, 'a click, the change playing (After)');
    await expect.poll(() => lastPlayed(page)).toContain('bd sd cp');
    await mouseDrag(page, seek, 0.2);
    await expectPlaysFrom(page, seek, clock, 4.8, 'a drag, the change playing (After)');
    await bar(page).locator('.segmented button').first().click();   // Before
    await expect(bar(page).locator('.segmented button').first()).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => started(page), { timeout: 15_000 }).toBe(true);
    await page.waitForTimeout(800);
    await expectShowsWhatPlays(page, seek, 'Before pressed after a seek');
    await mouseClick(page, seek, 0.7);
    await expectPlaysFrom(page, seek, clock, 16.8, 'a click, the version before playing (Before)');
    expect(await lastPlayed(page), 'Before still plays the version before').not.toContain('bd sd cp');
    await mouseDrag(page, seek, 0.3);
    await expectPlaysFrom(page, seek, clock, 7.2, 'a drag, the version before playing (Before)');
    await bar(page).locator('.segmented button').last().click();    // After
    await expect.poll(() => lastPlayed(page), { timeout: 15_000 }).toContain('bd sd cp');
    await page.waitForTimeout(800);
    await expectShowsWhatPlays(page, seek, 'After pressed after a seek');
    await mouseClick(page, seek, 0.5);
    await expectPlaysFrom(page, seek, clock, 12, 'a click, After again');

    // Undo: the bar goes; the line still seeks
    await bar(page).getByRole('button', { name: WORDS[lang].undo, exact: true }).click();
    await expect(bar(page)).toHaveCount(0, { timeout: 15_000 });
    await expect.poll(() => editorCode(page)).toBe(SONG);
    await page.waitForTimeout(800);
    await mouseClick(page, seek, 0.3);
    await expectPlaysFrom(page, seek, clock, 7.2, 'a click after Undo');
    await mouseDrag(page, seek, 0.8);
    await expectPlaysFrom(page, seek, clock, 19.2, 'a drag after Undo');
    await player.locator('.player-play').click();
    if (lang === 'ar') await page.goto('/');
  });
}

test('laptop: the seek line still seeks after a reload, and after another track was opened', async ({ page, request }) => {
  const first = await openLaptop(page, request);
  const player = page.locator('section.player');
  const seek = player.locator('.player-seek-input');
  const clock = player.locator('.player-clock');
  const nav = page.getByRole('navigation', { name: 'Your tracks' });
  const second = await makeTrack(request, 'laptop-second');
  await page.reload();
  await nav.getByRole('button', { name: new RegExp(`^${first.name}`) }).click();
  await expect(player.locator('h2')).toHaveText(first.name);
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  await expect(seek).toBeVisible({ timeout: 30_000 });
  await mouseClick(page, seek, 0.5);
  await expectPlaysFrom(page, seek, clock, 12, 'a click after a reload');
  await mouseDrag(page, seek, 0.3);
  await expectPlaysFrom(page, seek, clock, 7.2, 'a drag after a reload');
  // the other track, then the first again: the one playing stops, and the new one's line seeks
  for (const name of [second.name, first.name]) {
    await nav.getByRole('button', { name: new RegExp(`^${name}`) }).click();
    await expect(player.locator('h2')).toHaveText(name);
    await expect.poll(() => started(page)).toBe(false);
    await expect(seek).toBeVisible({ timeout: 30_000 });
    await expect(seek).toHaveValue('0');
    await mouseDrag(page, seek, 0.6);
    await expectPlaysFrom(page, seek, clock, 14.4, `a drag after opening ${name === second.name ? 'another track' : 'the first track again'}`);
    await mouseClick(page, seek, 0.2);
    await expectPlaysFrom(page, seek, clock, 4.8, 'a click after it');
  }
});

for (const lang of ['en', 'ar'] as Lang[]) {
  test.describe(`phone, ${lang}`, () => {
    test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
    const things = (page: Page) => {
      const playBar = page.locator('.composer > .play-bar');
      const sheet = page.locator('.phone-track');
      return {
        playBar, sheet,
        seek: playBar.locator('.player-seek-input'), clock: playBar.locator('.play-bar-text bdi'),
        sheetSeek: sheet.locator('.player-seek-input'), sheetClock: sheet.locator('.player-seek-time'),
        parts: page.locator('.chat .phone-strip .player-section'),
        pause: async () => { await page.locator('.composer .player-play').tap(); await expect.poll(() => started(page)).toBe(false); },
        /** The sheet, open and at rest (it slides up). */
        openSheet: async (from: Locator) => {
          await from.tap();
          await expect(sheet.locator('.player-seek-input')).toBeVisible();
          await expect.poll(async () => { const a = await sheet.boundingBox(); await page.waitForTimeout(150); const b = await sheet.boundingBox(); return a && b ? Math.abs(a.y - b.y) : 1; }).toBe(0);
        },
      };
    };

    test(`phone, ${lang}: the play bar's line, the sheet's line and a part's tap play from where the finger points`, async ({ page, request }) => {
      await openPhone(page, request, lang);
      const { playBar, sheet, seek, clock, sheetSeek, sheetClock, parts, pause, openSheet } = things(page);

      // the play bar: a tap from silence, then a drag and a tap while it plays
      await fingerTap(page, seek, 0.5);
      await expectSentFrom(page, 12, 'play bar, a tap from silence');
      await expectPlaysFrom(page, seek, clock, 12, 'play bar, a tap from silence');
      await fingerDrag(page, seek, 0.75);
      await expectPlaysFrom(page, seek, clock, 18, 'play bar, a drag forward while playing');
      await fingerDrag(page, seek, 0.25);
      await expectPlaysFrom(page, seek, clock, 6, 'play bar, a drag back while playing');
      await fingerTap(page, seek, 0.6);
      await expectPlaysFrom(page, seek, clock, 14.4, 'play bar, a tap while playing');
      // a part of the picture: the track plays from that part's start
      await parts.nth(2).tap();
      await expectPlaysFrom(page, seek, clock, 16, 'a tap on the third part while playing');
      await parts.nth(1).tap();
      await expectPlaysFrom(page, seek, clock, 8, 'a tap on the second part while playing');
      // paused: the place is kept; a drag from there, and a part
      await pause();
      await fingerDrag(page, seek, 0.8);
      await expectPlaysFrom(page, seek, clock, 19.2, 'play bar, a drag while paused');
      await pause();
      await parts.nth(1).tap();
      await expectPlaysFrom(page, seek, clock, 8, 'a tap on the second part while paused');

      // the track's sheet: its own line, while playing and paused
      await openSheet(playBar.locator('.play-bar-text'));
      await fingerTap(page, sheetSeek, 0.5);
      await expectPlaysFrom(page, sheetSeek, sheetClock, 12, 'sheet, a tap while playing');
      await fingerDrag(page, sheetSeek, 0.2);
      await expectPlaysFrom(page, sheetSeek, sheetClock, 4.8, 'sheet, a drag while playing');
      await sheet.locator('.player-play').tap();
      await expect.poll(() => started(page)).toBe(false);
      await fingerDrag(page, sheetSeek, 0.7);
      await expectPlaysFrom(page, sheetSeek, sheetClock, 16.8, 'sheet, a drag while paused');
      // closed: the play bar follows the same place, and still seeks
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
      expect(secondsOf(await clock.textContent()), 'the play bar shows the place the sheet set').toBeGreaterThanOrEqual(16);
      await fingerDrag(page, seek, 0.3);
      await expectPlaysFrom(page, seek, clock, 7.2, 'play bar, a drag after the sheet');
      await pause();
      if (lang === 'ar') await page.goto('/');
    });

    test(`phone, ${lang}: seeking still works with a change landed (After, Before), after Undo and after a reload`, async ({ page, request }) => {
      await openPhone(page, request, lang);
      const { playBar, sheet, seek, clock, sheetSeek, sheetClock, parts, pause, openSheet } = things(page);

      // a seek, then Pause: the change that lands next plays from the start (the picture's playhead says so)
      await fingerTap(page, seek, 0.5);
      await expectPlaysFrom(page, seek, clock, 12, 'play bar, a tap before the change');
      await pause();
      // a change landed: the review bar takes the play bar's place; the picture's parts and the sheet's line seek
      await ask(page, true);
      await expect(playBar).toHaveCount(0);
      await expect(parts.nth(0), 'the change plays from the start: the first part').toHaveAttribute('aria-current', 'true', { timeout: 5000 });
      await page.waitForTimeout(800);
      await parts.nth(1).tap();
      await expect.poll(() => lastPlayed(page)).toContain('bd sd cp');
      await expect(parts.nth(1), 'the second part plays (After)').toHaveAttribute('aria-current', 'true', { timeout: 5000 });
      await page.waitForTimeout(1500);
      await expect(parts.nth(1), 'and it stays there').toHaveAttribute('aria-current', 'true');
      // the sheet (the chat's track card opens it), with the change playing
      await openSheet(page.locator('.chat .track-card').first());
      await fingerTap(page, sheetSeek, 0.7);
      await expectPlaysFrom(page, sheetSeek, sheetClock, 16.8, 'sheet, a tap with the change playing (After)');
      await fingerDrag(page, sheetSeek, 0.25);
      await expectPlaysFrom(page, sheetSeek, sheetClock, 6, 'sheet, a drag with the change playing (After)');
      await expect.poll(() => lastPlayed(page)).toContain('bd sd cp');
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
      // Before: the version before plays; a part and the sheet's line seek in it
      await bar(page).locator('.segmented button').first().tap();
      await expect(bar(page).locator('.segmented button').first()).toHaveAttribute('aria-pressed', 'true');
      await expect.poll(async () => (await lastPlayed(page))?.includes('bd sd cp'), { timeout: 15_000 }).toBe(false);
      await page.waitForTimeout(800);
      await parts.nth(2).tap();
      await expect(parts.nth(2), 'the third part plays (Before)').toHaveAttribute('aria-current', 'true', { timeout: 5000 });
      expect(await lastPlayed(page), 'Before still plays the version before').not.toContain('bd sd cp');
      await openSheet(page.locator('.chat .track-card').first());
      await fingerDrag(page, sheetSeek, 0.4);
      await expectPlaysFrom(page, sheetSeek, sheetClock, 9.6, 'sheet, a drag with the version before playing (Before)');
      expect(await lastPlayed(page), 'Before still plays the version before').not.toContain('bd sd cp');
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);

      // Undo: the play bar comes back, and its line seeks (tap and drag)
      await bar(page).getByRole('button', { name: WORDS[lang].undo, exact: true }).tap();
      await expect(bar(page)).toHaveCount(0, { timeout: 15_000 });
      await expect(playBar).toBeVisible();
      await expect.poll(() => editorCode(page)).toBe(SONG);
      await page.waitForTimeout(800);
      await fingerTap(page, seek, 0.5);
      await expectPlaysFrom(page, seek, clock, 12, 'play bar, a tap after Undo');
      await fingerDrag(page, seek, 0.8);
      await expectPlaysFrom(page, seek, clock, 19.2, 'play bar, a drag after Undo');
      await pause();

      // a reload: the same
      await page.reload();
      await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
      await expect(seek).toBeVisible({ timeout: 30_000 });
      await expect(clock).toHaveText(/0:00 \/ 0:24/);
      await fingerDrag(page, seek, 0.5);
      await expectPlaysFrom(page, seek, clock, 12, 'play bar, a drag after a reload');
      await fingerTap(page, seek, 0.2);
      await expectPlaysFrom(page, seek, clock, 4.8, 'play bar, a tap after a reload');
      await pause();
      if (lang === 'ar') await page.goto('/');
    });
  });
}

// An iPhone (WebKit): a finger's taps only (Playwright has no touch drag there). The first tap on Play turns the sound
// on, as on a real iPhone; then a tap on the line plays from there: on the play bar, on the sheet, and after Undo.
test.describe('iPhone 15 (WebKit)', () => {
  let browser: Browser;
  test.beforeAll(async () => { browser = await launch(webkit, { headless: true }); });
  test.afterAll(async () => { await browser?.close(); });
  test('iPhone 15 (WebKit): a tap on the play bar\'s line and on the sheet\'s line plays from there; again after a change and Undo', async ({ request, baseURL }) => {
    const { defaultBrowserType: _bt, ...device } = devices['iPhone 15'];
    const track = await makeTrack(request, 'iphone');
    const context = await browser.newContext({ ...device, baseURL });
    await silenceContext(context);
    const page = await context.newPage();
    try {
      await page.goto('/');
      await page.locator('.phone-bar .phone-round').tap();
      await page.locator('.phone-tracks').getByRole('button', { name: new RegExp(`^${track.name}`) }).tap();
      await expect.poll(() => editorCode(page)).toBe(SONG);
      await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
      const playBar = page.locator('.composer > .play-bar');
      const seek = playBar.locator('.player-seek-input');
      const clock = playBar.locator('.play-bar-text bdi');
      await expect(seek).toBeVisible({ timeout: 30_000 });
      const NEAR = 0.4;   // WebKit draws the line's thumb a little differently: the tap lands within a third of a bar
      const finger = async (l: Locator) => { const b = (await l.boundingBox())!; await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); };
      // the first tap: Play (it turns the sound on)
      await finger(page.locator('.composer .player-play'));
      await expect.poll(() => started(page), { timeout: 15_000 }).toBe(true);
      await fingerTap(page, seek, 0.5);
      await expectPlaysFrom(page, seek, clock, 12, 'play bar, a tap while playing', NEAR);
      await fingerTap(page, seek, 0.2);
      await expectPlaysFrom(page, seek, clock, 4.8, 'play bar, a tap back while playing', NEAR);
      await fingerTap(page, seek, 0.7);
      await expectPlaysFrom(page, seek, clock, 16.8, 'play bar, a third tap', NEAR);
      // the sheet
      const sheet = page.locator('.phone-track');
      await playBar.locator('.play-bar-text').tap();
      await expect(sheet.locator('.player-seek-input')).toBeVisible();
      await page.waitForTimeout(800);
      await fingerTap(page, sheet.locator('.player-seek-input'), 0.3);
      await expectPlaysFrom(page, sheet.locator('.player-seek-input'), sheet.locator('.player-seek-time'), 7.2, 'sheet, a tap while playing', NEAR);
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
      // a change lands; Undo; the play bar is back and its line seeks
      await page.locator('.composer textarea').fill('add a clap');
      await page.locator('.composer .send-round').tap();
      await expect(bar(page)).toBeVisible({ timeout: 30_000 });
      await expect.poll(() => editorCode(page)).toBe(KEPT);
      await bar(page).getByRole('button', { name: 'Undo', exact: true }).tap();
      await expect(bar(page)).toHaveCount(0, { timeout: 15_000 });
      await expect.poll(() => editorCode(page)).toBe(SONG);
      await expect(seek).toBeVisible();
      await page.waitForTimeout(800);
      await fingerTap(page, seek, 0.5);
      await expectPlaysFrom(page, seek, clock, 12, 'play bar, a tap after Undo', NEAR);
      await fingerTap(page, seek, 0.8);
      await expectPlaysFrom(page, seek, clock, 19.2, 'play bar, a second tap after Undo', NEAR);
      await page.locator('.composer .player-play').tap();
      await assertSilent(page);
    } finally { await context.close(); }
  });
});
