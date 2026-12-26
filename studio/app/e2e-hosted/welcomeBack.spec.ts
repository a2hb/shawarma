// "Welcome-back screen" with an account. The local spec (e2e/welcomeBack.spec.ts) covers the block itself; here,
// what needs a plan: the one line with the week's free changes (billing.freeReplies, 5 a week), an idea that uses
// one of them and lands, the state with none left (no ideas to tap, the weekly limit card over the chat box, which
// stays, switched off; the line says the day the new ones come; Play and Continue still work), and a paid account
// (no free line). A new account's first session has no block.
import fs from 'node:fs';
import path from 'node:path';
import type { Browser, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { firstSong } from './env';
import { home, LANGS, LAPTOP, seededBudgets, signedIn, sql, word, type Lang, type Phone } from './phoneKit';
import { launch } from '../e2e/browsers';

test.afterAll(seededBudgets);

const CODE = 'setcpm(30)\n\ns("bd sd hh*8").gain(.8)\n';
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
};
const device = (width: number, height: number): Phone => ({ ...LAPTOP, name: `${width}x${height}`, device: { viewport: { width, height } } });
const block = (page: Page) => page.locator('.chat .welcome-back');
const card = (page: Page) => block(page).locator('.continue-card');
/** The block's own line about the week's free changes, under the box (in the place of the chat's counter). */
const note = (page: Page) => page.getByTestId('welcome-free');
/** The chat's counter, always in view once the block is gone. */
const counter = (page: Page) => page.getByTestId('free-counter');
/** Free's weekly limit card. */
const upgrade = (page: Page) => page.locator('.composer .chat-limit.free-limit');

/** This device last saw the account on an earlier day: the next open is a return. */
async function aDayLater(page: Page, lang: Lang) {
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('shawarma-seen-day:')) localStorage.setItem(k, '2026-01-01|1767225600000'); });
  await page.goto(home(lang));
  await page.locator('.app').waitFor();
}
/** What /api/me and the billing status say about the plan, changed for this page (the server's own answer otherwise). */
async function withBilling(page: Page, change: (billing: Record<string, unknown>, me?: Record<string, unknown>) => void) {
  await page.route('**/api/me', async (route) => {
    const r = await route.fetch();
    const me = await r.json() as Record<string, unknown> & { billing: Record<string, unknown> };
    change(me.billing, me);
    await route.fulfill({ response: r, json: me });
  });
  await page.route('**/api/billing/status', async (route) => {
    const r = await route.fetch();
    const b = await r.json() as Record<string, unknown>;
    change(b);
    await route.fulfill({ response: r, json: b });
  });
}
/** Every control on the phone screen: 44 px or more, on the screen, none over another; the page does not scroll. */
async function expectPhoneGeometry(page: Page, state: string) {
  const problems = await page.evaluate(() => {
    const out: string[] = [];
    const name = (el: Element) => `${el.tagName.toLowerCase()}.${(el as HTMLElement).className || ''} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 24)}"`;
    const boxes = Array.from(document.querySelector('.app.phone')!.querySelectorAll<HTMLElement>('button, input, textarea, a[href], select'))
      .filter((el) => !el.closest('.toast-area') && el.offsetParent !== null && el.getBoundingClientRect().width > 0)
      .map((el) => ({ el, r: el.getBoundingClientRect() }));
    for (const b of boxes) {
      if (b.r.height < 43.5 || b.r.width < 43.5) out.push(`small (${Math.round(b.r.width)}x${Math.round(b.r.height)}): ${name(b.el)}`);
      if (b.r.left < -0.5 || b.r.right > innerWidth + 0.5 || b.r.top < -0.5 || b.r.bottom > innerHeight + 0.5) out.push(`off the screen: ${name(b.el)}`);
    }
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (w > 1 && h > 1) out.push(`overlap ${Math.round(w)}x${Math.round(h)}: ${name(a.el)} and ${name(b.el)}`);
    }
    const c = document.querySelector('.chat-panel > .chat')!;
    if (c.scrollHeight > c.clientHeight + 1) out.push(`the chat scrolls (${c.scrollHeight} in ${c.clientHeight})`);
    const doc = document.documentElement;
    if (doc.scrollWidth > innerWidth || doc.scrollHeight > innerHeight) out.push(`the page scrolls (${doc.scrollWidth}x${doc.scrollHeight})`);
    return out;
  });
  expect(problems, `${state}: every control is 44 px or more, on the screen, and none overlap`).toEqual([]);
}

let browser: Browser;
test.beforeAll(async () => { browser = await launch(LAPTOP.type, { headless: true, args: LAPTOP.args }); });
test.afterAll(async () => { await browser?.close(); });

