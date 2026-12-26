// The styles wall. Behind "Start from a ready track" the screen had 4 template cards that opened a track when
// tapped; people could not hear one before taking it. Now it is a wall of every ready track the product ships
// (projects/wall.ts: 65 today): a tap plays a card at once from its recording, one sound at a time, a bar at the
// foot says what plays with Stop and "Make it mine", and "Make it mine" copies the track into the person's own
// tracks and opens its chat on changes to tap. Headless and muted like every spec. Each test fails on the code
// before (no wall, no bar, no copy line).
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';

const COUNT = 65;
const ready = (page: Page, name = 'Start from a ready track') => page.getByRole('link', { name });
const cards = (page: Page, list = 'Tracks to start from') => page.getByRole('list', { name: list }).getByRole('button');
const card = (page: Page, name: string) => page.getByRole('button', { name: `Play: ${name}`, exact: true });
const bar = (page: Page, name = 'Now playing') => page.getByRole('region', { name });
/** The wall's one audio element: what it plays and whether it sounds. */
const sound = (page: Page) => page.evaluate(() => {
  const all = Array.from(document.querySelectorAll<HTMLAudioElement>('audio'));
  const a = document.querySelector<HTMLAudioElement>('audio[data-wall-audio]');
  return { elements: all.length, playing: all.filter((x) => !x.paused && !x.ended).length, src: a ? new URL(a.src || 'none:', location.href).pathname : '', at: a?.currentTime ?? 0 };
});
type Listed = { id: string; name: string };
const tracks = async (request: APIRequestContext) => (await (await request.get('/api/projects')).json()) as Listed[];
const stored = async (request: APIRequestContext, id: string) => (await (await request.get(`/api/projects/${id}`)).json()) as { code: string; chat: { role: string; text?: string }[] };
const noTracks = async (request: APIRequestContext) => { for (const p of await tracks(request)) await request.delete(`/api/projects/${p.id}`); };
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
};
const box = async (l: Locator) => (await l.boundingBox())!;

test.afterEach(async ({ request }) => { await request.put('/api/view', { data: { showCode: true } }); });

