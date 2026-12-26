// The shared page (/s/<id>) on an iPhone. Play once needed two taps: the first only
// brought up "Tap to turn on sound". The song runtime is a cross-origin frame, and WebKit lets its sound start only
// from a tap that lands in the frame itself (runtime/client.ts primeOver): the page's Play never asked for it. Now
// the first tap on Play plays. A refused typed change showed the server's bare words ("forbidden origin"). Now
// the page says what happened. Against the production build, with the fake Google, in WebKit (every browser on an
// iPhone). WebKit is silenced (it ignores --mute-audio): e2e/silence.ts.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { devices, webkit, type Browser, type Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { databaseUrl, oidcPort, prodDbName, prodUrl } from './env';
import { silenceContext } from '../e2e/silence';
import { launch } from '../e2e/browsers';

type PgClient = { connect(): Promise<void>; query(sql: string, values?: unknown[]): Promise<{ rows: any[] }>; end(): Promise<void> };
const pg = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../server/package.json'))('pg') as {
  Client: new (o: { connectionString: string }) => PgClient;
};
async function prodSql(text: string, values: unknown[] = []) {
  const c = new pg.Client({ connectionString: databaseUrl.replace(/\/[^/]+$/, `/${prodDbName}`) });
  await c.connect();
  try { return (await c.query(text, values)).rows; } finally { await c.end(); }
}
const SHOTS = process.env.SHOTS_DIR;
async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

const strip = <T extends { defaultBrowserType?: unknown }>(d: T) => { const { defaultBrowserType: _bt, ...rest } = d; return rest; };
const IPHONE = { ...strip(devices['iPhone 13']), baseURL: prodUrl };
const TRACK = `setcpm(30)
const drums = s("bd sd, hh*4").gain(.4)
const bass = note("c2 g2").s("sawtooth").gain(.2)
arrange(
  [2, drums],                       // intro
  [4, stack(drums, bass)],          // groove
)
`;

