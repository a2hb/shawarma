// Nine things found on a real iPhone (Safari, 402px). This file: the ones the local app shows, in the phone's v3 layout.
// An iPhone (WebKit, 390x844, touch) and, for the Sounds tab (on a laptop only now), the desktop (1280px). Headless; WebKit is
// silenced (silence.ts). SHOTS_DIR set: screenshots of what the phone shows go there.
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { devices, type APIRequestContext, type Page } from '@playwright/test';
import { expect, test } from './silence';
import { NO_WEBKIT, WEBKIT } from './browsers';
import { openPanel } from './panels';

const { defaultBrowserType: _bt, ...iPhone } = devices['iPhone 15'];
const PHONE = { ...iPhone, viewport: { width: 390, height: 844 } };
test.use({ ...PHONE, browserName: 'webkit', launchOptions: {} });
test.skip(!WEBKIT, NO_WEBKIT);

const SHOTS = process.env.SHOTS_DIR;
async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

/** A stand-in window.visualViewport; window.__keyboard(px) opens a keyboard of that height (as in phoneSong.spec.ts). */
function fakeVisualViewport() {
  const vv = new EventTarget() as EventTarget & Record<string, number>;
  let kb = 0; const top = 0;
  const props: Record<string, () => number> = { height: () => window.innerHeight - kb, width: () => window.innerWidth, offsetTop: () => top, offsetLeft: () => 0, pageTop: () => top, pageLeft: () => 0, scale: () => 1 };
  for (const [k, get] of Object.entries(props)) Object.defineProperty(vv, k, { get });
  Object.defineProperty(window, 'visualViewport', { get: () => vv, configurable: true });
  (window as any).__keyboard = (px: number) => { kb = px; vv.dispatchEvent(new Event('resize')); vv.dispatchEvent(new Event('scroll')); };
}

/** A new song, opened on the phone from My tracks. */
async function openSong(page: Page, request: APIRequestContext, name: string, code = 's("bd sd, hh*4")') {
  await request.put('/api/view', { data: { showCode: true } });
  await request.post('/api/projects', { data: { name, code } });
  await page.goto('/');
  await expect(page.locator('.phone-bar')).toBeVisible();
  await page.locator('.phone-bar .phone-round').tap();
  await page.getByRole('dialog', { name: 'My tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).tap();
  await expect(page.locator('.composer .play-bar-text strong')).toHaveText(name);
}

test('iPhone #3: no suggestion chips half behind the chat box: the phone has none, keyboard or not; the composer stays', async ({ page, request }) => {
  await page.addInitScript(fakeVisualViewport);
  await openSong(page, request, `chips-${Date.now()}`);
  await expect(page.locator('.quick-chips')).toHaveCount(0);
  await page.getByPlaceholder('Type a change, like “more bass”').tap();
  await page.evaluate(() => (window as any).__keyboard(320));
  await expect(page.locator('.app.phone.keyboard')).toBeAttached();
  await shoot(page, '3-chat-keyboard');
  await expect(page.locator('.quick-chips')).toHaveCount(0);
  await expect(page.locator('.composer textarea')).toBeVisible();
});

test('iPhone #4: the ⋯ list shows no hover tip on a tap, and it stays inside the screen', async ({ page, request }) => {
  await openSong(page, request, `menu-${Date.now()}`);
  const more = page.locator('.composer').getByRole('button', { name: 'More', exact: true });
  await more.tap();
  // iOS Safari follows a tap with made-up mouse events (pointerType "mouse") on what was tapped, to see if it reacts
  // to hover; the tooltip took those for a mouse resting on ⋯
  await more.dispatchEvent('pointerover', { pointerType: 'mouse', bubbles: true });
  const m = page.locator('.action-sheet');
  await expect(m).toBeVisible();
  await page.waitForTimeout(900);   // longer than the tooltip's delay
  await shoot(page, '4-more-list');
  await expect(page.locator('.tip.on'), 'no desktop tooltip over the list').toHaveCount(0);
  const box = (await m.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390.5);
  expect(box.y + box.height).toBeLessThanOrEqual(844.5);
  await page.keyboard.press('Escape');
  await expect(m).toHaveCount(0);
});

test('iPhone #4: no tooltip on a tap anywhere (My tracks, the pill)', async ({ page, request }) => {
  await openSong(page, request, `tips-${Date.now()}`);
  for (const target of [page.locator('.phone-bar .phone-round'), page.locator('.composer').getByRole('button', { name: 'More', exact: true })]) {
    await target.tap();
    await target.dispatchEvent('pointerover', { pointerType: 'mouse', bubbles: true });   // as iOS does after a tap
    await page.waitForTimeout(700);
    await expect(page.locator('.tip.on')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  await page.waitForTimeout(900);
  await expect(page.locator('.tip.on')).toHaveCount(0);
});

test.describe('desktop', () => {
  test.use({ viewport: { width: 1280, height: 860 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });
  test('Sounds at 1280px: friendly names too, and the desktop still says "Drop audio files here"', async ({ page, request }) => {
    const name = `sounds-desk-${Date.now()}`;
    await request.put('/api/view', { data: { showCode: true } });
    await request.post('/api/projects', { data: { name, code: 's("bd")' } });
    await page.goto('/');
    await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
    await openPanel(page, 'Sounds');
    await expect(page.getByText('Loading sounds…')).toHaveCount(0, { timeout: 60_000 });
    await page.getByRole('searchbox', { name: 'Search sounds' }).fill('tr808');
    await shoot(page, '8-sounds-desktop');
    await expect(page.locator('.snd-pad').filter({ has: page.getByRole('button', { name: 'Play bd (RolandTR808)' }) }).first().locator('.snd-pad-label')).toContainText('Kick');
    await page.getByRole('searchbox', { name: 'Search sounds' }).fill('');
    await page.getByRole('button', { name: /^Samples/ }).click();
    await expect(page.getByText('Drop audio files here')).toBeVisible();
    await shoot(page, '8-sounds-desktop-samples');
  });
});
