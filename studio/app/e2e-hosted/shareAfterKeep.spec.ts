// "Share after Keep": after a change is kept, one quiet line under it in the chat. One tap shares the track: no
// nickname first (the account gets a default name), a laptop copies the link and a phone opens its share sheet. The
// line then shows the link, the name with "Change the name", and "Stop sharing". Here, end to end on a laptop and a
// phone, in English and Arabic: the line, the tap, the public page for a signed-out visitor, the name change with
// its uniqueness rule, Stop sharing (the link is gone), "Not now", and the tracks that get no line. Screenshots go
// to SHARE_SHOTS when it is set.
import fs from 'node:fs';
import path from 'node:path';
import { chromium, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { plainTest as test } from './fixtures';
import { hearAgain, LAPTOP, openTrack, seededBudgets, signedIn, sql, word, type Lang, type Phone } from './phoneKit';
import { toCode, toPlayer } from '../e2e/panels';
import { launch } from '../e2e/browsers';

const CHROME_ARGS = ['--mute-audio', '--disable-audio-output', '--site-per-process', '--autoplay-policy=document-user-activation-required'];
const PHONE: Phone = { name: 'Phone 390x844 (Chromium)', type: chromium, device: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, args: CHROME_ARGS };
const WIDE: Phone = { ...LAPTOP, name: 'Laptop 1440x900 (Chromium)', device: { viewport: { width: 1440, height: 900 } } };
const CODE = 'setcpm(30)\ns("bd sd").gain(0.5)';
const DEFAULT_NAME = /^[A-Z][a-z]+ [A-Z][a-z]+ \d{2,4}$/;
const LINK = /^localhost:\d+\/s\/([a-km-np-z2-9]{6})$/;

const shot = async (page: Page, name: string) => {
  const dir = process.env.SHARE_SHOTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
};
/** The clipboard and the phone's share sheet, stood in for: what was copied and what the sheet was given. */
async function stubLinkOut(context: BrowserContext, o: { sheet: boolean }) {
  await context.addInitScript((sheet) => {
    const w = window as unknown as { __copied: string[]; __sheet: string[] };
    w.__copied = []; w.__sheet = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { w.__copied.push(text); } } });
    Object.defineProperty(navigator, 'share', { configurable: true, value: sheet ? async (d: { url: string }) => { w.__sheet.push(d.url); } : undefined });
  }, o.sheet);
}
const out = (page: Page) => page.evaluate(() => { const w = window as unknown as { __copied: string[]; __sheet: string[] }; return { copied: w.__copied, sheet: w.__sheet }; });
const ask = async (page: Page, phone: boolean, text: string) => {
  await page.locator('.composer textarea').fill(text);
  await page.locator(phone ? '.composer .send-round' : '.composer .btn.send').click();
};
const nicknameOf = async (email: string) => (await sql('select nickname from users where email = $1', [email]))[0].nickname as string | null;
async function start(size: Phone, baseURL: string | undefined, email: string, o: { sheet: boolean }) {
  const browser = await launch(size.type, { args: size.args });
  const { context, page } = await signedIn(browser, size, baseURL, email);
  await stubLinkOut(context, o);
  // a new account on a laptop is asked once how it wants to work: "Listen and chat" (the player)
  await page.addLocatorHandler(page.locator('.view-choice-options'), async (d) => { await d.locator('.view-choice-option').first().click(); });
  return { browser, context, page };
}
const visitorPage = async (browser: Browser, baseURL: string | undefined) => (await browser.newContext({ baseURL, viewport: { width: 1280, height: 800 } })).newPage();
/** Opens another of the account's tracks from the laptop's list. */
const openFromList = async (page: Page, name: string) => {
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect(page.locator('.chat-title-text')).toHaveText(name);
};

// these specs use free changes: back to the seeded budgets for the specs after
test.afterAll(seededBudgets);

