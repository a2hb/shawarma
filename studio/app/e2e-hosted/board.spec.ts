// The game-night scene board on the hosted product. A new Free account asks for a board on the question screen: one
// reply, one free change. Playing and switching scenes is free for everyone (also with no free change left, and
// signed out). "Open on another device" gives the track's share link with ?board=1: the room alone, dark, for a
// tablet on the game table (1024x768), which plays by itself. "Invite players" gives a link where every browser
// changes at the same bar. What sounds is read from the song runtime. The local-mode spec (e2e/board.spec.ts) covers
// the switch at the bar line, the quick switches and "Change this scene". BOARD_SHOTS=<dir> saves the screenshots.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Browser, type Locator, type Page } from './fixtures';
import { oidcPort } from './env';
import { seededBudgets, sql } from './phoneKit';

type Hap = { begin: number; value: Record<string, string | number> };
const SHOTS = process.env.BOARD_SHOTS;
async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}
async function heard(page: Page, ms: number): Promise<Hap[]> {
  const seen = new Map<string, Hap>();
  const until = Date.now() + ms;
  while (Date.now() < until) {
    for (const h of await page.evaluate(() => (window as any).__runtime.lastHaps as Hap[])) seen.set(`${h.begin}|${JSON.stringify(h.value)}`, h);
    await page.waitForTimeout(25);
  }
  return [...seen.values()];
}
const synths = (haps: Hap[]) => [...new Set(haps.map((h) => h.value.s).filter((s) => ['triangle', 'sine', 'sawtooth', 'square'].includes(String(s))))].sort();
const expectSounds = (page: Page, synth: string, what: string) =>
  expect.poll(async () => synths(await heard(page, 900)).join(), { message: `${what}: only this scene's notes sound`, timeout: 15_000 }).toBe(synth);
const scenes = (within: Locator) => within.getByRole('group', { name: 'Scenes', exact: true }).getByRole('button');
const sceneOf = (within: Locator, name: string) => scenes(within).filter({ hasText: name });
type Table = { scene: string | null; startMs: number; strength: number };
const table = (page: Page) => page.evaluate(() => (window as any).__table as Table);
const plays = (page: Page, index: number, timeout = 30_000) => expect.poll(async () => (await table(page))?.scene?.split('/').at(-1), { timeout }).toBe(String(index));
const quiet = async (page: Page) => { await page.locator('.tb').getByRole('button', { name: 'Fade out' }).click(); await expect.poll(async () => (await table(page)).scene, { timeout: 10_000 }).toBeNull(); };
const started = (page: Page) => page.evaluate(() => Boolean((window as any).__runtime?.started));
const status = (page: Page) => page.evaluate(async () => (await (await fetch('/api/billing/status')).json()) as { plan: string; freeReplies?: { total: number; left: number } });
const fresh = async (browser: Browser, viewport = { width: 1440, height: 900 }) => (await browser.newContext({ viewport })).newPage();

// the board request is a free reply: room for it in the shared daily budget, then back to the seeded budgets
test.beforeAll(async () => { await sql(`update daily_budgets set daily_usd = 1000 where pool in ('free', 'global')`); });
test.afterAll(seededBudgets);

