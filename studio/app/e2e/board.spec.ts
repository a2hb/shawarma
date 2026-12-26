// A person's own game table in the app. One request makes a SET: one track whose arrange has a section for each
// scene ("// scene: Tavern - warm, slow"). A track with scenes gets a Board: the same room as on /table with the
// person's scenes in it. A tap changes the scene at the next bar line, each with its own clock; what lands while it
// plays waits for a tap. What sounds is read from the runtime (the notes it reports), not from the buttons. The fake
// AI writes the set (server/src/ai/fakeBoard.ts): one bar a second, and a synth of its own in each scene (Tavern
// triangle, Travel sine, Fight sawtooth, Boss square). The public page is e2e/table.spec.ts; the board by link and
// the player link are e2e-hosted/board.spec.ts.
import fs from 'node:fs';
import path from 'node:path';
import { devices, expect, test, webkit, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { silenceContext } from './silence';
import { fromMore } from './panels';
import { launch } from './browsers';

const NAMES = ['Tavern', 'Travel', 'Fight', 'Boss', 'Rest'];
const SET = `setcpm(60)

const tavernDrums = s("bd ~ sd ~")
const tavern = stack(tavernDrums, note("c3 e3 g3 e3").s("triangle").gain(.4))
const travelDrums = s("hh*4")
const travel = stack(travelDrums, note("d4 f4 a4 f4").s("sine").gain(.4))
const fightDrums = s("bd*4, hh*8")
const fight = stack(fightDrums, note("e2 e2 g2 e2").s("sawtooth").gain(.25))
const bossDrums = s("bd bd sd bd")
const boss = stack(bossDrums, note("c2 c2 eb2 c2").s("square").gain(.2))
const rest = note("g3 ~ b3 ~").s("sine").gain(.3)

arrange(
  [4, tavern],   // scene: Tavern - warm, slow
  [4, travel],   // scene: Travel - light, walking
  [4, fight],    // scene: Fight - fast drums
  [4, boss],     // scene: Boss - dark, heavy
  [4, rest],     // scene: Rest - soft, quiet
)
`;
const PLAIN = `setcpm(60)
const drums = s("bd sd")
arrange(
  [4, drums],   // intro
  [4, drums],   // groove
)
`;
type Hap = { begin: number; end: number; value: Record<string, string | number> };
const editorCode = (page: Page) => page.evaluate(() => (window as any).__editor.current.getCode() as string);
const started = (page: Page) => page.evaluate(() => Boolean((window as any).__runtime?.started));
type Listed = { id: string; name: string };
const tracks = async (request: APIRequestContext) => (await (await request.get('/api/projects')).json()) as Listed[];
const stored = async (request: APIRequestContext, id: string) => (await (await request.get(`/api/projects/${id}`)).json()) as { code: string; versions: { source?: string }[]; chat: { role: string; text?: string }[] };
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
};

/** Every note the runtime reports for `ms`, once each. */
async function heard(page: Page, ms: number): Promise<Hap[]> {
  const seen = new Map<string, Hap>();
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const haps = await page.evaluate(() => (window as any).__runtime.lastHaps as Hap[]);
    for (const h of haps) seen.set(`${h.begin}|${JSON.stringify(h.value)}`, h);
    await page.waitForTimeout(25);
  }
  return [...seen.values()];
}
const synths = (haps: Hap[]) => [...new Set(haps.map((h) => h.value.s).filter((s) => ['triangle', 'sine', 'sawtooth', 'square'].includes(String(s))))].sort();
const isDrum = (h: Hap) => ['bd', 'sd', 'hh'].includes(String(h.value.s));
/** The scene that sounds now, by its synth: only that scene's notes for a second. */
async function expectSounds(page: Page, synth: string, what: string) {
  await expect.poll(async () => synths(await heard(page, 900)).join(), { message: `${what}: only this scene's notes sound`, timeout: 12_000 }).toBe(synth);
}
type Table = { scene: string | null; next: string | null; strength: number; error: string | null };
const table = (page: Page) => page.evaluate(() => (window as any).__table as Table);
const board = (page: Page) => page.locator('.tb');
const scenes = (within: Locator) => within.getByRole('group', { name: 'Scenes', exact: true }).getByRole('button');
const scene = (within: Locator, name: string) => scenes(within).filter({ hasText: name });
/** The scene that plays, by its place in the set. */
const plays = (page: Page, index: number, timeout = 20_000) => expect.poll(async () => (await table(page))?.scene?.split('/').at(-1), { timeout }).toBe(String(index));
const shownBoard = (page: Page, timeout = 15_000) => expect(page.locator('.work .tb')).toBeVisible({ timeout });
async function moreItems(page: Page): Promise<string[]> {
  await page.locator('.more-button').click();
  const items = (await page.getByRole('menu').getByRole('menuitem').locator('strong').allTextContents()).map((x) => x.trim());
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  return items;
}