test('a laptop: kept change, the line, one tap copies the link, the public page, Change the name, Stop sharing', async ({ baseURL }) => {
  test.setTimeout(240_000);
  const email = `share-laptop-${Date.now()}@example.com`;
  const { browser, context, page } = await start(WIDE, baseURL, email, { sheet: false });
  try {
    await openTrack(page, 'en', 'Tavern night', CODE);
    const line = page.locator('.share-ask');
    const done = page.locator('.share-done');
    await expect(line).toHaveCount(0);   // nothing kept yet: no line

    // a reply that takes 4 seconds: no line while it runs
    await ask(page, false, 'add a clap e2e:away');
    await expect(page.locator('.composer .btn.send.stop')).toBeVisible();
    await expect(line).toHaveCount(0);
    await page.waitForTimeout(1500);
    await expect(line).toHaveCount(0);

    // the change is kept by itself: the review bar, and under the change in the chat the one quiet line
    await expect(page.locator('.review-bar').first()).toBeVisible({ timeout: 60_000 });
    await hearAgain(page);
    await expect(line).toBeVisible();
    await expect(line.getByRole('button', { name: 'Copy link' })).toBeVisible();
    await expect(line.getByRole('button', { name: 'Copy for Discord' })).toBeVisible();
    await expect(line.getByRole('button', { name: 'Embed' })).toBeVisible();
    await expect(line.locator('.share-ask-text')).toHaveText('Send it to a friend. They can change it.');
    // under the change's card, above the box
    const [card, ln, box] = await Promise.all([page.locator('.chat .diffcard').last().boundingBox(), line.boundingBox(), page.locator('.composer').boundingBox()]);
    expect(ln!.y).toBeGreaterThanOrEqual(card!.y + card!.height - 1);
    expect(ln!.y + ln!.height).toBeLessThanOrEqual(box!.y + 1);
    await shot(page, 'laptop-player-1-ask');
    expect(await nicknameOf(email)).toBeNull();   // nothing was asked, nothing is public yet
    expect(await sql('select 1 from shares s join users u on u.id = s.owner_id where u.email = $1', [email])).toHaveLength(0);

    // one tap: shared, the link copied, the name the page shows, and the way back
    await line.getByRole('button', { name: 'Copy link' }).click();
    await expect(done.locator('.pill')).toHaveText('Link copied');
    const shown = (await done.locator('.share-done-link').textContent())!;
    expect(shown).toMatch(LINK);
    const id = LINK.exec(shown)![1];
    expect((await out(page)).copied).toEqual([`http://${shown}`]);
    const name = (await nicknameOf(email))!;
    expect(name).toMatch(DEFAULT_NAME);
    await expect(done.getByText(`Shown as “by ${name}”.`)).toBeVisible();
    await expect(done.getByRole('button', { name: 'Change the name' })).toBeVisible();
    await expect(done.getByText('Anyone with the link can play this track.')).toBeVisible();
    await expect(done.getByRole('button', { name: 'Stop sharing' })).toBeVisible();
    await expect(line).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);   // no nickname box, no Share box
    await shot(page, 'laptop-player-2-copied');

    // the laptop's Code view: the same line
    await toCode(page);
    await expect(page.locator('.cm-content')).toBeVisible();
    await expect(done.locator('.pill')).toHaveText('Link copied');
    await shot(page, 'laptop-code-2-copied');
    await toPlayer(page);

    // a signed-out visitor opens the link: the track, by the default name
    const visitor = await visitorPage(browser, baseURL);
    await visitor.goto(`/s/${id}`);
    await expect(visitor.getByRole('heading', { level: 1, name: 'Tavern night' })).toBeVisible();
    await expect(visitor.getByText(`by ${name}`)).toBeVisible();
    expect((await visitor.request.get(`/api/shares/${id}`)).status()).toBe(200);

    // "Change the name" opens today's nickname field; a name another maker uses is refused, a free one is saved
    const takenName = `Taken ${Date.now() % 1e9}`;
    await sql('insert into users (email, nickname) values ($1, $2)', [`taken-${Date.now()}@example.com`, takenName]);
    await done.getByRole('button', { name: 'Change the name' }).click();
    const dialog = page.getByRole('dialog', { name: /^Share “/ });
    const field = dialog.getByRole('textbox', { name: 'Nickname' });
    await expect(field).toHaveValue(name);
    await field.fill(takenName.toLowerCase());
    await dialog.getByRole('button', { name: 'Save nickname' }).click();
    await expect(dialog.getByRole('alert')).toContainText('Another maker uses that nickname');
    expect(await nicknameOf(email)).toBe(name);
    const mine = `Owl ${Date.now() % 1e9}`;
    await field.fill(mine);
    await dialog.getByRole('button', { name: 'Save nickname' }).click();
    await expect(dialog.getByText(`Shown as “by ${mine}”.`)).toBeVisible();
    await shot(page, 'laptop-3-change-the-name');
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(done.getByText(`Shown as “by ${mine}”.`)).toBeVisible();
    await visitor.reload();
    await expect(visitor.getByText(`by ${mine}`)).toBeVisible();

    // "Stop sharing", one tap from the line: the link is gone
    await done.getByRole('button', { name: 'Stop sharing' }).click();
    await expect(done).toHaveText('Sharing is off. The link does not open any more.');
    expect((await visitor.request.get(`/api/shares/${id}`)).status()).toBe(404);
    await visitor.reload();
    await expect(visitor.getByText('This track isn’t shared any more')).toBeVisible();
    await shot(page, 'laptop-4-stopped');

    // the name form never shares: a new name on a stopped track leaves it private
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    await expect(dialog.getByText('Sharing is off. Share again to bring the same link back.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Change nickname' }).click();
    await field.fill(`${mine} b`);
    await dialog.getByRole('button', { name: 'Save nickname' }).click();
    await expect(dialog.getByText('Sharing is off. Share again to bring the same link back.')).toBeVisible();
    expect(await nicknameOf(email)).toBe(`${mine} b`);
    expect((await visitor.request.get(`/api/shares/${id}`)).status()).toBe(404);
    await dialog.getByRole('button', { name: 'Close' }).click();

    // not again in this visit: the next kept change of this track has no line
    await ask(page, false, 'add a clap');
    await expect(done).toHaveCount(0);
    await expect(page.locator('.review-bar').first()).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(1500);
    await expect(line).toHaveCount(0);
    await expect(done).toHaveCount(0);
    await visitor.context().close();
  } finally { await context.close(); await browser.close(); }
});