/** A new Free account with its first track, on this screen size; the first session is over when this returns. */
async function account(baseURL: string | undefined, size: [number, number], tag: string, lang: Lang = 'en') {
  const email = `back-${tag}-${Date.now()}@example.com`;
  const { context, page } = await signedIn(browser, device(...size), baseURL, email);
  await firstSong(page);
  await page.locator('.app').waitFor();
  // a computer asks a new account once how it wants to work: the player
  if (size[0] > 700) await page.getByRole('dialog', { name: 'How do you want to work?' }).getByRole('button', { name: /Listen and chat/ }).click();
  // the last track worked on: one with a snare (the fake assistant's change is a clap after the snare)
  const made = await page.evaluate(async (code) => (await fetch('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Desert night drive', code }) })).ok, CODE);
  expect(made).toBe(true);
  await page.goto(home(lang));
  await page.locator('.app').waitFor();
  await expect(page.locator('.app')).toContainText('Desert night drive');
  // a brand-new account in its first session: the chat, never the block (also after a reload)
  await expect(page.locator('.composer textarea')).toBeVisible();
  await expect(block(page)).toHaveCount(0);
  await page.reload();
  await page.locator('.app').waitFor();
  await expect(page.locator('.composer textarea')).toBeVisible();
  await expect(block(page)).toHaveCount(0);
  return { context, page, email };
}

