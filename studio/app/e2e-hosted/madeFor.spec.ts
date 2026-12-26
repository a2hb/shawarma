// The "Made for" pages (landing/made), on the production build: an example song plays from its card, and the
// home page's song box sits at the end with the page's own request already typed in, so one press of Make my song
// makes that song (the fake AI) and offers to keep it. On a phone and on a laptop.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from './fixtures';
import { databaseUrl, prodDbName, prodUrl } from './env';

type PgClient = { connect(): Promise<void>; query(sql: string, values?: unknown[]): Promise<{ rows: any[] }>; end(): Promise<void> };
const pg = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../server/package.json'))('pg') as {
  Client: new (o: { connectionString: string }) => PgClient;
};
async function prodSql(text: string) {
  const c = new pg.Client({ connectionString: databaseUrl.replace(/\/[^/]+$/, `/${prodDbName}`) });
  await c.connect();
  try { return (await c.query(text)).rows; } finally { await c.end(); }
}
const SHOTS = process.env.SHOTS_DIR;

const PAGE = '/make/dnd-music';
const REQUEST = 'A tavern at night, lute and rain';

// every phone here is 127.0.0.1 (TRY_PER_IP a day), and the box needs budget to make a song
test.beforeEach(async () => {
  await prodSql(`delete from rate_limits where key like 'tryIp:%'`);
  await prodSql(`update daily_budgets set daily_usd = 20 where pool in ('visitor', 'global')`);
});

for (const w of [{ name: 'phone', width: 390, height: 844, mobile: true }, { name: 'laptop', width: 1280, height: 800, mobile: false }]) {
  test(`D&D music on a ${w.name}: a scene plays, and the song box at the end makes the tavern already typed in`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: w.width, height: w.height }, isMobile: w.mobile, hasTouch: w.mobile, baseURL: prodUrl });
    const page = await ctx.newPage();
    const violations: string[] = [];
    page.on('console', (m) => { if (/Content Security Policy|Refused to/.test(m.text())) violations.push(m.text()); });
    await page.goto(PAGE);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Music for your D&D table');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

    // an example scene plays from its card
    await page.getByRole('button', { name: 'Listen: Tavern at night' }).click();
    await expect(page.getByRole('button', { name: 'Stop: Tavern at night' })).toBeVisible();

    // the song box: the page's request is already in it, and the box is ready (GET /api/try said yes)
    const box = page.locator('[data-try]');
    const input = box.getByRole('textbox', { name: 'What do you want to hear?' });
    await expect(input).toHaveValue(REQUEST);
    await expect(box).toHaveAttribute('data-try-ready', '');
    await expect(page.locator('[data-try-note]')).toHaveText('Free. No sign-up for your first track.');
    await input.scrollIntoViewIfNeeded();
    if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/made-box-${w.width}.png` }); }

    // one press makes it, with no typing
    await box.getByRole('button', { name: 'Make my track' }).click();
    const song = page.locator('[data-try-song]');
    await expect(song.getByText('Your track', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(song).toContainText(REQUEST);
    // Keep my track is the main button; a phone can also send it to a laptop, as a small link (phoneLaptop.spec.ts)
    await expect(song.getByRole('button', { name: 'Keep my track' })).toBeVisible();
    await expect(song.getByRole('button', { name: 'Send to my laptop' })).toHaveCount(w.mobile ? 1 : 0);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/made-song-${w.width}.png` });
    expect(violations).toEqual([]);
    await ctx.close();
  });
}

// SEO part 2: more pages. On a phone: no sideways scroll, the page's request already in the song box, and one press
// makes a song that plays with no sign-up.
const PART_TWO: { path: string; h1: string; request: string }[] = [
  { path: '/make/chiptune-music', h1: '8-bit music, made by asking', request: 'An upbeat 8-bit chiptune for a platformer level, square lead and triangle bass' },
  { path: '/make/synthwave-music', h1: 'Synthwave for the night drive', request: 'Synthwave for a night drive, warm pads, a pulsing bass and a bright lead' },
  { path: '/make/horror-music', h1: 'Horror music that creeps in', request: 'Slow horror background music, a low drone, a heartbeat and cold strings' },
  { path: '/make/cinematic-music', h1: 'Cinematic music for your story', request: 'Epic cinematic music that builds, strings, drums and a choir' },
  { path: '/suno-alternative', h1: 'The Suno and Udio alternative for instrumentals you can edit', request: 'Chill instrumental with a deep bass, soft drums and warm keys' },
  { path: '/make/lofi-study-music', h1: 'Lofi, study and calm music, made your way', request: 'Lofi beat for studying, warm keys and rain' },
  { path: '/make/arabic-music', h1: 'Arabic music, on a real oud, ney and darbuka', request: 'A maqsum beat on darbuka and riq, 100 BPM, with an oud in maqam Hijaz' },
  { path: '/tools/chord-progression', h1: 'Hear a chord progression. Make it a track.', request: 'A happy track on the chords C G Am F (C major), with drums, bass and a melody' },
  { path: '/tools/loop-maker', h1: 'Pick a loop. Hear it. Make it a track.', request: 'A trap beat with a deep 808, fast hi-hats and dark bells, at 140 BPM' },
];

