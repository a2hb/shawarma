// "For games" (export/GameFiles.tsx, server render/gamePack.ts) with the real render worker: a paid account makes the
// game files in Downloads and the zip is right (equal layers, repeat points, the player); Free sees what it is and the
// wall; the phone's sheet; a shared page's way in; no screen is wider than its window at 390, 820 and 1440 in both
// languages. Screenshots when GAME_SHOTS names a folder.
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { findScenes } from '@shawarma/shared';
import { expect, test, type Page } from './fixtures';
import { databaseUrl, firstSong, oidcPort, prodUrl } from './env';
import { openPanel } from '../e2e/panels';

type PgClient = { connect(): Promise<void>; query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>; end(): Promise<void> };
const pg = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../server/package.json'))('pg') as {
  Client: new (o: { connectionString: string }) => PgClient;
};
async function sql(q: string, values: unknown[] = []) {
  const c = new pg.Client({ connectionString: databaseUrl });
  await c.connect();
  try { return (await c.query(q, values)).rows; } finally { await c.end(); }
}
async function signIn(page: Page, email: string, path_ = '/') {
  await page.goto(path_);
  await page.getByRole('link', { name: /Continue with Google|Google/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('textbox', { name: 'Name' }).fill('Game Person');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
}
const SHOTS = process.env.GAME_SHOTS;
async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), animations: 'disabled' });
}

/** Six parts that give three levels, with drawn sounds only (this server's render worker has no drum recordings). */
const SIX = `setcpm(26)
const kick = note("c1*4").s("sine").decay(0.2).sustain(0)
const hats = note("c6*8").s("square").decay(0.03).sustain(0).gain(0.2)
const clap = note("~ c4 ~ c4").s("triangle").decay(0.08).sustain(0).gain(0.5)
const bass = note("c2 c2 g1 bb1").s("sawtooth").lpf(600).gain(.5)
const pad = note("<[c3,eb3,g3] [ab2,c3,eb3]>").s("triangle").attack(.2).release(.6).gain(.35)
const melody = note("c5 eb5 g5 bb4").s("square").lpf(2400).gain(.2)
arrange([2, pad], [4, stack(pad, bass, kick, hats, clap, melody)])
`;

/** Signs in, opens a first track, gives it the six parts (a saved version) and the name; `pro`: a paid Pro plan. */
async function setUp(page: Page, email: string, o: { pro: boolean; lang?: 'ar' }) {
  await signIn(page, email);
  await firstSong(page);
  const user = (await sql('select id from users where email = $1', [email]))[0].id as string;
  if (o.pro) await sql(`insert into subscriptions (user_id, plan, status, current_period_start, current_period_end) values ($1, 'pro', 'active', now(), now() + interval '30 days')`, [user]);
  const headers = { origin: new URL(page.url()).origin };
  const id = ((await (await page.request.get('/api/projects')).json()) as { id: string }[])[0].id;
  expect((await page.request.put(`/api/projects/${id}`, { data: { code: SIX, message: 'six parts' }, headers })).ok()).toBe(true);
  expect((await page.request.patch(`/api/projects/${id}`, { data: { name: 'Tavern night' }, headers })).ok()).toBe(true);
  if (o.lang === 'ar') await page.goto('/ar'); else await page.reload();
  return { id, user, headers };
}

/** The members of a zip, read the standard way (the central directory), each inflated. */
function readZip(z: Buffer): { name: string; data: Buffer }[] {
  const end = z.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  expect(end).toBeGreaterThan(0);
  const count = z.readUInt16LE(end + 10);
  let at = z.readUInt32LE(end + 16);
  const out: { name: string; data: Buffer }[] = [];
  for (let i = 0; i < count; i++) {
    expect(z.readUInt32LE(at)).toBe(0x02014b50);
    const method = z.readUInt16LE(at + 10);
    const zipped = z.readUInt32LE(at + 20);
    const nameLen = z.readUInt16LE(at + 28);
    const extra = z.readUInt16LE(at + 30);
    const note = z.readUInt16LE(at + 32);
    const local = z.readUInt32LE(at + 42);
    const name = z.subarray(at + 46, at + 46 + nameLen).toString('utf8');
    const start = local + 30 + z.readUInt16LE(local + 26) + z.readUInt16LE(local + 28);
    const raw = z.subarray(start, start + zipped);
    out.push({ name, data: method === 8 ? zlib.inflateRawSync(raw) : Buffer.from(raw) });
    at += 46 + nameLen + extra + note;
  }
  return out;
}
/** A WAV's format and its sample frames. */
function wav(b: Buffer) {
  expect(b.subarray(0, 4).toString()).toBe('RIFF');
  expect(b.subarray(8, 12).toString()).toBe('WAVE');
  const channels = b.readUInt16LE(22);
  const sampleRate = b.readUInt32LE(24);
  const bits = b.readUInt16LE(34);
  const data = b.indexOf('data', 12);
  const bytes = b.readUInt32LE(data + 4);
  return { channels, sampleRate, bits, frames: bytes / (channels * bits / 8) };
}

