// The chat on one side, the track on the other; the track list behind "Tracks"; Code and the tools (Sounds, Log,
// History, Downloads) in one More menu, each shown in the track panel with a way back.
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { fromMore, openPanel, overlaps, textSizes, toCode, toPlayer, visibleControls } from './panels';

// a fresh browser: nothing kept from an earlier visit (the track list's state, the last panel)
test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 1440, height: 900 } });

const SONG = `setcpm(31)
const drums = s("bd*4, [~ sd]*2").gain(.3)
const bass = note("<c2 a1 f1 g1>*4").s("sawtooth").gain(.2)
const keys = note("<[c4,eb4,g4] [a3,c4,eb4]>").s("triangle").gain(.15)
arrange(
  [2, drums],                         // intro
  [4, stack(drums, bass, keys)],      // groove
  [2, stack(bass, keys)],             // quiet
  [4, stack(drums, bass, keys)],      // groove again
)
`;
const editorCode = (page: Page) => page.evaluate(() => (window as any).__editor?.current?.getCode() as string | undefined);

/** The local account in the Player view, with a new track of three parts (the newest track opens by itself). */
async function openTrack(page: Page, request: APIRequestContext, prefix: string, view: 'player' | 'code' = 'player', path = '/') {
  await request.put('/api/view', { data: { showCode: view === 'code' } });
  const name = `${prefix}-${Date.now()}`;
  await request.post('/api/projects', { data: { name, code: SONG } });
  await page.goto(path);
  await expect.poll(() => editorCode(page), { timeout: 30_000 }).toBe(SONG);
  return name;
}

test.afterEach(async ({ request }) => { await request.put('/api/view', { data: { showCode: true } }); });