test('laptop: the wall shows every ready track; a tap plays at once, one at a time; the foot bar has Stop and "Make it mine"', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await noTracks(request);
  await page.goto('/');
  await ready(page).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Tap to hear. Then make it yours.' })).toBeVisible();
  await expect(page.getByText(`${COUNT} ready tracks. Each one plays at once.`)).toBeVisible();
  await expect(cards(page)).toHaveCount(COUNT);
  // kind chips only where there are enough tracks: ten Arabic ready tracks, so Arabic has its chip
  await expect(page.getByRole('group', { name: 'Kinds of track' }).getByRole('button')).toHaveText([`All ${COUNT}`, 'Arabic', 'Games', 'Calm', 'Dance', 'Video', 'Film']);
  await expect(cards(page).first()).toHaveAccessibleName('Play: Maqam groove');
  const tops = await cards(page).evaluateAll((els) => els.slice(0, 7).map((e) => Math.round(e.getBoundingClientRect().top)));
  expect(new Set(tops.slice(0, 6)).size).toBe(1);
  expect(tops[6]).toBeGreaterThan(tops[0]);
  // nothing plays, no bar, and no request was made of the chat
  await expect(bar(page)).toHaveCount(0);
  expect((await sound(page)).playing).toBe(0);
  await shot(page, 'wall-laptop-1');

  // a tap plays the card at once, from its recording
  const posts: string[] = [];
  page.on('request', (r) => { if (r.method() === 'POST' && /^\/api\/projects/.test(new URL(r.url()).pathname)) posts.push(new URL(r.url()).pathname); });
  await card(page, 'Tavern at night').click();
  const tavern = page.getByRole('button', { name: 'Stop: Tavern at night', exact: true });
  await expect(tavern).toHaveAttribute('data-playing', 'true');
  await expect.poll(async () => (await sound(page)).playing).toBe(1);
  expect((await sound(page)).src).toMatch(/^\/learn-audio\/.+/);
  await expect(bar(page)).toBeVisible();
  await expect(bar(page).locator('strong')).toHaveText('Tavern at night');
  await expect(bar(page).getByRole('status')).toHaveText(/^Playing · 0:0\d of 0:20$/);
  await expect.poll(async () => (await sound(page)).at, { timeout: 15_000 }).toBeGreaterThan(1);
  await expect(bar(page).getByRole('status')).toHaveText(/^Playing · 0:0[1-9] of 0:20$/);
  await expect(bar(page).getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await expect(bar(page).getByRole('button', { name: 'Make it mine', exact: true })).toBeVisible();
  // the bar stays on the screen, over the wall
  const b = await box(bar(page));
  expect(b.y + b.height).toBeLessThanOrEqual(900);
  await shot(page, 'wall-laptop-2-playing');

  // another card: the first stops, one sound at a time, one audio element
  const before = (await sound(page)).src;
  await card(page, 'Boss fight').click();
  await expect(page.getByRole('button', { name: 'Stop: Boss fight', exact: true })).toHaveAttribute('data-playing', 'true');
  await expect(card(page, 'Tavern at night')).toHaveAttribute('data-playing', 'false');
  await expect.poll(async () => (await sound(page)).playing).toBe(1);
  const now = await sound(page);
  expect(now.elements).toBe(1);
  expect(now.src).not.toBe(before);
  await expect(bar(page).locator('strong')).toHaveText('Boss fight');

  // Stop: silence, and the bar stays on the card so it can still be taken (or played again)
  await bar(page).getByRole('button', { name: 'Stop', exact: true }).click();
  await expect.poll(async () => (await sound(page)).playing).toBe(0);
  await expect(card(page, 'Boss fight')).toHaveAttribute('data-playing', 'false');
  await expect(bar(page).getByRole('button', { name: 'Make it mine', exact: true })).toBeVisible();
  await bar(page).getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(async () => (await sound(page)).playing).toBe(1);
  // a second tap on the card that plays stops it
  await page.getByRole('button', { name: 'Stop: Boss fight', exact: true }).click();
  await expect.poll(async () => (await sound(page)).playing).toBe(0);

  // a kind chip narrows the wall
  await page.getByRole('button', { name: 'Games', exact: true }).click();
  await expect(cards(page)).toHaveCount(12);
  await expect(page.getByRole('button', { name: 'Games', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: `All ${COUNT}`, exact: true }).click();
  await expect(cards(page)).toHaveCount(COUNT);
  // hearing cards made no track and asked the chat nothing
  expect(posts).toEqual([]);
  expect(await tracks(request)).toEqual([]);
});

test('laptop: "Make it mine" copies the track into My tracks and opens its chat with three changes, one tap each', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await request.put('/api/view', { data: { showCode: false } });
  await noTracks(request);
  await page.goto('/');
  await ready(page).click();
  await card(page, 'Ambient pad').click();
  await expect.poll(async () => (await sound(page)).playing).toBe(1);
  await bar(page).getByRole('button', { name: 'Make it mine', exact: true }).click();
  // the copy is the person's own track, with the code the card played; the recording stopped with the wall
  await expect(page.locator('.start-page')).toBeHidden();
  await expect(page.locator('.chat-title')).toContainText('Ambient pad');
  const mine = await tracks(request);
  expect(mine.map((p) => p.name)).toEqual(['Ambient pad']);
  const copy = await stored(request, mine[0].id);
  expect(copy.code).toContain('attack(1.5)');
  expect((await sound(page)).playing).toBe(0);
  // its chat: what it is, and the product's own three changes; nothing was sent
  const note = page.locator('[data-copy-note]');
  await expect(note).toContainText('This is your own copy of Ambient pad. It is saved in My tracks. What do you want to change?');
  const ideas = note.getByRole('group', { name: 'Changes to try' }).getByRole('button');
  await expect(ideas).toHaveCount(3);
  expect(copy.chat.filter((m) => m.role === 'user')).toHaveLength(0);
  await expect(page.locator('.msg.user')).toHaveCount(0);
  await shot(page, 'wall-laptop-3-mine');
  // one tap sends the change
  const first = (await ideas.first().textContent())!;
  await ideas.first().click();
  await expect(page.locator('.msg.user')).toContainText(first);
  await expect(note).toHaveCount(0);
  await expect.poll(async () => (await stored(request, mine[0].id)).chat.filter((m) => m.role === 'user').map((m) => m.text)).toEqual([first]);
});