test.beforeAll(async () => { await sql(`delete from rate_limits where key like 'signIn:%'`); });


/** Nothing on the page is wider than its window. */
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
const card = (page: Page) => page.getByRole('region', { name: 'For games' });

test('Pro: the game files are made, the zip is what a game needs, and the card fits every width in both languages', async ({ page }) => {
  test.setTimeout(900_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await setUp(page, `game-pro-${Date.now()}@example.com`, { pro: true });
  await openPanel(page, 'Downloads');
  await expect(card(page)).toContainText('Calm, tense, fight');
  await shot(page, 'en-1440-before');
  const started = Date.now();
  await card(page).getByRole('button', { name: 'Get the game files' }).click();
  await expect(card(page).getByRole('button', { name: /^Making the files: \d+ of \d+$/ })).toBeVisible();
  await shot(page, 'en-1440-making');
  const download = card(page).getByRole('button', { name: /^Download the zip · [\d.]+ MB$/ });
  await expect(download).toBeVisible({ timeout: 800_000 });
  console.log(`[game] made in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  await expect(card(page)).toContainText('Menu, Level, Boss, and an intro');
  await expect(card(page)).toContainText(/104 BPM, C minor/);

  const saving = page.waitForEvent('download');
  await download.click();
  const file = await saving;
  expect(file.suggestedFilename()).toBe('tavern-night-game-files.zip');
  const zipped = await fs.readFile((await file.path())!);
  if (SHOTS) await fs.writeFile(path.join(SHOTS, 'game-files.zip'), zipped);
  const zip = readZip(zipped);
  const names = zip.map((m) => m.name);
  const T = 'tavern_night';
  for (const n of [
    `music/${T}_menu.wav`, `music/${T}_level.ogg`, `music/${T}_boss.wav`, `music/${T}_intro.wav`, `music/${T}_intro_and_loop.ogg`, `layers/${T}_calm.wav`, `layers/${T}_tense.wav`, `layers/${T}_fight.ogg`,
    ...['win', 'lose', 'pickup', 'levelup'].map((x) => `stingers/${T}_${x}.wav`), 'track.json', 'tempo-sheet.csv', 'godot/shawarma_music.gd', 'unity/ShawarmaMusic.cs',
    ...['light', 'dark'].flatMap((x) => ['svg', 'png'].map((k) => `badge/music-made-with-shawarma-${x}.${k}`)), 'badge/read-me.txt',
    'web/shawarma-player.js', 'web/track.json', 'web/example.html', 'read-me.txt', 'credits.txt', 'certificate.txt', 'ai-disclosure.txt',
  ]) expect(names).toContain(n);
  // every file the engines' list names is in the zip, and is as long as the list says
  const text = (n: string) => zip.find((m) => m.name === n)!.data.toString('utf8');
  const list = JSON.parse(text('track.json')) as { tracks: { file: string; frames: number; levels: { layer: string }[]; intro?: { file: string; frames: number } }[]; stingers: { file: string; frames: number }[] };
  for (const f of [...list.tracks, ...list.stingers, ...list.tracks.flatMap((x) => (x.intro ? [x.intro] : []))]) expect(wav(zip.find((m) => m.name === `${f.file}.wav`)!.data).frames, f.file).toBe(f.frames);
  for (const f of list.tracks.flatMap((x) => x.levels)) expect(names).toContain(`${f.layer}.wav`);
  expect(text('tempo-sheet.csv')).toContain(`music/${T}_boss.wav,104,4,`);
  // whole bars to the sample, the three layers the very same length
  const want = Math.round((4 / (26 / 60)) * 48000);
  const layers = ['calm', 'tense', 'fight'].map((l) => zip.find((m) => m.name === `layers/${T}_${l}.wav`)!.data);
  for (const l of layers) expect(wav(l).frames).toBe(want);
  expect(zip.find((m) => m.name === 'web/shawarma-player.js')!.data.length).toBeLessThan(15_000);
  // the certificate of this zip is a page anyone can open
  const number = /SH-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}/.exec(text('certificate.txt'))![0];
  expect(await (await page.request.get(`/api/certificates/${number}`)).json()).toMatchObject({ id: number, track: 'Tavern night', tier: 'pro', maker: null });

  for (const width of [1440, 820, 390]) {
    for (const l of ['en', 'ar'] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(l === 'ar' ? '/ar' : '/');
      const title = l === 'ar' ? 'للألعاب' : 'For games';
      if (width === 390) {
        await page.getByRole('button', { name: l === 'ar' ? 'المزيد' : 'More' }).first().click();
        await page.getByRole('dialog').getByRole('button', { name: title }).click({ timeout: 30_000 });
        await expect(page.locator('.game-sheet .game-row')).toHaveCount(7);
      } else {
        await page.locator('.more-button').click();
        await page.getByRole('menu').getByRole('menuitem', { name: l === 'ar' ? /^التنزيلات/ : /^Downloads/ }).click();
        await page.locator('.game-card').scrollIntoViewIfNeeded();
        await expect(page.locator('.game-card .game-row')).toHaveCount(7);
      }
      await fits(page);
      await shot(page, `${l}-${width}-ready`);
    }
  }
});

test('Free: the same words with a Pro mark, the wall, and the server says no; the popover opens the sheet', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { id, headers } = await setUp(page, `game-free-${Date.now()}@example.com`, { pro: false });
  await openPanel(page, 'Downloads');
  await expect(card(page)).toContainText('Pro');
  await card(page).getByRole('button', { name: 'Get the game files' }).click();
  await expect(page.getByRole('dialog').getByText('The game files are part of Pro.')).toBeVisible();
  await shot(page, 'en-1440-free-wall');
  await page.keyboard.press('Escape');
  const refused = await page.request.post(`/api/projects/${id}/game`, { data: {}, headers });
  expect([refused.status(), (await refused.json()).code]).toEqual([402, 'pro_game']);
  await page.locator('.export-opts > summary').click();
  await page.locator('.export-opts').getByRole('button', { name: 'Get the game files' }).click();
  await expect(page.getByRole('dialog', { name: /For games/ })).toContainText('Tavern night as music that repeats');
  await shot(page, 'en-1440-sheet-free');
});

test('Make a game set: a new track whose scenes share this one\'s melody, with no chat request; from a scene of a set too', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const chats: string[] = [];
  page.on('request', (r) => { if (r.method() === 'POST' && /\/chat$/.test(new URL(r.url()).pathname)) chats.push(r.url()); });
  const { id } = await setUp(page, `game-set-${Date.now()}@example.com`, { pro: true });
  await openPanel(page, 'Downloads');
  await shot(page, 'en-1440-theme');
  await card(page).getByLabel('Melody from').selectOption({ label: 'This track' });
  await card(page).getByRole('button', { name: 'Make a game set' }).click();
  await expect(page.locator('.work .tb').getByRole('group', { name: 'Scenes' }).getByRole('button')).toHaveCount(5, { timeout: 60_000 });
  const list = (await (await page.request.get('/api/projects')).json()) as { id: string; name: string }[];
  expect(list.map((p) => p.name)).toEqual(expect.arrayContaining(['Tavern night', 'Tavern night game set']));
  const made = list.find((p) => p.id !== id)!;
  const { code } = (await (await page.request.get(`/api/projects/${made.id}`)).json()) as { code: string };
  expect(findScenes(code).map((s) => s.name)).toEqual(['Menu', 'Level', 'Boss', 'Win', 'Lose']);
  // the set in turn: its melody can be the boss's
  await openPanel(page, 'Downloads');
  await card(page).getByLabel('Melody from').selectOption({ label: 'This track: Boss' });
  await card(page).getByRole('button', { name: 'Make a game set' }).click();
  await expect.poll(async () => ((await (await page.request.get('/api/projects')).json()) as unknown[]).length, { timeout: 60_000 }).toBe(3);
  expect(chats).toEqual([]);
});

test('the one-theme form, the exact length and the Arabic sets fit 320 to 1280 px in both languages', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await setUp(page, `game-fit-${Date.now()}@example.com`, { pro: true });
  for (const l of ['en', 'ar'] as const) {
    const ar = l === 'ar';
    for (const width of [320, 390, 820, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(ar ? '/ar' : '/');
      if (width < 800) {
        await page.getByRole('button', { name: ar ? 'المزيد' : 'More' }).first().click();
        await page.getByRole('dialog').getByRole('button', { name: ar ? 'للألعاب' : 'For games' }).click({ timeout: 30_000 });
      } else {
        const options = page.getByLabel(ar ? 'خيارات التنزيل' : 'Download options');
        await options.click();
        await page.getByRole('radio', { name: ar ? 'طول محدد' : 'An exact length' }).check();
        await expect(page.locator('.export-lengths .btn')).toHaveCount(4);
        await fits(page);
        await shot(page, `${l}-${width}-exact`);
        await options.click();
        await page.locator('.more-button').click();
        await page.getByRole('menu').getByRole('menuitem', { name: ar ? /^التنزيلات/ : /^Downloads/ }).click();
      }
      const form = page.locator('.game-theme');
      await form.scrollIntoViewIfNeeded();
      const [box, button] = [await form.boundingBox(), await form.getByRole('button').boundingBox()];
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      if (width < 800) expect(button!.height).toBeGreaterThanOrEqual(44);
      await fits(page);
      await shot(page, `${l}-${width}-theme`);
    }
  }
  for (const l of ['en', 'ar'] as const) {
    for (const width of [320, 390, 820, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${prodUrl}${l === 'ar' ? '/ar' : ''}/make/game-music`);
      const more = page.locator('.mf-more').nth(1);   // the first row is menus, the pause screen and the win
      await expect(more.locator('.uc-song')).toHaveCount(5);
      await more.scrollIntoViewIfNeeded();
      await more.evaluate((e) => e.scrollIntoView({ block: 'start' }));
      await fits(page);
      await shot(page, `${l}-${width}-sets`);
    }
  }
});

