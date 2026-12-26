import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';

// The phone layout (at most 700px wide, or 500px tall), mock v3: the screen is the chat; the top bar is ☰ and one pill
// [play, ⋯]; the track opens as a sheet, ⋯ as a list, My tracks as a screen. Nothing here plays: Play is never pressed.
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

const getCode = (page: Page) => page.evaluate(() => (window as any).__editor.current.getCode() as string);
const tracks = (page: Page) => page.locator('.phone-bar .phone-round');
const tracksScreen = (page: Page) => page.getByRole('dialog', { name: 'My tracks' });

/** The page itself never scrolls, sideways or down: only one area inside it. */
const noPageScroll = async (page: Page) => {
  const s = await page.evaluate(() => ({ w: document.scrollingElement!.scrollWidth, h: document.scrollingElement!.scrollHeight, x: window.scrollX, y: window.scrollY, vw: window.innerWidth, vh: window.innerHeight }));
  expect(s.w, 'no horizontal scroll').toBeLessThanOrEqual(s.vw);
  expect(s.h).toBeLessThanOrEqual(s.vh);
  expect([s.x, s.y]).toEqual([0, 0]);
};

const inViewport = async (page: Page, el: Locator) => {
  // on screen first (boundingBox does not wait: a box asked for before the layout settled was read as "not rendered")
  await expect(el).toBeVisible();
  const box = await el.boundingBox();
  const vp = page.viewportSize()!;
  expect(box, 'element is rendered').not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(vp.width + 0.5);
  expect(box!.y + box!.height).toBeLessThanOrEqual(vp.height + 0.5);
};

/** Opens a new project from My tracks, the way a person on a phone would. */
async function openProject(page: Page, request: APIRequestContext, name: string, code: string) {
  await request.post('/api/projects', { data: { name, code } });
  await page.goto('/');
  await expect(page.locator('.cm-content')).toBeAttached();
  await tracks(page).tap();
  await expect(tracksScreen(page)).toBeVisible();
  await tracksScreen(page).getByRole('button', { name: new RegExp(`^${name}`) }).tap();
  await expect(tracksScreen(page)).toHaveCount(0);
  await expect.poll(() => getCode(page)).toBe(code);
  await expect(page.locator('.composer .play-bar-text strong')).toHaveText(name);
}

