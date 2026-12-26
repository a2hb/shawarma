// The tools for the visitor's own sound files (landing/filetools), on the prerendered production pages, in Chromium: a file
// with a known fault goes in, the tool says what it is, plays it and gives back a file without it. And the promise on
// the page: whatever is dropped, no request carries the file, its name or its sound, and no visit recorder loads.
import fs from 'node:fs';
import { expect, test, type Page, type Request } from '@playwright/test';   // no account and no database: not ./fixtures
import { prodUrl } from './env';
import { silenceContext } from '../e2e/silence';
import { readWav, wavParts } from '../src/landing/filetools/wav';
import { checkSeam } from '../src/landing/filetools/loop';
import { LoudnessMeter } from '../../shared/src/loudness';

const RATE = 44100;
const SHOTS = process.env.SHOTS_DIR;
const NOTES = [220, 330, 277, 440, 247, 370, 294, 494];
const tone = (seconds: number, f: (t: number) => number) => { const x = Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => f(i / RATE)); return [x, x.slice()]; };
const tune = (t: number) => { const n = Math.floor(t * 2); const u = t - n / 2; return 0.4 * Math.exp(-5 * u) * Math.sin(2 * Math.PI * NOTES[n % 8] * u); };
const file = (name: string, ch: Float32Array[]) => ({ name, mimeType: 'audio/wav', buffer: Buffer.concat(wavParts(ch, RATE)) });
/** A word no page has, in every dropped file's name. */
const SECRET = 'zebra-quilt';
const CLICKS = file(`${SECRET}-clicks.wav`, tone(2 + 1 / 441 / 4, (t) => 0.4 * Math.sin(2 * Math.PI * 441 * t)));

const SIZES = { phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, laptop: { viewport: { width: 1280, height: 800 } } };
async function open(browser: import('@playwright/test').Browser, path: string, size: keyof typeof SIZES = 'laptop') {
  const ctx = await browser.newContext({ ...SIZES[size], baseURL: prodUrl });
  await silenceContext(ctx);
  await ctx.route((u) => u.pathname === '/api/try', (r) => r.fulfill({ json: { available: true } }));
  await ctx.route(/\/api\/try\/event$/, (r) => r.fulfill({ json: { ok: true } }));
  await ctx.addInitScript(() => {
    const w = window as unknown as { umami: unknown; __sent: [string, unknown][] };
    w.__sent = [];
    w.umami = { track: (event: string, data: unknown) => { w.__sent.push([event, data]); }, identify: () => {} };
  });
  const page = await ctx.newPage();
  const requests: Request[] = []; const errors: string[] = [];
  page.on('request', (r) => requests.push(r));
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (/Content Security Policy|Refused to/.test(m.text())) errors.push(m.text()); });
  await page.goto(path);
  await expect(page.locator('[data-file-tool][data-ready]')).toBeAttached();
  const sent = () => page.evaluate(() => (window as unknown as { __sent: [string, unknown][] }).__sent.filter(([e]) => e.startsWith('file-')));
  return { ctx, page, requests, errors, sent };
}
async function downloaded(page: Page, press = 'Download WAV') {
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: press }).click()]);
  return { name: d.suggestedFilename(), bytes: new Uint8Array(fs.readFileSync(await d.path())) };
}
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

