// Sharing features end to end (hosted mode, the local fakes): shared songs (Share, the public song page,
// Remix through sign-in, reports and take-down), the TikTok video export, and the home page at every width.
// Screenshots go to SHOTS_DIR (default /tmp/shawarma-e2e/shots).
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type Page } from './fixtures';
import { answerViewQuestion } from './fixtures';
import { databaseUrl, firstSong, oidcPort, prodUrl } from './env';
import { openPanel } from '../e2e/panels';

const SHOTS = process.env.SHOTS_DIR ?? '/tmp/shawarma-e2e/shots';
fs.mkdirSync(SHOTS, { recursive: true });
const shot = (page: Page, name: string, fullPage = false) => page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage });

type PgClient = { connect(): Promise<void>; query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>; end(): Promise<void> };
const pg = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../server/package.json'))('pg') as {
  Client: new (o: { connectionString: string }) => PgClient;
};
async function sql(q: string, values: unknown[] = [], url = databaseUrl) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try { return (await c.query(q, values)).rows; } finally { await c.end(); }
}

/** Signs in through the fake Google from wherever the page is (it must be on the provider's form or about to go there). */
async function fakeGoogle(page: Page, email: string, name: string) {
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('textbox', { name: 'Name' }).fill(name);
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
}
async function signIn(page: Page, email: string, name: string, base = '') {
  await page.goto(`${base}/`);
  await page.getByRole('link', { name: /Continue with Google/ }).first().click();
  await fakeGoogle(page, email, name);
}
const anonPage = async (browser: Browser, phone = false) => {
  const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 860 } });
  return ctx.newPage();
};

test.describe.configure({ mode: 'serial' });

let songId = '';
const owner = { email: `maker-${Date.now()}@example.com`, name: 'Maker Person' };

/** Shares from the Share box and names the maker. */
async function shareAs(dialog: import('@playwright/test').Locator, nickname: string) {
  await expect(dialog.getByRole('textbox', { name: 'Nickname' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Share this track' }).click();
  await expect(dialog.getByRole('textbox', { name: 'Track link' })).toHaveValue(/\/s\/[a-km-np-z2-9]{6}$/);
  await dialog.getByRole('button', { name: 'Change nickname' }).click();
  await dialog.getByRole('textbox', { name: 'Nickname' }).fill(nickname);
  await dialog.getByRole('button', { name: 'Save nickname' }).click();
  await expect(dialog.getByText(`Shown as “by ${nickname}”.`)).toBeVisible();
}

test('Share: no nickname first (a default name), a link, the name changed, updates after a save, remix switch', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await signIn(page, owner.email, owner.name);
  await firstSong(page);
  await expect(page.locator('.cm-content')).toBeVisible();

  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: /^Share “/ });
  // It says what sharing does and that a made-up name will show
  await expect(dialog.getByText('Pick a nickname')).toHaveCount(0);
  await expect(dialog.getByRole('textbox', { name: 'Nickname' })).toHaveCount(0);
  await expect(dialog.getByText('Anyone with the link can play it and remix a copy.')).toBeVisible();
  await expect(dialog.getByText('The page shows a made-up name for you, like “Quiet Fox 27”. You can change it after.')).toBeVisible();
  await shot(page, 'p1-01-share-first');
  await dialog.getByRole('button', { name: 'Share this track' }).click();
  const link = dialog.getByRole('textbox', { name: 'Track link' });
  await expect(link).toHaveValue(/\/s\/[a-km-np-z2-9]{6}$/);
  await expect(dialog.getByText(/Shown as “by [A-Z][a-z]+ [A-Z][a-z]+ \d{2,4}”\./)).toBeVisible();
  // the name can be changed; too short: the button waits
  await dialog.getByRole('button', { name: 'Change nickname' }).click();
  await dialog.getByRole('textbox', { name: 'Nickname' }).fill('N');
  await expect(dialog.getByRole('button', { name: 'Save nickname' })).toBeDisabled();
  await dialog.getByRole('textbox', { name: 'Nickname' }).fill('Night Owl');
  await dialog.getByRole('button', { name: 'Save nickname' }).click();
  await expect(dialog.getByText('Shown as “by Night Owl”.')).toBeVisible();
  songId = (await link.inputValue()).split('/s/')[1];
  await expect(dialog.getByText('0 plays, 0 remixes')).toBeVisible();
  await expect(dialog.getByRole('switch', { name: 'Let others remix it' })).toBeChecked();
  await shot(page, 'p1-02-share-link');
  await dialog.getByRole('button', { name: 'Close' }).click();

  // a saved change: the link still plays the older save until "Update shared song"
  await page.evaluate(() => (window as any).__editor.current.setCode('setcpm(120/4)\nstack(s("bd*4, ~ cp, hh*8"), note("<c3 eb3 g3 bb3>").s("sawtooth").lpf(900).gain(0.6))'));
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(/Saved/).first()).toBeVisible();
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await expect(dialog.getByText('The link still plays an older save.')).toBeVisible();
  await shot(page, 'p1-03-share-update');
  await dialog.getByRole('button', { name: 'Update shared track' }).click();
  await expect(dialog.getByText('The link still plays an older save.')).toBeHidden();
  const shared = await sql('select code, name from shares where id = $1', [songId]);
  expect(String(shared[0].code)).toContain('hh*8');
  await dialog.getByRole('button', { name: 'Close' }).click();
});

