// "This week's track" with an account. The local spec (e2e/weekTrack.spec.ts) covers the chip itself; here, what
// needs a plan and the admin: the tap costs one of the week's free changes, like any first request; with none left
// the chip cannot be tapped and a line says the day the new ones come; "Your track for this week"; the owner's field
// in the admin area sets the idea everyone sees; the admin's Mail block shows the weekly mail as one more kind and
// how many made this week's track; and the weekly mail's button (a sign-in link with the week) makes the track once
// the person is in, while a made-up address cannot. A phone (390x844) and a laptop (1440x900), English and Arabic.
import fs from 'node:fs';
import path from 'node:path';
import type { Browser, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { firstSong, oidcPort, publicUrl } from './env';
import { newestMail } from './mail';
import { home, LAPTOP, seededBudgets, signedIn, sql, word, type Lang, type Phone } from './phoneKit';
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
const chip = (page: Page) => page.locator('.idea-chip.week');
const note = (page: Page) => page.getByTestId('welcome-free');
const counter = (page: Page) => page.getByTestId('free-counter');
const upgrade = (page: Page) => page.locator('.composer .chat-limit.free-limit');
type Week = { week: string; idea: { en: string; ar: string }; nextAt: string; made: { id: string; name: string } | null };
const week = (page: Page) => page.evaluate(async () => (await (await fetch('/api/week')).json())) as Promise<Week>;
const title = (idea: string) => idea.charAt(0).toUpperCase() + idea.slice(1);
const mark = (lang: Lang) => word(lang, 'chat.week.label');
const day = (page: Page, iso: string, lang: Lang) => page.evaluate(([i, l]) => new Intl.DateTimeFormat(l === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-US', { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(i)), [iso, lang]);
const used = async (email: string) => Number((await sql('select free_taste_replies as n from users where email = $1', [email]))[0].n);
const weekTracks = async (email: string) => (await sql(`select p.name from week_tracks w join users u on u.id = w.user_id join projects p on p.id = w.project_id where u.email = $1`, [email])).map((r) => r.name as string);

async function aDayLater(page: Page, lang: Lang) {
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('shawarma-seen-day:')) localStorage.setItem(k, '2026-01-01|1767225600000'); });
  await page.goto(home(lang));
  await page.locator('.app').waitFor();
}
/** Every control on the phone screen: 44 px or more, on the screen, none over another; nothing scrolls. */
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
    const c = document.querySelector('.chat-panel > .chat');
    if (c && c.scrollHeight > c.clientHeight + 1) out.push(`the chat scrolls (${c.scrollHeight} in ${c.clientHeight})`);
    const doc = document.documentElement;
    if (doc.scrollWidth > innerWidth || doc.scrollHeight > innerHeight) out.push(`the page scrolls (${doc.scrollWidth}x${doc.scrollHeight})`);
    return out;
  });
  expect(problems, `${state}: every control is 44 px or more, on the screen, and none overlap`).toEqual([]);
}

let browser: Browser;
test.beforeAll(async () => { browser = await launch(LAPTOP.type, { headless: true, args: LAPTOP.args }); });
test.afterAll(async () => { await browser?.close(); });

/** A new Free account with a track ("Desert night drive"), on this screen size; its first session is over. */
async function account(baseURL: string | undefined, size: [number, number], tag: string, lang: Lang = 'en') {
  const email = `week-${tag}-${Date.now()}@example.com`;
  const { context, page } = await signedIn(browser, device(...size), baseURL, email);
  await firstSong(page);
  await page.locator('.app').waitFor();
  if (size[0] > 700) await page.getByRole('dialog', { name: 'How do you want to work?' }).getByRole('button', { name: /Listen and chat/ }).click();
  const made = await page.evaluate(async (code) => (await fetch('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Desert night drive', code }) })).ok, CODE);
  expect(made).toBe(true);
  await page.goto(home(lang));
  await page.locator('.app').waitFor();
  await expect(page.locator('.app')).toContainText('Desert night drive');
  return { context, page, email };
}

