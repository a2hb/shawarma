// The tap controls: tempo, key, mute, level and sound of a part, each an edit of the track saved as a version, with
// no AI call; heard at the next bar line; Undo one tap at a time. On a laptop, a tablet and an iPhone (WebKit), in
// English and Arabic. TAPS_SHOTS=<folder>: the screens as pictures, light and dark.
import { devices, expect, test, webkit, type APIRequestContext, type Page } from '@playwright/test';
import { assertSilent, silenceContext } from './silence';
import { launch } from './browsers';

const SONG = `setcpm(104/4) // 104 BPM

const drums = stack(
  s("bd*4").bank("909").gain(.6),
  s("hh*8").bank("909").gain(.4)
)
const bass = note("<d2 bb1 f2 c2>").s("sawtooth").lpf(400).gain(.3)
const chords = note("<[d3,f3,a3] [bb2,d3,f3]>").s("piano").gain(.4)
const lead = note("<62 63.5 65 67>*2").s("ney").gain(.4)

arrange(
  [2, stack(drums, bass)],                // intro
  [4, stack(drums, bass, chords, lead)],  // groove
  [2, stack(chords, lead)],               // ending
)
`;
const code = (page: Page) => page.evaluate(() => (window as any).__editor?.current?.getCode() as string | undefined);
const lastPlayed = (page: Page) => page.evaluate(() => (window as any).__lastPlayed as string | undefined);
const versions = async (request: APIRequestContext, id: string) => ((await (await request.get(`/api/projects/${id}`)).json()).versions as { message: string }[]).map((v) => v.message);

async function make(request: APIRequestContext, prefix: string, body = SONG) {
  await request.put('/api/view', { data: { showCode: false } });
  const name = `${prefix}-${Date.now()}`;
  const made = await (await request.post('/api/projects', { data: { name, code: body } })).json();
  return { name, id: made.id as string };
}
async function openLaptop(page: Page, body = SONG, path = '/', ruler = true) {
  await page.goto(path);
  await expect.poll(() => code(page), { timeout: 30_000 }).toBe(body);
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  const player = page.locator('section.player');
  await expect(player.locator('.player-lane').first()).toBeVisible();
  if (ruler) await expect(player.locator('.player-seek-input')).toBeVisible();   // the check of the track is in: the ruler stands
  return player;
}
const shots = process.env.TAPS_SHOTS;
const shot = async (page: Page, name: string) => { if (shots) { await page.waitForTimeout(350); await page.screenshot({ path: `${shots}/${name}.png` }); } };

test.afterEach(async ({ request }) => { await request.put('/api/view', { data: { showCode: true } }); });