/** A maker's account on the production build with one shared track (no public name). */
async function sharedTrack(browser: Browser, code = TRACK) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, baseURL: prodUrl });
  const page = await ctx.newPage();
  await page.goto('/');
  await page.getByRole('link', { name: /Continue with Google/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill(`maker-iphone-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`);
  await page.getByRole('textbox', { name: 'Name' }).fill('Maker Person');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
  await page.waitForURL((u) => u.origin === prodUrl);
  const id = await page.evaluate(async (code) => {
    const call = async (url: string, method: string, body: unknown) => {
      const r = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      if (!r.ok) throw new Error(`${method} ${url}: ${r.status} ${await r.text()}`);
      return r.json();
    };
    const project = await call('/api/projects', 'POST', { name: 'Tavern night', code });
    return (await call(`/api/projects/${project.id}/share`, 'POST', { noNickname: true })).share.id as string;
  }, code);
  await ctx.close();
  return id;
}

let iphone: Browser;
test.beforeAll(async () => { iphone = await launch(webkit, { headless: true }); });
test.afterAll(async () => { await iphone?.close(); });
// 'songPage:ip:127.0.0.1' too: every spec's track pages, tries and library pages count against one address (300 in
// 10 minutes, server/src/auth/limits.ts); late in a full hosted run it is near the limit, and this file adds ~20
test.beforeEach(async () => { await prodSql(`delete from rate_limits where key like 'shareTap%' or key like 'tryChangeIp:%' or key like 'songPage:%'`); });

for (const lang of ['en', 'ar'] as const) {
  const W = lang === 'en' ? { play: 'Play', stop: 'Stop', base: '' } : { play: 'شغّل', stop: 'وقّف', base: '/ar' };
  test(`iPhone (WebKit), ${lang}: the first tap on Play plays the shared track; no "Tap to turn on sound", no second tap`, async ({ browser }) => {
    const id = await sharedTrack(browser);
    const ctx = await iphone.newContext(IPHONE);
    await silenceContext(ctx);
    try {
      const page = await ctx.newPage();
      await page.goto(`${W.base}/s/${id}`);
      const play = page.getByRole('button', { name: W.play, exact: true });
      await expect(play).toBeVisible({ timeout: 30_000 });
      // the see-through song runtime lies over Play until its first tap (it follows the button every frame)
      await expect(page.locator('iframe.runtime-frame')).toHaveClass(/\bprime\b/, { timeout: 30_000 });
      const b = (await play.boundingBox())!;
      await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
      await expect(page.getByRole('button', { name: W.stop, exact: true }), 'playing after one tap').toBeVisible({ timeout: 15_000 });
      await expect(page.locator('.unlock-note'), 'no "Tap to turn on sound"').toBeHidden();
      await expect(page.locator('iframe.runtime-frame')).not.toHaveClass(/\bunlock\b/);
      await shoot(page, `iphone-${lang}-shared-playing-after-one-tap`);
      // Stop, then Play again: the frame no longer lies over Play, and the page's own Play plays at once
      await page.getByRole('button', { name: W.stop, exact: true }).tap();
      await expect(play).toBeVisible();
      await expect(page.locator('iframe.runtime-frame')).not.toHaveClass(/\bprime\b/);
      await play.tap();
      await expect(page.getByRole('button', { name: W.stop, exact: true })).toBeVisible({ timeout: 15_000 });
      await expect(page.locator('.unlock-note')).toBeHidden();
    } finally { await ctx.close(); }
  });
}

test('a refused typed change says what happened in plain words, never the server\'s bare text (English and Arabic)', async ({ browser }) => {
  const id = await sharedTrack(browser);
  for (const lang of ['en', 'ar'] as const) {
    const ctx = await iphone.newContext(IPHONE);
    await silenceContext(ctx);
    try {
      const page = await ctx.newPage();
      // the origin guard's refusal (server/src/http/guard.ts), as the simulator check met it
      await page.route('**/api/shares/*/change', (r) => (r.request().method() === 'POST' ? r.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: 'forbidden origin' }) }) : r.fallback()));
      // each step with its own timeout: a stuck step names itself (a step with none waits out the test, and the
      // report then shows only the context's close)
      await page.goto(`${lang === 'ar' ? '/ar' : ''}/s/${id}`, { timeout: 30_000 });
      await page.getByRole('button', { name: lang === 'en' ? 'Or type one change' : 'أو اكتب تعديل واحد' }).tap({ timeout: 30_000 });
      const input = page.getByRole('textbox', { name: lang === 'en' ? 'Your change' : 'تعديلك' });
      await input.fill(lang === 'en' ? 'make it faster' : 'خله أسرع', { timeout: 15_000 });
      await page.locator('.song-change').getByRole('button', { name: lang === 'en' ? 'Send' : 'أرسل' }).tap({ timeout: 15_000 });
      const said = lang === 'en' ? 'That did not go through. Load the page again and try once more.' : 'ما وصل طلبك. حدّث الصفحة وجرّب مرة ثانية.';
      // in the box itself, in view; the box stays with the words (a refusal spends nothing)
      await expect(page.locator('.song-change').getByText(said)).toBeInViewport({ timeout: 15_000 });
      await expect(input).toHaveValue(lang === 'en' ? 'make it faster' : 'خله أسرع');
      await expect(page.getByText('forbidden origin')).toHaveCount(0);
      await shoot(page, `iphone-${lang}-shared-refused-change`);
    } finally { await ctx.close().catch(() => undefined); }
  }
});

// F6: a board's section names ("scene: Tavern", …) were cut to "scene: T…". The shared word is left out and a long
// name wraps: every name shows whole on a phone.
test('iPhone (WebKit): a board\'s section names show whole on the shared page', async ({ browser }) => {
  const id = await sharedTrack(browser, `setcpm(30)
const drums = s("bd sd, hh*4").gain(.4)
const bass = note("c2 g2").s("sawtooth").gain(.2)
arrange(
  [2, drums],                // scene: Tavern
  [2, stack(drums, bass)],   // scene: Travel
  [2, bass],                 // scene: Fight
  [2, stack(drums, bass)],   // scene: Boss
  [2, drums],                // scene: Rest
)
`);
  const ctx = await iphone.newContext(IPHONE);
  await silenceContext(ctx);
  try {
    const page = await ctx.newPage();
    // a version's page draws the parts picture (a friend who may still change it sees the tap controls instead)
    await page.route('**/api/shares/*/change', (r) => (r.request().method() === 'GET' ? r.fulfill({ json: { state: 'off' } }) : r.fallback()));
    await page.goto(`/s/${id}`);
    const names = page.locator('.song-parts .player-ruler .player-section');
    await expect(names).toHaveText(['Tavern', 'Travel', 'Fight', 'Boss', 'Rest'], { timeout: 30_000 });
    for (const el of await names.all()) {
      const fits = await el.evaluate((n) => n.scrollWidth <= n.clientWidth + 0.5 && n.scrollHeight <= n.clientHeight + 0.5);
      expect(fits, `${await el.textContent()} shows whole`).toBe(true);
    }
    await shoot(page, 'iphone-board-section-names');
  } finally { await ctx.close(); }
});
