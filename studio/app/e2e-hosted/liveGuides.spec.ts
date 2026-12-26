// The live editor of the guides (/learn/cheat-sheet, /learn/tutorial, /learn/drum-patterns; landing/learn/liveCode.ts and
// LiveEditor.tsx), on the production build: Edit, add this, play, a mistake in plain words, the code back on the next visit,
// and into the app signed in and signed out. Nothing of it loads before the first tap, and no request holds the code before
// the app saves the track. SHOTS_DIR saves the screens for review.
import type { BrowserContextOptions, Page } from '@playwright/test';
import { devices, webkit } from '@playwright/test';
import { launch } from '../e2e/browsers';
import { silenceContext } from '../e2e/silence';
import { expect, test } from './fixtures';
import { prodUrl } from './env';
import { signInCode } from './mail';

const SHOTS = process.env.SHOTS_DIR;
const shoot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const live = (page: Page) => page.locator('.ld-live');
const code = (page: Page) => live(page).locator('.cm-content');
const text = async (page: Page) => (await code(page).locator('.cm-line').allTextContents()).join('\n').replace(/\s*[▶■]/g, '');
/** A cheat sheet row by the code it shows. */
const row = (page: Page, shown: string) => page.locator('.ld-sheet tr').filter({ has: page.locator('td:first-child code').getByText(shown, { exact: true }) }).first();
const PHONE: BrowserContextOptions = { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const LAPTOP: BrowserContextOptions = { viewport: { width: 1280, height: 800 } };
const typeAtEnd = async (page: Page, words: string) => { await code(page).click(); await page.keyboard.press('ControlOrMeta+End'); await page.keyboard.type(words); };
const replaceAll = async (page: Page, words: string) => { await code(page).click(); await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.press('Backspace'); await page.keyboard.insertText(words); };

/** Every request's address and body, and what the page was refused. */
function watch(page: Page) {
  const seen: { url: string; body: string; at: string }[] = [], refused: string[] = [];
  page.on('request', (r) => seen.push({ url: r.url(), body: r.postData() ?? '', at: r.method() }));
  page.on('console', (m) => { if (/Content Security Policy|Refused to/.test(m.text())) refused.push(m.text()); });
  return { seen, refused };
}

test('laptop: nothing loads first; Edit, play, a change with no restart, a mistake, add this, and back after a reload', async ({ browser }) => {
  const ctx = await browser.newContext({ ...LAPTOP, baseURL: prodUrl });
  const page = await ctx.newPage();
  const { seen, refused } = watch(page);
  await page.goto('/learn/cheat-sheet', { waitUntil: 'networkidle' });
  await expect(live(page)).toContainText('press Edit on any example');
  await shoot(page, 'cheat-1280-en-1-before');
  const before = seen.length;
  expect(seen.filter((r) => /LiveEditor|Editor-|runtime|packs|api\/table/.test(r.url)).map((r) => r.url)).toEqual([]);
  // the same scripts as a guide with no editor
  const other = await ctx.newPage();
  const { seen: plain } = watch(other);
  await other.goto('/learn/examples', { waitUntil: 'networkidle' });
  const scripts = (l: { url: string }[]) => [...new Set(l.map((r) => new URL(r.url).pathname).filter((u) => u.endsWith('.js')))].sort();
  expect(scripts(seen)).toEqual(scripts(plain));
  await other.close();
  // the text does not move when the editor comes
  const place = () => row(page, '.room(.5)').evaluate((e) => { const r = e.getBoundingClientRect(); const s = window.scrollY; return [Math.round(r.left), Math.round(r.top + s), Math.round(r.width)]; });
  const was = await place();

  await row(page, 's("bd sd hh sd")').getByRole('button', { name: 'Edit: s("bd sd hh sd")' }).click();
  await expect(code(page)).toContainText('s("bd sd hh sd")', { timeout: 30_000 });
  await expect(code(page)).toBeFocused();
  expect(seen.length).toBeGreaterThan(before);
  expect(await place()).toEqual(was);
  // two taps later nothing plays by itself
  await expect(live(page).getByRole('button', { name: 'Play your code' })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+Enter');
  const stop = live(page).getByRole('button', { name: 'Stop your code' });
  await expect(stop).toBeVisible({ timeout: 45_000 });
  await shoot(page, 'cheat-1280-en-2-playing');

  // a change while it plays: it goes on playing (Stop never leaves), and the marks move to the new code
  await page.evaluate(() => { const w = window as never as { __stops: number }; w.__stops = 0; new MutationObserver(() => { if (document.querySelector('.ld-live-play')?.getAttribute('data-playing') !== 'true') w.__stops++; }).observe(document.querySelector('.ld-live-play')!, { attributes: true }); });
  await replaceAll(page, 's("cp*2 hh")');
  await page.waitForTimeout(3500);
  expect(await page.evaluate(() => (window as never as { __stops: number }).__stops)).toBe(0);
  await expect(live(page).locator('.ld-live-trouble')).toHaveText('');

  // a mistake: said plainly, the last good version plays on
  await replaceAll(page, 's("cp*2 hh"');
  await expect(live(page).locator('.ld-live-trouble')).toContainText('Something is wrong on line 1. You still hear the last version that worked.');
  await expect(stop).toBeVisible();
  await shoot(page, 'cheat-1280-en-3-mistake');
  await replaceAll(page, 's("hh*4").rooom(.3)');
  await expect(live(page).locator('.ld-live-trouble')).toContainText('Something is wrong in the code. The details:');
  await replaceAll(page, 's("nosuchsound")');
  await expect(live(page).locator('.ld-live-trouble')).toContainText('There is no sound called nosuchsound.', { timeout: 15_000 });
  await replaceAll(page, 's("hh*4")');
  await expect(live(page).locator('.ld-live-trouble')).toHaveText('');

  // add this: the call goes to the end of what is there; a recording and the editor never sound together
  await row(page, '.room(.5)').getByRole('button', { name: 'Add .room(.5) to the end of your code' }).click();
  await expect.poll(() => text(page)).toBe('s("hh*4").room(.5)');
  await row(page, '.crush(4)').getByRole('button', { name: /^Listen/ }).click();
  await expect(live(page).getByRole('button', { name: 'Play your code' })).toBeVisible();

  // another example takes its place; the visitor's own comes back with one press
  await row(page, 's("bd*4, hh*8")').locator('td').first().locator('code').click();
  await expect.poll(() => text(page)).toBe('s("bd*4, hh*8")');
  await live(page).getByRole('button', { name: 'Bring back my code' }).click();
  await expect.poll(() => text(page)).toBe('s("hh*4").room(.5)');
  // Escape leaves the editor to the example
  await code(page).click();
  await page.keyboard.press('Escape');
  await expect(row(page, 's("bd*4, hh*8")').getByRole('button', { name: /^Edit/ })).toBeFocused();

  // far down the page the editor is still beside the text
  await row(page, '.segment(16)').scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, 300));
  await expect(live(page).getByRole('button', { name: 'Keep going in Shawarma' })).toBeInViewport({ ratio: 1 });
  await shoot(page, 'cheat-1280-en-3b-far-down');
  await page.locator('#effects').scrollIntoViewIfNeeded();
  await shoot(page, 'cheat-1280-en-3c-add');

  // the next visit, on another guide: there, with nothing loaded until it is opened
  seen.length = 0;
  await page.goto('/learn/tutorial', { waitUntil: 'networkidle' });
  await expect(live(page)).toContainText('Your code from last time');
  await expect(live(page)).toContainText('s("hh*4").room(.5)');
  expect(seen.filter((r) => /LiveEditor|runtime|api\/table/.test(r.url)).map((r) => r.url)).toEqual([]);
  await shoot(page, 'tutorial-1280-en-4-last-time');
  await live(page).getByRole('button', { name: 'Open' }).click();
  await expect.poll(() => text(page), { timeout: 30_000 }).toBe('s("hh*4").room(.5)');
  expect(refused).toEqual([]);
  await ctx.close();
});

