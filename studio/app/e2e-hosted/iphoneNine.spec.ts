// Nine things found on a real iPhone (Safari, 402px). This file: the ones a hosted account shows (a new account's
// first song, the video for TikTok, the computer link) and the home page's ready-made songs. An iPhone (WebKit) and
// a Pixel 7 (Chromium) at 390x844. Its own browsers, so the view question is never answered for it (fixtures.ts
// would answer it). Headless; WebKit is silenced (e2e/silence.ts). SHOTS_DIR set: screenshots go there.
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { chromium, devices, expect, webkit, type Browser, type BrowserType, type Page } from '@playwright/test';
import { plainTest as test } from './fixtures';
import { oidcPort, prodUrl } from './env';
import { newestMail } from './mail';
import { sql } from './phoneKit';
import { assertSilent, silenceContext } from '../e2e/silence';
import { launch } from '../e2e/browsers';


const SHOTS = process.env.SHOTS_DIR;
async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

const strip = <T extends { defaultBrowserType?: unknown }>(d: T) => { const { defaultBrowserType: _bt, ...rest } = d; return rest; };
const SIZE = { viewport: { width: 390, height: 844 } };
const PHONES: { name: string; type: BrowserType; device: object; args: string[] }[] = [
  { name: 'iPhone (WebKit)', type: webkit, device: { ...strip(devices['iPhone 15']), ...SIZE }, args: [] },
  { name: 'Pixel 7 (Chromium)', type: chromium, device: { ...strip(devices['Pixel 7']), ...SIZE }, args: ['--mute-audio', '--disable-audio-output', '--site-per-process', '--autoplay-policy=document-user-activation-required'] },
];
const question = (page: Page) => page.getByRole('dialog', { name: 'How do you want to work?' });

/** Signs in a new account through the fake Google; it lands on the start chooser (no songs yet). */
async function signIn(page: Page, email: string) {
  await page.goto('/');
  await page.getByRole('link', { name: /Continue with Google/ }).first().tap();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('textbox', { name: 'Name' }).fill('Phone Tester');
  await page.getByRole('button', { name: 'Sign in as this person' }).tap();
}

const CLIP_SONG = `setcpm(124/4)
arrange(
  [4, stack(s("bd*4").gain(1), note("<c2 c2 eb2 g1>").s("sawtooth").lpf(300).gain(0.7))],
  [8, stack(s("bd*4, ~ cp, hh*8"), note("<c2 c2 eb2 g1>").s("sawtooth").lpf(400).gain(0.8))],
)
`;

for (const phone of PHONES) {
  const webKit = phone.type === webkit;
  test.describe(phone.name, () => {
    let browser: Browser;
    test.beforeAll(async () => { browser = await launch(phone.type, { headless: true, args: phone.args }); });
    test.afterAll(async () => { await browser?.close(); });

    test(`${phone.name} #1 #2: a new account's first song sounds on its first Play tap; no view question in the way; the Song tab shows the player`, async ({ baseURL }) => {
      const context = await browser.newContext({ ...phone.device, baseURL });
      if (webKit) await silenceContext(context);
      const page = await context.newPage();
      try {
        await signIn(page, `first-${phone.type.name()}-${Date.now()}@example.com`);
        await expect(page.getByRole('heading', { name: 'What do you want to hear?', level: 1 })).toBeVisible();
        await shoot(page, `1-${phone.type.name()}-chooser`);
        await page.getByRole('link', { name: 'Start from a ready track' }).tap();
        // the styles wall: the card plays its recording, "Make it mine" makes the copy
        await page.getByRole('button', { name: 'Play: House groove', exact: true }).tap();
        await page.getByRole('button', { name: 'Make it mine', exact: true }).tap();
        await expect(page.locator('.app.phone')).toBeVisible();
        await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
        await page.waitForTimeout(1500);   // the old flow put the question (and the sound prompt) up by now
        await shoot(page, `1-${phone.type.name()}-after-open`);
        await expect(question(page), 'no view question before the music').toHaveCount(0);
        await expect(page.locator('.unlock-note'), 'no "Tap to turn on sound"').toBeHidden();
        // the chat, with the track's card; no tabs
        await expect(page.getByRole('navigation', { name: 'Views' })).toHaveCount(0);
        await expect(page.locator('.composer .play-bar-text, .chat .track-card').first()).toBeVisible();
        if (webKit) {
          // WebKit: the chooser's tap cannot reach the song runtime (another site); the pill's Play is the one tap
          const play = (await page.locator('.composer').getByRole('button', { name: 'Play', exact: true }).boundingBox())!;
          await page.touchscreen.tap(play.x + play.width / 2, play.y + play.height / 2);
        }
        // Chromium: "Open and play" played it; WebKit: one tap on Play
        await expect(page.locator('.composer').getByRole('button', { name: 'Pause', exact: true }), 'playing').toBeVisible({ timeout: 10_000 });
        await expect.poll(() => page.evaluate(() => (window as any).__runtime.started), { timeout: 5000 }).toBe(true);
        await expect(page.locator('.unlock-note')).toBeHidden();
        await shoot(page, `1-${phone.type.name()}-playing`);
        await page.locator('.composer').getByRole('button', { name: 'Pause', exact: true }).tap();
        // the phone has no code on screen: no Player | Code; ⋯ has it read only, and the laptop link
        await expect(page.getByRole('group', { name: 'Track view' })).toHaveCount(0);
        await page.locator('.composer').getByRole('button', { name: 'More', exact: true }).tap();
        await page.locator('.action-sheet').getByRole('button', { name: 'See the code' }).tap();
        await expect(page.locator('.phone-code').getByRole('button', { name: 'Edit on my laptop' })).toBeVisible();
        await page.locator('.phone-code').getByRole('button', { name: 'Close', exact: true }).tap();
        await expect(page.locator('.cm-content')).toBeHidden();
        await page.reload();
        await expect(page.locator('.app.phone')).toBeVisible();
        await expect(question(page)).toHaveCount(0);
        if (webKit) await assertSilent(page);
      } finally { await context.close(); }
    });

    test(`${phone.name} #7: See the code's "Edit it on my laptop" mails the account's own address`, async ({ baseURL }) => {
      const context = await browser.newContext({ ...phone.device, baseURL });
      if (webKit) await silenceContext(context);
      const page = await context.newPage();
      const email = `link-${phone.type.name()}-${Date.now()}@example.com`;
      try {
        const signedUp = new Date();
        await signIn(page, email);
        await page.getByRole('link', { name: 'Start from a ready track' }).tap();
        await page.getByRole('button', { name: /^Start with a beat/ }).tap();
        await expect(page.locator('.app.phone')).toBeVisible();
        // the welcome email goes out on its own; it is in before the link's (one inbox file per address)
        await expect.poll(async () => (await newestMail(email, signedUp, 500).catch(() => null))?.subject, { timeout: 30_000 }).toMatch(/first track/);
        await page.waitForTimeout(1500);
        if (await page.locator('.unlock-note').isVisible()) await page.locator('.unlock-button').tap();
        await page.locator('.composer').getByRole('button', { name: 'More', exact: true }).tap();
        await page.locator('.action-sheet').getByRole('button', { name: 'See the code' }).tap();
        const since = new Date();
        await page.locator('.phone-code').getByRole('button', { name: 'Edit on my laptop' }).tap();
        await expect(page.locator('.toast-msg')).toHaveText(`We sent a link to ${email}. Open it on your laptop.`);
        await shoot(page, `7-${phone.type.name()}-sent`);
        expect((await newestMail(email, since, 30_000)).subject).toMatch(/^Your track is waiting: /);
        if (webKit) await assertSilent(page);
      } finally { await context.close(); }
    });
  });
}