test('the song page plays signed out, on a desktop and a phone; plays are counted', async ({ browser }) => {
  const page = await anonPage(browser);
  await page.goto(`/s/${songId}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByText('by Night Owl')).toBeVisible();
  // the code is on the page, closed behind "See how it is made"
  await expect(page.getByLabel("The track's code")).toBeHidden();
  await page.getByText('See how it is made').click();
  await expect(page.getByLabel("The track's code")).toContainText('hh*8');
  await page.getByText('See how it is made').click();
  await shot(page, 'p1-04-song-page');
  await page.getByRole('button', { name: 'Play' }).click();
  await page.waitForFunction(() => ((window as any).__runtime?.hapsSeen ?? 0) > 4, null, { timeout: 60_000 });
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  // r4-pass ("Pass the track"): a friend who may change the track has the tap controls in the place of the parts picture
  await expect(page.locator('.pt-rows')).toBeVisible();
  await shot(page, 'p1-05-song-page-playing');
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect.poll(async () => Number((await sql('select plays from shares where id = $1', [songId]))[0].plays)).toBe(1);
  // the visitor is marked as coming from a song page (for the sign-up's source)
  expect((await page.context().cookies()).find((c) => c.name === 'shawarma_src')?.value).toBe('song');
  await page.context().close();

  const phone = await anonPage(browser, true);
  await phone.goto(`/s/${songId}`);
  await expect(phone.locator('.song-actions .btn-primary')).toHaveText('Send it back');
  await expect(phone.getByRole('button', { name: 'Or type one change' })).toBeVisible();
  await expect(phone.locator('.pt-own a')).toHaveText('Make your own');
  await expect(phone.getByRole('link', { name: 'Remix in Shawarma' })).toHaveCount(0);
  await shot(phone, 'p1-06-song-page-phone', true);
  await phone.context().close();
});

test('Remix signed out: sign in, then the copy opens in the editor with the credit line', async ({ browser }) => {
  const page = await anonPage(browser);
  // the remix address ("Keep my version" and "Sign in to change this track" lead to this address, and old links to it
  // still work)
  await page.goto(`/s/${songId}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.goto(`/open?share=${songId}`);
  await fakeGoogle(page, `fan-${Date.now()}@example.com`, 'Fan Person');
  // the new account opens the remix, then answers "How do you want to work?" (the fixture's handler): on this machine
  // that took 3.3 s + 2.2 s, past the 5 s default (failed 3 full runs)
  await expect(page.locator('.cm-content')).toContainText(`// remix of`, { timeout: 20_000 });
  await expect(page.locator('.cm-content')).toContainText(`by Night Owl: shawarma.example/s/${songId}`);
  await expect(page.getByText(/Remixed into .* remix/)).toBeVisible();
  await shot(page, 'p1-07-remix-in-editor');
  expect(Number((await sql('select remixes from shares where id = $1', [songId]))[0].remixes)).toBe(1);
  // came in through a song page: the account remembers it
  expect((await sql(`select signup_source from users where email like 'fan-%' order by created_at desc limit 1`))[0].signup_source).toBe('song');
  await page.context().close();
});

test('remix off hides the button; a stopped song shows the missing page', async ({ browser, page }) => {
  await signIn(page, owner.email, owner.name);
  await expect(page.locator('.cm-content')).toBeVisible();
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: /^Share “/ });
  await dialog.getByRole('switch', { name: 'Let others remix it' }).uncheck();
  await expect(dialog.getByRole('switch', { name: 'Let others remix it' })).not.toBeChecked();

  const visitor = await anonPage(browser);
  await visitor.goto(`/s/${songId}`);
  await expect(visitor.getByText('The maker keeps this one to themselves')).toBeVisible();
  await expect(visitor.getByRole('link', { name: 'Remix in Shawarma' })).toHaveCount(0);
  await expect(visitor.getByRole('button', { name: 'Change and send back' })).toHaveCount(0);
  await expect(visitor.getByRole('button', { name: 'Send it back' })).toHaveCount(0);

  await dialog.getByRole('button', { name: 'Stop sharing' }).click();
  await expect(dialog.getByText('Sharing is off. Share again to bring the same link back.')).toBeVisible();
  await shot(page, 'p1-08-share-stopped');
  await visitor.reload();
  await expect(visitor.getByRole('heading', { name: 'This track isn’t shared any more' })).toBeVisible();
  await shot(visitor, 'p1-09-song-missing');
  await dialog.getByRole('button', { name: 'Share again' }).click();
  await expect(dialog.getByRole('textbox', { name: 'Track link' })).toHaveValue(new RegExp(`/s/${songId}$`));
  await dialog.getByRole('switch', { name: 'Let others remix it' }).check();
  await visitor.context().close();
});