test('phone, signed out: a sheet that leaves the row in view, then through the email code into the app with the code', async ({ browser }) => {
  const ctx = await browser.newContext({ ...PHONE, baseURL: prodUrl });
  // a person's browser: vitals.js marks a webdriver as automated, and an automated page counts no steps
  await ctx.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }));
  const page = await ctx.newPage();
  const { seen } = watch(page);
  await page.goto('/learn/cheat-sheet');
  await expect(live(page)).toBeHidden();
  await shoot(page, 'cheat-390-en-1-before');
  const edited = row(page, 's("[bd sd hh cp]/2")');
  await edited.getByRole('button', { name: /^Edit/ }).tap();
  await expect(code(page)).toContainText('s("[bd sd hh cp]/2")', { timeout: 30_000 });
  await expect(live(page).getByRole('button', { name: 'Fold the editor' })).toBeVisible();
  await page.waitForTimeout(400);
  const r = (await edited.boundingBox())!, sheet = (await live(page).boundingBox())!;
  expect(r.y).toBeGreaterThanOrEqual(0);
  expect(r.y + r.height).toBeLessThanOrEqual(sheet.y);
  expect(sheet.y + sheet.height).toBeLessThanOrEqual(845);
  for (const b of await live(page).locator('button:visible').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await shoot(page, 'cheat-390-en-2-open');
  for (const b of await row(page, '.room(.5)').locator('button').all()) { const x = (await b.boundingBox())!; expect(x.height).toBeGreaterThanOrEqual(44); expect(x.width).toBeGreaterThanOrEqual(44); }
  await live(page).getByRole('button', { name: 'Play your code' }).tap();
  await expect(live(page).getByRole('button', { name: 'Stop your code' })).toBeVisible({ timeout: 45_000 });
  const mine = `s("bd(3,8), hh*8").gain(.7)`;
  await replaceAll(page, mine);
  await live(page).getByRole('button', { name: 'Fold the editor' }).tap();
  await expect(code(page)).toBeHidden();
  await shoot(page, 'cheat-390-en-3-folded');
  await live(page).getByRole('button', { name: 'Open the editor' }).tap();
  await live(page).getByRole('button', { name: 'Keep going in Shawarma' }).tap();
  const sheetIn = page.getByRole('dialog', { name: 'Keep your track' });
  await expect(sheetIn).toBeVisible();
  await shoot(page, 'cheat-390-en-4-sign-in');
  const email = `guide-${Date.now()}@example.com`;
  await sheetIn.getByRole('textbox', { name: 'Email' }).fill(email);
  const since = new Date();
  await sheetIn.getByRole('button', { name: 'Send code' }).click();
  await sheetIn.getByRole('textbox', { name: '6-digit code' }).fill(await signInCode(email, since));
  await page.waitForURL(`${prodUrl}/`, { timeout: 60_000 });
  await expect.poll(() => page.evaluate(() => fetch('/api/projects').then((x) => x.json()).then((b: unknown) => JSON.stringify(b))), { timeout: 30_000 }).toContain('Beat from the guides');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('shawarma.guideCarry'))).toBeNull();
  // the code left this browser once: when the app saved the track (and the app's own work on it after that)
  const held = seen.filter((x) => (x.body + decodeURIComponent(x.url)).includes('bd(3,8)'));
  expect(held[0]).toMatchObject({ url: `${prodUrl}/api/projects`, at: 'POST' });
  expect((JSON.parse(held[0].body) as { code: string }).code).toBe(mine);
  // both steps are counted, with no code in them
  const counted = seen.filter((x) => x.url.endsWith('/api/try/event')).map((x) => x.body);
  expect(counted).toContain('{"step":"guide-edit"}');
  expect(counted).toContain('{"step":"guide-carry"}');
  await shoot(page, 'app-390-en-5-carried');
  await ctx.close();
});