test('laptop: each tap changes the code, is heard with no stop, is one version, and Undo takes it back; no AI call', async ({ page, request }) => {
  const { id } = await make(request, 'taps');
  const asked: string[] = [];
  page.on('request', (r) => { if (r.method() === 'POST' && /\/(chat|ai|try|refine)/.test(new URL(r.url()).pathname)) asked.push(r.url()); });
  const player = await openLaptop(page);
  await player.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(player.getByRole('button', { name: 'Stop', exact: true })).toBeVisible({ timeout: 15_000 });
  await page.evaluate(() => { (window as any).__stops = 0; (window as any).__runtime && setInterval(() => { if (!(window as any).__runtime.started) (window as any).__stops++; }, 50); });

  await player.getByRole('button', { name: 'Faster' }).click();
  await expect.poll(() => code(page)).toContain('setcpm(105/4) // 105 BPM');
  await expect.poll(() => lastPlayed(page)).toContain('setcpm(105/4)');
  await expect.poll(() => versions(request, id)).toContain('Tempo 105 BPM');

  await player.getByRole('button', { name: 'Higher key' }).click();
  await player.getByRole('button', { name: 'Higher key' }).click();
  await expect(player.locator('.tap-step-value').nth(1)).toHaveText('+2');
  const up = (await code(page))!;
  expect(up.match(/\.add\(note\(2\)\)/g)).toHaveLength(3);   // bass, chords, lead; never the drums
  await expect.poll(() => versions(request, id)).toContain('Key +2');

  await player.getByRole('button', { name: /^Show Mute and Only this for .*chords/ }).click();
  await player.getByRole('button', { name: /^Mute .*chords/ }).click();
  await expect.poll(() => code(page)).toContain('.add(note(2)).hush()');
  await expect(player.getByRole('button', { name: /^Mute .*chords/ })).toHaveAttribute('aria-pressed', 'true');

  const level = player.getByRole('slider', { name: /^Level of .*chords/ });
  await level.focus();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => code(page)).toContain('.postgain(.9).hush()');
  // dragged: set once, where it is let go
  const line = (await level.boundingBox())!;
  await page.mouse.move(line.x + line.width * 0.57, line.y + line.height / 2);
  await page.mouse.down();
  await page.mouse.move(line.x + line.width * 0.3, line.y + line.height / 2, { steps: 5 });
  expect(await code(page)).toContain('.postgain(.9).hush()');
  await page.mouse.up();
  await expect.poll(() => code(page)).toMatch(/\.postgain\(\.5\)\.hush\(\)/);

  // each is a version of its own, and the page says it is saved
  await expect.poll(async () => (await versions(request, id)).slice(-4).length).toBe(4);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  for (let i = 0; i < 6; i++) await player.getByRole('button', { name: /^Undo/ }).click();
  expect(await code(page)).toBe(SONG);
  await expect(player.locator('.tap-undo')).toBeHidden();
  await expect.poll(async () => (await versions(request, id)).at(-1)).toMatch(/^Undo/);
  expect(await page.evaluate(() => (window as any).__stops)).toBe(0);
  expect(asked).toEqual([]);
  // the saved track is what the page holds
  await page.reload();
  await expect.poll(() => code(page), { timeout: 30_000 }).toBe(SONG);
});

test('laptop: a sound is heard before it is kept; Cancel and Escape go back; Only this is only heard', async ({ page, request }) => {
  const { id } = await make(request, 'taps-sound');
  const player = await openLaptop(page);
  await player.getByRole('button', { name: 'Show Mute and Only this for lead' }).click();
  await player.getByRole('button', { name: /^Sound of lead: Ney/i }).click();
  const picker = page.getByRole('dialog', { name: 'Sound of Lead' });
  await expect(picker.getByRole('button', { name: 'Keep this sound' })).toBeDisabled();
  await picker.getByRole('button', { name: 'Oud', exact: true }).click();
  // stopped: it plays from where the part comes in (the groove, 2 bars in)
  await expect.poll(() => lastPlayed(page)).toContain('.s("oud")');
  expect(await lastPlayed(page)).toContain('.early(2)');
  expect(await code(page)).toBe(SONG);
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await expect(player.getByRole('button', { name: 'Play', exact: true })).toBeVisible();   // it started the sound, so it ends it
  expect(await code(page)).toBe(SONG);

  await player.getByRole('button', { name: 'Play from groove' }).click();
  await expect(player.getByRole('button', { name: 'Stop', exact: true })).toBeVisible({ timeout: 15_000 });
  await player.getByRole('button', { name: /^Sound of lead/i }).click();
  await picker.getByRole('button', { name: 'Violin' }).click();
  await expect.poll(() => lastPlayed(page)).toContain('gm_violin');
  await picker.getByRole('button', { name: 'Cancel' }).click();
  await expect.poll(() => lastPlayed(page)).toContain('.s("ney")');
  await player.getByRole('button', { name: /^Sound of lead/i }).click();
  await picker.getByRole('button', { name: 'Oud', exact: true }).click();
  await picker.getByRole('button', { name: 'Keep this sound' }).click();
  await expect.poll(() => code(page)).toContain('.s("oud")');
  // (once, on a very busy machine, this version was not there after 5 s and nothing said why: it waits longer, and a
  // failure shows the editor's code and the notice, so a change that was taken back can be told from a slow save)
  await expect.poll(async () => {
    const have = await versions(request, id);
    return have.includes('Lead: Oud') ? 'saved' : JSON.stringify({ have, oud: (await code(page))?.includes('.s("oud")'), notice: await page.locator('[role="status"], [role="alert"]').allTextContents() });
  }, { timeout: 20_000 }).toBe('saved');

  const kept = await code(page);
  await player.getByRole('button', { name: 'Solo lead' }).click();
  await expect.poll(() => lastPlayed(page)).toContain('const bass = silence');
  await expect(player).toContainText('You hear one part alone.');
  await player.getByRole('button', { name: 'Solo lead' }).click();
  await expect.poll(() => lastPlayed(page)).not.toContain('silence');
  expect(await code(page)).toBe(kept);
});