test('report, then the admin takes the song down', async ({ browser, page }) => {
  const visitor = await anonPage(browser);
  await visitor.goto(`/s/${songId}`);
  await visitor.getByRole('button', { name: 'Report this track' }).click();
  await visitor.getByLabel('What’s wrong with it?').fill('Spam in the song name');
  await shot(visitor, 'p1-10-report');
  await visitor.getByRole('button', { name: 'Send report' }).click();
  await expect(visitor.getByText('Thanks. We’ll take a look.')).toBeVisible();

  await signIn(page, 'e2e-admin@example.com', 'Admin');
  await page.goto('/admin/songs');
  await expect(page).toHaveURL(/\/admin\/shared-tracks$/);
  const row = page.getByRole('row').filter({ hasText: owner.email });
  await expect(row).toContainText('Spam in the song name');
  await shot(page, 'p1-11-admin-shared-songs');
  page.once('dialog', (d) => void d.accept());
  await row.getByRole('button', { name: 'Take down' }).click();
  await expect(row).toContainText('Taken down');
  await visitor.reload();
  await expect(visitor.getByRole('heading', { name: 'This track isn’t shared any more' })).toBeVisible();
  // restore for the next tests
  await row.getByRole('button', { name: 'Restore' }).click();
  await expect(row.getByRole('button', { name: 'Take down' })).toBeVisible();
  await visitor.context().close();
});

