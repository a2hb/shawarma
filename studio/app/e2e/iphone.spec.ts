// An iPhone (WebKit, the iPhone 15 profile at 390px wide): the on-screen keyboard and the silent switch.
// Mobile Safari does not resize the page for the keyboard (it ignores interactive-widget): the visible part
// (window.visualViewport) shrinks AND pans down so the focused field sits above the keyboard. Headless
// WebKit has no keyboard, so a stand-in visualViewport does what iOS does. Headless and silenced (silence.ts).
import { devices, type Page } from '@playwright/test';
import { expect, test } from './silence';   // WebKit is heard even headless: silenced, and checked
import { NO_WEBKIT, WEBKIT } from './browsers';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const { defaultBrowserType: _bt, ...iPhone } = devices['iPhone 15'];
test.use({ ...iPhone, viewport: { width: 390, height: 664 }, browserName: 'webkit', launchOptions: {} });
test.skip(!WEBKIT, NO_WEBKIT);

const SHOTS = process.env.SHOTS_DIR;   // set: screenshots of what the phone shows go here
const KEYBOARD = 320;                  // CSS px, the iPhone keyboard with its suggestion row

/** A stand-in window.visualViewport; window.__keyboard(px) opens a keyboard of that height the way iOS does. */
function fakeVisualViewport() {
  const vv = new EventTarget() as EventTarget & Record<string, number>;
  let h = window.innerHeight; let top = 0;
  const props: Record<string, () => number> = { height: () => h, width: () => window.innerWidth, offsetTop: () => top, offsetLeft: () => 0, pageTop: () => top, pageLeft: () => 0, scale: () => 1 };
  for (const [k, get] of Object.entries(props)) Object.defineProperty(vv, k, { get });
  Object.defineProperty(window, 'visualViewport', { get: () => vv, configurable: true });
  (window as any).__keyboard = (px: number) => {
    h = window.innerHeight - px;
    // iOS pans the visible part down until the focused field's bottom sits just above the keyboard
    const field = document.activeElement!.getBoundingClientRect();
    top = Math.max(0, Math.min(window.innerHeight - h, field.bottom + 8 - h));
    vv.dispatchEvent(new Event('resize'));
    vv.dispatchEvent(new Event('scroll'));
    return { top, height: h };
  };
}

/** What the phone shows: the visible part of the page, then the keyboard under it. */
async function phoneShot(page: Page, file: string, seen: { top: number; height: number }) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const png = await page.screenshot({ clip: { x: 0, y: seen.top, width: 390, height: seen.height } });
  const dark = await page.evaluate(() => document.documentElement.dataset.theme === 'dark');
  const shot = await page.context().newPage();
  await shot.setViewportSize({ width: 390, height: seen.height + KEYBOARD });
  await shot.setContent(`<meta name="viewport" content="width=device-width"><body style="margin:0"><img style="display:block" src="data:image/png;base64,${png.toString('base64')}" width="390">
    <div style="height:${KEYBOARD}px;background:${dark ? '#2c2c2e' : '#d1d4da'};color:${dark ? '#8e8e93' : '#6b6e75'};font:15px -apple-system;display:grid;place-items:center">keyboard</div></body>`);
  await shot.screenshot({ path: path.join(SHOTS, file) });
  await shot.close();
}