test('phone: no "larger screen" note; the chat is the screen, no tabs, and the page never scrolls', async ({ page, request }) => {
  const name = `mobile-views-${Date.now()}`;
  await openProject(page, request, name, 's("bd sd")');
  await expect(page.getByText('best on a larger screen')).toHaveCount(0);

  // the chat: the play bar on the composer at the foot; no tab bar, no title, no code
  await expect(page.getByRole('navigation', { name: 'Views' })).toHaveCount(0);
  await expect(page.locator('.phone-bar h1')).toHaveCount(0);
  await expect(page.getByText('Tell me what to change, in your own words.')).toHaveCount(0);
  await inViewport(page, page.locator('.composer .play-bar'));
  await inViewport(page, page.locator('.composer'));
  await inViewport(page, page.locator('.composer .send-round'));
  await expect(page.locator('.cm-content')).toBeHidden();
  await expect(page.locator('.work')).toBeHidden();
  await noPageScroll(page);

  // the track's sheet: its player and parts, ✕ and ⋯
  await page.locator('.composer .play-bar-text, .chat .track-card').first().tap();
  const sheet = page.locator('.phone-track');
  await expect(sheet.getByRole('region', { name: 'Player' })).toBeVisible();
  await expect(sheet.getByRole('heading', { name })).toBeVisible();
  await noPageScroll(page);
  await sheet.getByRole('button', { name: 'Close', exact: true }).tap();
  await expect(sheet).toHaveCount(0);

  // ⋯: the list, and See the code as a read-only screen
  await page.locator('.composer').getByRole('button', { name: 'More', exact: true }).tap();
  const more = page.getByRole('dialog', { name });
  await expect(more.getByRole('button')).toHaveText(['Download MP3', 'Video for TikTok', 'Music for my video', 'See the code', 'Rename', 'Delete']);   // no Share in local mode
  await more.getByRole('button', { name: 'See the code' }).tap();
  const code = page.locator('.phone-code');
  await expect(code.locator('pre')).toHaveText('s("bd sd")');
  await expect(code.locator('.cm-content')).toHaveCount(0);
  await code.getByRole('button', { name: 'Close', exact: true }).tap();
  await noPageScroll(page);

  // every control is big enough to tap
  for (const b of await page.locator('.phone-bar button').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(40);
  expect((await page.locator('.composer .send-round').boundingBox())!.height).toBeGreaterThanOrEqual(40);
});

test('phone: My tracks closes with its ✕ and Escape; focus goes in and back; + makes a new track; search; Settings', async ({ page, request }) => {
  const name = `mobile-tracks-${Date.now()}`;
  await openProject(page, request, name, 's("bd")');
  const screen = tracksScreen(page);

  // open: focus on the open track; a big title, the date under each name; the page still does not scroll
  await tracks(page).tap();
  await expect(screen).toBeVisible();
  await expect(screen.getByRole('button', { name: new RegExp(`^${name}`) })).toBeFocused();
  await expect(screen.getByRole('heading', { name: 'My tracks' })).toBeVisible();
  await expect(screen.locator('.phone-track-row[aria-current="page"] span')).toHaveText(/ago|now|minute/i);
  await noPageScroll(page);

  // Escape closes it, and focus goes back
  await page.keyboard.press('Escape');
  await expect(screen).toHaveCount(0);
  await expect(tracks(page)).toBeFocused();

  // ✕ closes it; Tab stays inside while it is open
  await tracks(page).tap();
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    expect(await screen.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
  await screen.getByRole('button', { name: 'Close', exact: true }).tap();
  await expect(screen).toHaveCount(0);

  // search narrows the list by name
  await tracks(page).tap();
  await screen.getByRole('searchbox', { name: 'Search your tracks' }).fill('no-such-track-xyz');
  await expect(screen.locator('.phone-track-row')).toHaveCount(1);   // only Settings, at the foot
  await expect(screen.getByText('No track has that name.')).toBeVisible();
  await screen.getByRole('searchbox', { name: 'Search your tracks' }).fill(name);
  await expect(screen.locator('.phone-tracks-list .phone-track-row')).toHaveCount(1);

  // Settings at the foot: the screen makes way for the dialog
  await screen.getByRole('button', { name: 'Settings' }).tap();
  await expect(screen).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeHidden();

  // the round +: the question (e2e/ask.spec.ts); its ready tracks have the beat, which opens in the chat
  await tracks(page).tap();
  await screen.getByRole('button', { name: 'New track' }).tap();
  await expect(screen).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'What do you want to hear?' })).toBeVisible();
  await page.getByRole('link', { name: 'Start from a ready track' }).tap();
  await page.getByRole('button', { name: 'Start with a beat' }).tap();
  await expect(page.locator('.start-page')).toHaveCount(0);
  await expect(page.locator('.composer .play-bar-text strong')).not.toHaveText(name);
  await expect.poll(() => getCode(page)).toContain('s("bd*4, [~ hh]*4")');
});

// (More holds the tools)
test('desktop width keeps the three columns, with no phone bars', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await expect(page.locator('.cm-content')).toBeVisible();
  await expect(page.locator('.phone-bar')).toHaveCount(0);
  await expect(page.locator('.phone-pill')).toHaveCount(0);
  await expect(page.locator('.work .more-button')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Your tracks' })).toBeVisible();
  await expect(page.locator('.composer')).toBeVisible();
});

// (this test once opened whatever track the specs before it left last: alone, on a fresh database, that is no track
// at all (the question screen); in the suite, a track whose state decides what the screen shows. It opens a plain
// track of its own, as the tests above do, and waits for what it measures)
test('a phone held sideways (844x390) gets the phone layout: the composer and the top bar are on screen', async ({ page, request }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await openProject(page, request, `mobile-sideways-${Date.now()}`, 's("bd sd")\n');
  await expect(page.locator('.cm-content')).toBeAttached();
  await expect(page.locator('.phone-bar')).toBeVisible();
  await inViewport(page, page.locator('.composer'));
  await inViewport(page, page.locator('.composer .send-round'));
  await inViewport(page, page.locator('.composer .play-bar'));
  await noPageScroll(page);
});