test('a click is found, heard, fixed, and the download is clean with loop points inside', async ({ browser }) => {
  const { ctx, page, errors, sent } = await open(browser, '/tools/seamless-loop');
  await expect(page.getByText('Your file stays on your device.')).toBeVisible();
  await page.locator('[data-ft-input]').setInputFiles(CLICKS);
  await expect(page.locator('[data-ft-found]')).toHaveText('There is a click where the end meets the start.');
  // the suggested fix is on, and the page says what it is like now
  await expect(page.getByRole('radio', { name: 'Cut at a quiet point' })).toBeChecked();
  await expect(page.locator('[data-ft-now]')).toContainText('Now it repeats cleanly.');
  await page.locator('label', { hasText: 'As it is' }).click();
  await expect(page.locator('[data-ft-now]')).toContainText('You may still hear a click.');
  await page.locator('label', { hasText: 'Short crossfade' }).click();
  await expect(page.locator('[data-ft-now]')).toContainText('The crossfade made it 40 ms shorter.');
  const play = page.locator('[data-ft-play]');
  await play.click();
  await expect(play).toHaveText('Stop');
  await expect.poll(() => page.locator('[data-ft-wave]').evaluate((e) => Number(e.style.getPropertyValue('--head')))).toBeGreaterThan(0);
  // a change of the fix goes on playing
  await page.locator('label', { hasText: 'Cut at a quiet point' }).click();
  await expect(play).toHaveText('Stop');
  await page.keyboard.press('Escape');
  await expect(play).toHaveText('Play on repeat');
  const d = await downloaded(page);
  expect(d.name).toBe(`${SECRET}-clicks-loop.wav`);
  const wav = readWav(d.bytes)!;
  expect(checkSeam(wav, 0, wav.ch[0].length).verdict).toBe('clean');
  expect(wav.loop).toEqual({ start: 0, end: wav.ch[0].length });
  expect(await sent()).toEqual([['file-open', { tool: 'loop', how: 'own', found: 'click' }], ['file-play', { tool: 'loop' }], ['file-download', { tool: 'loop', how: 'quiet', now: 'clean' }]]);
  expect(errors).toEqual([]);
  await ctx.close();
});

test('a track that fades out: the page finds a loop inside it, and can keep the opening', async ({ browser }) => {
  const { ctx, page, errors } = await open(browser, '/tools/seamless-loop', 'phone');
  await page.locator('[data-ft-input]').setInputFiles(file('fades.wav', tone(24, (t) => (t < 2 ? 0.3 * Math.sin(2 * Math.PI * 150 * t) : tune(t)) * (t > 20 ? (24 - t) / 4 : 1))));
  await expect(page.locator('[data-ft-found]')).toContainText('dies away at the end');
  await expect(page.locator('[data-ft-now]')).toContainText('Now it repeats cleanly.');
  await expect(page.locator('[data-ft-now]')).toContainText('kept its exact length');
  await page.getByText('Keep the opening').click();
  const wav = readWav((await downloaded(page)).bytes)!;
  expect(wav.loop!.start).toBeGreaterThan(RATE / 4);
  const turn = (wav.loop!.end - wav.loop!.start) / RATE / 4;
  expect(Math.abs(turn - Math.round(turn))).toBeLessThan(0.002);
  await fits(page);
  expect(errors).toEqual([]);
  await ctx.close();
});

test('the length: an exact fade, its own ending, a wrong time said plainly, by keyboard', async ({ browser }) => {
  const { ctx, page, errors, sent } = await open(browser, '/tools/music-length');
  await page.locator('[data-ft-input]').setInputFiles(file(`${SECRET}.wav`, tone(24, tune)));
  await expect(page.locator('[data-ft-found]')).toHaveText('This track is 0:24 long.');
  const time = page.getByRole('textbox', { name: 'New length' });
  await time.fill('soon');
  await expect(page.locator('[data-ft-now]')).toHaveText('Type a length from 0:03 to 60:00.');
  await expect(page.getByRole('button', { name: 'Download WAV' })).toBeDisabled();
  await time.fill('0:40');
  await expect(page.locator('[data-ft-now]')).toContainText('It will be 0:40 long.');
  await page.getByRole('radio', { name: 'Its own ending' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: 'Fade out' })).toBeChecked();
  await time.fill('1:07');
  await expect(page.locator('[data-ft-now]')).toContainText('It will be 1:07 long.');
  await page.getByRole('button', { name: 'Hear a join' }).click();
  await expect(page.locator('[data-ft-second]')).toHaveText('Stop');
  await expect(page.locator('[data-ft-second]')).toHaveText('Hear a join', { timeout: 15_000 });   // six seconds, then it stops itself
  const d = await downloaded(page);
  expect(d.name).toBe(`${SECRET}-1m07s.wav`);
  expect(readWav(d.bytes)!.ch[0].length).toBe(67 * RATE);
  expect((await sent()).at(-1)).toEqual(['file-download', { tool: 'length', how: 'fade' }]);
  expect(errors).toEqual([]);
  await ctx.close();
});