async function openSong(page: Page, request: import('@playwright/test').APIRequestContext, name: string, code: string) {
  await request.post('/api/projects', { data: { name, code } });
  await page.goto('/');
  await expect(page.locator('.phone-bar')).toBeVisible();
  await page.locator('.phone-bar .phone-round').tap();
  await page.getByRole('dialog', { name: 'My tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).tap();
  await expect(page.locator('.composer .play-bar-text strong')).toHaveText(name);
}

for (const theme of ['light', 'dark'] as const) {
  test(`iPhone keyboard (${theme}): the composer sits right above the keyboard, the chat above it`, async ({ page, request }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.addInitScript(fakeVisualViewport);
    await openSong(page, request, `kb-${theme}-${Date.now()}`, 's("bd sd")');
    const box = page.getByPlaceholder('Type a change, like “more bass”');
    await box.tap();
    const seen = await page.evaluate((px) => (window as any).__keyboard(px), KEYBOARD) as { top: number; height: number };
    await expect(page.locator('.app.phone.keyboard')).toBeAttached();
    await phoneShot(page, `keyboard-${theme}.png`, seen);

    const bottom = seen.top + seen.height;   // the keyboard's top edge, in page coordinates
    const composer = (await page.locator('.composer').boundingBox())!;
    expect(composer.y, 'the composer is not cut off at the top of the screen').toBeGreaterThanOrEqual(seen.top - 0.5);
    expect(composer.y + composer.height, 'the composer ends at the keyboard').toBeLessThanOrEqual(bottom + 0.5);
    expect(bottom - (composer.y + composer.height), 'no empty band between the composer and the keyboard').toBeLessThan(24);
    // the top bar and some of the conversation stay on screen above the composer
    const bar = (await page.locator('.phone-bar').boundingBox())!;
    expect(bar.y, 'the top bar is on screen').toBeGreaterThanOrEqual(seen.top - 0.5);
    expect(composer.y - (bar.y + bar.height), 'room for the conversation').toBeGreaterThan(40);
  });
}

test('iPhone silent switch: playing a song asks for the "playback" audio session in the page itself', async ({ page, request }) => {
  await request.put('/api/view', { data: { showCode: false } });
  try {
    await openSong(page, request, `silent-${Date.now()}`, 'setcpm(30)\ns("bd sd")');
    // Playwright's Linux WebKit builds have no navigator.audioSession (Safari and the Mac's WebKit do): nothing to check there
    const session = await page.evaluate(() => (navigator as any).audioSession?.type);
    test.skip(session === undefined, 'this WebKit has no navigator.audioSession');
    expect(session, 'WebKit has navigator.audioSession').toBe('auto');
    await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
    // a finger on Play: one tap is enough (the see-through song runtime over it takes the tap, firstTap.spec.ts)
    const play = (await page.locator('.composer').getByRole('button', { name: 'Play', exact: true }).boundingBox())!;
    await page.touchscreen.tap(play.x + play.width / 2, play.y + play.height / 2);
    await expect(page.locator('.composer').getByRole('button', { name: 'Pause', exact: true })).toBeVisible({ timeout: 20_000 });
    // "ambient" (the default) is muted by the ring/silent switch; "playback" is not
    expect(await page.evaluate(() => (navigator as any).audioSession.type)).toBe('playback');
    await page.locator('.composer').getByRole('button', { name: 'Pause', exact: true }).tap();
  } finally {
    await request.put('/api/view', { data: { showCode: true } });
  }
});

// They can change it.") sat under the box's fade and could not be read. Safari 26 leaves a flex column's padding out
// of what it scrolls (WebKit bug 316902), so the room under the newest message is a spacer now.
test('iPhone: scrolled to its end, the chat\'s last line clears the fade over the message box', async ({ page, request }) => {
  await openSong(page, request, `end-${Date.now()}`, 's("bd sd")');
  const chat = page.locator('.chat-panel > .chat');
  await expect(chat).toBeVisible();
  const gap = await chat.evaluate(async (el) => {
    const last = document.createElement('p');
    last.textContent = 'the last line';
    el.append(Object.assign(document.createElement('div'), { style: 'height: 2000px; flex: none' }), last);
    el.scrollTop = el.scrollHeight;
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    const fade = parseFloat(getComputedStyle(document.querySelector('.composer')!, '::before').height);
    return { room: el.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom, fade, padding: getComputedStyle(el).paddingBottom };
  });
  // the room is not the list's own padding (Safari 26 does not scroll to it; this WebKit build still does)
  expect(gap.padding).toBe('0px');
  expect(gap.fade).toBeGreaterThan(0);
  expect(gap.room, 'room under the last line, at least the fade').toBeGreaterThanOrEqual(gap.fade - 0.5);
});
