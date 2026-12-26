// The phone's Pause (mock v3), iPhone 15 (WebKit) and Pixel 7 (Chromium): the track goes quiet and keeps its place; Play
// plays on from there, not from the start, from the pill and from the track's sheet. Stop-like things forget the place.
// And with the sound locked (an iPhone before its first tap) a seek only moves the place: never the grey layer.
import { chromium, devices, expect, test, webkit, type Browser, type BrowserType, type Page } from '@playwright/test';
import { assertSilent, silenceContext } from './silence';
import { launch } from './browsers';

const strip = <T extends { defaultBrowserType?: unknown }>(d: T) => { const { defaultBrowserType: _bt, ...rest } = d; return rest; };
const PHONES: { name: string; type: BrowserType; device: object; args: string[] }[] = [
  { name: 'iPhone 15 (WebKit)', type: webkit, device: strip(devices['iPhone 15']), args: [] },
  { name: 'Pixel 7 (Chromium)', type: chromium, device: strip(devices['Pixel 7']), args: ['--mute-audio', '--disable-audio-output', '--site-per-process', '--autoplay-policy=document-user-activation-required'] },
];
const SONG = 'setcpm(30)\nconst drums = s("bd sd, hh*4")\nconst bass = note("c2 g2").s("sawtooth").gain(.2)\narrange(\n  [32, stack(drums, bass)],\n)\n';

const pill = (page: Page, name: 'Play' | 'Pause') => page.locator('.composer').getByRole('button', { name, exact: true });
/** The seconds on the sheet's clock ("0:07 / 2:08"). */
const clock = async (page: Page) => {
  const m = /^(\d+):(\d\d)/.exec((await page.locator('.player-seek-time').textContent()) ?? '');
  return Number(m![1]) * 60 + Number(m![2]);
};
const finger = async (page: Page, sel: string) => {
  const b = (await page.locator(sel).first().boundingBox())!;
  await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
};