test('a track whose code sets its tempo by itself has no tempo to tap, one with no notes no key', async ({ page, request }) => {
  const own = 'const bpm = 100\nsetcpm(bpm/4)\nconst a = s("bd*4")\nconst b = s("hh*8")\nstack(a, b)\n';
  await make(request, 'taps-none', own);
  const player = await openLaptop(page, own, '/', false);
  await expect(player.locator('.tap-steps')).toHaveCount(0);
  await expect(player).toContainText('BPM');
  await player.locator('.player-lane-pick').first().click();
  await expect(player.locator('.tap-level')).toBeVisible();
});

test('typing between two taps: Undo is not offered over the typed code, and both are saved', async ({ page, request }) => {
  const { id } = await make(request, 'taps-type');
  const player = await openLaptop(page);
  await player.getByRole('button', { name: 'Slower' }).click();
  await expect(player.locator('.tap-undo')).toBeVisible();
  await page.evaluate(() => { const e = (window as any).__editor.current; e.setCode(`${e.getCode()}// mine\n`); });
  await expect(player.locator('.tap-undo')).toBeHidden();
  await player.getByRole('button', { name: 'Slower' }).click();
  await expect.poll(async () => (await versions(request, id)).slice(1)).toEqual(['Tempo 100 BPM', 'Your own edits', 'Tempo 95 BPM']);
});

/** Everything a finger uses is 44 px high and inside the screen, and the page is no wider than it. */
async function touchable(page: Page, sel: string) {
  const bad = await page.evaluate((s) => Array.from(document.querySelectorAll<HTMLElement>(s)).filter((e) => getComputedStyle(e).visibility === 'visible').map((e) => ({ r: e.getBoundingClientRect(), n: e.getAttribute('aria-label') ?? e.textContent }))
    .filter(({ r }) => r.height < 43.5 || r.width < 43.5 || r.left < -0.5 || r.right > innerWidth + 0.5).map(({ r, n }) => `${n}: ${Math.round(r.width)}x${Math.round(r.height)}`), sel);
  expect(bad).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
}

