// The game table for anyone: /table with no account. One tap plays a scene, one tap changes it with no gap, the
// effects play with no music, a game night is made from pasted notes, and after "Get ready" everything plays with
// the network off. What sounds is read from the runtime (the notes it reports), not from the buttons.
import { devices, expect, test, webkit, type Page } from '@playwright/test';
import { silenceContext } from './silence';
import { launch } from './browsers';

type Table = { scene: string | null; next: string | null; strength: number; error: string | null; heard: number; ready: { kind: string } };
const table = (page: Page) => page.evaluate(() => (window as any).__table as Table);
const card = (page: Page, id: string) => page.locator(`.tb-scene[data-scene="${id}"]`);
const plays = (page: Page, id: string | null, timeout = 20_000) => expect.poll(async () => (await table(page)).scene, { timeout }).toBe(id);
const notes = (page: Page) => page.evaluate(() => (window as any).__runtime.hapsSeen as number);
// (local mode is one account: the nights of an earlier run are its own)
test.beforeEach(async ({ request }) => { const { nights } = await (await request.get('/api/table/nights')).json() as { nights: { id: string }[] }; for (const n of nights) await request.delete(`/api/table/nights/${n.id}`); });
const open = async (page: Page, path = '/table') => { await page.goto(path); await expect(page.locator('.tb-scene')).toHaveCount(6); await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 }); };

test('a visitor plays a ready table: a tap plays, a tap on a fight changes it with no gap, four strengths, off fades', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (r) => { if (/\/api\/(try|projects)/.test(r.url())) asked.push(r.url()); });
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await card(page, 'tavern/tavern').click();
  await plays(page, 'tavern/tavern');
  await expect.poll(() => notes(page)).toBeGreaterThan(5);
  await page.waitForTimeout(1500);
  await card(page, 'tavern/brawl').click();
  await plays(page, 'tavern/brawl', 8000);
  const [, change] = await page.evaluate(() => (window as any).__tableSwitches as { askedMs: number; atMs: number }[]);
  expect(change.atMs - change.askedMs, 'heard within a bar and a half').toBeLessThan(4500);
  await page.locator('[data-strength="4"]').click();
  await expect(page.locator('[data-strength="4"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('body').press('ArrowDown');
  await expect(page.locator('[data-strength="3"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('body').press('Space');
  await plays(page, null, 8000);
  expect(asked, 'no AI call and no account').toEqual([]);
});

test('on every tablet and laptop, the names of all six scenes are on the first screen, above the play bar', async ({ page }) => {
  for (const [width, height] of [[744, 1133], [820, 1180], [1024, 1366], [1024, 768], [1180, 820], [1366, 1024], [1280, 720], [1536, 864]]) {
    await page.setViewportSize({ width, height });
    await open(page);
    const under = await page.evaluate(() => {
      const bar = document.querySelector('.tb-dock')!.getBoundingClientRect().top;
      return Array.from(document.querySelectorAll('.tb-scene strong')).filter((e) => { const r = e.getBoundingClientRect(); return r.bottom > bar || r.bottom > innerHeight; }).map((e) => e.textContent);
    });
    expect(under, `${width}x${height}`).toEqual([]);
  }
});

test('ambience and effects play with no music at all', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  const before = (await table(page))?.heard ?? 0;
  await page.locator('[data-fx="dice"]').click();
  await expect.poll(async () => (await table(page)).heard, { timeout: 8000 }).toBeGreaterThan(before);
  await page.locator('[data-amb="fire"]').click();
  await expect(page.locator('[data-amb="fire"]')).toHaveAttribute('aria-pressed', 'true');
  expect((await table(page)).scene).toBeNull();
});

test('a plan in one line becomes a board at once: scenes in order, their effects at hand; it is there after a reload', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  const sent: string[] = [];
  page.on('request', (r) => { if (r.method() !== 'GET') sent.push(`${r.url()} ${r.postData() ?? ''}`); });
  await page.getByRole('button', { name: 'Game nights' }).click();
  await page.getByRole('button', { name: 'Start from my notes' }).click();
  await page.getByRole('textbox', { name: 'Your notes' }).fill("they reach the harbour at dusk, an ambush, the witch's hut, the boss");
  await page.getByRole('button', { name: 'Make the board' }).click();
  // no step in between: the board is on the table
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.tb-strip')).toContainText('4 scenes from your notes.');
  expect(await page.locator('.tb-scene').evaluateAll((all) => all.map((x) => (x as HTMLElement).dataset.scene))).toEqual(['sea/harbour', 'wilderness/ambush', 'horror/house', 'dungeon/boss']);
  await card(page, 'sea/harbour').click();
  await plays(page, 'sea/harbour');
  await expect(page.locator('[data-amb="crickets"]')).toHaveAttribute('aria-pressed', 'true');
  const before = (await table(page)).heard;
  // a wide screen has every effect: the scene's own are lit; a phone has them in a row of their own
  await expect(page.locator('.tb-tile.hand')).toHaveCount(3);
  await expect(page.locator('.tb-cues')).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.tb-cues [data-cue="bell"]').click();
  await expect.poll(async () => (await table(page)).heard, { timeout: 8000 }).toBeGreaterThan(before);
  // its words are out of the visit recordings, and no AI was asked
  await expect(page.locator('.tb.rr-block')).toHaveCount(1);
  expect(sent.filter((x) => /\/api\/(chat|try|ask)/.test(x))).toEqual([]);
  await page.reload();
  await expect(page.locator('.tb-scene')).toHaveCount(4);
  await expect(page.locator('.tb-strip')).toHaveCount(0);
});