test('"Not now" stays for good and for that track only; a track taken down after a report gets no line', async ({ baseURL }) => {
  test.setTimeout(240_000);
  const email = `share-notnow-${Date.now()}@example.com`;
  const { browser, context, page } = await start(WIDE, baseURL, email, { sheet: false });
  try {
    await openTrack(page, 'en', 'Night drive', CODE);
    const line = page.locator('.share-ask');
    const bar = page.locator('.review-bar').first();
    await ask(page, false, 'add a clap');
    await expect(bar).toBeVisible({ timeout: 60_000 });
    await hearAgain(page);
    await expect(line).toBeVisible({ timeout: 60_000 });
    await line.getByRole('button', { name: 'Not now' }).click();
    await expect(line).toHaveCount(0);
    expect(await nicknameOf(email)).toBeNull();
    // the next kept change of this track: still no line
    await ask(page, false, 'add a clap');
    await expect(bar).toBeHidden();
    await expect(bar).toBeVisible({ timeout: 60_000 });
    await hearAgain(page);
    await page.waitForTimeout(1500);
    await expect(line).toHaveCount(0);

    // another track in the same visit (a duplicate, opened from the list's menu): asked there, it was not answered
    await page.getByRole('button', { name: 'More actions for Night drive' }).click();
    await page.getByRole('menuitem', { name: 'Duplicate' }).click();
    await openFromList(page, 'Night drive copy');
    await ask(page, false, 'add a clap');
    await expect(bar).toBeVisible({ timeout: 60_000 });
    await hearAgain(page);
    await expect(line).toBeVisible({ timeout: 60_000 });

    // a track that was shared and then taken down after a report, and a copy of it: no line at all
    const made = await page.evaluate(async (code) => {
      const json = { 'content-type': 'application/json' };
      const post = async (url: string, body: object) => (await fetch(url, { method: 'POST', headers: json, body: JSON.stringify(body) })).json();
      const p = await post('/api/projects', { name: 'Reported one', code: `${code} // reported` }) as { id: string };
      const s = await post(`/api/projects/${p.id}/share`, {}) as { share: { id: string }; nickname: string };
      return { share: s.share.id, nickname: s.nickname };
    }, CODE);
    expect(made.nickname).toMatch(DEFAULT_NAME);   // the Share box's own call gives the default name too
    await sql('update shares set taken_down_at = now() where id = $1', [made.share]);
    await page.reload();
    await page.locator('.app').waitFor();
    await openFromList(page, 'Reported one');
    await ask(page, false, 'add a clap');
    await expect(bar).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(1500);
    await expect(line).toHaveCount(0);
  } finally { await context.close(); await browser.close(); }
});