test('laptop, Free: the block with the free-changes line; Play plays the track; an idea uses a free change and lands', async ({ baseURL }) => {
  const { context, page, email } = await account(baseURL, [1440, 900], 'laptop');
  try {
    await aDayLater(page, 'en');
    await expect(block(page)).toBeVisible();
    await expect(block(page).getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    await expect(card(page)).toContainText('Desert night drive');
    await expect(card(page)).toContainText(/changed today/);
    await expect(block(page).locator('.idea-chip:not(.week)')).toHaveCount(3);
    await expect(page.locator('.quick-chips')).toHaveCount(0);
    // the one line, from the same numbers the chat's counter reads; the counter itself is not shown twice
    await expect(note(page)).toHaveText('You have 5 free changes this week.');
    await expect(counter(page)).toHaveCount(0);
    await expect(upgrade(page)).toHaveCount(0);
    await shot(page, 'hosted-laptop-1440-welcome-free');

    await card(page).getByRole('button', { name: 'Play', exact: true }).click();
    await expect(card(page).getByRole('button', { name: 'Stop', exact: true })).toBeVisible({ timeout: 30_000 });
    await card(page).getByRole('button', { name: 'Stop', exact: true }).click();

    const idea = (await block(page).locator('.idea-chip:not(.week)').first().textContent())!;
    await block(page).locator('.idea-chip:not(.week)').first().click();
    await expect(block(page)).toHaveCount(0);
    await expect(page.locator('.chat .msg.user').last()).toContainText(idea);
    await expect(page.getByRole('region', { name: 'New version' })).toBeVisible({ timeout: 30_000 });
    // it cost one free change, as any change does
    await expect.poll(async () => Number((await sql('select free_taste_replies as n from users where email = $1', [email]))[0].n)).toBe(1);
    await expect(counter(page)).toHaveText('4 of 5 free changes left this week.');
    await expect(note(page)).toHaveCount(0);
  } finally { await context.close(); }
});

for (const lang of LANGS) for (const height of [844, 664]) {
  test(`phone ${height}, ${lang}, no free changes left: no ideas to tap, the weekly limit card over the switched-off box, the day the new ones come, Play and Continue work`, async ({ baseURL }) => {
    const { context, page, email } = await account(baseURL, [390, height], `out-${lang}-${height}`, lang);
    try {
      await sql('update users set free_taste_replies = 5 where email = $1', [email]);
      await aDayLater(page, lang);
      await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
      await expect(block(page)).toBeVisible();
      await expect(block(page).getByRole('heading', { name: word(lang, 'chat.welcome.title') })).toBeVisible();
      await expect(page.getByRole('button', { name: word(lang, 'chat.welcome.earlier') })).toBeVisible();
      // nothing to tap that would send a change
      await expect(page.locator('.idea-chip:not(.week)')).toHaveCount(0);
      // (this week's idea is there too, switched off; on the short phone it gives way: weekTrack.spec.ts)
      await expect(block(page).locator('.block-label')).toHaveText([word(lang, 'chat.welcome.continue'), word(lang, 'chat.week.new')]);
      // the chat's own weekly limit card: the box stays in view under it, switched off; two ways on
      await expect(page.locator('.composer textarea')).toBeVisible();
      await expect(page.locator('.composer textarea')).toBeDisabled();
      await expect(upgrade(page)).toBeVisible();
      await expect(upgrade(page)).toContainText(word(lang, 'account.billing.freeSaved'));
      await expect(upgrade(page).getByRole('button')).toHaveCount(2);
      await expect(upgrade(page).getByRole('button', { name: word(lang, 'account.billing.shareTrack') })).toBeVisible();
      const trial = upgrade(page).locator('.btn-primary');
      expect((await trial.textContent())!.trim().length).toBeGreaterThan(3);
      // the day the new ones come, on this clock: the card says it; so does the line under the box, where there is
      // room for it (on a short phone the line gives way, so that nothing scrolls: phone.css)
      await expect(counter(page)).toHaveCount(0);
      const monday = await page.evaluate((l) => {
        const d = new Date(); const since = (d.getUTCDay() + 6) % 7;
        return new Intl.DateTimeFormat(l === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-US', { weekday: 'long' }).format(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - since + 7)));
      }, lang);
      await expect(upgrade(page).locator('strong')).toContainText(monday);
      if (height < 700) await expect(note(page)).toBeHidden();
      else {
        await expect(note(page)).toBeVisible();
        if (lang === 'en') await expect(note(page)).toHaveText(new RegExp(`^0 of 5 free changes left this week\\. 5 new ones come on ${monday}, [A-Z][a-z]+ \\d{1,2}\\.$`));
        const day = (await note(page).textContent())!;
        if (lang === 'en') expect(await upgrade(page).textContent()).toContain(day.slice(day.indexOf(monday)));
        else expect(day).toContain(monday);
      }
      await expect(block(page).getByRole('button', { name: word(lang, 'chat.welcome.newTrack') })).toBeVisible();
      await expectPhoneGeometry(page, 'no changes left');
      await shot(page, `hosted-phone-${lang}-${height}-no-changes`);

      // Play still plays the track; one Play only
      await expect(page.locator('.play-bar')).toHaveCount(0);
      await card(page).getByRole('button', { name: word(lang, 'studio.player.play'), exact: true }).click();
      await expect(card(page).getByRole('button', { name: word(lang, 'studio.phone.pause'), exact: true })).toBeVisible({ timeout: 30_000 });
      await card(page).getByRole('button', { name: word(lang, 'studio.phone.pause'), exact: true }).click();
      // the upgrade button opens the same sheet as in the chat
      await trial.click();
      await expect(page.getByRole('dialog').first()).toBeVisible();
      await page.keyboard.press('Escape');
      // Continue: the track's chat, with its play bar; the card stays over the switched-off box, and the chat's own
      // counter is back under it
      await card(page).locator('.continue-open').click();
      await expect(block(page)).toHaveCount(0);
      await expect(page.locator('.composer > .play-bar')).toBeVisible();
      await expect(upgrade(page)).toBeVisible();
      await expect(upgrade(page).locator('.topup-pack')).toHaveCount(2);   // the top-ups come with the open track (no room over the block)
      await expect(page.locator('.composer textarea')).toBeDisabled();
      await expect(note(page)).toHaveCount(0);
      await expect(counter(page)).toHaveText(lang === 'ar' ? 'باقي لك 0 من 5 تعديلات مجانية هالأسبوع.' : '0 of 5 free changes left this week.');
    } finally { await context.close(); }
  });
}

test('phone, a fixed week: 5 this week; with none left the card and the line both say Monday, November 16', async ({ baseURL }) => {
  const { context, page, email } = await account(baseURL, [390, 844], 'weekly');
  try {
    // the server's own answer, with the week's end pinned to Monday, November 16, 2026 (00:00 UTC)
    const pinned = (left?: number) => withBilling(page, (b) => { b.freeReplies = { ...(b.freeReplies as object), ...(left === undefined ? {} : { left }), renewsAt: '2026-11-16T00:00:00.000Z' }; });
    await pinned();
    await aDayLater(page, 'en');
    await expect(block(page)).toBeVisible();
    await expect(block(page).locator('.idea-chip:not(.week)')).toHaveCount(3);
    await expect(note(page)).toHaveText('You have 5 free changes this week.');
    await expectPhoneGeometry(page, 'five this week');
    await shot(page, 'hosted-phone-en-844-welcome-weekly');

    await page.unroute('**/api/me');
    await page.unroute('**/api/billing/status');
    await sql('update users set free_taste_replies = 5 where email = $1', [email]);
    await pinned();
    await aDayLater(page, 'en');
    await expect(block(page)).toBeVisible();
    await expect(page.locator('.idea-chip:not(.week)')).toHaveCount(0);
    const zone = await page.evaluate(() => new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date('2026-11-16T00:00:00.000Z')));
    await expect(upgrade(page)).toContainText(`You've used your 5 free changes for this week. Your track is saved. 5 new free changes come on ${zone}.`);
    await expect(note(page)).toHaveText(`0 of 5 free changes left this week. 5 new ones come on ${zone}.`);
    await expect(page.locator('.composer textarea')).toBeDisabled();
    await expectPhoneGeometry(page, 'none left, weekly');
    await shot(page, 'hosted-phone-en-844-no-changes-weekly');
  } finally { await context.close(); }
});

test('a paid account sees the block without the free line', async ({ baseURL }) => {
  const { context, page } = await account(baseURL, [1440, 900], 'paid');
  try {
    await withBilling(page, (b, me) => {
      Object.assign(b, { plan: 'pro', ok: true, status: 'active', canUpgrade: false });
      delete b.freeReplies; delete b.code; delete b.message; delete b.paused;
      if (me) me.plan = 'pro';
    });
    await aDayLater(page, 'en');
    await expect(block(page)).toBeVisible();
    await expect(block(page).locator('.idea-chip:not(.week)')).toHaveCount(3);
    await expect(note(page)).toHaveCount(0);
    await expect(upgrade(page)).toHaveCount(0);
    await shot(page, 'hosted-laptop-1440-welcome-paid');
  } finally { await context.close(); }
});
