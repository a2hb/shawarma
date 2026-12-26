// The home page's orb (landing/orbPlay.ts, orbOwn.ts) and code section (codeSwap.ts), the redesign, on the
// prerendered production page, in Chromium and in WebKit: a tap plays a real track, its edge or the three levels add
// and take away parts, the parts and their lines of code light together, and the visitor's own track takes the orb
// once made.
import { chromium, webkit, type Browser, type Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { packsPort, prodUrl } from './env';
import { silenceContext } from '../e2e/silence';
import { launch } from '../e2e/browsers';

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const LAPTOP = { viewport: { width: 1440, height: 900 } };
const packsUrl = `http://127.0.0.1:${packsPort}/packs`;
/** Four parts, no samples: held chords, a bass, a tune, and quick high notes. */
const TRACK = `setcpm(30)
const keys = note("<[c4,e4,g4] [a3,c4,e4]>").s("triangle").gain(.1)
const bass = note("c2 g2 c2 g2").s("sawtooth").gain(.1)
const tune = note("c5 d5 e5 g5 c5 d5 e5 g5").s("triangle").gain(.1)
stack(keys, bass, tune)`;

type Sent = [string, Record<string, unknown> | undefined];
async function open(browser: Browser, opts: object, url = '/', code = TRACK) {
  const ctx = await browser.newContext({ ...opts, baseURL: prodUrl });
  await silenceContext(ctx);
  await ctx.route((u) => u.pathname === '/api/try', (r) => (r.request().method() === 'POST'
    ? r.fulfill({ json: { packsUrl, song: { id: 'orbown000001', request: 'A test track', code }, change: { left: 1 } } })
    : r.fulfill({ json: { available: true, packsUrl } })));
  await ctx.route(/\/api\/try\/event$/, (r) => r.fulfill({ json: { ok: true } }));
  await ctx.route(/\/api\/try\/[^/]+\/precheck$/, (r) => r.fulfill({ json: { ok: true } }));
  await ctx.addInitScript(() => {
    const w = window as unknown as { umami: unknown; __sent: [string, unknown][] };
    w.__sent = [];
    w.umami = { track: (event: string, data: unknown) => { w.__sent.push([event, data]); }, identify: () => {} };
  });
  const page = await ctx.newPage();
  const layers: string[] = [];
  page.on('request', (r) => { if (/\/game\/.*\.mp3/.test(r.url())) layers.push(r.url().split('/').pop()!); });
  await page.goto(url);
  await expect(page.locator('.ld-home[data-live]')).toBeAttached();
  await expect(page.locator('[data-try]')).toHaveAttribute('data-try-ready', '');
  const sent = (...names: string[]) => page.evaluate((n) => (window as unknown as { __sent: Sent[] }).__sent.filter(([e]) => n.includes(e)), names);
  return { ctx, page, sent, layers };
}
const level = (page: Page) => page.locator('[data-orb]').getAttribute('data-level');
const parts = (page: Page) => page.locator('[data-orb-parts] li[data-s="on"]').allTextContents();
/** Pulls the edge by its handle to `part` of the way out (0 to 1), as a finger or a mouse does. */
async function pull(page: Page, part: number) {
  const o = (await page.locator('[data-orb]').boundingBox())!;
  const g = (await page.locator('[data-orb-grip]').boundingBox())!;
  const to = (o.width / 2) * part * Math.SQRT1_2;
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await page.mouse.down();
  await page.mouse.move(o.x + o.width / 2 + to, o.y + o.height / 2 + to, { steps: 8 });
  await page.mouse.up();
}

for (const [engine, type] of [['Chromium', chromium], ['WebKit', webkit]] as const) {
  test.describe(engine, () => {
    let browser: Browser;
    test.beforeAll(async () => { browser = await launch(type, { headless: true, ...(engine === 'Chromium' ? { args: ['--mute-audio', '--disable-audio-output', '--autoplay-policy=document-user-activation-required'] } : {}) }); });
    test.afterAll(async () => { await browser?.close(); });

    for (const [size, opts] of [['phone', PHONE], ['laptop', LAPTOP]] as const) {
      test(`${size}: a tap plays the example, a pull adds its parts on the bar line, a pull back takes them away, a tap stops`, async () => {
        const { ctx, page, sent } = await open(browser, opts);
        const go = page.locator('[data-orb-go]');
        await expect(go).toHaveAccessibleName('Play: The long road');
        expect(await parts(page)).toEqual(['Chords']);
        const orb = (await page.locator('[data-orb]').boundingBox())!;
        // anywhere on the orb, not only the button
        const at = [orb.x + orb.width * 0.5, orb.y + orb.height * 0.12] as const;
        if (size === 'phone') await page.touchscreen.tap(...at); else await page.mouse.click(...at);
        await expect(go).toHaveAttribute('data-playing', 'true');
        await expect(go).toHaveAccessibleName('Stop: The long road');
        // it moves: the hand turns and notes light as it passes
        await expect.poll(() => page.locator('[data-orb-hand]').getAttribute('transform'), { timeout: 20_000 }).toMatch(/rotate\((?!0\.00)/);
        // looked for on every frame: a note is lit for a moment only, and a look once a second can miss each one
        await page.waitForFunction(() => document.querySelector('[data-orb-rings] .hit'), null, { timeout: 20_000, polling: 'raf' });
        await pull(page, 0.97);
        expect(await level(page)).toBe('2');
        await expect(page.locator('[data-orb-levels] input').nth(2)).toBeChecked();
        // the parts join on the next bar line, not at once
        await expect.poll(() => parts(page), { timeout: 20_000 }).toEqual(['Chords', 'Melody', 'Bass', 'Drums']);
        await expect(page.locator('[data-orb-tell]')).toHaveText('The drums joined. Everything is playing.');
        await pull(page, 0.42);
        expect(await level(page)).toBe('0');
        await expect.poll(() => parts(page)).toEqual(['Chords']);
        await go.click();
        await expect(go).toHaveAttribute('data-playing', 'false');
        const events = await sent('orb-tap', 'level');
        expect(events[0]).toEqual(['orb-tap', { on: 'yes', track: 'road', from: 'orb' }]);
        expect(events).toContainEqual(['level', { to: 'fight', by: 'pull', track: 'road' }]);
        expect(events.at(-1)).toEqual(['orb-tap', { on: 'no', track: 'road', from: 'orb' }]);
        await ctx.close();
      });
    }

    test('the levels are a radio group: arrow keys move them, a tap on one also plays; the short game sounds play over it', async () => {
      const { ctx, page } = await open(browser, LAPTOP);
      const group = page.getByRole('radiogroup');
      await expect(group.getByRole('radio')).toHaveCount(3);
      await expect(group.getByRole('radio', { name: 'Calm' })).toBeChecked();
      await group.getByRole('radio', { name: 'Calm' }).focus();
      await page.keyboard.press('ArrowRight');
      await expect(group.getByRole('radio', { name: 'Tense' })).toBeChecked();
      expect(await level(page)).toBe('1');
      await expect(page.locator('[data-orb-go]')).toHaveAttribute('data-playing', 'false');
      // the round button by key
      await page.locator('[data-orb-go]').focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('[data-orb-go]')).toHaveAttribute('data-playing', 'true');
      await expect.poll(() => parts(page), { timeout: 20_000 }).toEqual(['Chords', 'Melody', 'Bass']);
      await page.keyboard.press('Space');
      await expect(page.locator('[data-orb-go]')).toHaveAttribute('data-playing', 'false');
      await page.locator('[data-orb-levels] label').nth(2).click();
      await expect(page.locator('[data-orb-go]')).toHaveAttribute('data-playing', 'true');
      const win = page.locator('[data-sting="win"]');
      await win.click();
      await expect(win).toHaveAttribute('data-lit', '');
      await expect(page.locator('[data-orb-go]')).toHaveAttribute('data-playing', 'true');
      await expect(win).not.toHaveAttribute('data-lit', '', { timeout: 20_000 });
      await ctx.close();
    });

    test('the code: a part\'s name, its ring and its line light together; a change plays and marks its word', async () => {
      const { ctx, page } = await open(browser, LAPTOP);
      const code = page.locator('[data-code]');
      const lit = () => code.locator('[data-line][data-lit]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.line));
      expect(await lit()).toEqual([]);
      const name = code.locator('[data-code-part]').nth(1);
      await name.click();
      await expect(name).toHaveAttribute('aria-pressed', 'true');
      expect(await lit()).toHaveLength(1);
      await expect(code.locator('svg g[data-lit]')).toHaveCount(1);
      // a ring by pointer
      const box = (await code.locator('svg').boundingBox())!;
      await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.07);
      expect(await lit()).toHaveLength(1);
      expect(await lit()).not.toEqual([await name.getAttribute('data-code-part')]);
      // a change: its line shows the new word
      const oud = code.locator('[data-swap]').nth(1);
      await oud.click();
      await expect(oud).toHaveAttribute('data-playing', 'true', { timeout: 20_000 });
      await expect(code.locator('[data-line][data-changed]')).toHaveCount(1);
      await expect(code.locator('[data-line][data-changed] code')).toContainText('oud');
      // one sound at a time: the orb stops it
      await page.locator('[data-orb-go]').click();
      await expect(oud).toHaveAttribute('data-playing', 'false');
      await ctx.close();
    });

    test('the visitor\'s own track takes the orb: its parts as rings, its levels, the same Play', async () => {
      test.setTimeout(150_000);
      const { ctx, page, sent } = await open(browser, LAPTOP);
      const errors: string[] = [];
      page.on('request', (r) => { if (r.url().endsWith('/api/errors')) errors.push(r.postData() ?? ''); });
      await page.locator('[data-orb-go]').click();
      await expect(page.locator('[data-orb-go]')).toHaveAttribute('data-playing', 'true');
      await page.locator('#try-request').fill('A test track');
      await page.locator('#try-request').press('Enter');
      const card = page.locator('[data-try-song]');
      await expect(card).toBeVisible({ timeout: 30_000 });
      const play = card.locator('[data-try-play]');
      // it plays by itself; Safari asks for one tap, which must land in the engine's frame over the card's Play (client.ts
      // primeOver). Till then the orb still has its example.
      if (engine === 'WebKit') {
        await expect(card.getByText('Tap to hear your track')).toBeVisible({ timeout: 60_000 });
        await expect(page.locator('.runtime-frame.prime')).toHaveCount(1, { timeout: 30_000 });
        await expect(page.locator('[data-orb-go]')).toHaveAccessibleName('Stop: The long road');
        const at = (await play.boundingBox())!;
        await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
      }
      await expect(play).toHaveAttribute('data-playing', 'true', { timeout: 60_000 });
      // the orb is the track's now: three parts, everything heard, its button stops the card's track
      const go = page.locator('[data-orb-go]');
      await expect(go).toHaveAccessibleName('Stop your track', { timeout: 30_000 });
      expect(await level(page)).toBe('2');
      await expect(page.locator('[data-orb-rings] g[data-part]')).toHaveCount(3);
      expect((await parts(page)).sort()).toEqual(['Bass', 'Chords', 'Melody']);
      await expect.poll(() => page.locator('[data-orb-rings] .hit').count(), { timeout: 20_000 }).toBeGreaterThan(0);
      await expect(page.locator('[data-orb-tell]')).toHaveText('Everything is playing.');
      // each new four bars draws its rings: they stay lit
      expect(await page.locator('[data-orb-rings] g[data-part]').evaluateAll((els) => els.map((e) => (e as SVGElement).dataset.s))).toEqual(['on', 'on', 'on']);
      // calmer: on the bar line only the held chords stay
      await page.locator('[data-orb-levels] label').nth(0).click();
      await expect.poll(() => parts(page), { timeout: 30_000 }).toEqual(['Chords']);
      await expect(page.locator('[data-orb-tell]')).toHaveText('Playing: Chords');
      await expect(play).toHaveAttribute('data-playing', 'true');
      expect(errors, 'the page\'s own checks').toEqual([]);
      await go.click();
      await expect(play).toHaveAttribute('data-playing', 'false');
      await expect(go).toHaveAccessibleName('Play your track');
      expect(await sent('level')).toEqual([['level', { to: 'calm', by: 'choice', track: 'own' }]]);
      // "Make one like this" is about the example
      await expect(page.locator('[data-orb-like]')).toBeHidden();
      await ctx.close();
    });
  });
}

test('a track with too few parts: the orb only plays, with no levels', async ({ browser }) => {
  const { ctx, page } = await open(browser, LAPTOP, '/', 'setcpm(30)\nnote("c3 e3 g3 e3").s("triangle").gain(.1)');
  await page.locator('#try-request').fill('A test track');
  await page.locator('#try-request').press('Enter');
  const play = page.locator('[data-try-song] [data-try-play]');
  await expect(play).toHaveAttribute('data-playing', 'true', { timeout: 60_000 });
  await expect(page.locator('[data-orb][data-flat]')).toBeAttached({ timeout: 30_000 });
  await expect(page.locator('[data-orb-levels]')).toBeHidden();
  await expect(page.locator('[data-orb-grip]')).toBeHidden();
  await page.locator('[data-orb-go]').click();
  await expect(play).toHaveAttribute('data-playing', 'false');
  await ctx.close();
});

test('the example\'s sound files are never in the first load: they come once the page is idle, or with the tap on a phone that saves data', async ({ browser }) => {
  const save = await browser.newContext({ ...PHONE, baseURL: prodUrl });
  await save.addInitScript(() => { Object.defineProperty(navigator, 'connection', { value: { saveData: true, effectiveType: '4g' }, configurable: true }); });
  await save.route((u) => u.pathname === '/api/try', (r) => r.fulfill({ json: { available: true } }));
  const page = await save.newPage();
  const got: string[] = [];
  page.on('request', (r) => { if (/\/(game|learn-audio)\/.*\.mp3/.test(r.url())) got.push(r.url()); });
  await page.goto('/');
  await expect(page.locator('.ld-home[data-live]')).toBeAttached();
  await page.waitForTimeout(3000);
  expect(got).toEqual([]);
  await page.locator('[data-orb-go]').tap();
  await expect(page.locator('[data-orb-go]')).toHaveAttribute('data-playing', 'true');
  await expect.poll(() => new Set(got).size).toBeGreaterThanOrEqual(3);
  await save.close();

  const ctx = await browser.newContext({ ...PHONE, baseURL: prodUrl });
  await ctx.route((u) => u.pathname === '/api/try', (r) => r.fulfill({ json: { available: true } }));
  const two = await ctx.newPage();
  const order: string[] = [];
  two.on('request', (r) => { if (/\/game\/.*\.mp3/.test(r.url())) order.push('layer'); });
  two.on('load', () => order.push('load'));
  await two.goto('/');
  await expect.poll(() => order.filter((x) => x === 'layer').length, { timeout: 15_000 }).toBe(3);
  expect(order[0]).toBe('load');
  await ctx.close();
});