for (const lang of ['en', 'ar'] as Lang[]) {
  test(`a phone, ${lang}: the line under the kept card, one tap opens the share sheet with the link; 44 px targets; the bars stay in place`, async ({ baseURL }) => {
    test.setTimeout(240_000);
    const email = `share-phone-${lang}-${Date.now()}@example.com`;
    const { browser, context, page } = await start(PHONE, baseURL, email, { sheet: true });
    const w = (key: Parameters<typeof word>[1], vars: Record<string, string | number> = {}) => word(lang, key, vars);
    try {
      await openTrack(page, lang, 'Tavern night', CODE);
      await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
      const line = page.locator('.share-ask');
      const done = page.locator('.share-done');
      await ask(page, true, 'add a clap e2e:away');
      await expect(page.locator('.composer .send-round.stop')).toBeVisible();
      await expect(line).toHaveCount(0);   // never while a reply runs
      await hearAgain(page);
      await expect(line).toBeVisible({ timeout: 60_000 });
      const button = line.getByRole('button', { name: w('chat.shareLine.send') });
      await expect(line.locator('.share-ask-text')).toHaveText(w('chat.shareLine.hint'));
      const bar = page.locator('.review-bar');
      await expect(bar).toBeVisible();
      await expect(bar.locator('.player-play')).toBeVisible();
      const tall = async (sel: string) => page.locator(sel).evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)));
      for (const h of [...await tall('.share-ask .btn'), ...await tall('.share-ask-close')]) expect(h).toBeGreaterThanOrEqual(44);
      const fits = async () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
      expect(await fits(), 'nothing wider than the phone').toBe(true);
      // right to left: the button starts the line on the right in Arabic, on the left in English
      const [b, l] = [await button.boundingBox(), await line.boundingBox()];
      if (lang === 'ar') expect(Math.abs(b!.x + b!.width - (l!.x + l!.width))).toBeLessThanOrEqual(1); else expect(Math.abs(b!.x - l!.x)).toBeLessThanOrEqual(1);
      await shot(page, `phone-844-${lang}-1-ask`);
      // a short phone (390x664): the line and the bars still fit, and the button can be tapped
      await page.setViewportSize({ width: 390, height: 664 });
      await button.scrollIntoViewIfNeeded();
      await expect(button).toBeInViewport({ ratio: 1 });
      await expect(bar).toBeInViewport({ ratio: 1 });
      await shot(page, `phone-664-${lang}-1-ask`);

      await button.click();
      await expect(done).toBeVisible();
      const shown = (await done.locator('.share-done-link').textContent())!;
      expect(shown).toMatch(LINK);
      expect(await out(page)).toEqual({ copied: [], sheet: [`http://${shown}`] });
      // the sheet does not copy: the line says the link is ready, with its own copy
      await expect(done.locator('.pill')).toHaveText(w('chat.shareLine.ready'));
      const name = (await nicknameOf(email))!;
      expect(name).toMatch(DEFAULT_NAME);
      await expect(done.getByText(w('chat.share.shownAs', { nickname: name }))).toBeVisible();
      await expect(done.getByText(w('chat.share.live'))).toBeVisible();
      for (const h of await tall('.share-done .link-button')) expect(h).toBeGreaterThanOrEqual(44);
      expect(await fits(), 'nothing wider than the phone').toBe(true);
      await expect(bar).toBeInViewport({ ratio: 1 });
      await shot(page, `phone-664-${lang}-2-shared`);
      await page.setViewportSize({ width: 390, height: 844 });
      await shot(page, `phone-844-${lang}-2-shared`);

      // the line's own copy; and "Change the name" opens the name field on a phone too, inside the screen
      await done.getByRole('button', { name: w('chat.shareLine.copy') }).click();
      await expect(done.locator('.pill')).toHaveText(w('chat.shareLine.copied'));
      expect((await out(page)).copied).toEqual([`http://${shown}`]);
      await shot(page, `phone-844-${lang}-3-copied`);
      await done.getByRole('button', { name: w('chat.shareLine.changeName') }).click();
      const dialog = page.getByRole('dialog', { name: w('chat.share.title', { name: 'Tavern night' }) });
      await expect(dialog.getByRole('textbox', { name: w('chat.share.nickname') })).toHaveValue(name);
      await expect(dialog).toBeInViewport({ ratio: 1 });
      expect(await fits(), 'nothing wider than the phone').toBe(true);
      await shot(page, `phone-844-${lang}-4-change-the-name`);
      await dialog.getByRole('button', { name: w('chat.share.cancel') }).click();
      await dialog.getByRole('button', { name: w('studio.close') }).click();
      await expect(dialog).toHaveCount(0);

      // a signed-out visitor opens it; then "Stop sharing" from the line: gone
      const id = LINK.exec(shown)![1];
      const visitor = await visitorPage(browser, baseURL);
      expect((await visitor.request.get(`/api/shares/${id}`)).status()).toBe(200);
      await visitor.goto(lang === 'ar' ? `/ar/s/${id}` : `/s/${id}`);
      await expect(visitor.getByRole('heading', { level: 1, name: 'Tavern night' })).toBeVisible();
      await done.getByRole('button', { name: w('chat.share.stop') }).click();
      await expect(done).toHaveText(w('chat.shareLine.stopped'));
      expect((await visitor.request.get(`/api/shares/${id}`)).status()).toBe(404);
      await visitor.context().close();
    } finally { await context.close(); await browser.close(); }
  });
}