for (const p of PART_TWO) {
  test(`${p.path} on a phone: no sideways scroll, the request in the box, a song that plays with no sign-up`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, baseURL: prodUrl });
    const page = await ctx.newPage();
    const violations: string[] = [];
    page.on('console', (m) => { if (/Content Security Policy|Refused to/.test(m.text())) violations.push(m.text()); });
    await page.goto(p.path);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(p.h1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    // the footer links the list of these pages (e2e-hosted/publicPages.spec.ts checks the list reaches them all)
    await expect(page.locator('.ld-foot-groups a[href="/make"]')).toHaveCount(1);

    const box = page.locator('[data-try]');
    const input = box.getByRole('textbox', { name: 'What do you want to hear?' });
    await expect(input).toHaveValue(p.request);
    await expect(box).toHaveAttribute('data-try-ready', '');
    await expect(page.locator('[data-try-note]')).toHaveText('Free. No sign-up for your first track.');
    await input.scrollIntoViewIfNeeded();
    await box.getByRole('button', { name: 'Make my track' }).tap();
    const song = page.locator('[data-try-song]');
    await expect(song.getByText('Your track', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(song).toContainText(p.request);
    // it plays: by itself, or after one tap where the browser asks for one
    const stop = song.getByRole('button', { name: 'Stop your track' });
    const play = song.getByRole('button', { name: 'Play your track' });
    await expect(stop.or(song.getByText('Tap to hear your track'))).toBeVisible({ timeout: 30_000 });
    if (!(await stop.isVisible())) { await play.tap(); await expect(stop).toBeVisible({ timeout: 30_000 }); }
    expect(violations).toEqual([]);
    await ctx.close();
  });
}

for (const t of [
  { path: '/tools/chord-progression', pick: ['E', 'Sad'], playing: 'E minor, sad', request: 'A sad track on the chords Em C G D (E minor), with drums, bass and a melody', shows: 'Em' },
  { path: '/tools/loop-maker', pick: ['House', 'Faster'], playing: 'House loop', request: 'A house loop with a four-on-the-floor kick, an offbeat bass and piano chords, at 128 BPM', shows: '128 BPM' },
]) {
  test(`${t.path}: pick two things, hear them at once, then "Make it a track" fills the song box`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, baseURL: prodUrl });
    const page = await ctx.newPage();
    await page.goto(t.path);
    const tool = page.locator('[data-tool]');
    // the first pair plays from the start, with no sign-up
    const listen = tool.locator('[data-tool-play]');
    await listen.tap();
    await expect(listen).toHaveAttribute('data-playing', 'true');
    const firstSrc = await listen.getAttribute('data-listen');
    // a new pick changes what plays, and it keeps playing
    for (const label of t.pick) await tool.getByRole('radio', { name: label, exact: true }).tap();
    await expect(listen).not.toHaveAttribute('data-listen', firstSrc!);
    await expect(listen).toHaveAttribute('data-playing', 'true');
    await expect(listen).toHaveAttribute('aria-label', `Stop: ${t.playing}`);
    await expect(tool).toContainText(t.shows);
    expect(await page.evaluate(() => (document.querySelector('[data-tool-play]') as HTMLElement).dataset.listen)).toMatch(/^\/learn-audio\/.+\.mp3$/);
    // the recording is there
    const res = await page.request.get(`${prodUrl}${await listen.getAttribute('data-listen')}`);
    expect(res.status()).toBe(200);
    // hand it to the song box
    await tool.getByRole('link', { name: 'Make it a track' }).tap();
    await expect(page.locator('[data-try] textarea')).toHaveValue(t.request);
    await expect(page.locator('[data-try] textarea')).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await ctx.close();
  });
}