test('laptop, Free: the chip on the welcome-back block; a tap makes this week\'s track for one free change; then "Your track for this week"', async ({ baseURL }) => {
  const { context, page, email } = await account(baseURL, [1440, 900], 'laptop');
  try {
    await aDayLater(page, 'en');
    await expect(block(page)).toBeVisible();
    const w = await week(page);
    expect(w.made).toBeNull();
    await expect(block(page).locator('.block-label')).toHaveText(['Continue', 'New this week', 'Try a change']);
    await expect(chip(page)).toHaveText(`This week: ${w.idea.en}`);
    await expect(chip(page)).toBeEnabled();
    await expect(note(page)).toHaveText('You have 5 free changes this week.');
    await shot(page, 'hosted-laptop-1-welcome-chip');
    expect(await used(email)).toBe(0);

    await chip(page).click();
    await expect(block(page)).toHaveCount(0);
    const name = title(w.idea.en);
    await expect(page.locator('.chat-title')).toContainText(name);
    await expect(page.locator('.chat .msg.user')).toHaveText([new RegExp(`This week: ${w.idea.en}$`)]);
    await expect(page.getByRole('region', { name: 'New version' })).toBeVisible({ timeout: 30_000 });
    // it cost one free change, as any first request does; and it is marked as this person's track for the week
    await expect.poll(() => used(email)).toBe(1);
    await expect(counter(page)).toHaveText('4 of 5 free changes left this week.');
    await expect.poll(() => weekTracks(email)).toEqual([name]);
    await expect(page.locator('.chat .week-note')).toHaveText(`Next idea on ${await day(page, w.nextAt, 'en')}.`);
    await expect(page.locator('.chat .msg.ai').last()).toContainText('Here is your track for this week’s idea');
    await shot(page, 'hosted-laptop-2-track-made');
    // a reload does not make a second one, and uses no change
    await page.reload();
    await page.locator('.app').waitFor();
    await expect(page.locator('.chat .msg.user')).toHaveCount(1);
    expect(await used(email)).toBe(1);
    expect((await week(page)).made?.name).toBe(name);

    // a later day: the track in the chip's place; the question screen shows it too
    await aDayLater(page, 'en');
    await expect(block(page)).toBeVisible();
    await expect(chip(page)).toHaveCount(0);
    await expect(block(page).locator('.continue-card')).toContainText(name);
    await expect(block(page).locator('.week-same')).toHaveText('Your track for this week');
    await expect(block(page).locator('.week-card')).toHaveCount(0);
    await shot(page, 'hosted-laptop-3-your-track');
    await block(page).getByRole('button', { name: 'Make a new track' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'What do you want to hear?' })).toBeVisible();
    await expect(chip(page)).toHaveCount(0);
    await expect(page.getByRole('group', { name: 'Ideas' }).getByRole('button')).toHaveCount(6);
    await expect(page.locator('.week-yours').getByRole('button')).toHaveText(name);
    await page.locator('.week-yours').getByRole('button').click();
    await expect(page.locator('.chat-title')).toContainText(name);
    expect(await used(email)).toBe(1);
  } finally { await context.close(); }
});