test('a phone\'s "Share a link" (More) gives a new account the default name too, with no nickname asked', async ({ baseURL }) => {
  const email = `share-more-${Date.now()}@example.com`;
  const { browser, context, page } = await start(PHONE, baseURL, email, { sheet: true });
  try {
    await openTrack(page, 'en', 'Night drive', CODE);
    await page.locator('.play-bar-more').click();
    await page.getByRole('button', { name: 'Share a link' }).click();
    await expect.poll(async () => (await out(page)).sheet.length).toBe(1);
    expect((await out(page)).sheet[0]).toMatch(/\/s\/[a-km-np-z2-9]{6}$/);
    expect(await nicknameOf(email)).toMatch(DEFAULT_NAME);
    await expect(page.getByRole('dialog', { name: /^Share “/ })).toHaveCount(0);
  } finally { await context.close(); await browser.close(); }
});

test('"Copy for Discord" copies the title and the link; "Embed" copies the player with its nofollow line', async ({ baseURL }) => {
  test.setTimeout(240_000);
  const { browser, context, page } = await start(WIDE, baseURL, `share-ways-${Date.now()}@example.com`, { sheet: false });
  try {
    const line = page.locator('.share-ask');
    const done = page.locator('.share-done');
    for (const [name, button, pill] of [['Night drive', 'Copy for Discord', 'Copied for Discord'], ['Slow river', 'Embed', 'Embed code copied']]) {
      await openTrack(page, 'en', name, CODE);
      await ask(page, false, 'add a clap');
      await expect(page.locator('.review-bar').first()).toBeVisible({ timeout: 60_000 });
      await hearAgain(page);
      await line.getByRole('button', { name: button, exact: true }).click();
      await expect(done.locator('.pill')).toHaveText(pill);
      await shot(page, `laptop-5-${button === 'Embed' ? 'embed' : 'discord'}`);
      const text = (await out(page)).copied.at(-1)!;
      if (button === 'Embed') expect(text).toMatch(/^<iframe [^>]*title="Slow river"[^>]*><\/iframe>\n<p><a href="[^"]+\/s\/[a-z0-9]{6}\?utm_source=embed" rel="nofollow">Slow river, made with Shawarma<\/a><\/p>$/);
      else expect(text).toMatch(/^\*\*Night drive\*\*\nhttp:\/\/localhost:\d+\/s\/[a-z0-9]{6}$/);
    }
  } finally { await context.close(); await browser.close(); }
});