test('Pixel 7 #6: the video for TikTok: no jump away, the toast is clear of the buttons, Save to Photos from the notice', async ({ baseURL }) => {
  test.setTimeout(360_000);
  const email = `clip-phone-${Date.now()}@example.com`;
  const browser = await launch(chromium, { headless: true, args: PHONES[1].args });
  try {
    const context = await browser.newContext({ ...PHONES[1].device, baseURL });
    // the phone's share sheet, recorded (navigator.share needs a real one)
    await context.addInitScript(() => {
      const shared: { name: string; type: string; size: number }[] = [];
      (window as any).__shared = shared;
      Object.defineProperty(navigator, 'canShare', { configurable: true, value: (d: { files?: File[] }) => Boolean(d?.files?.length) });
      Object.defineProperty(navigator, 'share', { configurable: true, value: async (d: { files?: File[] }) => { for (const f of d.files ?? []) shared.push({ name: f.name, type: f.type, size: f.size }); } });
    });
    const page = await context.newPage();
    await signIn(page, email);
    await page.getByRole('link', { name: 'Start from a ready track' }).tap();
    await page.getByRole('button', { name: /^Start with a beat/ }).tap();
    await expect(page.locator('.app.phone')).toBeVisible();
    await page.waitForTimeout(1500);
    if (await question(page).isVisible()) await question(page).getByRole('button', { name: /Listen and chat/ }).tap();   // (before the fix: asked first)
    await page.locator('.composer').getByRole('button', { name: 'Pause', exact: true }).tap({ timeout: 2000 }).catch(() => {});
    await page.evaluate((code) => (window as any).__editor.current.setCode(code), CLIP_SONG);
    // (the phone has no Save: the video is made from the track as it plays)
    await page.locator('.composer').getByRole('button', { name: 'More', exact: true }).tap();
    await page.locator('.action-sheet').getByRole('button', { name: 'Video for TikTok' }).tap();
    const ready = page.locator('.toast').filter({ hasText: 'Video ready' });
    await expect(ready).toBeVisible({ timeout: 240_000 });
    await shoot(page, '6-video-ready');
    // where the person was: the chat, and the toast over neither the composer nor a waiting change
    const t = (await ready.boundingBox())!;
    expect(t.y + t.height, 'the toast is above the composer').toBeLessThanOrEqual((await page.locator('.composer').boundingBox())!.y);
    await expect(page.locator('.composer .play-bar-text, .chat .track-card').first()).toBeVisible();
    // a phone has no Exports: the notice saves the MP4 itself, through the share sheet
    await ready.getByRole('button', { name: 'Save to Photos' }).tap();
    await expect.poll(() => page.evaluate(() => (window as any).__shared)).toEqual([expect.objectContaining({ type: 'video/mp4', name: expect.stringMatching(/\.mp4$/) })]);
    expect((await page.evaluate(() => (window as any).__shared[0].size)) as number).toBeGreaterThan(1000);
    await context.close();
  } finally { await browser.close(); }
});

