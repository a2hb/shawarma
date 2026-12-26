// "Music for my video": the open track fitted to a clip's exact length by rule, on the device. A small clip is made
// in the test itself (a canvas recorded by the browser: no media is downloaded), chosen in the sheet, the fitted
// length shows, the clip plays with the track, and the video saved ON THE DEVICE has a picture and a sound of the
// clip's length. Also: the length-only path and its track download (exact to the sample), the AI offer when a track
// cannot be fitted by rule, Free's download wall, the laptop's card, and Arabic right to left.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { exportsDir } from './env';
import { launch } from './browsers';

const PHONE = { width: 390, height: 844 };
const LAPTOP = { width: 1440, height: 900 };
// synths only (no sound files to load): renders fast and the same everywhere
const CODE = `setcpm(96/4)
const drums = note("c1 ~ c1 ~").s("square").lpf(300).decay(.1)
const bass = note("c2 ~ g1 ~").s("sawtooth").lpf(800)
const keys = note("<c4 e4 g4 b4>").s("triangle")
arrange(
  [2, stack(bass)],               // intro
  [4, stack(drums, bass, keys)],  // lift
  [2, stack(drums, bass)],        // end
)
`;
const SHOTS = process.env.VIDEO_SHOTS;   // a folder: screenshots of each state
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.waitForTimeout(600);   // the sheet's rise has ended
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};

const billing = {
  plan: 'free', status: 'none', ok: true, usedPercent: 0, resetsAt: '2026-12-01T00:00:00Z', trial: false, trialEndsAt: null, trialDays: 7, canUpgrade: true,
  cancelAtPeriodEnd: false, periodEnd: null, hasBillingAccount: false, freeReplies: { total: 5, left: 2 }, canStudio: true,
  prices: { month: 12, year: 120, currency: 'usd' }, planPrices: { pro: { month: 12, year: 120, currency: 'usd' }, studio: { month: 29, year: 290, currency: 'usd' } },
};
const me = {
  mode: 'hosted', user: { id: 'u-video', email: 'quietfox27@example.com', name: 'Quiet Fox 27', avatarUrl: null }, plan: 'free', billing, showCode: false,
  limits: { maxProjects: 3, thinkDeeper: false, storageBytes: 1e8, exportRetentionDays: 7, canExport: false },
};
/**
 * A signed-in person on Free (no downloads): /api/me and the billing status answered here, the rest is the local server.
 * `extra`: more of the billing status (the one-time offer, the tracks paid for once).
 */
async function onFree(page: Page, extra: Record<string, unknown> = {}) {
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api/me', (r) => r.fulfill(json({ ...me, billing: { ...billing, ...extra } })));
  await page.route('**/api/billing/status', (r) => r.fulfill(json({ ...billing, ...extra })));
  await page.route('**/api/ai-model', (r) => r.fulfill(json({ alwaysBest: false, available: false })));
}

async function openTrack(page: Page, code = CODE, lang: 'en' | 'ar' = 'en') {
  const name = `video-${lang}-${Date.now()}`;
  const { id } = (await (await page.request.post('/api/projects', { data: { name, code } })).json()) as { id: string };
  await page.goto(lang === 'ar' ? '/ar' : '/');
  await expect(page.locator('.cm-content')).toBeAttached();
  await expect.poll(() => page.evaluate(() => (window as any).__editor?.current?.getCode?.() ?? '')).toContain(code.split('\n')[0]);
  return { id, name };
}

/** A clip of about `sec` seconds, recorded from a canvas by this browser (MP4 where it can, else WebM). */
async function makeClip(page: Page, sec: number): Promise<{ buffer: Buffer; mimeType: string; name: string }> {
  const r = await page.evaluate(async (s) => {
    const c = document.createElement('canvas'); c.width = 360; c.height = 640;
    const g = c.getContext('2d')!;
    const type = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm'].find((x) => MediaRecorder.isTypeSupported(x))!;
    const rec = new MediaRecorder(c.captureStream(30), { mimeType: type });
    const parts: Blob[] = [];
    rec.ondataavailable = (e) => parts.push(e.data);
    const t0 = performance.now();
    let raf = 0;
    const draw = () => { const t = (performance.now() - t0) / 1000; g.fillStyle = `hsl(${Math.round(t * 90) % 360} 60% 50%)`; g.fillRect(0, 0, 360, 640); raf = requestAnimationFrame(draw); };
    draw();
    rec.start(200);
    await new Promise((ok) => setTimeout(ok, s * 1000));
    rec.stop();
    await new Promise((ok) => { rec.onstop = ok; });
    cancelAnimationFrame(raf);
    const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { b64: btoa(bin), type: type.split(';')[0] };
  }, sec);
  return { buffer: Buffer.from(r.b64, 'base64'), mimeType: r.type, name: r.type === 'video/mp4' ? 'beach.mp4' : 'beach.webm' };
}