for (const lang of ['en', 'ar'] as Lang[]) {
  test(`phone 390x844, ${lang}, Free: the chip on the block; with no free changes left it cannot be tapped and says when the new ones come`, async ({ baseURL }) => {
    const { context, page, email } = await account(baseURL, [390, 844], `phone-${lang}`, lang);
    try {
      await aDayLater(page, lang);
      await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
      await expect(block(page)).toBeVisible();
      const w = await week(page);
      const idea = lang === 'ar' ? w.idea.ar : w.idea.en;
      await expect(block(page).locator('.block-label')).toHaveText([word(lang, 'chat.welcome.continue'), word(lang, 'chat.week.new'), word(lang, 'chat.welcome.try')]);
      await expect(chip(page)).toHaveText(`${mark(lang)} ${idea}`);
      await expect(chip(page)).toBeEnabled();
      await expectPhoneGeometry(page, 'the chip');
      await shot(page, `hosted-phone-${lang}-1-welcome-chip`);

      // none of the week's free changes left: the chip stays, switched off, with the day the new ones come
      await sql('update users set free_taste_replies = 5 where email = $1', [email]);
      await aDayLater(page, lang);
      await expect(block(page)).toBeVisible();
      await expect(chip(page)).toBeVisible();
      await expect(chip(page)).toBeDisabled();
      await expect(upgrade(page)).toBeVisible();
      const out = block(page).locator('.week-out');
      const monday = await day(page, w.nextAt, lang);
      if (lang === 'en') await expect(out).toHaveText(`No free changes left this week. 5 new ones come on ${monday}, with a new idea.`);
      else await expect(out).toContainText(monday.split('،')[0]);
      await expectPhoneGeometry(page, 'no changes left');
      await shot(page, `hosted-phone-${lang}-2-no-changes`);
      // a tap makes nothing and costs nothing
      const before = Number((await sql('select count(*)::int as n from projects p join users u on u.id = p.owner_id where u.email = $1', [email]))[0].n);
      await chip(page).click({ force: true });
      await page.waitForTimeout(800);
      await expect(block(page)).toBeVisible();
      expect(Number((await sql('select count(*)::int as n from projects p join users u on u.id = p.owner_id where u.email = $1', [email]))[0].n)).toBe(before);
      expect(await weekTracks(email)).toEqual([]);

      // the changes are back (a new week for this account): the chip can be tapped; the track is made for one of them
      await sql('update users set free_taste_replies = 0 where email = $1', [email]);
      await aDayLater(page, lang);
      await expect(chip(page)).toBeEnabled();
      await chip(page).click();
      await expect(block(page)).toHaveCount(0);
      const name = lang === 'ar' ? idea : title(idea);
      await expect(page.locator('.chat .msg.user')).toHaveText([new RegExp(`${mark(lang)} ${idea}$`)]);
      await expect(page.locator('.composer > .player-change-phone.review-bar')).toBeVisible({ timeout: 30_000 });
      await expect.poll(() => used(email)).toBe(1);
      await expect.poll(() => weekTracks(email)).toEqual([name]);
      await expect(page.locator('.chat .week-note')).toBeVisible();
      await shot(page, `hosted-phone-${lang}-3-track-made`);
      await aDayLater(page, lang);
      await expect(block(page).locator('.continue-card')).toContainText(name);
      await expect(block(page).locator('.week-same')).toHaveText(word(lang, 'chat.week.yours'));
      await expect(block(page).locator('.week-card')).toHaveCount(0);
      await expectPhoneGeometry(page, 'your track for this week');
      await shot(page, `hosted-phone-${lang}-4-your-track`);
    } finally { await context.close(); }
  });
}

test('Free with its 3 tracks: the chip still makes this week\'s track, not the upgrade box; a fourth track of the person\'s own is still refused', async ({ baseURL }) => {
  const { context, page, email } = await account(baseURL, [1440, 900], 'three');
  try {
    const post = (name: string) => page.evaluate(async ([n, code]) => (await fetch('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: n, code }) })).status, [name, CODE]);
    // the account has two tracks (its first, and Desert night drive): a third fills Free's number
    expect(await post('Third track')).toBe(200);
    expect(await post('Fourth track')).toBe(402);
    await aDayLater(page, 'en');
    await expect(block(page)).toBeVisible();
    const w = await week(page);
    await expect(chip(page)).toBeEnabled();
    await chip(page).click();
    // the track, not the upgrade box
    const name = title(w.idea.en);
    await expect(page.locator('.chat-title')).toContainText(name);
    await expect(page.locator('.modal-backdrop [role=dialog]')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'New version' })).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => weekTracks(email)).toEqual([name]);
    expect(Number((await sql('select count(*)::int as n from projects p join users u on u.id = p.owner_id where u.email = $1 and p.trashed_at is null', [email]))[0].n)).toBe(4);
    // the week's track opened no room: a track of the person's own is refused as before, and so is a second week's track
    expect(await post('Fourth track')).toBe(402);
    expect(await page.evaluate(async ([wk, code]) => (await fetch('/api/week/track', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ week: wk, name: 'Another week track', code }) })).status, [w.week, CODE])).toBe(409);
    await shot(page, 'hosted-laptop-7-three-tracks-week-track');
  } finally { await context.close(); }
});