test('production build: the song page has the song in its head, noindex, and the security headers', async ({ browser }) => {
  // the production server has its own database: share a song there
  const page = await anonPage(browser);
  await signIn(page, `prod-${Date.now()}@example.com`, 'Prod Person', prodUrl);
  await firstSong(page);
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: /^Share “/ });
  await shareAs(dialog, 'Prod Owl');
  const id = (await dialog.getByRole('textbox', { name: 'Track link' }).inputValue()).split('/s/')[1];
  const res = await page.request.get(`${prodUrl}/s/${id}`);
  expect(res.status()).toBe(200);
  const html = await res.text();
  expect(html).toMatch(/<title>[^<]+ by Prod Owl · Shawarma<\/title>/);
  expect(html).toContain(`<meta property="og:image" content="${prodUrl}/api/shares/${id}/card.png`);
  expect(html).toContain('<meta name="robots" content="noindex">');
  expect(html.match(/name="robots"/g)).toHaveLength(1);   // the app shell's own noindex is replaced, not doubled
  expect(res.headers()['x-robots-tag']).toBe('noindex');
  expect(res.headers()['content-security-policy']).toBeTruthy();
  // every shared song is a plain mention of Shawarma, before any script runs (GEO)
  expect(html).toContain(`Made in <a href="${prodUrl}/">Shawarma</a>`);
  expect(html).toMatch(/<h1>[^<]+<\/h1><p>by Prod Owl<\/p>/);
  // the picture: a PNG where ffmpeg can draw SVG (production), else the site's own picture
  const card = await page.request.get(`${prodUrl}/api/shares/${id}/card.png`, { maxRedirects: 0 });
  expect([200, 302]).toContain(card.status());
  if (card.status() === 302) expect(card.headers().location).toBe('/og.png');
  else expect(card.headers()['content-type']).toBe('image/png');
  // signed out, on the production build: it loads and plays
  const anon = await anonPage(browser);
  await anon.goto(`${prodUrl}/s/${id}`);
  await expect(anon.getByText('by Prod Owl')).toBeVisible();
  await anon.getByRole('button', { name: 'Play' }).click();
  await expect(anon.getByRole('button', { name: 'Stop' })).toBeVisible({ timeout: 60_000 });
  await shot(anon, 'p1-12-prod-song-page-playing');
  await anon.context().close();
  await page.context().close();
  const missing = await (await browser.newContext()).request.get(`${prodUrl}/s/zzzzzz`);
  expect(missing.status()).toBe(404);
});

// ---- plan 2: Video for TikTok ---------------------------------------------------------------------------

const CLIP_SONG = `setcpm(124/4)
arrange(
  [4, stack(s("bd*4").gain(1), note("<c2 c2 eb2 g1>").s("sawtooth").lpf(300).gain(0.7))],
  [8, stack(s("bd*4, ~ cp, hh*8"), note("<c2 c2 eb2 g1>").s("sawtooth").lpf(400).gain(0.8), note("<[c4,eb4,g4] [ab3,c4,eb4] [bb3,d4,f4] [g3,bb3,d4]>*2").s("triangle").gain(0.4))],
  [4, stack(s("bd ~ ~ ~"), note("<c2 eb2>").s("sawtooth").lpf(250).gain(0.6))],
)
`;

async function makeVideo(page: Page, shotName: string) {
  await page.getByLabel('Download options').click();
  const menu = page.locator('.export-opts .popover-panel');
  await expect(menu.getByRole('heading', { name: 'Video for TikTok' })).toBeVisible();
  await shot(page, shotName);
  await menu.getByRole('button', { name: 'Make the video' }).click();
  await expect(page.getByRole('link', { name: /Download .*-clip as MP4 video/ }).first()).toBeVisible({ timeout: 240_000 });
}
async function probeClip(page: Page, file: string) {
  const { execFileSync } = await import('node:child_process');
  const id = new URL(page.url()).pathname === '/' ? await page.evaluate(() => (window as any).__projectId ?? null) : null;
  void id;
  const href = await page.locator('.export-item').first().getByRole('link', { name: /Download .* as MP4 video/ }).getAttribute('href');
  const res = await page.request.get(href!);
  expect(res.status()).toBe(200);
  fs.writeFileSync(file, await res.body());
  const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]).toString()) as {
    streams: { codec_type: string; codec_name: string; width?: number; height?: number }[]; format: { duration: string };
  };
  const v = info.streams.find((s) => s.codec_type === 'video')!;
  expect(v.codec_name).toBe('h264');
  expect([v.width, v.height]).toEqual([1080, 1920]);
  expect(info.streams.find((s) => s.codec_type === 'audio')?.codec_name).toBe('aac');
  return Number(info.format.duration);
}
const frameAt = async (file: string, sec: number, out: string) => {
  const { execFileSync } = await import('node:child_process');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(sec), '-i', file, '-frames:v', '1', '-vf', 'scale=540:-1', path.join(SHOTS, out)]);
};