for (const phone of PHONES) {
  test.describe(phone.name, () => {
    let browser: Browser;
    test.beforeAll(async () => { browser = await launch(phone.type, { headless: true, args: phone.args }); });
    test.afterAll(async () => { await browser?.close(); });
    const open = async (request: import('@playwright/test').APIRequestContext, baseURL: string | undefined) => {
      const name = `pause-${phone.type.name()}-${Date.now()}`;
      await request.post('/api/projects', { data: { name, code: SONG } });
      const context = await browser.newContext({ ...phone.device, baseURL });
      if (phone.type === webkit) await silenceContext(context);
      const page = await context.newPage();
      await page.goto('/');
      await page.locator('.phone-bar .phone-round').tap();
      await page.getByRole('dialog', { name: 'My tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).tap();
      await expect(page.locator('.composer .play-bar-text strong')).toHaveText(name);
      await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
      return { page, context };
    };

    test(`${phone.name}: Pause keeps the place, and Play plays on from it (the pill and the sheet)`, async ({ request, baseURL }) => {
      const { page, context } = await open(request, baseURL);
      try {
        await finger(page, '.composer .player-play');
        await expect(pill(page, 'Pause')).toBeVisible({ timeout: 10_000 });
        await page.waitForTimeout(5000);
        await pill(page, 'Pause').tap();
        await expect(pill(page, 'Play')).toBeVisible();
        await expect.poll(() => page.evaluate(() => (window as any).__runtime.started)).toBe(false);

        // the sheet shows the place, standing still
        await page.locator('.composer .play-bar-text, .chat .track-card').first().tap();
        await expect(page.locator('.phone-track .player-seek-input')).toBeVisible();
        const kept = await clock(page);
        expect(kept, 'about five seconds in').toBeGreaterThanOrEqual(3);
        await page.waitForTimeout(1500);
        expect(await clock(page)).toBe(kept);
        await page.locator('.phone-track').getByRole('button', { name: 'Close', exact: true }).tap();

        // the pill plays on from it, not from 0
        await pill(page, 'Play').tap();
        await expect(pill(page, 'Pause')).toBeVisible({ timeout: 10_000 });
        const resumedAt = await page.evaluate(() => (window as any).__resumedAt as number);
        expect(resumedAt / 0.5, 'plays on from the place').toBeGreaterThanOrEqual(kept - 1);
        expect(resumedAt / 0.5).toBeLessThanOrEqual(kept + 1);
        await page.locator('.composer .play-bar-text, .chat .track-card').first().tap();
        await expect.poll(() => clock(page), { timeout: 10_000 }).toBeGreaterThan(kept);

        // the sheet's own button is a pause too; its Play carries on
        await page.locator('.phone-track .player-play').tap();
        await expect(page.locator('.phone-track .player-play')).toHaveAttribute('aria-label', 'Play');
        const again = await clock(page);
        expect(again).toBeGreaterThan(kept);
        await page.waitForTimeout(800);
        expect(await clock(page)).toBe(again);
        await page.locator('.phone-track .player-play').tap();
        await expect(page.locator('.phone-track .player-play')).toHaveAttribute('aria-label', 'Pause', { timeout: 10_000 });
        await expect.poll(() => clock(page), { timeout: 10_000 }).toBeGreaterThan(again);
        await page.locator('.phone-track .player-play').tap();
        if (phone.type === webkit) await assertSilent(page);
      } finally { await context.close(); }
    });

    test(`${phone.name}: another track forgets the place`, async ({ request, baseURL }) => {
      const { page, context } = await open(request, baseURL);
      try {
        await finger(page, '.composer .player-play');
        await expect(pill(page, 'Pause')).toBeVisible({ timeout: 10_000 });
        await page.waitForTimeout(3000);
        await pill(page, 'Pause').tap();
        await expect(pill(page, 'Play')).toBeVisible();
        await page.locator('.phone-bar .phone-round').tap();
        await page.locator('.phone-tracks .phone-sheet-head .phone-round').last().tap();
        await expect(page.locator('.phone-tracks')).toHaveCount(0);
        // (+ asks what to hear; the beat is behind "Start from a ready track")
        await page.getByRole('link', { name: 'Start from a ready track' }).tap();
        await page.getByRole('button', { name: 'Start with a beat' }).tap();
        await expect(page.locator('.start-page')).toHaveCount(0);
        await page.locator('.composer .play-bar-text, .chat .track-card').first().tap();
        await expect(page.locator('.player-seek-time')).toHaveText(/^0:00/);
      } finally { await context.close(); }
    });

    test(`${phone.name}: a seek with the sound locked only moves the place: no grey layer; the Play tap plays from there`, async ({ request, baseURL }) => {
      test.skip(phone.type !== webkit, 'Chromium has no locked sound after a tap (allow="autoplay")');
      const { page, context } = await open(request, baseURL);
      try {
        await page.locator('.composer .play-bar-text, .chat .track-card').first().tap();
        const seek = page.locator('.phone-track .player-seek-input');
        await expect(seek).toBeVisible();
        await seek.evaluate((el: HTMLInputElement) => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, '10');
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        });
        await page.waitForTimeout(1500);
        await expect(page.locator('iframe.runtime-frame')).not.toHaveClass(/unlock/);
        await expect(page.locator('.unlock-note')).toBeHidden();
        expect(await page.evaluate(() => (window as any).__runtime.started)).toBe(false);
        expect(await clock(page), 'the line stays where it was let go').toBe(20);
        // the tap on Play goes through the runtime's frame and starts from the place
        await finger(page, '.phone-track .player-play');
        await expect(page.locator('.phone-track .player-play')).toHaveAttribute('aria-label', 'Pause', { timeout: 10_000 });
        await expect.poll(() => clock(page), { timeout: 10_000 }).toBeGreaterThanOrEqual(20);
        await page.locator('.phone-track .player-play').tap();
        await assertSilent(page);
      } finally { await context.close(); }
    });
  });
}