test('the first laptop screen: two panels, about 18 controls, no text under 14 px', async ({ page, request }) => {
  const name = await openTrack(page, request, 'panels');
  const player = page.getByRole('region', { name: 'Player', exact: true });
  await expect(player.getByRole('heading', { name })).toBeVisible();
  await expect(player.getByRole('group', { name: 'Sections' }).getByRole('button')).toHaveCount(4);
  // two panels: the track list is closed behind "Tracks"; no row of tabs
  await expect(page.getByRole('navigation', { name: 'Your tracks' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Show tracks' })).toBeVisible();
  await expect(page.getByRole('tablist')).toHaveCount(0);
  // More holds Code and the tools; Mute and Only this wait for a part to be picked
  await expect(page.getByRole('button', { name: /^More/ })).toBeVisible();
  await expect(player.getByRole('button', { name: /^Mute / })).toHaveCount(0);
  await expect(player).toContainText('Pick a part to change its sound and level.');

  const controls = await visibleControls(page);
  const counted = controls.filter((c) => !c.content);
  console.log(`controls: ${counted.length} (with the parts' ruler: ${controls.length})\n${controls.map((c) => `  ${c.content ? '(content) ' : ''}${c.label}`).join('\n')}`);
  // local mode has no Share and no account (hosted adds those two: e2e-hosted/twoPanels.spec.ts). Tempo and Key
  // (trackTaps.spec.ts) are four of them
  expect(counted.length).toBeGreaterThanOrEqual(12);
  expect(counted.length).toBeLessThanOrEqual(20);

  const sizes = await textSizes(page);
  const small = sizes.filter((s) => s.px < 14);
  console.log(`text pieces: ${sizes.length}, under 14 px: ${small.length}`);
  expect(small, 'text under 14 px on the first laptop screen').toEqual([]);

  // a picked part shows Mute and Only this, in words; the other parts do not
  await player.getByRole('button', { name: 'Show Mute and Only this for bass' }).click();
  await expect(player.getByRole('button', { name: /^Mute / })).toHaveCount(1);
  await expect(player.getByRole('button', { name: 'Mute bass' })).toHaveText('Mute');
  await expect(player.getByRole('button', { name: 'Solo bass' })).toHaveText('Only this');
  // a muted part keeps its buttons after another part is picked (it can be heard again)
  await player.getByRole('button', { name: 'Mute bass' }).click();
  await player.locator('.player-lane').filter({ hasText: 'drums' }).locator('.player-track').click();
  await expect(player.getByRole('button', { name: 'Mute bass' })).toHaveAttribute('aria-pressed', 'true');
  await expect(player.getByRole('button', { name: 'Mute drums' })).toBeVisible();
  await expect(player.getByRole('button', { name: /^Mute / })).toHaveCount(2);
  // the mute is in the track; Undo takes it out
  await player.getByRole('button', { name: /^Undo/ }).click();
  expect(await editorCode(page)).toBe(SONG);
});

test("every control of the old screen is in at most two clicks", async ({ page, request }) => {
  await openTrack(page, request, 'where');
  const player = page.getByRole('region', { name: 'Player', exact: true });
  await expect(player).toBeVisible();
  // in the window's top bars: the track's name and its menu, Saved, the volume, Download and its options
  await page.getByRole('button', { name: /^Chat: / }).click();
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.saved-mark')).toHaveText('Saved');
  await page.locator('.volume > summary').click();
  await expect(page.getByRole('slider', { name: 'Volume' })).toBeVisible();
  await page.locator('.volume > summary').click();
  await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeVisible();
  await page.getByLabel('Download options').click();
  await expect(page.getByRole('button', { name: 'Make the video' })).toBeVisible();
  await page.getByLabel('Download options').click();

  // More: Code, Sounds, History, Downloads, Log, each with a line on what it is
  await page.getByRole('button', { name: /^More/ }).click();
  await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText([/^Code/, /^Sounds/, /^History/, /^Downloads/, /^Log/]);
  await expect(page.getByRole('menuitem', { name: /^History/ })).toContainText('Go back to an earlier version');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  for (const [item, inside] of [['Sounds', page.getByRole('searchbox').first()], ['History', page.locator('.history-tab')], ['Downloads', page.getByRole('tabpanel', { name: 'Downloads' })], ['Log', page.getByRole('tabpanel', { name: 'Log' })]] as const) {
    await openPanel(page, item);
    await expect(inside).toBeVisible();
    await expect(player).toBeHidden();
    await page.locator('.panel-back-button', { hasText: 'Player' }).click();   // one click back
    await expect(player).toBeVisible();
  }
  await toCode(page);
  await expect(page.locator('.cm-content')).toBeVisible();
  // Code view: the editor's own row (Edit selection only, Careful mode, the keys) and Sounds under the code
  await expect(page.getByText('Edit selection only')).toBeVisible();
  await expect(page.getByText('Careful mode')).toBeVisible();
  await toPlayer(page);

  // Tracks: the list with New track, Albums and search; it stays open until closed
  await page.getByRole('button', { name: 'Show tracks' }).click();
  const nav = page.getByRole('navigation', { name: 'Your tracks' });
  await expect(nav).toBeVisible();
  await expect(nav.getByRole('button', { name: 'New track', exact: true })).toBeVisible();
  await expect(nav.getByRole('button', { name: 'Albums' })).toBeVisible();
  await expect(nav.getByRole('button', { name: 'Find a track' })).toBeVisible();
  await expect(nav.getByRole('button', { name: 'Settings' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Your tracks' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: 'Hide sidebar' }).click();
  await expect(page.getByRole('navigation', { name: 'Your tracks' })).toBeHidden();
});

test('the last panel is kept: a tool per browser, Player or Code on the account', async ({ page, request }) => {
  await openTrack(page, request, 'kept');
  await openPanel(page, 'History');
  await page.reload();
  await expect(page.locator('.panel-title')).toHaveText('History');
  await page.locator('.panel-back-button', { hasText: 'Player' }).click();
  await page.reload();
  await expect(page.getByRole('region', { name: 'Player', exact: true })).toBeVisible();

  // Code from More is the account's view (the "How do you want to work?" answer): it opens in Code next time, and one
  // click goes back to the Player
  await fromMore(page, 'Code');
  await expect(page.locator('.cm-content')).toBeVisible();
  await expect.poll(async () => (await (await request.get('/api/me')).json()).showCode).toBe(true);
  await page.reload();
  await expect(page.locator('.cm-content')).toBeVisible();
  await expect(page.locator('.panel-title')).toHaveText('Code');
  await page.locator('.panel-back-button', { hasText: 'Player' }).click();
  await expect(page.getByRole('region', { name: 'Player', exact: true })).toBeVisible();
  await expect.poll(async () => (await (await request.get('/api/me')).json()).showCode).toBe(false);
});

test('Code view: the editor keys work, and the review bar sits over the code; in Player view under the track', async ({ page, request }) => {
  await openTrack(page, request, 'keys', 'code');
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  await expect(page.locator('.panel-title')).toHaveText('Code');
  // the editor's keys: play, stop, find
  await page.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect.poll(() => page.evaluate(() => Boolean((window as any).__runtime?.started)), { timeout: 15_000 }).toBe(true);
  await page.keyboard.press('ControlOrMeta+Period');
  await expect.poll(() => page.evaluate(() => Boolean((window as any).__runtime?.started)), { timeout: 15_000 }).toBe(false);
  await page.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+f');
  await expect(page.locator('.cm-search')).toBeVisible();
  await page.keyboard.press('Escape');

  // a change lands: the one review bar over the code
  await page.getByPlaceholder('Type a change, like “more bass”').fill('add a clap');
  await page.getByRole('button', { name: /Send/ }).click();
  const strip = page.getByRole('region', { name: 'New version' });
  await expect(strip).toBeVisible({ timeout: 30_000 });
  const stripBox = (await strip.boundingBox())!;
  const editorBox = (await page.locator('.cm-editor').boundingBox())!;
  expect(stripBox.y + stripBox.height).toBeLessThanOrEqual(editorBox.y + 1);
  // the Player: the same bar, under the track's parts
  await toPlayer(page);
  await expect(strip).toBeVisible();
  const lanes = (await page.getByRole('region', { name: 'Player', exact: true }).locator('.player-lanes').boundingBox())!;
  expect((await strip.boundingBox())!.y).toBeGreaterThanOrEqual(lanes.y + lanes.height - 1);
});

for (const width of [1024, 1280, 1440]) {
  test(`at ${width} px nothing overlaps or runs off, in English and Arabic`, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 800 });
    for (const path of ['/', '/ar']) {
      await openTrack(page, request, `w${width}`, 'player', path);
      await expect(page.getByRole('region', { name: path === '/' ? 'Player' : 'المشغّل', exact: true })).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => document.scrollingElement!.scrollWidth <= innerWidth)).toBe(true);
      expect(await overlaps(page, '.work-head > *, .work-tools > *, .chat-head > *, .chat-head-tools > *')).toEqual([]);
      // the two panels side by side; mirrored in Arabic (the chat on the right)
      const chat = (await page.locator('.center').boundingBox())!;
      const work = (await page.locator('.work').boundingBox())!;
      if (path === '/') expect(chat.x).toBeLessThan(work.x); else expect(chat.x).toBeGreaterThan(work.x);
      expect(chat.width).toBeGreaterThan(300);
      expect(work.width).toBeGreaterThan(400);
      // More's menu and the Code view stay inside the window too
      await page.getByRole('button', { name: path === '/' ? /^More/ : /^المزيد/ }).click();
      expect(await overlaps(page, '.more-list')).toEqual([]);
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: path === '/' ? /^More/ : /^المزيد/ }).click();
      await page.getByRole('menuitem').first().click();
      await expect(page.locator('.cm-content')).toBeVisible();
      expect(await overlaps(page, '.work-head > *, .work-tools > *')).toEqual([]);
      await page.locator('.panel-back-button').click();
    }
  });
}