test('the question screen, Free: one more chip, marked "This week"; with no free changes left it cannot be tapped and says when the new ones come', async ({ baseURL }) => {
  const { context, page, email } = await account(baseURL, [1440, 900], 'ask');
  try {
    const w = await week(page);
    await page.getByRole('button', { name: 'New track', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'What do you want to hear?' })).toBeVisible();
    const group = page.getByRole('group', { name: 'Ideas' }).getByRole('button');
    await expect(group).toHaveCount(7);
    await expect(group.last()).toHaveText(`This week: ${w.idea.en}`);
    await expect(group.last()).toBeEnabled();
    await shot(page, 'hosted-laptop-5-question-chip');
    // none left
    await sql('update users set free_taste_replies = 5 where email = $1', [email]);
    await page.reload();
    await page.locator('.app').waitFor();
    await page.getByRole('button', { name: 'New track', exact: true }).click();
    await expect(chip(page)).toBeDisabled();
    await expect(page.locator('.start-page .week-out')).toHaveText(`No free changes left this week. 5 new ones come on ${await day(page, w.nextAt, 'en')}, with a new idea.`);
    await shot(page, 'hosted-laptop-6-question-no-changes');
    expect(await weekTracks(email)).toEqual([]);
  } finally { await context.close(); }
});

