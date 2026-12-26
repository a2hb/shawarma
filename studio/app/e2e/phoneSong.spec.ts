// The phone's track (390px), on an iPhone 15 (WebKit) and a Pixel 7 (Chromium), mock v3: no tabs; the chat is the only
// place to ask; the top pill plays and pauses, whatever the account's view; ⋯ is one list; the track's sheet has the
// player and the parts (Mute and Solo in words); with the keyboard up the composer stays right above it; never the
// grey "Tap to turn on sound" layer.
// Headless; WebKit is silenced (silence.ts), Chromium muted.
import { chromium, devices, expect, test, webkit, type APIRequestContext, type Browser, type BrowserType, type Page } from '@playwright/test';
import { assertSilent, silenceContext } from './silence';
import { launch } from './browsers';

const strip = <T extends { defaultBrowserType?: unknown }>(d: T) => { const { defaultBrowserType: _bt, ...rest } = d; return rest; };
const PHONES: { name: string; type: BrowserType; device: object; args: string[] }[] = [
  { name: 'iPhone 15 (WebKit)', type: webkit, device: strip(devices['iPhone 15']), args: [] },
  { name: 'Pixel 7 (Chromium)', type: chromium, device: strip(devices['Pixel 7']), args: ['--mute-audio', '--disable-audio-output', '--site-per-process', '--autoplay-policy=document-user-activation-required'] },
];
const SONG = 'setcpm(30)\nconst drums = s("bd sd, hh*4")\nconst bass = note("c2 g2").s("sawtooth").gain(.2)\narrange(\n  [2, drums],              // intro\n  [2, stack(drums, bass)], // groove\n)\n';

/** A stand-in window.visualViewport; window.__keyboard(px) opens a keyboard of that height (as in iphone.spec.ts). */
function fakeVisualViewport() {
  const vv = new EventTarget() as EventTarget & Record<string, number>;
  let kb = 0; let top = 0;
  const props: Record<string, () => number> = { height: () => window.innerHeight - kb, width: () => window.innerWidth, offsetTop: () => top, offsetLeft: () => 0, pageTop: () => top, pageLeft: () => 0, scale: () => 1 };
  for (const [k, get] of Object.entries(props)) Object.defineProperty(vv, k, { get });
  Object.defineProperty(window, 'visualViewport', { get: () => vv, configurable: true });
  (window as any).__keyboard = (px: number) => { kb = px; vv.dispatchEvent(new Event('resize')); vv.dispatchEvent(new Event('scroll')); };
}

/** A finger on the top bar's Play (on WebKit the see-through song runtime takes that first tap). */
async function tapPlay(page: Page) {
  const b = (await page.locator('.composer').getByRole('button', { name: 'Play', exact: true }).boundingBox())!;
  await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
  await expect(page.locator('.composer').getByRole('button', { name: 'Pause', exact: true })).toBeVisible({ timeout: 10_000 });
}