async function makeTrack(request: APIRequestContext, tag: string, code = SET) {
  const name = `board-${tag}-${Date.now()}-${Math.round(Math.random() * 1e4)}`;
  const { id } = await (await request.post('/api/projects', { data: { name, code } })).json() as { id: string };
  return { id, name };
}
async function openLaptop(page: Page, request: APIRequestContext, tag: string, opts: { code?: string; path?: string; width?: number; height?: number } = {}) {
  await page.setViewportSize({ width: opts.width ?? 1440, height: opts.height ?? 900 });
  await request.put('/api/view', { data: { showCode: false } });
  const track = await makeTrack(request, tag, opts.code);
  await page.goto(opts.path ?? '/');
  await page.locator('.sidebar, nav').getByRole('button', { name: new RegExp(`^${track.name}`) }).first().click();
  await expect.poll(() => editorCode(page)).toBe(opts.code ?? SET);
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  return track;
}

// a track with scenes opens on its Board tab, so this spec's tracks go to the trash when a test ends: the specs after
// this one open the app on a track of theirs, with the editor on screen (their tracks are never touched here)
test.afterEach(async ({ request }) => {
  await request.put('/api/view', { data: { showCode: true } });
  for (const p of await tracks(request)) if (/^(board-|Music for our Friday game)/.test(p.name)) await request.delete(`/api/projects/${p.id}`);
});