test('a list with private words: the note shows for its scene; a scene nobody could match is marked, and its ambience and effects can be changed', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await page.getByRole('button', { name: 'Game nights' }).click();
  await page.getByRole('button', { name: 'Start from my notes' }).click();
  const box = page.getByRole('textbox', { name: 'Your notes' });
  await box.fill('hello there');
  await page.getByRole('button', { name: 'Make the board' }).click();
  await expect(page.getByRole('alert')).toContainText('No scenes found');
  await box.fill('1. The Drunken Goat: they meet Mira in the tavern. She lies.\n2. The Zanthar\n3. The crypt');
  await page.getByRole('button', { name: 'Make the board' }).click();
  await page.locator('.tb-scene').first().click();
  await expect(page.locator('.tb-note')).toContainText('She lies.');
  await page.locator('.tb-strip').getByRole('button', { name: 'Edit' }).click();
  await expect(page.locator('.tb-order li.guess')).toHaveCount(1);
  await page.locator('.tb-order li.guess select').selectOption('sea/deep');
  await expect(page.locator('.tb-order li.guess')).toHaveCount(0);
  const row = page.locator('.tb-order li').nth(1);
  await row.locator('summary').click();
  await expect(row.getByRole('group', { name: 'Effects' }).locator('[aria-pressed="true"]')).toHaveCount(3);
  await row.getByRole('button', { name: 'Roar' }).click();
  await row.getByRole('button', { name: 'Dice' }).click();
  await page.getByRole('button', { name: 'Done' }).click();
  await card(page, 'sea/deep').click();
  await expect(page.locator('.tb-tile.hand[data-fx="dice"]')).toBeVisible();
  await expect(page.locator('.tb-tile.hand[data-fx="roar"]')).toHaveCount(0);
});

test('a link from before boards were kept on the server still opens, to make one\'s own', async ({ page }) => {
  const old = { v: 1, id: 'shared', name: 'Friday', at: 0, themes: [], scenes: [{ id: '1', src: { ready: 'tavern/tavern' }, name: 'The Drunken Goat' }, { id: '2', src: { ready: 'dungeon/halls' } }] };
  await page.goto(`/table#night=${Buffer.from(JSON.stringify(old)).toString('base64url')}`);
  await expect(page.locator('.tb-scene').first()).toContainText('The Drunken Goat');
  await page.getByRole('button', { name: 'Make it yours' }).click();
  await expect(page.getByRole('button', { name: 'Make it yours' })).toHaveCount(0);
  await expect(page).toHaveURL(/\/table#night-/);
});

test('after Get ready, every scene, ambience and effect plays with the network off', async ({ page, context }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, '/table#dungeon');
  await page.locator('.tb-ready').click();
  await expect.poll(async () => (await table(page)).ready.kind, { timeout: 120_000 }).toBe('ok');
  await context.setOffline(true);
  for (const s of ['down', 'halls', 'moves', 'fight', 'boss', 'gold']) {
    await card(page, `dungeon/${s}`).click();
    await plays(page, `dungeon/${s}`);
    const n = await notes(page);
    await expect.poll(() => notes(page), { timeout: 8000 }).toBeGreaterThan(n);
    expect((await table(page)).error).toBeNull();
  }
  const heard = (await table(page)).heard;
  await page.locator('[data-fx="roar"]').click();
  await expect.poll(async () => (await table(page)).heard).toBeGreaterThan(heard);
});

test('phone, Arabic: the page fits, reads right to left and plays', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '/ar/table#desert');
  expect(await page.evaluate(() => [document.documentElement.dir, document.documentElement.scrollWidth])).toEqual(['rtl', 390]);
  await card(page, 'desert/souk').click();
  await plays(page, 'desert/souk');
});

test('the helper\'s page on a phone: every scene shows, with nothing over it, and a tap changes the scene for the table', async ({ page, browser }) => {
  await open(page);
  await card(page, 'tavern/tavern').click();
  await plays(page, 'tavern/tavern');
  await page.locator('.tb-invite').click();
  await page.locator('.tb-sheet .tb-go').first().click();
  const helper = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await helper.goto((await page.locator('.tb-address').nth(1).textContent())!);
  await expect(helper.locator('.tb-scene')).toHaveCount(6);
  const boxes = await helper.locator('.tb-scenes, .tb-heat, .tb-row, .tb-tiles').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [r.top, r.bottom, getComputedStyle(e).visibility] as const; }));
  expect(boxes.every(([, , v]) => v === 'visible')).toBe(true);
  for (let i = 1; i < boxes.length; i++) expect(boxes[i][0]).toBeGreaterThanOrEqual(boxes[i - 1][1]);
  await card(helper, 'tavern/brawl').click();
  await plays(page, 'tavern/brawl');
});

test('iPhone (WebKit): the first tap on a scene turns the sound on, or the round button does with one tap more', async ({ baseURL }) => {
  const { defaultBrowserType: _bt, ...iphone } = devices['iPhone 15'];
  const browser = await launch(webkit, { headless: true });
  const context = await browser.newContext({ ...iphone, baseURL });
  await silenceContext(context);
  try {
    const page = await context.newPage();
    await open(page);
    const tap = async (sel: string) => { const b = (await page.locator(sel).boundingBox())!; await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); };
    await tap('.tb-scene[data-scene="tavern/brawl"]');
    await page.waitForTimeout(1500);
    if (!(await table(page)).scene) await tap('.tb-scene[data-scene="tavern/brawl"]');
    await plays(page, 'tavern/brawl', 15_000);
  } finally { await context.close(); await browser.close(); }
});