test('the loudness: two files measured, brought to one level, in one zip', async ({ browser }) => {
  const { ctx, page, errors } = await open(browser, '/tools/loudness', 'phone');
  const at = (g: number) => tone(3, (t) => g * Math.sin(2 * Math.PI * 997 * t));
  // full scale in both channels is 0 LUFS (BS.1770): these are -20 and -30
  await page.locator('[data-ft-input]').setInputFiles([file(`${SECRET}-a.wav`, at(0.1)), file(`${SECRET}-b.wav`, at(0.0316))]);
  const rows = page.locator('[data-ft-files] tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('-20.0 LUFS');
  await expect(rows.nth(1)).toContainText(/-30\.[01] LUFS/);
  await expect(rows.nth(1)).toContainText(/\+16\.[01] dB/);
  await expect(page.locator('[data-ft-now]')).toContainText(/10\.[01] LU apart/);
  await page.locator('label', { hasText: '-23, European TV' }).click();
  await expect(rows.nth(0)).toContainText('-3.0 dB');
  const d = await downloaded(page, 'Download all (.zip)');
  expect(d.name).toBe('loudness.zip');
  // the first file starts after its 30-byte header and its name
  const v = new DataView(d.bytes.buffer, d.bytes.byteOffset);
  const from = 30 + v.getUint16(26, true);
  const wav = readWav(d.bytes.slice(from, from + v.getUint32(18, true)))!;
  const m = new LoudnessMeter(RATE); m.push(wav.ch);
  expect(m.integrated()).toBeCloseTo(-23, 0);
  await fits(page);
  expect(errors).toEqual([]);
  await ctx.close();
});

test('the example plays for someone with no file of their own; a file that is not sound gets a plain answer', async ({ browser }) => {
  const { ctx, page, errors, sent } = await open(browser, '/tools/seamless-loop', 'phone');
  await page.getByRole('button', { name: 'Try an example' }).click();
  await expect(page.locator('[data-ft-now]')).toContainText('Now it repeats cleanly.');
  // the way on: a track made here
  await page.getByRole('link', { name: 'Or make a new track here' }).click();
  await expect(page.locator('#mf-box')).toBeInViewport();
  await page.locator('[data-ft-input]').setInputFiles({ name: 'notes.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('not a sound at all') });
  await expect(page.locator('[data-ft-found]')).toHaveText('Your browser cannot read this file. Try a WAV or an MP3.');
  await expect(page.locator('[data-ft-panel]')).toBeHidden();
  expect((await sent()).filter(([n]) => n === 'file-open').map(([, d]) => d)).toEqual([expect.objectContaining({ how: 'example' }), expect.objectContaining({ how: 'own', found: 'unreadable' })]);
  expect(errors).toEqual([]);
  await ctx.close();
});

test('the promise: after a drop on each page, no request but the page\'s own files; none has the name or the sound', async ({ browser }) => {
  for (const path of ['/tools/seamless-loop', '/tools/music-length', '/tools/loudness', '/ar/tools/seamless-loop']) {
    const { ctx, page, requests } = await open(browser, path);
    await page.waitForLoadState('networkidle');
    const before = requests.length;
    // dropped on the page, as from the desktop, not only picked
    const data = await page.evaluateHandle(([name, b64]) => {
      const dt = new DataTransfer();
      dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name, { type: 'audio/wav' }));
      return dt;
    }, [CLICKS.name, CLICKS.buffer.toString('base64')] as const);
    await page.dispatchEvent('body', 'drop', { dataTransfer: data });
    await expect(page.locator('[data-ft-panel]')).toBeVisible();
    if (await page.locator('[data-ft-play]').count()) await page.locator('[data-ft-play]').click();
    const [d] = await Promise.all([page.waitForEvent('download'), page.locator('[data-ft-download]').click()]);
    expect(d.url()).toMatch(/^blob:/);
    // someone taps the file's name again and again: the page's own check reports such taps, by the tapped thing's words
    const name = page.locator('[data-ft-files] th[scope=row]');
    if (await name.count()) for (let i = 0; i < 4; i++) await name.click({ delay: 10 });
    await page.waitForTimeout(500);
    // whatever the page still asks for is a GET of its own with nothing in it, or its own error log (checked for the name below)
    for (const r of requests.slice(before)) expect(r.url().startsWith('blob:') || new URL(r.url()).pathname === '/api/errors' || (r.method() === 'GET' && new URL(r.url()).search === ''), `${path}: ${r.method()} ${r.url()} ${r.postData() ?? ''}`).toBe(true);
    for (const r of requests) expect(`${r.url()} ${r.postData() ?? ''}`, path).not.toContain(SECRET.split('-')[0]);
    expect(requests.filter((r) => r.url().includes('recorder.js')), path).toEqual([]);
    expect(JSON.stringify(await page.evaluate(() => (window as unknown as { __sent: unknown }).__sent))).not.toContain('zebra');
    await ctx.close();
  }
});

test('every width from 320 to 2560, both languages: nothing runs off the side, with a file open', async ({ browser }) => {
  test.setTimeout(240_000);
  for (const lang of ['', '/ar']) for (const [path, n] of [['/tools/seamless-loop', 'loop'], ['/tools/music-length', 'length'], ['/tools/loudness', 'level']]) {
    const { ctx, page } = await open(browser, lang + path);
    await page.locator('[data-ft-input]').setInputFiles(file('my-track.wav', tone(24, tune)));
    await expect(page.locator('[data-ft-panel]')).toBeVisible();
    for (const width of [320, 390, 560, 820, 1280, 1920, 2560]) {
      await page.setViewportSize({ width, height: width < 700 ? 800 : 900 });
      await fits(page);
      // nothing in the tool is wider than the tool
      expect(await page.locator('[data-file-tool]').evaluate((e) => e.scrollWidth - e.clientWidth), `${path} ${width}`).toBeLessThanOrEqual(1);
      if (SHOTS && [320, 390, 820, 1280].includes(width)) await page.screenshot({ path: `${SHOTS}/${n}-${lang ? 'ar' : 'en'}-${width}.png`, fullPage: false, clip: undefined });
      if (SHOTS && [390, 1280].includes(width)) await page.locator('[data-file-tool]').screenshot({ path: `${SHOTS}/${n}-tool-${lang ? 'ar' : 'en'}-${width}.png` });
    }
    await ctx.close();
  }
});

// pixel check: after a wrong file the answer was under the edge of a small screen, as if nothing happened
test('the answer to a wrong file is on the screen, on small screens too; the open file has its name', async ({ browser }) => {
  const { ctx, page } = await open(browser, '/tools/seamless-loop', 'phone');
  for (const path of ['/tools/seamless-loop', '/ar/tools/music-length', '/tools/loudness']) for (const [width, height] of [[320, 568], [390, 844], [844, 390], [1280, 720]]) {
    await page.setViewportSize({ width, height });
    await page.goto(path);
    await expect(page.locator('[data-file-tool][data-ready]')).toBeAttached();
    await page.locator('[data-ft-input]').setInputFiles({ name: 'notes.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('not a sound at all') });
    await expect(page.locator('[data-ft-found][data-verdict="click"]')).toBeInViewport({ ratio: 0.9 });
  }
  await page.goto('/tools/seamless-loop');
  await expect(page.locator('[data-file-tool][data-ready]')).toBeAttached();
  await page.locator('[data-ft-input]').setInputFiles(CLICKS);
  await expect(page.locator('[data-ft-name]')).toHaveText(CLICKS.name);
  if (SHOTS) { await page.setViewportSize({ width: 390, height: 844 }); await page.screenshot({ path: `${SHOTS}/loop.png` }); }
  await ctx.close();
});