test('an Arabic game set opens as a track with its five scenes', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await setUp(page, `game-arabic-${Date.now()}@example.com`, { pro: true });
  await page.goto('/open?example=set-market');
  await expect(page.locator('.work .tb').getByRole('group', { name: 'Scenes' }).getByRole('button')).toHaveCount(5, { timeout: 60_000 });
  const list = (await (await page.request.get('/api/projects')).json()) as { name: string }[];
  expect(list.map((p) => p.name)).toContain('Market day');
  await shot(page, 'en-1280-set-open');
});

test('a shared track\'s page: "Get this track for games" opens a copy on its game files; the maker\'s own opens itself', async ({ page, browser }) => {
  await page.setViewportSize({ width: 820, height: 1000 });
  const { id, headers } = await setUp(page, `game-share-${Date.now()}@example.com`, { pro: true });
  const shared = await page.request.post(`/api/projects/${id}/share`, { data: { update: false, noNickname: true }, headers });
  expect(shared.ok(), await shared.text()).toBe(true);
  const shareId = ((await shared.json()) as { share: { id: string } }).share.id;
  await page.goto(`/s/${shareId}`);
  const link = page.getByRole('link', { name: 'Get this track for games' });
  await expect(link).toHaveAttribute('href', new RegExp(`/open\\?song=${id}&for=game$`));
  await shot(page, 'en-820-shared-own');
  await link.click();
  await expect(page.getByRole('dialog', { name: /For games/ })).toBeVisible();
  expect(((await (await page.request.get('/api/projects')).json()) as unknown[]).length).toBe(1);

  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const friend = await ctx.newPage();
  for (const [l, width] of [['en', 390], ['ar', 390], ['ar', 1440], ['en', 1440]] as const) {
    await friend.setViewportSize({ width, height: 900 });
    await friend.goto(`${l === 'ar' ? '/ar' : ''}/s/${shareId}`);
    await expect(friend.locator('.song-game a')).toHaveAttribute('href', /\/open\?share=[a-z0-9]+&for=game$/);
    await friend.locator('.song-game').scrollIntoViewIfNeeded();
    await fits(friend);
    await shot(friend, `${l}-${width}-shared`);
  }
  await ctx.close();
});