for (const phone of PHONES) {
  test.describe(phone.name, () => {
    let browser: Browser;
    test.beforeAll(async () => { browser = await launch(phone.type, { headless: true, args: phone.args }); });
    test.afterAll(async () => { await browser?.close(); });
    const webKit = phone.type === webkit;

    /** A new song opened on a phone; `player`: the account sees songs as the Player. */
    async function open(request: APIRequestContext, baseURL: string | undefined, player: boolean, keyboard = false) {
      const name = `song-${phone.type.name()}-${Date.now()}`;
      await request.put('/api/view', { data: { showCode: !player } });
      await request.post('/api/projects', { data: { name, code: SONG } });
      const context = await browser.newContext({ ...phone.device, baseURL });
      if (webKit) await silenceContext(context);
      if (keyboard) await context.addInitScript(fakeVisualViewport);
      const page = await context.newPage();
      await page.goto('/');
      await page.locator('.phone-bar .phone-round').tap();
      await page.getByRole('dialog', { name: 'My tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).tap();
      await expect(page.locator('.composer .play-bar-text strong')).toHaveText(name);
      await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
      const close = async () => { if (webKit) await assertSilent(page); await context.close(); await request.put('/api/view', { data: { showCode: true } }); };
      return { page, close };
    }

    test(`${phone.name}: no tabs and no code on screen, even for an account that sees code; the sheet lists the parts`, async ({ request, baseURL }) => {
      const { page, close } = await open(request, baseURL, false);
      try {
        await expect(page.getByRole('navigation', { name: 'Views' })).toHaveCount(0);
        await expect(page.locator('.cm-content')).toBeHidden();
        await expect(page.locator('footer.status')).toBeHidden();
        await page.locator('.composer .play-bar-text, .chat .track-card').first().tap();
        const sheet = page.locator('.phone-track');
        await expect(sheet.locator('.player-lane-name')).toHaveText(['Drums', 'Bass']);
        // Mute and Solo in words; muting strikes the name through
        const bass = sheet.locator('.player-lane').filter({ hasText: 'Bass' });
        await bass.getByRole('button', { name: 'Mute Bass' }).tap();
        await expect(bass.getByRole('button', { name: 'Mute Bass' })).toHaveAttribute('aria-pressed', 'true');
        await expect(bass.locator('.player-lane-name')).toHaveCSS('text-decoration-line', 'line-through');
        await expect(bass.getByRole('button', { name: 'Mute Bass' })).toHaveText('Mute');
        await expect(bass.getByRole('button', { name: 'Solo Bass' })).toHaveText('Solo');
        await bass.getByRole('button', { name: 'Solo Bass' }).tap();
        await expect(sheet.getByText('You hear one part alone. The track keeps every part.')).toBeVisible();
      } finally { await close(); }
    });

    test(`${phone.name}: asking sends it: your bubble, then the reply as plain text with no name, then the change kept with its bar`, async ({ request, baseURL }) => {
      const { page, close } = await open(request, baseURL, true);
      try {
        const ask = page.getByPlaceholder('Type a change, like “more bass”');
        await ask.fill('Add a clap on the snare');
        await expect(page.locator('.composer .send-round')).toHaveClass(/\bon\b/);
        await page.locator('.composer .send-round').tap();
        await expect(page.locator('.msg.user')).toHaveCount(1);
        await expect(page.locator('.msg.user')).toContainText('Add a clap on the snare');
        await expect(page.locator('.msg.ai:not(.msg-hint)').last()).toHaveText(/\w/, { timeout: 30_000 });
        await expect(ask).toHaveValue('');
        await expect(page.locator('.msg.ai:not(.msg-hint) .msg-label').first()).toBeHidden();
        // body 18, a bubble only on your own message
        expect(await page.locator('.msg.ai:not(.msg-hint)').last().evaluate((el) => getComputedStyle(el).fontSize)).toBe('18px');
        expect(await page.locator('.msg.ai:not(.msg-hint)').last().evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
        await expect(page.locator('.player-change-phone')).toBeVisible();
        await expect(page.locator('.chat .diffcard')).toHaveCount(0);
      } finally { await close(); }
    });

    test(`${phone.name}: while Shawarma works: the spit alone, Send becomes Stop; Stop ends the reply`, async ({ request, baseURL }) => {
      const { page, close } = await open(request, baseURL, true);
      try {
        await page.getByPlaceholder('Type a change, like “more bass”').fill('e2e:hang longer groove');
        await page.locator('.composer .send-round').tap();
        const stop = page.getByRole('button', { name: 'Stop', exact: true });
        await expect(stop).toBeVisible();
        await stop.tap();
        await expect(page.locator('.composer .send-round.stop')).toHaveCount(0, { timeout: 30_000 });
      } finally { await close(); }
    });

    test(`${phone.name}: the spit shows in ember, with what it is doing and a clock`, async ({ request, baseURL }) => {
      const { page, close } = await open(request, baseURL, true);
      try {
        await page.getByPlaceholder('Type a change, like “more bass”').fill('e2e:slow take a while');
        await page.locator('.composer .send-round').tap();
        const mark = page.locator('.working.mark-only');
        await expect(mark).toBeVisible();
        await expect(mark).toHaveText(/^Working on your change…0:\d\d · most changes take about 30 seconds$/);
        await expect(page.locator('.wait .msg-note').first()).toHaveText('You can lock your phone. The change is finished and waits here for you.');
        expect(await mark.locator('.spit').evaluate((el) => getComputedStyle(el).color)).not.toBe(await page.locator('.msg.user').first().evaluate((el) => getComputedStyle(el).color));
        await expect(page.locator('.msg.ai:not(.msg-hint)').last()).toHaveText(/\w/, { timeout: 30_000 });
      } finally { await close(); }
    });

    test(`${phone.name}: ⋯ is one list, inside the screen; See the code is read only; the pill plays and pauses`, async ({ request, baseURL }) => {
      const { page, close } = await open(request, baseURL, false);
      try {
        await tapPlay(page);                                      // (WebKit: the runtime's first tap, so later plays sound at once)
        await page.locator('.composer').getByRole('button', { name: 'Pause', exact: true }).tap();
        await expect(page.locator('.composer').getByRole('button', { name: 'Play', exact: true })).toBeVisible();
        await page.locator('.composer').getByRole('button', { name: 'More', exact: true }).tap();
        const m = page.locator('.action-sheet');
        await expect(m.getByRole('button', { name: 'Download MP3' })).toBeEnabled();
        await expect(m.getByRole('button', { name: 'Video for TikTok' })).toBeEnabled();
        await expect(m.getByRole('button', { name: 'Delete' })).toHaveCSS('color', await m.getByRole('button', { name: 'Delete' }).evaluate((el) => getComputedStyle(el).color));
        const box = (await m.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width + 0.5);
        await m.getByRole('button', { name: 'See the code' }).tap();
        await expect(page.locator('.phone-code pre')).toContainText('const drums');
        await page.locator('.phone-code').getByRole('button', { name: 'Close', exact: true }).tap();
      } finally { await close(); }
    });

    test(`${phone.name}: with the keyboard up the composer and the review bar sit right above it, the whole bar in sight`, async ({ request, baseURL }) => {
      const { page, close } = await open(request, baseURL, false, true);
      try {
        await page.getByPlaceholder('Type a change, like “more bass”').fill('Add a clap on the snare');
        // in two steps, so a failure says which one broke (it failed once, in a full run, with no bar after 30 s and
        // was never seen again in 100 runs): the message went out, then its change landed with the review bar
        const sent = page.waitForRequest((r) => r.method() === 'POST' && /\/api\/projects\/[^/]+\/chat$/.test(r.url()), { timeout: 10_000 });
        await page.locator('.composer .send-round').tap();
        await sent.catch(async () => { throw new Error(`the message did not go out; the box holds "${await page.locator('.composer textarea').inputValue()}"`); });
        await expect(page.locator('.player-change-phone'), 'the change landed with its review bar').toBeVisible({ timeout: 30_000 });
        await page.getByPlaceholder('Type a change, like “more bass”').tap();
        const seen = await page.evaluate(() => { (window as any).__keyboard(320); return window.innerHeight - 320; });
        await expect(page.locator('.app.phone.keyboard')).toBeAttached();
        const composer = page.locator('.composer');
        await expect.poll(async () => { const b = (await composer.boundingBox())!; return b.y + b.height; }).toBeLessThanOrEqual(seen + 0.5);
        const bar = page.locator('.player-change-phone');
        for (const name of ['Undo', 'Try another', 'Before', 'After']) {
          const b = (await bar.getByRole('button', { name, exact: true }).boundingBox())!;
          expect(b.y + b.height, name).toBeLessThanOrEqual(seen + 0.5);
          expect(b.y, name).toBeGreaterThanOrEqual(0);
        }
        await expect(bar.getByRole('button', { name: 'Keep' })).toHaveCount(0);
      } finally { await close(); }
    });

    test(`${phone.name}: never the grey sound layer: the first tap on the pill's Play plays`, async ({ request, baseURL }) => {
      const { page, close } = await open(request, baseURL, true);
      try {
        await tapPlay(page);
        await expect(page.locator('iframe.runtime-frame')).not.toHaveClass(/unlock/);
        await expect(page.locator('.unlock-note')).toBeHidden();
        await page.locator('.composer').getByRole('button', { name: 'Pause', exact: true }).tap();
      } finally { await close(); }
    });
  });
}