/** The length the browser reads from a video (a recorded one may say "unknown" until it has been to its end). */
const durationOf = (page: Page, url: string) => page.evaluate(async (src) => {
  const el = document.createElement('video'); el.muted = true; el.preload = 'metadata'; el.src = src;
  await new Promise((ok) => { el.onloadedmetadata = ok; });
  if (!Number.isFinite(el.duration)) { el.currentTime = 1e7; await new Promise((ok) => { el.ondurationchange = ok; }); }
  return { seconds: el.duration, width: el.videoWidth, height: el.videoHeight };
}, url);

const sheet = (page: Page) => page.locator('.phone-sheet.vf-sheet');
// the laptop's test switches to the Player view, which the server keeps: put the code view back for the specs after
test.afterEach(async ({ request }) => { await request.put('/api/view', { data: { showCode: true } }); });

async function openSheet(page: Page, entry = 'Music for my video') {
  await page.locator('.play-bar-more').first().click();
  await page.locator('.action-sheet-item', { hasText: entry }).click();
  await expect(sheet(page)).toBeVisible();
}

test.describe('phone', () => {
  test.use({ viewport: PHONE, isMobile: true, hasTouch: true });

  test('add a clip → fitted to its length → play in sync → save on the device: a picture and a sound of the clip’s length', async ({ page }) => {
    test.setTimeout(180_000);
    await openTrack(page);
    const clip = await makeClip(page, 8);
    await openSheet(page);
    const s = sheet(page);
    await expect(s.getByRole('heading', { name: 'Music for my video' })).toBeVisible();
    // nothing to fit yet
    await expect(s.getByRole('button', { name: 'Fit the track' })).toBeDisabled();
    await expect(s.getByText('Add a clip or a length first.')).toBeVisible();
    await shot(page, 'phone-1-add');
    // the clip is read here, on the device: nothing is uploaded
    const uploads: string[] = [];
    page.on('request', (r) => { if (r.method() !== 'GET' && /\/exports|upload/.test(r.url())) uploads.push(r.url()); });
    await page.setInputFiles('[data-testid=video-file]', clip);
    await expect(s.locator('.vf-picked')).toContainText(/your clip · 0:0[78]/);
    await s.getByRole('button', { name: 'Fit the track' }).click();
    // state 2: fitted, the length shown, the sections and parts drawn
    await expect(s.getByText('Fits your clip')).toBeVisible();
    const len = (await s.locator('.vf-clip-tag span').nth(1).textContent())!;
    expect(len).toMatch(/^0:0[78]$/);
    await expect(s.locator('.vf-meta')).toContainText(`${len} · `);
    // three bars: the last section's two, whole, and the bar the last chord rings in
    await expect(s.locator('.vf-section')).toHaveCount(2);
    await expect(s.locator('.vf-section').last()).toHaveText('end');
    // the parts the fitted track plays (a short clip may skip the middle section and its part)
    expect(await s.locator('.player-lane').count()).toBeGreaterThanOrEqual(2);
    // a cut on the clip's line, and it is taken away again
    const line = s.getByTestId('video-cut-line');
    const box = (await line.boundingBox())!;
    await line.click({ position: { x: box.width / 2, y: box.height / 2 } });
    await expect(s.locator('.vf-cut')).toHaveCount(1);
    await expect(s.locator('.vf-words')).toContainText(/(lands on your cut|near your cut)/);
    await shot(page, 'phone-2-fitted');
    // play: the clip and the track start together
    await s.locator('.vf-clip-play').click();
    await expect(s.locator('.vf-clip')).toHaveAttribute('data-playing', 'true');
    await expect.poll(() => s.locator('.vf-clip-video').evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0.3);
    await expect.poll(() => page.evaluate(() => (window as any).__editor.current.isPlaying())).toBe(true);
    await s.locator('.vf-clip-play').click();
    await expect(s.locator('.vf-clip')).toHaveAttribute('data-playing', 'false');
    // save on the device
    await s.getByRole('button', { name: 'Save video with sound' }).click();
    await expect(s.getByText('Your video is ready')).toBeVisible({ timeout: 60_000 });
    await expect(s.getByText(new RegExp(`^MP4 · ${len} · [\\d.]+ MB$`))).toBeVisible();
    await expect(s.getByRole('button', { name: 'Save to Photos' })).toBeVisible();
    await expect(s.getByRole('button', { name: 'Download MP4' })).toBeVisible();
    // Pro can turn the mark off; here (no account) it is allowed, Free keeps it (below)
    await s.getByTestId('video-made').evaluate(async (v: HTMLVideoElement) => { v.currentTime = 1; await new Promise((ok) => { v.onseeked = ok; }); });
    await shot(page, 'phone-3-ready');
    const madeUrl = (await s.getByTestId('video-made').getAttribute('src'))!;
    const made = await durationOf(page, madeUrl);
    const input = await page.evaluate(async (b64) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      return URL.createObjectURL(new Blob([bytes]));
    }, clip.buffer.toString('base64'));
    const original = await durationOf(page, input);
    expect(made.width).toBeGreaterThan(0);
    expect(made.height).toBeGreaterThan(made.width);   // the clip's own shape (portrait)
    expect(Math.abs(made.seconds - original.seconds)).toBeLessThan(0.35);
    const audio = await page.evaluate(async (src) => {
      const blob = await (await fetch(src)).blob();
      const ac = new OfflineAudioContext(2, 1, 48000);
      const buf = await ac.decodeAudioData(await blob.arrayBuffer());
      let peak = 0;
      for (let c = 0; c < buf.numberOfChannels; c++) for (const x of buf.getChannelData(c)) peak = Math.max(peak, Math.abs(x));
      return { seconds: buf.duration, peak, type: blob.type };
    }, madeUrl);
    expect(audio.type).toBe('video/mp4');
    expect(Math.abs(audio.seconds - original.seconds)).toBeLessThan(0.35);
    expect(audio.peak).toBeGreaterThan(0.01);   // the track is in it, not silence
    expect(uploads).toEqual([]);
    // another clip starts again
    await s.getByRole('button', { name: 'Music for another clip' }).click();
    await expect(s.getByRole('button', { name: 'Choose a clip' })).toBeVisible();
  });

  test('length only: 0:15 → fitted → the track downloads, exact to the sample', async ({ page }) => {
    const { id } = await openTrack(page);
    await openSheet(page);
    const s = sheet(page);
    await s.getByRole('button', { name: '0:15' }).click();
    await s.getByRole('button', { name: 'Fit the track' }).click();
    await expect(s.getByText('Fits your clip')).toBeVisible();
    await expect(s.locator('.vf-clip-tag')).toContainText('your length');
    await expect(s.locator('.vf-meta')).toHaveText(/^0:15 · [\d.]+ BPM$/);
    // no clip: the track itself is what goes out, with the steps to add it in a video editor
    await expect(s.getByText('Download the track fitted to your video')).toBeVisible();
    await shot(page, 'phone-2-length');
    const download = page.waitForEvent('download');
    await s.locator('.vf-foot').getByRole('button', { name: 'Download the track' }).click();
    expect((await download).suggestedFilename()).toMatch(/-video-15s\.mp3$/);
    await expect(s.getByText(/The track is downloading/)).toBeVisible();
    const dir = await exportsDir(page.request, id);
    const wav = fs.readdirSync(dir).find((f) => f.endsWith('-video-15s.wav'))!;
    const bytes = fs.readFileSync(path.join(dir, wav));
    const at = bytes.indexOf('data');
    const blockAlign = bytes.readUInt16LE(32);
    expect(bytes.readUInt32LE(24)).toBe(48000);
    expect(bytes.readUInt32LE(at + 4) / blockAlign).toBe(15 * 48000);
  });

  test('a track without sections: fitted by rule too, with the end drawn as its own part', async ({ page }) => {
    await openTrack(page, 'note("c3 e3 g3").s("triangle")\n');
    await openSheet(page);
    const s = sheet(page);
    await s.getByRole('button', { name: '1:30' }).click();
    await s.getByRole('button', { name: 'Fit the track' }).click();
    await expect(s.getByText('Fits your clip')).toBeVisible();
    await expect(s.locator('.vf-meta')).toHaveText(/^1:30 · [\d.]+ BPM$/);
    await expect(s.getByText('end', { exact: true }).first()).toBeAttached();
    await shot(page, 'phone-2-open-track');
  });

  test('sections written in a way that cannot be rearranged: no fit by rule, one change in the chat instead', async ({ page }) => {
    await openTrack(page, 'const parts = [[2, note("c3 e3 g3").s("triangle")], [2, note("c3").s("triangle")]]\narrange(...parts)\n');
    await openSheet(page);
    const s = sheet(page);
    await s.getByRole('button', { name: '0:30' }).click();
    await s.getByRole('button', { name: 'Fit the track' }).click();
    await expect(s.getByText('This track can’t be fitted to 0:30 by itself.')).toBeVisible();
    await shot(page, 'phone-2-ai');
    await s.getByRole('button', { name: 'Fit it to 0:30' }).click();
    await expect(sheet(page)).toHaveCount(0);
    await expect(page.locator('.msg.user', { hasText: 'Fit the track to exactly 0:30' })).toBeVisible();
  });

  test('Free: the track download meets the download wall, and nothing is sent', async ({ page }) => {
    await onFree(page);
    await openTrack(page);
    const starts: string[] = [];
    page.on('request', (r) => { if (/\/exports\/start/.test(r.url())) starts.push(r.url()); });
    await openSheet(page);
    const s = sheet(page);
    await s.getByRole('button', { name: '0:15' }).click();
    await s.getByRole('button', { name: 'Fit the track' }).click();
    await s.locator('.vf-foot').getByRole('button', { name: 'Download the track' }).click();
    await expect(page.locator('[role=dialog][aria-labelledby="upgrade-title"]')).toBeVisible();
    // the sheet steps aside for the wall, and comes back as it was
    await expect(sheet(page)).toHaveCount(0);
    await shot(page, 'phone-free-wall');
    expect(starts).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.locator('[role=dialog][aria-labelledby="upgrade-title"]')).toHaveCount(0);
    await openSheet(page);
    await expect(sheet(page).getByText('Fits your clip')).toBeVisible();
  });

  // the video saved on the device is never walled
  test('Free: the saved video is not walled and always keeps the shawarma.example mark: no switch', async ({ page }) => {
    test.setTimeout(120_000);
    await onFree(page, { trackOffer: { priceUsd: 5 } });
    await openTrack(page);
    const clip = await makeClip(page, 3.5);
    await openSheet(page);
    const s = sheet(page);
    await page.setInputFiles('[data-testid=video-file]', clip);
    await s.getByRole('button', { name: 'Fit the track' }).click();
    await s.getByRole('button', { name: 'Save video with sound' }).click();
    await expect(s.getByText('Your video is ready')).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('[role=dialog][aria-labelledby="take-title"], [role=dialog][aria-labelledby="upgrade-title"]')).toHaveCount(0);
    await expect(s.getByRole('switch')).toHaveCount(0);
    await expect(s.getByTestId('video-mark-on')).toContainText('The video shows shawarma.example.');
    await expect(s.getByTestId('video-mark-on')).toContainText('Pro, or taking this track, can turn it off');
  });

  test('Free with the one-time offer: the fitted track meets the same two-offer wall as every track download', async ({ page }) => {
    await onFree(page, { trackOffer: { priceUsd: 5 } });
    await openTrack(page);
    const starts: string[] = [];
    page.on('request', (r) => { if (/\/exports\/start/.test(r.url())) starts.push(r.url()); });
    await openSheet(page);
    const s = sheet(page);
    await s.getByRole('button', { name: '0:15' }).click();
    await s.getByRole('button', { name: 'Fit the track' }).click();
    await s.locator('.vf-foot').getByRole('button', { name: 'Download the track' }).click();
    const wall = page.locator('[role=dialog][aria-labelledby="take-title"]');
    await expect(wall).toBeVisible();
    await expect(wall.getByText('Take this track', { exact: true })).toBeVisible();
    await expect(wall.getByText('Every track: Pro')).toBeVisible();
    await expect(wall.getByText(/It does not include the parts pack/)).toBeVisible();
    expect(starts).toEqual([]);
  });

  test('a track paid for once (on Free): the fitted track downloads, and the saved video\'s mark can be turned off', async ({ page }) => {
    test.setTimeout(120_000);
    const name = `video-taken-${Date.now()}`;
    const { id } = (await (await page.request.post('/api/projects', { data: { name, code: CODE } })).json()) as { id: string };
    await onFree(page, { trackOffer: { priceUsd: 5 }, tracksTaken: [id] });
    await page.goto('/');
    await expect(page.locator('.cm-content')).toBeAttached();
    await expect.poll(() => page.evaluate(() => (window as any).__editor?.current?.getCode?.() ?? '')).toContain(CODE.split('\n')[0]);
    const clip = await makeClip(page, 3.5);
    await openSheet(page);
    const s = sheet(page);
    await page.setInputFiles('[data-testid=video-file]', clip);
    await s.getByRole('button', { name: 'Fit the track' }).click();
    const download = page.waitForEvent('download');
    await s.locator('.vf-alone').click();
    expect((await download).suggestedFilename()).toMatch(/-video-\d+s\.mp3$/);
    await expect(page.locator('[role=dialog][aria-labelledby="take-title"], [role=dialog][aria-labelledby="upgrade-title"]')).toHaveCount(0);
    // the video: its mark has a working switch for this track
    await s.getByRole('button', { name: 'Save video with sound' }).click();
    await expect(s.getByText('Your video is ready')).toBeVisible({ timeout: 60_000 });
    const mark = s.getByRole('switch');
    await expect(mark).toBeChecked();
    await expect(mark).toBeEnabled();
  });

  test('Free: a clip over 0:30 gets the plain line and the two-offer wall, not a video; a track paid for once saves it', async ({ page, browser }) => {
    test.setTimeout(180_000);
    await onFree(page, { trackOffer: { priceUsd: 5 } });
    const { id } = await openTrack(page);
    const clip = await makeClip(page, 32);
    await openSheet(page);
    const s = sheet(page);
    await page.setInputFiles('[data-testid=video-file]', clip);
    await s.getByRole('button', { name: 'Fit the track' }).click();
    await expect(s.getByText('Fits your clip')).toBeVisible();
    await expect(s.getByTestId('video-cap')).toHaveText('On Free, the video with sound is up to 0:30. For a longer one, take this track or try Pro.');
    await expect(page.getByRole('button', { name: 'Save video with sound' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Make it longer' }).click();
    await expect(page.locator('[role=dialog][aria-labelledby="take-title"]')).toBeVisible();
    // the same clip, the track paid for once: the video can be saved
    const other = await browser.newPage({ viewport: PHONE, isMobile: true, hasTouch: true });
    await onFree(other, { trackOffer: { priceUsd: 5 }, tracksTaken: [id] });
    await other.goto('/');
    await expect(other.locator('.cm-content')).toBeAttached();
    await expect.poll(() => other.evaluate(() => (window as any).__editor?.current?.getCode?.() ?? '')).toContain(CODE.split('\n')[0]);
    await openSheet(other);
    await other.setInputFiles('[data-testid=video-file]', clip);
    await sheet(other).getByRole('button', { name: 'Fit the track' }).click();
    await expect(sheet(other).getByTestId('video-cap')).toHaveCount(0);
    await expect(other.getByRole('button', { name: 'Save video with sound' })).toBeEnabled();
    await other.close();
  });

  test('Arabic: the sheet reads right to left', async ({ page }) => {
    await openTrack(page, CODE, 'ar');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await openSheet(page, 'موسيقى لفيديوك');
    const s = sheet(page);
    await expect(s.getByRole('heading', { name: 'موسيقى لفيديوك' })).toBeVisible();
    await shot(page, 'phone-1-add-ar');
    await s.getByRole('button', { name: '0:30' }).click();
    await s.getByRole('button', { name: 'اضبط اللحن' }).click();
    await expect(s.locator('.pill')).toHaveText('مضبوط على فيديوك');
    // the words on the reading side; the timeline stays left to right, as in the player
    const [clipBox, side] = await Promise.all([s.locator('.vf-clip').boundingBox(), s.locator('.vf-fit-side').boundingBox()]);
    expect(clipBox!.x).toBeGreaterThan(side!.x);
    expect(await s.locator('.player-arrange').evaluate((el) => getComputedStyle(el).direction)).toBe('ltr');
    await shot(page, 'phone-2-fitted-ar');
  });
});

test.describe('laptop', () => {
  test.use({ viewport: LAPTOP });

  test('the card above the parts: a clip, its cuts, the video saved on the device', async ({ page, request }) => {
    test.setTimeout(180_000);
    // the Player, then the download options' entry
    await request.put('/api/view', { data: { showCode: false } });
    await openTrack(page);
    const clip = await makeClip(page, 3.5);
    await expect(page.getByRole('region', { name: 'Player', exact: true })).toBeVisible();
    await page.locator('.export-opts summary').click();
    await page.locator('.export-opts').getByRole('button', { name: 'Music for my video' }).click();
    const card = page.locator('.vf-card');
    await expect(card).toBeVisible();
    // it sits above the parts
    const [cardBox, player] = await Promise.all([card.boundingBox(), page.locator('.code-tab .player').boundingBox()]);
    expect(cardBox!.y + cardBox!.height).toBeLessThanOrEqual(player!.y + 1);
    await shot(page, 'laptop-1-add');
    await page.setInputFiles('[data-testid=video-file]', clip);
    await card.getByRole('button', { name: 'Fit the track' }).click();
    await expect(card.getByText('Fits your clip')).toBeVisible();
    await expect(card.locator('.vf-name')).toHaveText(/^Made to 0:0[23]/);
    await expect(card.getByRole('button', { name: 'Change the clip' })).toBeVisible();
    const line = card.getByTestId('video-cut-line');
    const box = (await line.boundingBox())!;
    await line.click({ position: { x: box.width * 0.4, y: box.height / 2 } });
    await expect(card.locator('.vf-cut')).toHaveCount(1);
    await shot(page, 'laptop-2-fitted');
    await card.getByRole('button', { name: 'Save video with sound' }).click();
    await expect(card.getByText('Your video is ready')).toBeVisible({ timeout: 60_000 });
    // a laptop has no photo library: Download MP4
    await expect(card.getByRole('button', { name: 'Save to Photos' })).toHaveCount(0);
    const download = page.waitForEvent('download');
    await card.getByRole('button', { name: 'Download MP4' }).click();
    expect((await download).suggestedFilename()).toMatch(/\.mp4$/);
    await card.getByTestId('video-made').evaluate(async (v: HTMLVideoElement) => { v.currentTime = 1; await new Promise((ok) => { v.onseeked = ok; }); });
    await shot(page, 'laptop-3-ready');
    await card.getByRole('button', { name: 'Close' }).click();
    await expect(card).toHaveCount(0);
  });
});

// In WebKit (every iPhone browser), with no Play before it: an 8 s clip is fitted and saved.
test('iPhone (WebKit): save video with sound, with no Play first: the sound is made, the video is ready, the button counts the time', async ({ baseURL }) => {
  test.setTimeout(180_000);
  const { webkit, devices } = await import('@playwright/test');
  const { silenceContext } = await import('./silence');
  const { defaultBrowserType: _bt, ...iphone } = devices['iPhone 15'];
  const browser = await launch(webkit, { headless: true });
  try {
    const context = await browser.newContext({ ...iphone, baseURL });
    await silenceContext(context);
    const page = await context.newPage();
    await page.request.put('/api/view', { data: { showCode: false } });
    await openTrack(page);
    const clip = await makeClip(page, 8);
    expect(clip.mimeType).toBe('video/mp4');
    await page.locator('.play-bar-more').first().tap();
    await page.locator('.action-sheet-item', { hasText: 'Music for my video' }).tap();
    const s = sheet(page);
    await expect(s).toBeVisible();
    await page.setInputFiles('[data-testid=video-file]', clip);
    await expect(s.locator('.vf-picked')).toContainText(/your clip · 0:0[78]/);
    await s.getByRole('button', { name: 'Fit the track' }).tap();
    await expect(s.getByText('Fits your clip')).toBeVisible();
    const t0 = Date.now();
    await s.getByRole('button', { name: 'Save video with sound' }).tap();
    // the sound is made (well inside its limit), then the recording counts the clip's time ("Making your video… 0:03 of 0:07")
    await expect(s.getByRole('button', { name: /^Making your video… 0:0\d of 0:0[78]$/ })).toBeVisible({ timeout: 30_000 });
    await expect(s.getByText('Your video is ready')).toBeVisible({ timeout: 60_000 });
    expect(Date.now() - t0).toBeLessThan(60_000);
    await context.close();
  } finally { await browser.close(); }
});