test('laptop: one request from the question makes a set; the Board tab opens with a button for each scene; a tap changes the scene at the next bar line and the sound changes', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await request.put('/api/view', { data: { showCode: false } });
  // (the question over an open track: "New track". The other specs' tracks stay as they are)
  const open = await makeTrack(request, 'before', PLAIN);
  const chats: Record<string, unknown>[] = [];
  page.on('request', (r) => { if (r.method() === 'POST' && /\/api\/projects\/[^/]+\/chat$/.test(r.url())) chats.push(r.postDataJSON() as Record<string, unknown>); });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${open.name}`) }).click();
  await expect.poll(() => editorCode(page)).toBe(PLAIN);
  await page.getByRole('button', { name: 'New track', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'What do you want to hear?' })).toBeVisible();
  // the way to a board is a tap of the person's own (the Game night board card): the app says "board", nothing is read
  // from the words. Its panel only: the scenes as chips (Tavern, Travel, Fight, Boss, Rest), ideas to add, one button
  await page.getByRole('button', { name: /^Game night board/ }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Which scenes does your game need?' })).toBeVisible();
  await expect(page.locator('#ask-words')).toHaveCount(0);
  const chips = page.getByRole('group', { name: 'Scenes' });
  await expect(chips.locator('.scene-chip')).toHaveText(['Tavern', 'Travel', 'Fight', 'Boss', 'Rest']);
  await expect(page.getByText('One request makes every scene. Each scene loops; tap another to switch.')).toBeVisible();
  // a scene comes off at a tap, and "Add scene" brings it back
  await chips.getByRole('button', { name: 'Remove Rest' }).click();
  await expect(chips.locator('.scene-chip')).toHaveCount(4);
  await chips.getByRole('button', { name: 'Add scene' }).click();
  await chips.getByRole('textbox', { name: 'Scene name' }).fill('Rest');
  await chips.getByRole('textbox', { name: 'Scene name' }).press('Enter');
  await expect(chips.locator('.scene-chip')).toHaveText(['Tavern', 'Travel', 'Fight', 'Boss', 'Rest']);
  await expect(page.getByRole('group', { name: 'Ideas:' }).getByRole('button')).toHaveText(['Dungeon', 'Market', 'Victory', 'Sad moment']);
  await shot(page, 'laptop-1-ask-board');
  await page.getByRole('button', { name: 'Make the board' }).click();

  // one ordinary reply: the request once, with the app's intent; the change is kept by itself
  await expect(page.locator('.msg.user')).toContainText('Music for our Friday game');
  const made = (await tracks(request)).find((p) => p.name.startsWith('Music for our Friday game'))!;
  expect(made).toBeTruthy();
  await expect.poll(async () => (await stored(request, made.id)).code, { timeout: 30_000 }).toBe(SET);
  expect(chats).toHaveLength(1);
  expect(chats[0]).toMatchObject({ message: 'Music for our Friday game: tavern, travel, fight, boss, rest', intent: 'board' });
  expect((await stored(request, made.id)).versions.filter((v) => v.source === 'ai')).toHaveLength(1);
  await expect(page.locator('.msg.user')).toHaveCount(1);
  await expect(page.getByRole('region', { name: 'New version' })).toBeVisible({ timeout: 15_000 });   // the one review bar, with Undo
  await expect(page.locator('.msg.ai').last()).toContainText('Five scenes in one sound world.');

  // the Board is the track panel's main view: the room with a card for each scene
  await shownBoard(page);
  const items = await moreItems(page);
  expect(items[0]).toBe('Board');
  await expect(scenes(board(page))).toHaveCount(5);
  await expect(scene(board(page), 'Tavern')).toContainText('warm, slow');
  // local mode has no share links: no other device and no player link (hosted: e2e-hosted/board.spec.ts)
  await expect(board(page).getByRole('button', { name: 'Open on another device' })).toHaveCount(0);
  await expect(board(page).locator('.tb-invite')).toHaveCount(0);

  await scene(board(page), 'Fight').click();
  await plays(page, 2);
  await expect(scene(board(page), 'Fight')).toHaveAttribute('aria-pressed', 'true');
  await expectSounds(page, 'sawtooth', 'Fight');
  await shot(page, 'laptop-2-board-fight');
  // one tap, no gap: Fight sounds until Boss does
  await scene(board(page), 'Boss').click();
  const during = heard(page, 3000);
  await plays(page, 3);
  const haps = await during;
  const boss = haps.filter((h) => h.value.s === 'square'), fight = haps.filter((h) => h.value.s === 'sawtooth');
  expect(boss.length).toBeGreaterThan(0);
  expect(Math.max(-1, ...fight.map((h) => h.begin)), 'no Fight note starts after Boss is in').toBeLessThan(Math.min(...boss.map((h) => h.begin)) + 0.3);
  await expectSounds(page, 'square', 'Boss');
  // Off fades and stops; Space starts the last scene again, 1 is the first scene
  await board(page).getByRole('button', { name: 'Fade out' }).click();
  await expect.poll(async () => (await table(page)).scene, { timeout: 8000 }).toBeNull();
  await expect.poll(async () => (await heard(page, 700)).length === 0 || !(await started(page)), { timeout: 10_000 }).toBe(true);
  await page.locator('body').press('1');
  await plays(page, 0);
  await expectSounds(page, 'triangle', 'Tavern');
  await page.locator('body').press('Space');
  await expect.poll(async () => (await table(page)).scene, { timeout: 8000 }).toBeNull();
});

test('laptop: a private note and a theme are kept next to the track, never in its code', async ({ page, request }) => {
  const track = await openLaptop(page, request, 'notes');
  await shownBoard(page);
  await board(page).getByRole('button', { name: 'Order and notes' }).click();
  await board(page).getByRole('textbox', { name: 'Your note for Boss' }).fill('She was the innkeeper all along');
  await board(page).getByRole('button', { name: 'Move Tavern down' }).click();
  await board(page).getByRole('dialog').getByRole('button', { name: 'Done' }).click();
  await expect(scenes(board(page)).first()).toContainText('Travel');
  await scene(board(page), 'Boss').click();
  await plays(page, 3);
  await expect(board(page).locator('.tb-note')).toContainText('She was the innkeeper all along');
  await board(page).getByRole('button', { name: 'Add a theme' }).click();
  await board(page).getByRole('dialog').getByRole('textbox').fill('The Lady of Ash');
  await board(page).getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(board(page).locator('.tb-theme-name')).toContainText('The Lady of Ash');
  await page.waitForTimeout(1500);
  expect((await stored(request, track.id)).code).toBe(SET);
  await page.reload();
  await expect(board(page).locator('.tb-theme-name')).toContainText('The Lady of Ash', { timeout: 30_000 });
  await expect(scenes(board(page)).first()).toContainText('Travel');
});

test('laptop: "Change this scene" opens the chat with the scene named; the change is a normal reply that changes only that scene; /board makes a set from the chat', async ({ page, request }) => {
  const track = await openLaptop(page, request, 'change');
  const chats: Record<string, unknown>[] = [];
  page.on('request', (r) => { if (r.method() === 'POST' && /\/api\/projects\/[^/]+\/chat$/.test(r.url())) chats.push(r.postDataJSON() as Record<string, unknown>); });
  await scene(board(page), 'Boss').click();
  await plays(page, 3);
  await board(page).getByRole('button', { name: 'Change this scene' }).click();
  const box = page.locator('.composer textarea');
  await expect(box).toHaveValue('In the scene “Boss”: ');
  await expect(box).toBeFocused();
  await box.pressSequentially('darker and lower');
  await page.locator('.composer .send').click();
  await expect(page.getByRole('region', { name: 'New version' })).toBeVisible({ timeout: 30_000 });
  const after = await editorCode(page);
  const changed = after.split('\n').filter((l, i) => l !== SET.split('\n')[i]);
  expect(changed, 'only the Boss scene changed').toEqual(['const boss = stack(bossDrums, note("c1 c1 eb1 c1").s("square").lpf(400).gain(.2))']);
  expect(chats.at(-1)).toMatchObject({ message: 'In the scene “Boss”: darker and lower', intent: 'board' });
  // the reply's parts are not played as they are written: that took the table's place
  expect(chats.at(-1)!.steps, 'no parts asked for while the table plays').toBeUndefined();
  await expect.poll(async () => (await stored(request, track.id)).code).toBe(after);
  // the old Boss goes on: the new one waits for a tap
  await plays(page, 3);
  // still a set of five, and the board is still there
  await fromMore(page, 'Board');
  await shownBoard(page);
  await expect(scenes(board(page))).toHaveCount(5);
  await page.locator('.review-bar').getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => editorCode(page)).toBe(SET);
  // nor does Undo play the track over it
  await page.waitForTimeout(2500);
  await plays(page, 3, 1000);

  // from the chat of a track with no scenes: /board and the scenes
  const plain = await makeTrack(request, 'slash', PLAIN);
  await page.reload();
  await page.locator('.sidebar, nav').getByRole('button', { name: new RegExp(`^${plain.name}`) }).first().click();
  await expect.poll(() => editorCode(page)).toBe(PLAIN);
  await expect(page.locator('.tb')).toHaveCount(0);
  expect(await moreItems(page)).not.toContain('Board');
  await page.locator('.composer textarea').fill('/board tavern, travel, fight, boss, rest');
  await page.locator('.composer .send').click();
  await expect.poll(() => editorCode(page), { timeout: 30_000 }).toBe(SET);
  await shownBoard(page);
  await expect(scenes(board(page))).toHaveCount(5);
  expect(chats.at(-1)).toMatchObject({ message: '/board tavern, travel, fight, boss, rest' });
  expect((await stored(request, plain.id)).chat.filter((m) => m.role === 'user').map((m) => m.text)).toEqual(['/board tavern, travel, fight, boss, rest']);
});

test('a track with no scenes shows no Board: no tab on a laptop, no way in on a phone', async ({ page, request }) => {
  await openLaptop(page, request, 'plain', { code: PLAIN });
  await expect(page.getByRole('region', { name: 'Player', exact: true })).toBeVisible();
  expect(await moreItems(page)).not.toContain('Board');
  await expect(page.locator('.tb')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.composer .play-bar')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.board-dock')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open the board' })).toHaveCount(0);
});

test('phone: the table is a screen of its own over the chat; big cards, tabs under the thumb; Change this scene goes to the chat', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await request.put('/api/view', { data: { showCode: false } });
  const track = await makeTrack(request, 'phone');
  await page.goto('/');
  await page.locator('.phone-bar .phone-round').click();
  await page.locator('.phone-tracks').getByRole('button', { name: new RegExp(`^${track.name}`) }).click();
  await expect.poll(() => editorCode(page)).toBe(SET);
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  const dock = page.locator('.composer .board-dock');
  await dock.getByRole('button', { name: 'Open the board' }).click();
  const sheet = page.getByRole('dialog', { name: `Board: ${track.name}` });
  await expect(scenes(sheet)).toHaveCount(5);
  for (const b of await scenes(sheet).all()) { const r = (await b.boundingBox())!; expect(r.height).toBeGreaterThanOrEqual(88); expect(r.width).toBeGreaterThanOrEqual(150); }
  for (const b of [...await sheet.locator('.tb-tabs button').all(), ...await sheet.locator('.tb-heat button').all(), sheet.locator('.tb-round')]) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await scene(sheet, 'Tavern').click();
  await plays(page, 0);
  await expectSounds(page, 'triangle', 'Tavern');
  await scene(sheet, 'Fight').click();
  await plays(page, 2);
  await expectSounds(page, 'sawtooth', 'Fight');
  await shot(page, 'phone-2-board');
  await sheet.getByRole('button', { name: 'Change this scene' }).click();
  await expect(sheet).toBeHidden();
  await expect(page.locator('.composer textarea')).toHaveValue('In the scene “Fight”: ');
  await plays(page, 2);
  await page.locator('.composer textarea').fill('');
  await dock.getByRole('button', { name: 'Open the board' }).click();
  await sheet.getByRole('button', { name: 'Fade out' }).click();
  await expect.poll(async () => (await table(page)).scene, { timeout: 8000 }).toBeNull();
});

test('Arabic: the board reads right to left and plays', async ({ page, request }) => {
  await openLaptop(page, request, 'ar', { path: '/ar' });
  await shownBoard(page);
  const group = board(page).getByRole('group', { name: 'المشاهد' }).getByRole('button');
  await expect(group).toHaveCount(5);
  const [one, two] = [(await group.nth(0).boundingBox())!, (await group.nth(1).boundingBox())!];
  expect(one.x).toBeGreaterThan(two.x);
  await group.filter({ hasText: 'Boss' }).click();
  await plays(page, 3);
  await expectSounds(page, 'square', 'Boss');
  await board(page).getByRole('button', { name: 'غيّر هذا المشهد' }).click();
  await expect(page.locator('.composer textarea')).toHaveValue('في مشهد «Boss»: ');
});

// Tap to hear it"), and its starter was not heard during the wait: the tap on Send landed on the page, and the
// player (a cross-origin frame) may start its sound only from a tap of its own (runtime/client.ts primeOver). The
// player's see-through frame now lies over the question screen's Send, so that tap counts for its sound.
test('iPhone (WebKit): the board asked for from the question screen plays by itself when made; no "Tap to hear it"', async ({ request, baseURL }) => {
  const { defaultBrowserType: _bt, ...iphone } = devices['iPhone 15'];
  const browser = await launch(webkit, { headless: true });
  await request.put('/api/view', { data: { showCode: false } });
  for (const p of await tracks(request)) await request.delete(`/api/projects/${p.id}`);   // the question screen, as a new account
  const context = await browser.newContext({ ...iphone, baseURL });
  await silenceContext(context);
  try {
    const page = await context.newPage();
    await page.goto('/');
    await page.getByRole('button', { name: /^Game night board/ }).tap();
    await expect(page.getByRole('heading', { level: 2, name: 'Which scenes does your game need?' })).toBeVisible();
    await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
    const send = page.getByRole('button', { name: 'Make the board', exact: true });
    // the player lies over Send until its first tap
    await expect.poll(async () => {
      const [f, b] = [await page.locator('.runtime-frame.prime').boundingBox(), await send.boundingBox()];
      return Boolean(f && b && Math.abs(f.x - b.x) < 1 && Math.abs(f.y - b.y) < 1);
    }, { timeout: 10_000 }).toBe(true);
    const b = (await send.boundingBox())!;
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    await expect(page.locator('.msg.user')).toContainText('Music for our Friday game');
    await expect.poll(() => started(page), { timeout: 30_000 }).toBe(true);
    await expect(page.locator('.player-change-text > span')).not.toHaveText('Kept. Tap to hear it');
    await expect(page.locator('.unlock-note')).toBeHidden();
    await shot(page, 'iphone-board-plays-when-made');
  } finally {
    await context.close();
    await browser.close();
    await request.put('/api/view', { data: { showCode: true } });
  }
});