test('Video for TikTok: the busiest section, 15-30 s, 1080x1920 H.264 + AAC, with the mark and the song link', async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1280, height: 860 });
  await signIn(page, `video-${Date.now()}@example.com`, 'Video Maker');
  await firstSong(page);
  await page.evaluate((code) => (window as any).__editor.current.setCode(code), CLIP_SONG);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  // shared, so the video carries the song's link
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: /^Share “/ });
  await shareAs(dialog, 'Beat Cat');
  const link = await dialog.getByRole('textbox', { name: 'Track link' }).inputValue();
  await dialog.getByRole('button', { name: 'Close' }).click();

  await makeVideo(page, 'p2-01-export-menu');
  // Free: the mark can't be turned off
  await page.getByLabel('Download options').click();
  await expect(page.getByRole('switch', { name: /Show shawarma.example on the video/ })).toBeDisabled();
  await expect(page.getByRole('switch', { name: /Show shawarma.example on the video/ })).toBeChecked();
  await page.getByLabel('Download options').click();   // close the menu
  await expect(page.locator('.export-video-player').first()).toBeVisible();
  await shot(page, 'p2-02-exports-tab');
  const file = '/tmp/shawarma-e2e/clip-chromium.mp4';
  const sec = await probeClip(page, file);
  // the busy middle section is 8 cycles at 124 BPM (15.5 s)
  expect(sec).toBeGreaterThanOrEqual(15);
  expect(sec).toBeLessThanOrEqual(30.5);
  await frameAt(file, 1, 'p2-03-frame-1s.png');
  await frameAt(file, 9, 'p2-04-frame-9s.png');
  fs.writeFileSync('/tmp/shawarma-e2e/clip-link.txt', link);
});

test('Video for TikTok in Google Chrome: its H.264 encoder (copied as is, no re-encode)', async ({ playwright }) => {
  test.setTimeout(300_000);
  test.skip(!fs.existsSync('/Applications/Google Chrome.app'), 'needs Google Chrome');
  const browser = await playwright.chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio', '--disable-audio-output', '--site-per-process', '--autoplay-policy=document-user-activation-required'] });
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, baseURL: test.info().project.use.baseURL })).newPage();
  await answerViewQuestion(page);
  await signIn(page, `chrome-${Date.now()}@example.com`, 'Chrome Maker');
  await firstSong(page);
  // real Chrome has the H.264 encoder (the bundled Chromium falls back to VP8, which the server converts)
  const codec = await page.evaluate(async () => (await VideoEncoder.isConfigSupported({ codec: 'avc1.42002A', width: 1080, height: 1920, avc: { format: 'annexb' } })).supported);
  expect(codec).toBe(true);
  await page.evaluate((code) => (window as any).__editor.current.setCode(code), CLIP_SONG);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await makeVideo(page, 'p2-05-chrome-export-menu');
  await openPanel(page, 'Downloads').catch(() => undefined);
  const file = '/tmp/shawarma-e2e/clip-chrome.mp4';
  const sec = await probeClip(page, file);
  expect(sec).toBeGreaterThanOrEqual(15);
  await frameAt(file, 5, 'p2-06-chrome-frame-5s.png');
  fs.writeFileSync('/tmp/shawarma-e2e/clip-chrome-h264.txt', String(codec));
  await browser.close();
});

// ---- every new screen at phone, tablet and desktop width ------------------------------------------------

const WIDTHS = [{ name: 'phone', width: 390, height: 844 }, { name: 'tablet', width: 768, height: 1024 }, { name: 'desktop', width: 1280, height: 860 }];
/** Nothing sticks out sideways (the page doesn't scroll left-right). */
const noSideScroll = async (page: Page, where: string) => {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over, `${where}: page is ${over}px wider than the screen`).toBeLessThanOrEqual(1);
};

