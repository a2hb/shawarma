// The output ceiling, the level and worklets loaded from this site, through the real song runtime.
import { expect, test, type Page } from '@playwright/test';

async function open(page: Page) {
  await page.goto('/');
  // (the first screen asks what to hear; the beat is behind "Start from a ready track")
  const ready = page.getByRole('link', { name: 'Start from a ready track' });
  await ready.or(page.locator('.cm-content')).first().waitFor();
  if (await ready.isVisible()) { await ready.click(); await page.getByRole('button', { name: 'Start with a beat' }).click(); }
  await expect(page.locator('.cm-content')).toBeVisible();
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
}

test('a far too loud track renders raw (one exact level later: no ceiling bends it first); worklet sounds still render', async ({ page }) => {
  await open(page);
  const r = await page.evaluate(async () => {
    const p = (window as any).__runtime;
    const o = { targetSec: 1000, minSec: 1000, maxSec: 1000, longSec: 1000 };
    const peak = (chs: Float32Array[]) => { let m = 0; for (const c of chs) for (const x of c) m = Math.max(m, Math.abs(x)); return m; };
    const loud = await p.render('setcpm(60)\nstack(note("c2 c3 g2 c3").s("sawtooth").gain(4), s("bd*4").gain(4))', 0, 2, o);
    const quiet = await p.render('setcpm(60)\nnote("c3").s("sine").gain(0.3)', 0, 1, o);
    // supersaw is one of superdough's worklet processors: it only sounds when the worklet module loaded
    const saw = await p.render('setcpm(60)\nnote("c3").s("supersaw").gain(0.5)', 0, 1, o);
    return { loud: peak(loud.channels), quiet: peak(quiet.channels), saw: peak(saw.channels), missing: [...loud.missing, ...saw.missing] };
  });
  expect(r.missing).toEqual([]);
  // raw float: the peaks over full scale are kept for the download's level and limiter (server http/exports.ts)
  expect(r.loud).toBeGreaterThan(1);
  expect(r.quiet).toBeGreaterThan(0.05);
  expect(r.quiet).toBeLessThan(0.7);
  expect(r.saw).toBeGreaterThan(0.05);
});

/** Peak and RMS of what reaches the speakers' input (the volume node), over about a second. */
const output = (page: Page) => page.frames().find((f) => f.url().includes('runtime'))!.evaluate(async () => {
  const node = (globalThis as any).__volumeNode as GainNode;
  const ctx = node.context as AudioContext;
  const a = ctx.createAnalyser();
  a.fftSize = 2048;
  const sink = ctx.createGain();
  sink.gain.value = 0;
  node.connect(a); a.connect(sink); sink.connect(ctx.destination);
  const buf = new Float32Array(a.fftSize);
  let peak = 0, sum = 0, n = 0;
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 45));
    a.getFloatTimeDomainData(buf);
    for (const x of buf) { peak = Math.max(peak, Math.abs(x)); sum += x * x; n++; }
  }
  node.disconnect(a);
  return { peak, rms: Math.sqrt(sum / n) };
});

test('live: a far too loud track is turned down to the level and its peaks stay under the ceiling', async ({ page }) => {
  await open(page);
  const code = 'setcpm(60)\nstack(note("c2 c3 g2 c3").s("sawtooth").gain(4), s("bd*4").gain(4))';
  await page.evaluate((c) => (window as any).__editor.current.setCode(c), code);
  await page.locator('.cm-content').click();
  expect(await page.evaluate(() => (window as any).__editor.current.play().then(() => 'ok', (e: Error) => e.message))).toBe('ok');
  // the level follows within a few seconds (down fast)
  await page.waitForTimeout(4000);
  const o = await output(page);
  const level = await page.frames().find((f) => f.url().includes('runtime'))!.evaluate(() => (globalThis as any).__levelNode.gain.value as number);
  await page.evaluate(() => (window as any).__editor.current.stop());
  expect(level, 'the level gain turned the track down').toBeLessThan(0.5);
  expect(o.peak).toBeLessThanOrEqual(10 ** (-1 / 20) + 1e-3);
  expect(o.rms).toBeGreaterThan(0.01);
});