for (const lang of ['en', 'ar'] as const) {
  const path = lang === 'ar' ? '/ar' : '/';
  test(`iPhone (WebKit, ${lang}): the sheet's controls are 44 px, nothing jumps, a sound is kept`, async ({ request, baseURL }) => {
    const { name, id } = await make(request, `taps-phone-${lang}`);
    const { defaultBrowserType: _b, ...device } = devices['iPhone 13'];
    const browser = await launch(webkit, { headless: true });
    const context = await browser.newContext({ ...device, baseURL });
    await silenceContext(context);
    const page = await context.newPage();
    try {
      await page.goto(path);
      await expect(page.locator('.composer .play-bar-text strong')).toHaveText(name, { timeout: 30_000 });
      await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
      const b = (await page.locator('.play-bar .player-play').boundingBox())!;
      await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
      await expect(page.locator('.play-bar .player-play.on')).toBeVisible({ timeout: 15_000 });
      await page.locator('.composer .play-bar-text').tap();
      const sheet = page.locator('.phone-track');
      await expect(sheet.locator('.player-lane.tapped')).toHaveCount(4);
      await page.waitForTimeout(400);
      await touchable(page, '.phone-track button, .phone-track input');
      const where = () => sheet.locator('.player-lane, .tap-step').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height)]; }));
      const before = await where();
      await sheet.locator('.tap-step').first().getByRole('button').last().tap();
      await expect.poll(() => code(page)).toContain('setcpm(105/4)');
      await expect(sheet.locator('.tap-undo')).toBeVisible();
      await sheet.locator('.tap-step').nth(1).getByRole('button').last().tap();
      await sheet.locator('.player-lane').nth(1).locator('.player-ms').first().tap();
      await expect.poll(() => code(page)).toContain('.hush()');
      expect(await where(), 'the sheet moved under the finger').toEqual(before);
      await shot(page, `phone-${lang}-light`);
      await sheet.locator('.player-lane').nth(3).locator('.tap-sound-button').tap();
      const picker = page.locator('.tap-picker');
      await picker.locator('.tap-option').first().tap();   // the oud
      await expect(picker.locator('.tap-option').first()).toHaveAttribute('aria-pressed', 'true');
      await expect.poll(() => lastPlayed(page)).toContain('.s("oud")');
      await touchable(page, '.tap-picker button');
      await shot(page, `phone-${lang}-picker`);
      await picker.locator('.btn-primary').tap();
      await expect.poll(() => code(page)).toContain('.s("oud")');
      await expect.poll(async () => (await versions(request, id)).length, { timeout: 10_000 }).toBeGreaterThanOrEqual(5);
      await page.emulateMedia({ colorScheme: 'dark' });
      await shot(page, `phone-${lang}-dark`);
      await assertSilent(page);
    } finally { await browser.close(); }
  });

  for (const [w, h] of [[820, 1180], [1440, 900]] as const) {
    test(`${w} px (${lang}): the controls fit, and picking a part moves nothing`, async ({ page, request }) => {
      await make(request, `taps-${w}-${lang}`);
      await page.setViewportSize({ width: w, height: h });
      const player = await openLaptop(page, SONG, path);
      const where = () => player.locator('.player-lane, .tap-step, .tap-strip').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height)]; }));
      const before = await where();
      await shot(page, `${w}-${lang}-light`);
      await player.locator('.player-lane-pick').nth(3).click();
      await expect(player.locator('.tap-sound-button')).toBeVisible();
      expect(await where()).toEqual(before);
      await player.locator('.tap-step').first().getByRole('button').last().click();
      await expect(player.locator('.tap-undo')).toBeVisible();
      expect(await where()).toEqual(before);
      expect(await player.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
      await shot(page, `${w}-${lang}-picked`);
      await player.locator('.tap-sound-button').click();
      const box = (await page.locator('.tap-picker').boundingBox())!;
      const room = (await player.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(room.y);
      expect(box.x).toBeGreaterThanOrEqual(room.x);
      expect(box.x + box.width).toBeLessThanOrEqual(room.x + room.width);
      await page.emulateMedia({ colorScheme: 'dark' });
      await shot(page, `${w}-${lang}-picker-dark`);
      await page.keyboard.press('Escape');
    });
  }
}

test('a tablet under a finger (820 px): every tap control is 44 px', async ({ browser, request, baseURL }) => {
  await make(request, 'taps-tablet');
  const context = await browser.newContext({ baseURL, viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  try {
    const player = await openLaptop(page);
    await player.locator('.player-lane-pick').nth(3).tap();
    await touchable(page, '.tap-steps button, .tap-strip button, .tap-strip input, .player-row-head .player-ms');
    await player.locator('.tap-sound-button').tap();
    await touchable(page, '.tap-picker button');
    await shot(page, '820-en-touch');
  } finally { await context.close(); }
});