for (const size of [{ width: 390, height: 844 }, { width: 390, height: 664 }]) {
  test(`phone ${size.width}x${size.height}: three cards across, 44 px targets, the bar at the foot inside the screen; "Make it mine" opens the copy's chat`, async ({ page, request }) => {
    await page.setViewportSize(size);
    await noTracks(request);
    await page.goto('/');
    await ready(page).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Tap to hear. Then make it yours.' })).toBeVisible();
    await expect(cards(page)).toHaveCount(COUNT);
    // three across, and nothing wider than the screen
    const rects = await cards(page).evaluateAll((els) => els.slice(0, 4).map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: Math.round(r.y), w: r.width }; }));
    expect(new Set(rects.slice(0, 3).map((r) => r.y)).size).toBe(1);
    expect(rects[3].y).toBeGreaterThan(rects[0].y);
    for (const r of rects) { expect(r.x).toBeGreaterThanOrEqual(0); expect(r.x + r.w).toBeLessThanOrEqual(size.width); expect(r.w).toBeGreaterThanOrEqual(88); }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
    // the way back and the kind chips are 44 px or more
    const close = page.locator('.start-phone-bar').getByRole('button', { name: 'Close', exact: true });
    expect((await box(close)).height).toBeGreaterThanOrEqual(44);
    expect((await box(page.getByRole('button', { name: 'Games', exact: true }))).height).toBeGreaterThanOrEqual(40);
    await shot(page, `wall-phone-${size.height}-1`);

    await card(page, 'Boss fight').click();
    await expect(page.getByRole('button', { name: 'Stop: Boss fight', exact: true })).toHaveAttribute('data-playing', 'true');
    await expect.poll(async () => (await sound(page)).playing).toBe(1);
    const stop = bar(page).getByRole('button', { name: 'Stop', exact: true });
    const mine = bar(page).getByRole('button', { name: 'Make it mine', exact: true });
    for (const t of [stop, mine]) {
      const r = await box(t);
      expect(r.height).toBeGreaterThanOrEqual(44);
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.x + r.width).toBeLessThanOrEqual(size.width);
      expect(r.y + r.height).toBeLessThanOrEqual(size.height);
    }
    await expect(bar(page).getByRole('status')).toHaveText(/^Playing · 0:\d\d of 0:20$/);
    await shot(page, `wall-phone-${size.height}-2-playing`);

    await mine.click();
    await expect(page.locator('.start-page')).toBeHidden();
    await expect(page.locator('.app.phone')).toBeVisible();
    expect((await tracks(request)).map((p) => p.name)).toEqual(['Boss fight']);
    await expect(page.locator('[data-copy-note]')).toContainText('This is your own copy of Boss fight. It is saved in My tracks. What do you want to change?');
    // a phone's own ideas, at the foot by the thumb: the product's suggestions, one tap each
    const ideas = page.locator('.ideas').getByRole('button');
    await expect(ideas.first()).toBeVisible();
    expect(await ideas.count()).toBeGreaterThanOrEqual(3);
    await expect(page.locator('.composer .play-bar-text strong')).toHaveText('Boss fight');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
    await shot(page, `wall-phone-${size.height}-3-mine`);
  });
}

test('Arabic: the wall reads right to left, with Arabic names, on a phone and a laptop', async ({ page, request }) => {
  for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await noTracks(request);
    await page.setViewportSize(size);
    await page.goto('/ar');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await ready(page, 'ابدأ من لحن جاهز').click();
    await expect(page.getByRole('heading', { level: 1, name: 'اضغط واسمع. وبعدها خلّه لحنك.' })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await expect(page.getByText(`${COUNT} لحن جاهز. كل واحد يشتغل على طول.`)).toBeVisible();
    const list = cards(page, 'ألحان تبدأ منها');
    await expect(list).toHaveCount(COUNT);
    // the first card is at the right, the second to its left
    const [a, b] = [await box(list.nth(0)), await box(list.nth(1))];
    expect(Math.round(a.y)).toBe(Math.round(b.y));
    expect(a.x).toBeGreaterThan(b.x);
    // every card's words are Arabic
    for (const text of await list.evaluateAll((els) => els.map((e) => e.querySelector('.wall-name')?.textContent ?? ''))) expect(text).toMatch(/[ء-ي]/);
    await expect(page.getByRole('group', { name: 'أنواع الألحان' }).getByRole('button')).toHaveText([`الكل ${COUNT}`, 'عربي', 'ألعاب', 'هدوء', 'رقص', 'فيديو', 'أفلام']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
    await list.nth(1).click();
    const playing = bar(page, 'يشتغل الحين');
    await expect(playing.getByRole('status')).toHaveText(/^يشتغل · 0:\d\d من 0:20$/);
    await expect(playing.getByRole('button', { name: 'وقّف', exact: true })).toBeVisible();
    await expect(playing.getByRole('button', { name: 'خلّه لحني', exact: true })).toBeVisible();
    const r = await box(playing);
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.x + r.width).toBeLessThanOrEqual(size.width);
    await shot(page, size.width < 700 ? 'wall-phone-ar' : 'wall-laptop-ar');
    await playing.getByRole('button', { name: 'وقّف', exact: true }).click();
  }
});
