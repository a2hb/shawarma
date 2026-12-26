// The light copies of the recorded sounds (src/audio/lightSounds.ts, deploy/light-sounds.mts) on the built app with its
// real rules, in Chromium and in WebKit: the table's first scene plays from the copies and asks for no original, and with
// the copies gone it plays the originals. The copies are made here, by the deploy's own code, from what the stand-in for
// the packs has. (No list at all, as before the server has made any: every other spec.) Needs ffmpeg with libopus.
import { chromium, webkit, type Browser } from '@playwright/test';
import { lighten, splitFont } from '../../../deploy/light-sounds.mjs';
import { silenceContext } from '../e2e/silence';
import { packsPort, prodUrl } from './env';
import { expect, test } from './fixtures';
import { launch } from '../e2e/browsers';

const packs = `http://127.0.0.1:${packsPort}/packs`;
/** The soundfonts of the first scene. */
const FONTS = ['0240_JCLive_sf2_file', '0730_JCLive_sf2_file', '0210_JCLive_sf2_file'];
const fonts = new Map<string, NonNullable<ReturnType<typeof splitFont>>>();
const copies = new Map<string, Promise<Buffer | null>>();
/** Long: WebKit has no switch for the audio device, and on a Mac whose audio service is slow its sound clock crawls. */
const LONG = { timeout: 170_000 };
const cors = { 'access-control-allow-origin': '*' };

test.beforeEach(() => { test.setTimeout(600_000); });
test.beforeAll(async () => {
  for (const f of FONTS) fonts.set(f, splitFont(await (await fetch(`${packs}/gm/${f}.js`)).text())!);
});

async function table(browser: Browser, gone: boolean) {
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 } });
  await silenceContext(ctx);
  // every recorded sound that starts, by its length
  await ctx.addInitScript(() => {
    const w = window as unknown as { __played: number[] }; w.__played = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, ...a: [number?, number?, number?]) { if (this.buffer) w.__played.push(this.buffer.duration); return start.apply(this, a); };
  });
  await ctx.route(`${packs}/light-1.json`, (r) => r.fulfill({ headers: cors, json: { v: 1, wav: { VCSL: [], 'uzu-drumkit': [], mrid: [] }, flac: { VCSL: [], 'uzu-drumkit': [], mrid: [] }, gm: Object.fromEntries([...fonts].map(([f, p]) => [f, p.zones])) } }));
  await ctx.route((u) => u.href.startsWith(`${packs}/light-1/`), async (r) => {
    const rel = r.request().url().slice(`${packs}/light-1/`.length);
    if (gone) return r.fulfill({ status: 404, headers: cors });
    const part = /^gm\/([\w-]+)\/(\d+)\.mp3$/.exec(rel);
    if (part) return r.fulfill({ headers: cors, contentType: 'audio/mpeg', body: fonts.get(part[1])!.files[Number(part[2])] });
    let made = copies.get(rel);
    if (!made) copies.set(rel, made = (async () => { const l = await lighten(Buffer.from(await (await fetch(`${packs}/${rel.replace(/\.ogg$/, '.wav')}`)).arrayBuffer())); return l.kind === 'opus' ? l.copy : null; })());
    const body = await made;
    return body ? r.fulfill({ headers: cors, contentType: 'audio/ogg', body }) : r.fulfill({ status: 404, headers: cors });
  });
  const page = await ctx.newPage();
  const got: string[] = [];
  page.on('response', (r) => { if (r.ok() && r.url().startsWith(packs)) got.push(r.url().slice(packs.length + 1)); });
  await page.goto(`${prodUrl}/table`);
  await page.locator('.tb-scene').first().click();
  // Safari: a tap before the music's own frame is ready asks for a second one ("Tap again for sound"), and no more
  if (browser.browserType().name() === 'webkit') {
    await expect(page.locator('.runtime-frame.prime')).toHaveCount(1, { timeout: 60_000 });
    if (await page.locator('.tb-scene.on').count() === 0) { const at = (await page.locator('.tb-scene').first().boundingBox())!; await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2); }
  }
  await expect(page.locator('.tb-scene.on')).toHaveCount(1, LONG);
  const played = async () => { for (const f of page.frames()) if (/runtime\.html/.test(f.url())) return f.evaluate(() => (window as unknown as { __played: number[] }).__played); return []; };
  return { ctx, page, got, played };
}

for (const [name, type] of [['Chromium', chromium], ['WebKit', webkit]] as const) test.describe(name, () => {
  let browser: Browser;
  test.beforeAll(async () => { browser = await launch(type, { headless: true, ...(name === 'Chromium' ? { args: ['--mute-audio', '--disable-audio-output', '--site-per-process', '--autoplay-policy=document-user-activation-required'] } : {}) }); });
  test.afterAll(async () => { await browser?.close(); });

  test('a table scene plays from the copies: harp, drum and instruments, and asks for no original of theirs', async () => {
    const { ctx, got, played } = await table(browser, false);
    await expect.poll(() => got.filter((u) => /Folk%20Harp.*\.ogg$/.test(u)).length, LONG).toBeGreaterThan(2);
    await expect.poll(() => got.filter((u) => u.endsWith('.mp3')).length, LONG).toBeGreaterThan(2);
    // many different recordings are heard, not only the ones made in code
    await expect.poll(async () => new Set((await played()).filter((d) => d > 0.3).map((d) => d.toFixed(3))).size, LONG).toBeGreaterThan(4);
    expect(got.filter((u) => /Folk%20Harp.*\.wav$/.test(u))).toEqual([]);
    expect(got.filter((u) => FONTS.some((f) => u === `gm/${f}.js`))).toEqual([]);
    await ctx.close();
  });

  test('with the copies gone, the originals play', async () => {
    const { ctx, got, played } = await table(browser, true);
    await expect.poll(() => got.filter((u) => /Folk%20Harp.*\.wav$/.test(u)).length, LONG).toBeGreaterThan(2);
    await expect.poll(() => got.filter((u) => u.startsWith('gm/')).length, LONG).toBeGreaterThan(2);
    await expect.poll(async () => new Set((await played()).filter((d) => d > 0.3).map((d) => d.toFixed(3))).size, LONG).toBeGreaterThan(4);
    await ctx.close();
  });
});