test('a Free account makes a board with one free change; scenes play and switch for free; the link opens the board on a tablet, dark, and it plays by itself', async ({ browser }) => {
  test.setTimeout(240_000);
  const page = await fresh(browser);
  await page.addInitScript(() => {
    const w = window as unknown as { umami: unknown; __sent: [string, unknown][] };
    w.__sent = [];
    w.umami = { track: (event: string, data?: unknown) => { w.__sent.push([event, data]); }, identify: () => {} };
  });
  const chats: Record<string, unknown>[] = [];
  page.on('request', (r) => { if (r.method() === 'POST' && /\/api\/projects\/[^/]+\/chat$/.test(r.url())) chats.push(r.postDataJSON() as Record<string, unknown>); });
  await page.goto('/');
  await page.getByRole('link', { name: /Continue with Google/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill(`e2e-board-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Name' }).fill('Game Master');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
  // a new account: the question. Its Game night board card shows the scenes and one button
  await expect(page.getByRole('heading', { level: 1, name: 'What do you want to hear?' })).toBeVisible({ timeout: 30_000 });
  const before = await status(page);
  expect(before.plan).toBe('free');
  const total = before.freeReplies!.total;
  expect(before.freeReplies!.left).toBe(total);
  await page.getByRole('button', { name: /^Game night board/ }).click();
  await expect(page.getByRole('group', { name: 'Scenes' }).locator('.scene-chip')).toHaveText(['Tavern', 'Travel', 'Fight', 'Boss', 'Rest']);
  await page.getByRole('button', { name: 'Make the board' }).click();

  // one request, one reply, one free change; the set is kept by itself and its board is on screen
  await expect(page.locator('.work .tb')).toBeVisible({ timeout: 60_000 });
  const board = page.locator('.tb');
  await expect(scenes(board)).toHaveCount(5);
  expect(chats).toHaveLength(1);
  expect(chats[0]).toMatchObject({ intent: 'board', message: 'Music for our Friday game: tavern, travel, fight, boss, rest' });
  await expect.poll(async () => (await status(page)).freeReplies!.left, { timeout: 15_000 }).toBe(total - 1);
  await expect(page.locator('.msg.user')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sent: [string, { scenes?: string }][] }).__sent.filter(([e]) => e === 'board-made').map(([, d]) => d?.scenes))).toEqual(['5']);
  await expect(board.getByRole('button', { name: 'Change this scene' })).toBeEnabled();
  await board.getByRole('button', { name: 'Change this scene' }).click();
  await expect(page.locator('.composer textarea')).toHaveValue('In the scene “Tavern”: ');
  await page.locator('.composer textarea').fill('');
  await expect(page.locator('.work .tb')).toBeVisible();

  // playing and switching costs nothing: no chat request, the free changes stay where they are
  await sceneOf(board, 'Fight').click();
  await plays(page, 2);
  await expectSounds(page, 'sawtooth', 'Fight');
  await sceneOf(board, 'Boss').click();
  await plays(page, 3);
  await expectSounds(page, 'square', 'Boss');
  await board.locator('[data-strength="4"]').click();
  await expect(board.locator('[data-strength="4"]')).toHaveAttribute('aria-pressed', 'true');
  expect(chats).toHaveLength(1);
  expect((await status(page)).freeReplies!.left).toBe(total - 1);
  await shoot(page, 'hosted-laptop-1-board-boss');
  // ...also with every free change used: the board plays on, with no paywall over it
  await quiet(page);
  const sentBefore = await page.evaluate(() => (window as unknown as { __sent: [string, Record<string, string> | undefined][] }).__sent);
  await sql(`update users set free_taste_replies = $1 where email like 'e2e-board-%'`, [total]);
  await page.reload();
  await expect(page.locator('.work .tb')).toBeVisible({ timeout: 30_000 });
  expect((await status(page)).freeReplies!.left).toBe(0);
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  await sceneOf(board, 'Tavern').click();
  await plays(page, 0);
  await expectSounds(page, 'triangle', 'Tavern, with no free change left');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // ...and "Change this scene" says the truth: the box is off under the limit card, so the board says why and the day
  // the next free changes come, in the limit card's words
  await board.getByRole('button', { name: 'Change this scene' }).click();
  await expect(board.getByRole('dialog').getByRole('status')).toHaveText(new RegExp(`^You've used your ${total} free changes for this week\\. ${total} new free changes come on \\w+day, \\w+ \\d+\\.$`));
  await expect(page.locator('.composer .chat-limit.free-limit')).toBeVisible();
  await shoot(page, 'hosted-laptop-1b-board-change-at-limit');
  await page.keyboard.press('Escape');
  await sceneOf(board, 'Travel').click();
  await plays(page, 1);
  await quiet(page);

  // Open on another device: what it does is said first; the link is made by a tap, and it is the share link's board
  await board.getByRole('button', { name: 'Open on another device' }).click();
  const panel = board.getByRole('dialog').getByRole('region', { name: 'Open on another device' });
  await expect(panel).toContainText('Anyone with the link can play it.');
  await expect(panel).toContainText('Each device plays its own sound. A tap here does not change the other device.');
  await expect(panel.locator('.tb-address')).toHaveCount(0);
  await shoot(page, 'hosted-laptop-2-other-device-ask');
  await panel.getByRole('button', { name: 'Make the link' }).click();
  const link = panel.locator('.tb-address');
  await expect(link).toHaveText(/\/s\/[a-km-np-z2-9]{6,12}\?board=1$/, { timeout: 15_000 });
  const url = (await link.textContent())!;
  // a first share like any other: the account gets its made-up public name with it, so a later "Share this track" on
  // the track says "Shown as “by …”" with "Change the name", not "Add a name"
  const shareId = /\/s\/([^?]+)\?/.exec(url)![1];
  expect((await sql('select u.nickname from shares s join users u on u.id = s.owner_id where s.id = $1', [shareId]))[0].nickname).toMatch(/^\S.+\d+$/);
  await expect(panel.getByRole('button', { name: 'Copy link' })).toBeVisible();
  await shoot(page, 'hosted-laptop-3-other-device-link');
  expect(await page.evaluate(() => (window as unknown as { __sent: [string][] }).__sent.filter(([e]) => e === 'board-other-device').length)).toBe(1);
  const events = [...sentBefore, ...await page.evaluate(() => (window as unknown as { __sent: [string, Record<string, string> | undefined][] }).__sent)].filter(([e]) => /^(scene-|table-|board-)/.test(e));
  expect(events.map(([e]) => e)).toEqual(expect.arrayContaining(['board-made', 'board-other-device']));
  // nothing personal in them: a scene's place, a step, a count
  expect(events.every(([, d]) => !d || Object.values(d).every((v) => /^[a-z0-9]{1,8}$/.test(v)))).toBe(true);
  await page.keyboard.press('Escape');

  // the tablet on the game table: signed out, landscape 1024x768, the dark look, nothing but the board
  const tablet = await fresh(browser, { width: 1024, height: 768 });
  await tablet.goto(url);
  const alone = tablet.locator('.tb-alone');
  await expect(scenes(alone)).toHaveCount(5, { timeout: 30_000 });
  await expect(alone.getByRole('button', { name: 'Change this scene' })).toHaveCount(0);
  await expect(alone.getByRole('button', { name: 'Open on another device' })).toHaveCount(0);
  await expect(tablet.locator('.song-code, .composer, .sidebar')).toHaveCount(0);
  for (const b of await scenes(alone).all()) {
    const r = (await b.boundingBox())!;
    expect(r.height).toBeGreaterThanOrEqual(120);
    expect(r.width).toBeGreaterThanOrEqual(180);
    expect(r.y + r.height).toBeLessThanOrEqual(768);
  }
  expect(await tablet.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight])).toEqual([1024, 768]);
  await tablet.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  await shoot(tablet, 'tablet-1-board-by-link');
  await sceneOf(alone, 'Boss').click();
  await plays(tablet, 3);
  await expectSounds(tablet, 'square', 'Boss on the tablet');
  // each device plays by itself with this link: the laptop is still silent
  expect((await table(page)).scene).toBeNull();
  await quiet(tablet);

  // the same link in Arabic, right to left
  await tablet.goto(url.replace('/s/', '/ar/s/'));
  const ar = tablet.getByRole('group', { name: 'المشاهد' }).getByRole('button');
  await expect(ar).toHaveCount(5, { timeout: 30_000 });
  expect(await tablet.evaluate(() => document.documentElement.dir)).toBe('rtl');
  expect((await ar.nth(0).boundingBox())!.x).toBeGreaterThan((await ar.nth(1).boundingBox())!.x);
  await shoot(tablet, 'tablet-3-board-by-link-arabic');

  // the link on a phone: nothing wider than the screen
  await tablet.setViewportSize({ width: 390, height: 844 });
  await tablet.goto(url);
  await expect(scenes(alone)).toHaveCount(5, { timeout: 30_000 });
  expect(await tablet.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shoot(tablet, 'phone-7-board-by-link');

  // the player link: a phone with no account hears the same scene, from the same moment, and follows a change
  await tablet.setViewportSize({ width: 1024, height: 768 });
  await board.locator('.tb-invite').click();
  await board.getByRole('dialog').getByRole('button', { name: 'Open the player link' }).click();
  const join = (await board.getByRole('dialog').locator('.tb-address').first().textContent())!;
  await page.keyboard.press('Escape');
  await sceneOf(board, 'Fight').click();
  await plays(page, 2);
  const player = await fresh(browser, { width: 390, height: 844 });
  await player.goto(join);
  await player.getByRole('button', { name: 'Join the table' }).click();
  await plays(player, 2);
  await sceneOf(board, 'Rest').click();
  await plays(page, 4);
  await plays(player, 4);
  expect(Math.abs((await table(player)).startMs - (await table(page)).startMs), 'the change is heard within a quarter second').toBeLessThan(250);
  await quiet(page);
  await expect.poll(async () => (await table(player)).scene, { timeout: 10_000 }).toBeNull();

  // the link is the share's: stopped in Share, the board is gone too
  const stopped = await page.evaluate(async () => {
    const projects = await (await fetch('/api/projects')).json() as { id: string }[];
    return (await fetch(`/api/projects/${projects[0].id}/share`, { method: 'DELETE' })).status;
  });
  expect(stopped).toBe(200);
  await tablet.goto(url);
  await expect(tablet.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 });
  await expect(tablet.locator('.tb-scene')).toHaveCount(0);
});

test('a shared track with no scenes has no board: its ?board=1 address goes to the track\'s page', async ({ browser }) => {
  const page = await fresh(browser);
  await page.goto('/');
  await page.getByRole('link', { name: /Continue with Google/ }).first().click();
  await page.getByRole('textbox', { name: 'Email' }).fill(`e2e-noboard-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Name' }).fill('Plain Person');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'What do you want to hear?' })).toBeVisible({ timeout: 30_000 });
  const id = await page.evaluate(async () => {
    const json = { 'content-type': 'application/json' };
    const made = await (await fetch('/api/projects', { method: 'POST', headers: json, body: JSON.stringify({ name: 'Plain beat', code: 'setcpm(60)\ns("bd sd")\n' }) })).json() as { id: string };
    const shared = await (await fetch(`/api/projects/${made.id}/share`, { method: 'POST', headers: json, body: JSON.stringify({ update: false, noNickname: true }) })).json() as { share: { id: string } };
    return shared.share.id;
  });
  expect(id).toMatch(/^[a-km-np-z2-9]{6,12}$/);
  // the app shows no Board for it
  await page.reload();
  // (the panel's More is there either way)
  await expect(page.locator('.work .more-button')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.tb')).toHaveCount(0);
  await page.locator('.more-button').click();
  await expect(page.getByRole('menu').getByRole('menuitem', { name: /^Board/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  const visitor = await fresh(browser, { width: 1024, height: 768 });
  await visitor.goto(`/s/${id}?board=1`);
  await expect(visitor).toHaveURL(new RegExp(`/s/${id}$`), { timeout: 30_000 });
  await expect(visitor.getByRole('heading', { level: 1, name: 'Plain beat' })).toBeVisible();
  await expect(visitor.locator('.tb')).toHaveCount(0);
});

test('a board\'s shared track: its page offers the board and the friend\'s taps (the scenes stay); the board by link can be reported; taken down, it is gone', async ({ browser }) => {
  test.setTimeout(180_000);
  const SET = `setcpm(60)

const tavernDrums = s("bd ~ sd ~")
const tavern = stack(tavernDrums, note("c3 e3 g3 e3").s("triangle").gain(.4))
const fight = stack(s("bd*4, hh*8"), note("e2 e2 g2 e2").s("sawtooth").gain(.25))
const rest = note("g3 ~ b3 ~").s("sine").gain(.3)

arrange(
  [4, tavern],   // scene: Tavern - warm, slow
  [4, fight],    // scene: Fight - fast drums
  [4, rest],     // scene: Rest - soft, quiet
)
`;
  const maker = await fresh(browser);
  await maker.goto('/');
  await maker.getByRole('link', { name: /Continue with Google/ }).first().click();
  await expect(maker).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await maker.getByRole('textbox', { name: 'Email' }).fill(`e2e-boardshare-${Date.now()}@example.com`);
  await maker.getByRole('textbox', { name: 'Name' }).fill('Game Master');
  await maker.getByRole('button', { name: 'Sign in as this person' }).click();
  await expect(maker.getByRole('heading', { level: 1, name: 'What do you want to hear?' })).toBeVisible({ timeout: 30_000 });
  const id = await maker.evaluate(async (code) => {
    const json = { 'content-type': 'application/json' };
    const made = await (await fetch('/api/projects', { method: 'POST', headers: json, body: JSON.stringify({ name: 'Friday game', code }) })).json() as { id: string };
    const shared = await (await fetch(`/api/projects/${made.id}/share`, { method: 'POST', headers: json, body: JSON.stringify({ update: false, noNickname: true }) })).json() as { share: { id: string } };
    return shared.share.id;
  }, SET);

  // a friend on the track's page (a phone): Play, the taps of "Pass the track", and "Open the board"
  const friend = await fresh(browser, { width: 390, height: 844 });
  await friend.goto(`/s/${id}`);
  await expect(friend.getByRole('heading', { level: 1, name: 'Friday game' })).toBeVisible({ timeout: 30_000 });
  const open = friend.getByRole('link', { name: 'Open the board', exact: true });
  await expect(open).toBeVisible();
  await expect(open).toHaveAttribute('href', new RegExp(`/s/${id}\\?board=1$`));
  // the taps are offered on a board's track too: every one keeps the scenes (studio/shared taps.test.ts); here a mute
  await expect(friend.locator('.pt-sum')).toBeVisible();
  // a friend's version made by taps still has its three scenes (the server makes it from the taps, never from the page)
  const sent = await friend.evaluate(async (share) => {
    const r = await fetch(`/api/shares/${share}/taps`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ taps: { muted: ['const:tavernDrums'], sounds: { 'const:rest': 'piano' }, tempo: 180 } }) });
    return { status: r.status, body: await r.json() as { version?: { code: string } } };
  }, id);
  expect(sent.status).toBe(200);
  expect(sent.body.version!.code.match(/\/\/ scene: /g)).toHaveLength(3);
  expect(sent.body.version!.code).toContain('arrange(');

  // the board by link: "Report this track" in its bar; the report arrives; the screen still does not scroll
  await friend.setViewportSize({ width: 1024, height: 768 });
  await open.click();
  await expect(friend).toHaveURL(new RegExp(`/s/${id}\\?board=1$`));
  const alone = friend.locator('.tb-alone');
  await expect(scenes(alone)).toHaveCount(3, { timeout: 30_000 });
  await alone.getByRole('button', { name: 'Report this track' }).click();
  const box = alone.getByRole('dialog', { name: 'Report this track' });
  await expect(box).toBeInViewport({ ratio: 1 });
  expect(await friend.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight])).toEqual([1024, 768]);
  await shoot(friend, 'tablet-4-board-report');
  await box.locator('textarea').fill('test report from the board');
  await box.getByRole('button', { name: 'Send report' }).click();
  await expect(alone.getByRole('status').filter({ hasText: 'Thanks. We’ll take a look.' })).toBeVisible();
  expect((await sql('select reason from share_reports where share_id = $1', [id])).map((r) => r.reason)).toEqual(['test report from the board']);

  // taken down after the report: the board by link is gone (as the track's page is), with nothing of the track
  await sql('update shares set taken_down_at = now() where id = $1', [id]);
  await friend.goto(`/s/${id}?board=1`);
  await expect(friend.getByRole('heading', { level: 1 })).toHaveText('This track isn’t shared any more', { timeout: 30_000 });
  await expect(friend.locator('.tb-scene')).toHaveCount(0);
  await friend.goto(`/s/${id}`);
  await expect(friend.getByRole('heading', { level: 1 })).toHaveText('This track isn’t shared any more', { timeout: 30_000 });
});