test('responsive: song page, the home page and the missing-song page at every width', async ({ browser }) => {
  for (const w of WIDTHS) {
    const ctx = await browser.newContext({ viewport: { width: w.width, height: w.height }, ...(w.name === 'phone' ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
    const page = await ctx.newPage();
    await page.goto(`/s/${songId}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await noSideScroll(page, `song page ${w.name}`);
    await shot(page, `r-song-${w.name}`, true);
    await page.goto('/s/zzzzzz');
    await expect(page.getByRole('heading', { name: 'This track isn’t shared any more' })).toBeVisible();
    await noSideScroll(page, `missing song ${w.name}`);
    await page.goto('/');
    await expect(page.locator('.ld-home[data-live]')).toBeAttached();
    await noSideScroll(page, `home ${w.name}`);
    await shot(page, `r-home-${w.name}`);
    await ctx.close();
  }
});

test('responsive: the Share box, the export menu with Video for TikTok, the Exports tab and admin at every width', async ({ browser }) => {
  test.setTimeout(240_000);
  for (const w of WIDTHS) {
    const ctx = await browser.newContext({ viewport: { width: w.width, height: w.height }, ...(w.name === 'phone' ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
    const page = await ctx.newPage();
    await signIn(page, owner.email, owner.name);
    await expect(page.locator('.app')).toBeVisible();
    // a phone: Share a link goes straight to the share sheet (phoneApprove and phoneSong test it), and the video is in
    // the ⋯ list, inside the screen
    if (w.name === 'phone') {
      await page.locator('.composer').getByRole('button', { name: 'More', exact: true }).click();
      const list = page.locator('.action-sheet');
      await expect(list.getByRole('button', { name: 'Share a link' })).toBeVisible();
      await expect(list.getByRole('button', { name: 'Video for TikTok' })).toBeVisible();
      const m = (await list.boundingBox())!;
      expect(m.x, 'the list\'s left edge on a phone').toBeGreaterThanOrEqual(0);
      expect(m.x + m.width, 'the list\'s right edge on a phone').toBeLessThanOrEqual(w.width + 1);
      await shot(page, 'r-export-phone');
      await page.keyboard.press('Escape');
      await noSideScroll(page, 'editor phone');
      await ctx.close();
      continue;
    }
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: /^Share “/ });
    await expect(dialog.getByRole('textbox', { name: 'Track link' })).toBeVisible();
    const box = (await dialog.boundingBox())!;
    expect(box.x, `share box left edge on ${w.name}`).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, `share box right edge on ${w.name}`).toBeLessThanOrEqual(w.width + 1);
    await shot(page, `r-share-${w.name}`);
    await dialog.getByRole('button', { name: 'Close' }).click();
    await page.getByLabel('Download options').click();
    const menu = page.locator('.export-opts .popover-panel');
    await expect(menu.getByRole('button', { name: 'Make the video' })).toBeVisible();
    const m = (await menu.boundingBox())!;
    expect(m.x, `export menu left edge on ${w.name}`).toBeGreaterThanOrEqual(0);
    expect(m.x + m.width, `export menu right edge on ${w.name}`).toBeLessThanOrEqual(w.width + 1);
    await shot(page, `r-export-${w.name}`);
    await page.getByLabel('Download options').click();
    await noSideScroll(page, `editor ${w.name}`);
    await ctx.close();
  }
  // admin's shared songs on a phone and a tablet
  for (const w of WIDTHS.slice(0, 2)) {
    const ctx = await browser.newContext({ viewport: { width: w.width, height: w.height } });
    const page = await ctx.newPage();
    await signIn(page, 'e2e-admin@example.com', 'Admin');
    await page.goto('/admin/songs');
    await expect(page.getByRole('button', { name: /Take down|Restore/ }).first()).toBeVisible();
    await shot(page, `r-admin-${w.name}`);
    await noSideScroll(page, `admin ${w.name}`);
    await ctx.close();
  }
});
