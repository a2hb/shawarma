// The first tap on Play plays: no "enable audio" overlay asking for a second tap. On a phone, WebKit (every
// browser on an iPhone) and Chromium (Android). The song runtime's AudioContext lives in a sandboxed,
// cross-origin frame; WebKit lets it start only inside a user gesture, and carries the tap's gesture into the
// frame through a window "message" event but not through a MessagePort (WebKit bug 186593), so the app has to
// nudge the frame's audio awake through window.postMessage while the tap is still being handled.
// Headless; nothing is heard (WebKit ignores --mute-audio, so its contexts are silenced: silence.ts).
import { chromium, devices, expect, test, webkit, type Browser, type BrowserType } from '@playwright/test';
import { assertSilent, silenceContext } from './silence';
import { launch } from './browsers';

const strip = <T extends { defaultBrowserType?: unknown }>(d: T) => { const { defaultBrowserType: _bt, ...rest } = d; return rest; };
const PHONES: { name: string; type: BrowserType; device: object; args: string[] }[] = [
  { name: 'iPhone 15 (WebKit)', type: webkit, device: strip(devices['iPhone 15']), args: [] },
  // the autoplay policy of Chrome on Android and desktop (the config's), muted
  { name: 'Pixel 7 (Chromium)', type: chromium, device: strip(devices['Pixel 7']), args: ['--mute-audio', '--disable-audio-output', '--site-per-process', '--autoplay-policy=document-user-activation-required'] },
];

for (const phone of PHONES) {
  test.describe(phone.name, () => {
    let browser: Browser;
    test.beforeAll(async () => { browser = await launch(phone.type, { headless: true, args: phone.args }); });
    test.afterAll(async () => { await browser?.close(); });

    test(`${phone.name}: the first tap on Play plays the song; no "enable audio" overlay, no second tap`, async ({ request, baseURL }) => {
      const name = `tap-${phone.type.name()}-${Date.now()}`;
      await request.put('/api/view', { data: { showCode: false } });   // the Player, as a listener sees it
      const context = await browser.newContext({ ...phone.device, baseURL });
      if (phone.type === webkit) await silenceContext(context);
      try {
        const page = await context.newPage();
        await request.post('/api/projects', { data: { name, code: 'setcpm(30)\ns("bd sd")' } });
        await page.goto('/');
        await expect(page.locator('.phone-bar')).toBeVisible();
        await page.locator('.phone-bar .phone-round').tap();
        await page.getByRole('dialog', { name: 'My tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).tap();
        await expect(page.locator('.composer .play-bar-text strong')).toHaveText(name);
        await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });

        // a finger on the Play button (on WebKit the see-through song runtime lies over it and takes the tap)
        const play = (await page.locator('.composer').getByRole('button', { name: 'Play', exact: true }).boundingBox())!;
        await page.touchscreen.tap(play.x + play.width / 2, play.y + play.height / 2);
        // one tap: it plays (the runtime gives a refused AudioContext 1 s before it asks for a click)
        await expect(page.locator('.composer').getByRole('button', { name: 'Pause', exact: true }), 'playing after one tap').toBeVisible({ timeout: 8000 });
        await expect.poll(() => page.evaluate(() => (window as any).__runtime.started), { timeout: 5000 }).toBe(true);
        await expect(page.locator('.unlock-note'), 'no "enable audio" overlay').toBeHidden();
        await expect(page.locator('iframe.runtime-frame')).not.toHaveClass(/unlock/);
        if (phone.type === webkit) {
          // the song really plays, and only into the silent route (nothing reaches the speakers)
          const runtime = page.frames().find((f) => f.url().includes('runtime.html'))!;
          // a machine without a sound device (a Linux container) gives WebKit a 0-channel output: superdough's
          // sounds fail there ("Channel count cannot be 0") and nothing is ever connected to check
          const channels = await runtime.evaluate(() => { const c = new AudioContext(); const n = c.destination.maxChannelCount; void c.close(); return n; });
          test.skip(channels === 0, 'this machine has no sound device (WebKit output has 0 channels)');
          const s =await runtime.evaluate(() => { const st = (window as any).__silence; return { rerouted: st.rerouted, gains: st.gains.map((g: GainNode) => g.gain.value) }; });
          expect(s.rerouted).toBeGreaterThan(0);
          expect(s.gains).toEqual([0]);
          await assertSilent(page);
        }
        await page.locator('.composer').getByRole('button', { name: 'Pause', exact: true }).tap();
      } finally {
        await context.close();
        await request.put('/api/view', { data: { showCode: true } });
      }
    });
  });
}