test('signed in: straight in; the plan\'s limit is said in the server\'s words and the code is still there', async ({ browser }) => {
  const ctx = await browser.newContext({ ...LAPTOP, baseURL: prodUrl });
  const page = await ctx.newPage();
  await page.goto('/auth/google?return=/');
  await page.getByRole('textbox', { name: 'Email' }).fill(`guide-in-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Name' }).fill('Guide Tester');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
  await page.waitForURL(`${prodUrl}/`, { timeout: 60_000 });
  for (let i = 1; i <= 3; i++) {
    await page.goto('/learn/drum-patterns');
    await page.locator('[data-live-edit]').first().click();
    await expect(code(page)).toBeVisible({ timeout: 30_000 });
    await replaceAll(page, `s("bd*${i}, cp")`);
    await live(page).getByRole('button', { name: 'Keep going in Shawarma' }).click();
    await expect(page.locator('.cm-content')).toContainText(`s("bd*${i}, cp")`, { timeout: 60_000 });
    await expect(page).toHaveURL(`${prodUrl}/`);
  }
  await shoot(page, 'app-1280-en-carried');
  await page.goto('/learn/drum-patterns');
  await page.locator('[data-live-edit]').first().click();
  await expect(code(page)).toBeVisible({ timeout: 30_000 });
  await replaceAll(page, 's("bd*4, cp")');
  await live(page).getByRole('button', { name: 'Keep going in Shawarma' }).click();
  await expect(page.getByText(/3 (tracks|projects)/).first()).toBeVisible({ timeout: 60_000 });
  await shoot(page, 'app-1280-en-limit');
  await page.goto('/learn/drum-patterns');
  await expect(live(page)).toContainText('s("bd*4, cp")');
  // an address alone brings nothing in
  await page.evaluate(() => localStorage.removeItem('shawarma.guideCarry'));
  await page.goto('/open?guide=1');
  await expect(page.getByText('Your code from the guide is not in this browser')).toBeVisible({ timeout: 60_000 });
  await ctx.close();
});

for (const theme of ['light', 'dark'] as const) for (const width of [390, 820, 1280]) test(`Arabic, ${theme}, ${width}: right to left with the code left to right, whole on the screen`, async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width, height: width === 820 ? 1180 : 844 }, colorScheme: theme, baseURL: prodUrl, ...(width < 1000 ? { isMobile: true, hasTouch: true } : {}) });
  const page = await ctx.newPage();
  await page.goto('/ar/learn/cheat-sheet');
  await shoot(page, `cheat-${width}-ar-${theme}-1-before`);
  await row(page, 's("bd*4, hh*8")').locator('[data-live-edit]').click();
  await expect(code(page)).toContainText('s("bd*4, hh*8")', { timeout: 30_000 });
  await replaceAll(page, 's("bd*4, hh*8"');
  await live(page).locator('.ld-live-play').click();
  await expect(live(page).locator('.ld-live-trouble')).toContainText('فيه غلط في السطر 1', { timeout: 45_000 });
  expect(await code(page).evaluate((e) => getComputedStyle(e).direction)).toBe('ltr');
  expect(await live(page).evaluate((e) => getComputedStyle(e).direction)).toBe('rtl');
  await expect(live(page).getByRole('button', { name: 'كمّل في شاورما' })).toBeVisible();
  await shoot(page, `cheat-${width}-ar-${theme}-2-mistake`);
  // the rows with "add this"
  await page.locator('#effects').scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, 500));
  await shoot(page, `cheat-${width}-ar-${theme}-3-add`);
  await ctx.close();
});

for (const width of [320, 360, 420, 560, 700, 768, 820, 1024, 1099, 1100, 1200, 1366, 1440]) test(`at ${width}: the page and the editor fit, and the editor never lies on the text`, async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 640 : 800 }, baseURL: prodUrl, ...(width < 1100 ? { isMobile: true, hasTouch: true } : {}) });
  const page = await ctx.newPage();
  for (const path of ['/learn/cheat-sheet', '/learn/tutorial']) {
    await page.goto(path);
    const edit = page.locator('[data-live-edit]').nth(3);
    await edit.click();
    await expect(code(page)).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(width);
    const box = (await live(page).boundingBox())!, from = (await page.locator('.ld-codefig, .ld-sheet tr').filter({ has: page.locator('[data-live-edit]') }).nth(3).boundingBox())!;
    expect(box.x, path).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, path).toBeLessThanOrEqual(width);
    expect(box.y + box.height, path).toBeLessThanOrEqual((width < 600 ? 640 : 800) + 1);
    if (width >= 1100) expect(from.x + from.width, path).toBeLessThanOrEqual(box.x); else expect(from.y + from.height, path).toBeLessThanOrEqual(box.y + 1);
    await shoot(page, `fit-${width}${path.replace(/\//g, '-')}`);
  }
  await ctx.close();
});

test('the editor cannot load: said on the page, and the next tap tries again; blocked storage says the code is not kept', async ({ browser }) => {
  const ctx = await browser.newContext({ ...LAPTOP, baseURL: prodUrl });
  const page = await ctx.newPage();
  await page.addInitScript(() => { const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k: string, v: string) { if (k.startsWith('shawarma.guide')) throw new Error('blocked'); return set.call(this, k, v); }; });
  await page.route('**/LiveEditor-*.js', (r) => r.abort(), { times: 1 });
  await page.goto('/learn/tutorial');
  await page.locator('[data-live-edit]').first().click();
  await expect(live(page)).toContainText('The editor did not load.');
  await page.locator('[data-live-edit]').first().click();
  await expect(code(page).or(live(page).getByText('The editor did not load.'))).toBeVisible({ timeout: 30_000 });
  await page.reload();
  await page.locator('[data-live-edit]').first().click();
  await expect(code(page)).toBeVisible({ timeout: 30_000 });
  await typeAtEnd(page, '.gain(.5)');
  await expect(live(page)).toContainText('This browser does not keep your code.');
  await ctx.close();
});

for (const [at, words] of [
  ['/learn/cheat-sheet', { change: 'Change it' }],
  ['/ar/learn/drum-patterns', { change: 'غيّره' }],
] as const) {
  test(`laptop: a beat waits in the column of ${at}: heard at once, then changed in the same place`, async ({ browser }) => {
    const ctx = await browser.newContext({ ...LAPTOP, baseURL: prodUrl });
    const page = await ctx.newPage();
    const { seen, refused } = watch(page);
    await page.goto(at, { waitUntil: 'networkidle' });
    await shoot(page, `starter-1280${at.replace(/\//g, '-')}`);
    const play = live(page).locator('button[data-listen]');
    await play.click();
    await expect(play).toHaveAttribute('data-playing', 'true');
    expect(seen.filter((r) => /LiveEditor|Editor-/.test(r.url))).toEqual([]);
    await live(page).getByRole('button', { name: words.change, exact: true }).click();
    await expect(code(page)).toContainText('.scale("C4:minor")', { timeout: 30_000 });
    expect(await page.locator('[data-playing="true"]').count()).toBe(0);
    expect(refused).toEqual([]);
    await ctx.close();
  });
}

for (const early of [false, true]) test(`Safari's engine, phone: the sheet opens and plays${early ? ', also when Play is tapped at once' : ' from one tap, takes a change, and says a mistake'}`, async () => {
  const b = await launch(webkit);
  const { defaultBrowserType: _type, ...iphone } = devices['iPhone 15'];
  const ctx = await b.newContext({ ...iphone, baseURL: prodUrl });
  await silenceContext(ctx);
  const page = await ctx.newPage();
  await page.goto('/learn/cheat-sheet', { waitUntil: 'load' });
  await row(page, 's("bd sd hh sd")').getByRole('button', { name: 'Edit: s("bd sd hh sd")' }).tap();
  await expect(code(page)).toContainText('s("bd sd hh sd")', { timeout: 30_000 });
  const play = live(page).getByRole('button', { name: 'Play your code' });
  const stop = live(page).getByRole('button', { name: 'Stop your code' });
  const tapPlay = async () => { const r = (await play.boundingBox())!; await page.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2); };
  if (early) {
    await tapPlay();
    // Safari may want one more tap, and the page then asks for it over the screen
    await expect(stop.or(page.locator('.unlock-note'))).toBeVisible({ timeout: 30_000 });
    await shoot(page, 'safari-390-early');
  } else {
    await expect(page.locator('iframe.runtime-frame')).toHaveClass(/\bprime\b/, { timeout: 30_000 });
    await tapPlay();
    await expect(stop).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.unlock-note')).toBeHidden();
    await typeAtEnd(page, '.room(.3)');
    await page.waitForTimeout(1500);
    await expect(live(page).locator('.ld-live-trouble p')).toHaveCount(0);
    await typeAtEnd(page, '(');
    await expect(live(page).locator('.ld-live-trouble')).toContainText('Something is wrong', { timeout: 15_000 });
    await shoot(page, 'safari-390');
  }
  await ctx.close();
  await b.close();
});
