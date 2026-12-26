// The toolbar's volume (both views) changes what reaches the speakers, measured at the output; Mute silences it; the
// level is remembered after a reload; the level meter still shows the song's own level; exports are never quieter.
import { expect, test, type APIRequestContext, type Frame, type Page } from '@playwright/test';

const SONG = 'setcpm(60)\nnote("c3 e3 g3 c4").s("sawtooth").gain(.5)\n';
const editorCode = (page: Page) => page.evaluate(() => (window as any).__editor.current.getCode() as string);
const runtimeFrame = (page: Page): Frame => page.frames().find((f) => f.url().includes('runtime'))!;

/** RMS of what leaves the volume control (the speakers' input), over about 300 ms. */
const outputRms = (page: Page) => runtimeFrame(page).evaluate(async () => {
  const node = (globalThis as any).__volumeNode as GainNode;
  const ctx = node.context as AudioContext;
  const a = ctx.createAnalyser();
  a.fftSize = 2048;
  const sink = ctx.createGain();
  sink.gain.value = 0;
  node.connect(a); a.connect(sink); sink.connect(ctx.destination);
  const buf = new Float32Array(a.fftSize);
  let sum = 0, n = 0;
  for (let i = 0; i < 6; i++) {
    await new Promise((r) => setTimeout(r, 50));
    a.getFloatTimeDomainData(buf);
    for (const x of buf) { sum += x * x; n++; }
  }
  node.disconnect(a);
  return Math.sqrt(sum / n);
});

async function openSong(page: Page, request: APIRequestContext) {
  const name = `volume-${Date.now()}`;
  await request.post('/api/projects', { data: { name, code: SONG } });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect.poll(() => editorCode(page)).toBe(SONG);
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
}
/** The slider, in the panel the toolbar's speaker opens (opened if it is closed). */
async function openVolume(page: Page) {
  const panel = page.getByRole('group', { name: 'Volume' });
  if (!(await panel.isVisible())) await page.locator('.volume > summary').click();
  await expect(panel).toBeVisible();
  return panel;
}
const slider = (page: Page) => page.getByRole('group', { name: 'Volume' }).getByRole('slider', { name: 'Volume' });
async function play(page: Page) {
  await page.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+Enter');
  await page.waitForFunction(() => (window as any).__runtime?.started === true);
  await page.waitForTimeout(400);
}

test('the volume changes what reaches the speakers, mutes, and is remembered', async ({ page, request }) => {
  await page.addInitScript(() => { if (!sessionStorage.getItem('e2e-volume-seeded')) { localStorage.removeItem('shawarma.volume'); sessionStorage.setItem('e2e-volume-seeded', '1'); } });
  await openSong(page, request);
  await expect(page.locator('.volume > summary')).toHaveAttribute('aria-label', 'Volume 80%');
  await openVolume(page);
  await expect(slider(page)).toHaveValue('80');
  await play(page);
  const full = await outputRms(page);
  expect(full).toBeGreaterThan(0.01);

  await openVolume(page);   // (clicking into the code to play closed it)
  await slider(page).fill('20');
  await page.waitForTimeout(200);
  const quiet = await outputRms(page);
  // 20% of the way sounds a lot quieter: (0.2 / 0.8)^2 = 1/16 of the power's square root -> about 1/16 of the RMS
  // (the two are measured on different beats of the track, so up to 0.18: still far from the 0.25 of 20 / 80)
  expect(quiet / full).toBeLessThan(0.18);
  expect(quiet / full).toBeGreaterThan(0.02);

  // the level meter shows the song itself, not the listening level
  const meter = await page.evaluate(() => (window as any).__runtime.levels?.peak?.[0] ?? 0);
  expect(meter).toBeGreaterThan(quiet);

  await page.getByRole('group', { name: 'Volume' }).getByRole('button', { name: 'Mute' }).click();
  await page.waitForTimeout(200);
  expect(await outputRms(page)).toBeLessThan(full / 200);
  await page.getByRole('group', { name: 'Volume' }).getByRole('button', { name: 'Unmute' }).click();
  await expect(slider(page)).toHaveValue('20');

  // remembered: after a reload the slider and the sound are where they were left
  await page.reload();
  await page.waitForFunction(() => Boolean((window as any).__editor?.current));
  await expect.poll(() => editorCode(page)).toBe(SONG);
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  await expect(page.locator('.volume > summary')).toHaveAttribute('aria-label', 'Volume 20%');
  await openVolume(page);
  await expect(slider(page)).toHaveValue('20');
  await play(page);
  const again = await outputRms(page);
  expect(again / full).toBeLessThan(0.12);

  // an export is never quieter: rendered with the volume at zero, the audio is all there
  await openVolume(page);
  await slider(page).fill('0');
  const peak = await page.evaluate(async (code) => {
    const r = await (window as any).__runtime.render(code, 0, 1);
    let p = 0; for (const x of r.channels[0]) p = Math.max(p, Math.abs(x));
    return p;
  }, SONG);
  expect(peak).toBeGreaterThan(0.05);
});

test('the volume is in the toolbar of the player view too', async ({ page, request }) => {
  await request.put('/api/view', { data: { showCode: false } });
  try {
    await openSong(page, request);
    await expect(page.getByRole('region', { name: 'Player', exact: true })).toBeVisible();
    await openVolume(page);
    await expect(slider(page)).toBeVisible();
  } finally {
    await request.put('/api/view', { data: { showCode: true } });
  }
});