test('the owner sets this week\'s idea in the admin area and everyone sees it, in both languages; the Mail block counts who made the week\'s track', async ({ baseURL }) => {
  const { context, page, email } = await account(baseURL, [1440, 900], 'owner');
  const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, baseURL });
  const admin = await adminCtx.newPage();
  const before = await week(page);
  try {
    // not for a member
    expect(await page.evaluate(async () => (await fetch('/api/admin/week-ideas')).status)).toBe(403);
    expect(await page.evaluate(async (wk) => (await fetch(`/api/admin/week-ideas/${wk}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ en: 'mine', ar: 'لي' }) })).status, before.week)).toBe(403);

    await admin.goto('/');
    await admin.getByRole('link', { name: /Continue with Google/ }).first().click();
    await expect(admin).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
    await admin.getByRole('textbox', { name: 'Email' }).fill('e2e-admin@example.com');
    await admin.getByRole('textbox', { name: 'Name' }).fill('Admin Person');
    await admin.getByRole('button', { name: 'Sign in as this person' }).click();
    await firstSong(admin);
    // Emails and push: the weekly mail as one more kind (its own switch is off here)
    await admin.goto('/admin/emails');
    const weekly = admin.locator('.adm-panel tbody tr').filter({ hasText: 'Weekly' });
    await expect(weekly).toContainText('off: it needs Weekly mail on in Settings too');
    await expect(admin.locator('.adm-panel tbody tr')).toHaveCount(4);
    await shot(admin, 'hosted-admin-1-week2-mail-and-idea');
    // the week's idea is a tab here (optional: a week left alone takes the list's idea)
    await admin.getByRole('tab', { name: 'This week’s idea' }).click();
    await expect(admin.getByRole('heading', { name: 'This week’s idea' })).toBeVisible();
    const forms = admin.locator('form.w2-idea');
    await expect(forms).toHaveCount(2);
    const thisWeek = forms.first();
    await expect(thisWeek).toContainText('This week, from');
    await expect(forms.nth(1)).toContainText('Next week, from');

    // the owner writes this week's idea; the preview shows the chip's words
    await thisWeek.getByLabel('English').fill('a beat for a sandstorm');
    await thisWeek.getByLabel('Arabic').fill('إيقاع لعاصفة رمل');
    await expect(thisWeek.locator('.w2-idea-chip')).toHaveText(['This week: a beat for a sandstorm', 'هالأسبوع: إيقاع لعاصفة رمل']);
    await thisWeek.getByRole('button', { name: 'Save' }).click();
    await expect(thisWeek).toContainText('Yours');
    await shot(admin, 'hosted-admin-2-idea-set');
    // everyone sees it: English and Arabic
    await aDayLater(page, 'en');
    await expect(chip(page)).toHaveText('This week: a beat for a sandstorm');
    await aDayLater(page, 'ar');
    await expect(chip(page)).toHaveText('هالأسبوع: إيقاع لعاصفة رمل');
    await shot(page, 'hosted-laptop-ar-owner-idea');
    await page.goto('/');
    await page.locator('.app').waitFor();
    await aDayLater(page, 'en');
    await chip(page).click();
    await expect(page.locator('.chat .msg.user')).toHaveText([/This week: a beat for a sandstorm$/]);
    await expect(page.getByRole('region', { name: 'New version' })).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => weekTracks(email)).toEqual(['A beat for a sandstorm']);
    // the admin's number: people who made this week's track (this account is one of them)
    await admin.goto('/admin/emails');
    await admin.getByText('How this works').click();
    const made = admin.locator('.adm-how-body p').filter({ hasText: 'This week’s track' });
    await expect(made).toContainText('“a beat for a sandstorm”');
    const n = Number(/: (\d+) (?:person|people) made it\./.exec((await made.textContent())!)?.[1]);
    expect(n).toBeGreaterThanOrEqual(1);
    expect((await sql(`select count(*)::int as n from admin_audit where action = 'week_idea_set' and admin_email = 'e2e-admin@example.com'`))[0].n).toBeGreaterThanOrEqual(1);
  } finally {
    // back to the list's idea, whatever happened
    await sql('delete from week_ideas');
    await adminCtx.close();
    await context.close();
  }
  // "Use the list's idea" is the same delete from the page (unit-tested); here the list's idea is back for everyone
  const again = await account(baseURL, [1440, 900], 'owner-after');
  try { expect((await week(again.page)).idea).toEqual(before.idea); } finally { await again.context.close(); }
});

test('the weekly mail\'s button: a sign-in link with the week makes the track once the person is in; a made-up address makes nothing', async ({ baseURL }) => {
  const { context, page, email } = await account(baseURL, [1440, 900], 'mail');
  try {
    const w = await week(page);
    const slug = await page.evaluate(async () => ((await (await fetch('/api/projects')).json()) as { id: string; name: string }[]).find((p) => p.name === 'Desert night drive')!.id);
    // a made-up address (no link was opened): the track opens, nothing is made, no change is used
    await page.goto(`/open?song=${slug}&week=${w.week}`);
    await page.locator('.app').waitFor();
    await expect(page.locator('.chat-title')).toContainText('Desert night drive');
    await page.waitForTimeout(1500);
    expect(await weekTracks(email)).toEqual([]);
    expect(await used(email)).toBe(0);

    // a real one-time sign-in link to this account's track, as the mail's button carries it, with the week
    const since = new Date();
    expect(await page.evaluate(async (id) => (await fetch('/api/laptop-link', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId: id }) })).status, slug)).toBeLessThan(300);
    const mail = await newestMail(email, since, 30_000);
    const link = new RegExp(`${publicUrl.replace(/[.:/]/g, '\\$&')}/open\\?link=[A-Za-z0-9_-]{43}`).exec(mail.text)?.[0];
    expect(link).toBeTruthy();
    // opened signed out, on another browser
    const other = await browser.newContext({ viewport: { width: 1440, height: 900 }, baseURL });
    const lap = await other.newPage();
    try {
      await lap.goto(`${link}&week=${w.week}`);
      // the link's page: nothing happens until its button is pressed (a mail scanner that opens the link makes nothing)
      await expect(lap.getByRole('heading', { name: 'Open your track on this computer?' })).toBeVisible();
      await lap.waitForTimeout(1000);
      expect(await weekTracks(email)).toEqual([]);
      await lap.getByRole('button', { name: 'Open my track' }).click();
      await lap.locator('.app').waitFor();
      const name = title(w.idea.en);
      await expect(lap.locator('.chat-title')).toContainText(name, { timeout: 30_000 });
      await expect(lap.locator('.chat .msg.user')).toHaveText([new RegExp(`This week: ${w.idea.en}$`)]);
      await expect.poll(() => weekTracks(email), { timeout: 30_000 }).toEqual([name]);
      await expect.poll(() => used(email), { timeout: 30_000 }).toBe(1);
      // once: a reload makes no second track
      await lap.reload();
      await lap.locator('.app').waitFor();
      await lap.waitForTimeout(1500);
      expect(await used(email)).toBe(1);
      expect(Number((await sql(`select count(*)::int as n from projects p join users u on u.id = p.owner_id where u.email = $1 and p.name = $2`, [email, name]))[0].n)).toBe(1);
    } finally { await other.close(); }
  } finally { await context.close(); }
});
