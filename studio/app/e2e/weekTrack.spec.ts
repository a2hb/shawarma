// "This week's track". One idea a week, the same for everyone: "This week: a beat for rain". It is one chip on the
// welcome-back block (between Continue and Try a change) and one more chip on the question screen, marked "This
// week". A tap makes a NEW track from those words, through the path of an idea on the question screen; the chat of
// that track then says when the next idea comes. A person who made this week's track sees it, "Your track for this
// week", in the chip's place. Each test here fails on the code before (no such chip). What needs a plan (it costs
// one free change; none left) is in e2e-hosted/weekTrack.spec.ts.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const SONG = 'setcpm(30)\nconst drums = s("bd sd")\narrange([4, drums])\n';
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
};
type Week = { week: string; idea: { en: string; ar: string }; nextAt: string; made: { id: string; name: string } | null };
const week = async (request: APIRequestContext) => (await (await request.get('/api/week')).json()) as Week;
type Listed = { id: string; name: string };
const tracks = async (request: APIRequestContext) => (await (await request.get('/api/projects')).json()) as Listed[];
/** Other tests' tracks go to the trash: this week's track is then not made yet. */
const noTracks = async (request: APIRequestContext) => { for (const p of await tracks(request)) await request.delete(`/api/projects/${p.id}`); };
const stored = async (request: APIRequestContext, id: string) => (await (await request.get(`/api/projects/${id}`)).json()) as { code: string; chat: { role: string; text?: string }[] };
const block = (page: Page) => page.locator('.chat .welcome-back');
const chip = (page: Page) => page.locator('.idea-chip.week');
const question = (page: Page, name = 'What do you want to hear?') => page.getByRole('heading', { level: 1, name });
const title = (idea: string) => idea.charAt(0).toUpperCase() + idea.slice(1);
const day = (iso: string, locale: string) => new Intl.DateTimeFormat(locale, { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(iso));

/** This device last saw the account on an earlier day: the next open is a return. */
async function aDayLater(page: Page, to: string) {
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('shawarma-seen-day:')) localStorage.setItem(k, '2026-01-01|1767225600000'); });
  await page.goto(to);
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  await page.evaluate(() => document.fonts.ready);
}
/** An account with one track, back on a later day: the welcome-back block shows. */
async function comeBack(page: Page, request: APIRequestContext, to: string, size: { width: number; height: number }, tag: string) {
  await page.setViewportSize(size);
  await request.put('/api/view', { data: { showCode: false } });
  await noTracks(request);
  const name = `week-${tag}-${Date.now()}`;
  await request.post('/api/projects', { data: { name, code: SONG } });
  await page.goto(to);
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  await aDayLater(page, to);
  await expect(block(page)).toBeVisible({ timeout: 30_000 });
  return name;
}

test.afterEach(async ({ request }) => { await request.put('/api/view', { data: { showCode: true } }); });
test.afterAll(async ({ request }) => { await noTracks(request); });

test('the idea is the same for everyone, in both languages, and comes with the day the next one does', async ({ request }) => {
  const w = await week(request);
  expect(w.week).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(new Date(`${w.week}T00:00:00Z`).getUTCDay()).toBe(1);
  expect(new Date(w.nextAt).getTime() - new Date(`${w.week}T00:00:00Z`).getTime()).toBe(7 * 24 * 3600e3);
  expect(w.idea.en).toMatch(/^[a-z0-9 ,'-]{6,60}$/);
  expect(w.idea.ar).toMatch(/[؀-ۿ]/);
});

test('laptop: the chip on the welcome-back block; a tap makes a new track from the idea and it plays; then "Your track for this week" is in its place', async ({ page, request }) => {
  const first = await comeBack(page, request, '/', { width: 1440, height: 900 }, 'laptop');
  const w = await week(request);
  expect(w.made).toBeNull();
  await expect(block(page).locator('.block-label')).toHaveText(['Continue', 'New this week', 'Try a change']);
  await expect(chip(page)).toHaveCount(1);
  await expect(chip(page)).toHaveText(`This week: ${w.idea.en}`);
  await expect(chip(page).locator('b')).toHaveText('This week:');
  await expect(block(page).getByRole('group', { name: 'New this week' }).getByRole('button')).toHaveCount(1);
  await expect(block(page).locator('.idea-chip:not(.week)')).toHaveCount(3);
  await shot(page, 'laptop-1-welcome-chip');

  const before = (await tracks(request)).length;
  await chip(page).click();
  // a NEW track, named after the idea, with the chip's words as its first request; the first track is untouched
  await expect(block(page)).toHaveCount(0);
  const name = title(w.idea.en);
  await expect(page.locator('.chat-title')).toContainText(name);
  await expect(page.locator('.msg.user')).toHaveText([new RegExp(`This week: ${w.idea.en}$`)]);
  await expect.poll(async () => (await tracks(request)).length).toBe(before + 1);
  const made = (await tracks(request)).find((p) => p.name === name)!;
  expect(made).toBeTruthy();
  // the first reply makes the track: kept by itself, and it plays
  await expect.poll(async () => (await stored(request, made.id)).code, { timeout: 30_000 }).toContain('[~ hh]*8');
  await expect(page.getByRole('region', { name: 'New version' })).toBeVisible({ timeout: 30_000 });
  expect((await stored(request, (await tracks(request)).find((p) => p.name === first)!.id)).code).toBe(SONG);
  // the chat's quiet line: when the next idea comes (the person's own clock)
  await expect(page.locator('.chat .week-note')).toHaveText(`Next idea on ${day(w.nextAt, 'en-US')}.`);
  await expect(page.locator('.msg.user')).toHaveCount(1);
  expect((await week(request)).made).toEqual({ id: made.id, name });
  await shot(page, 'laptop-2-track-made');

  // a later day: the block is for the week's track (the last one worked on); the chip's place shows that track
  await aDayLater(page, '/');
  await expect(block(page)).toBeVisible({ timeout: 30_000 });
  await expect(chip(page)).toHaveCount(0);
  // the block is for that very track: its card, and one line under it says what it is (no second card)
  await expect(block(page).locator('.continue-card')).toContainText(name);
  await expect(block(page).locator('.block-label')).toHaveText(['Continue', 'Your track for this week', 'Try a change']);
  await expect(block(page).locator('.week-card')).toHaveCount(0);
  await shot(page, 'laptop-3-your-track-open');
  // another track is worked on last: the block is for it, and the week's track is a card in the chip's place
  const other = `week-other-${Date.now()}`;
  await request.post('/api/projects', { data: { name: other, code: SONG } });
  await aDayLater(page, '/');
  await expect(block(page)).toBeVisible({ timeout: 30_000 });
  await expect(block(page).locator('.continue-card')).toContainText(other);
  await expect(chip(page)).toHaveCount(0);
  await expect(block(page).locator('.block-label')).toHaveText(['Continue', 'Try a change']);
  const mine = block(page).locator('.week-card');
  await expect(mine).toContainText(name);
  await expect(mine).toContainText('Your track for this week');
  await shot(page, 'laptop-3-your-track');
  // a tap on it opens that track's chat
  await mine.click();
  await expect(block(page)).toHaveCount(0);
  await expect(page.locator('.chat-title')).toContainText(name);
  await expect(page.locator('.chat .week-note')).toBeVisible();

  // another track's chat has no such line; the question screen shows the track too, not the chip
  await page.getByRole('button', { name: 'New track', exact: true }).click();
  await expect(question(page)).toBeVisible();
  await expect(chip(page)).toHaveCount(0);
  await expect(page.locator('.week-yours')).toContainText('Your track for this week');
  await expect(page.locator('.week-yours').getByRole('button')).toHaveText(name);
  await shot(page, 'laptop-4-question-your-track');
  await page.locator('.week-yours').getByRole('button').click();
  await expect(question(page)).toHaveCount(0);
  await expect(page.locator('.chat-title')).toContainText(name);
});

test('laptop: on the question screen it is one more chip, marked "This week"; a tap makes the track', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await request.put('/api/view', { data: { showCode: false } });
  await noTracks(request);
  await page.goto('/');
  await expect(question(page)).toBeVisible();
  const w = await week(request);
  expect(w.made).toBeNull();
  // the six ideas, then this week's: the last chip of the same group
  const group = page.getByRole('group', { name: 'Ideas' }).getByRole('button');
  await expect(group).toHaveCount(7);
  await expect(group.last()).toHaveText(`This week: ${w.idea.en}`);
  await expect(group.last()).toHaveClass(/\bweek\b/);
  await expect(group.last().locator('b')).toHaveText('This week:');
  await expect(page.locator('.week-yours, .week-out')).toHaveCount(0);
  await shot(page, 'laptop-5-question-chip');
  await chip(page).click();
  await expect(question(page)).toBeHidden();
  const name = title(w.idea.en);
  await expect(page.locator('.chat-title')).toContainText(name);
  await expect(page.locator('.msg.user')).toContainText(`This week: ${w.idea.en}`);
  const made = (await tracks(request)).find((p) => p.name === name)!;
  await expect.poll(async () => (await stored(request, made.id)).code, { timeout: 30_000 }).toContain('[~ hh]*8');
  await expect(page.locator('.chat .week-note')).toHaveText(`Next idea on ${day(w.nextAt, 'en-US')}.`);
  expect((await week(request)).made).toEqual({ id: made.id, name });
  // in the trash: the chip is back
  await request.delete(`/api/projects/${made.id}`);
  expect((await week(request)).made).toBeNull();
});

for (const lang of ['en', 'ar'] as const) {
  test(`phone 390x844, ${lang}: the chip on the block, 44 px high, nothing over anything; a tap makes the track`, async ({ page, request }) => {
    const to = lang === 'ar' ? '/ar' : '/';
    await comeBack(page, request, to, { width: 390, height: 844 }, `phone-${lang}`);
    const w = await week(request);
    const idea = lang === 'ar' ? w.idea.ar : w.idea.en;
    const mark = lang === 'ar' ? 'هالأسبوع:' : 'This week:';
    await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
    await expect(block(page).locator('.block-label')).toHaveText(lang === 'ar' ? ['كمّل', 'جديد هالأسبوع', 'جرّب تعديل'] : ['Continue', 'New this week', 'Try a change']);
    await expect(chip(page)).toHaveText(`${mark} ${idea}`);
    const b = (await chip(page).boundingBox())!;
    expect(b.height).toBeGreaterThanOrEqual(43.5);
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(390);
    // the whole block is in sight: the chat does not scroll and the page does not either; no control over another
    const problems = await page.evaluate(() => {
      const out: string[] = [];
      const c = document.querySelector('.chat-panel > .chat')!;
      if (c.scrollHeight > c.clientHeight + 1) out.push(`the chat scrolls (${c.scrollHeight} in ${c.clientHeight})`);
      const doc = document.documentElement;
      if (doc.scrollWidth > innerWidth || doc.scrollHeight > innerHeight) out.push(`the page scrolls (${doc.scrollWidth}x${doc.scrollHeight})`);
      const boxes = Array.from(document.querySelectorAll<HTMLElement>('.app.phone button, .app.phone textarea')).filter((el) => el.offsetParent !== null && !el.closest('.toast-area')).map((el) => ({ el, r: el.getBoundingClientRect() }));
      for (const x of boxes) if (x.r.height < 43.5 || x.r.width < 43.5) out.push(`small: ${x.el.className} ${Math.round(x.r.width)}x${Math.round(x.r.height)}`);
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
        const p = boxes[i], q = boxes[j];
        if (p.el.contains(q.el) || q.el.contains(p.el)) continue;
        const ww = Math.min(p.r.right, q.r.right) - Math.max(p.r.left, q.r.left), hh = Math.min(p.r.bottom, q.r.bottom) - Math.max(p.r.top, q.r.top);
        if (ww > 1 && hh > 1) out.push(`overlap: ${p.el.className} and ${q.el.className}`);
      }
      return out;
    });
    expect(problems).toEqual([]);
    await shot(page, `phone-${lang}-1-welcome-chip`);

    await chip(page).click();
    await expect(block(page)).toHaveCount(0);
    const name = lang === 'ar' ? idea : title(idea);
    await expect(page.locator('.chat .msg.user')).toHaveText([new RegExp(`${mark} ${idea}$`)]);
    await expect.poll(async () => (await tracks(request)).some((p) => p.name === name)).toBe(true);
    const made = (await tracks(request)).find((p) => p.name === name)!;
    await expect.poll(async () => (await stored(request, made.id)).code, { timeout: 30_000 }).toContain('[~ hh]*8');
    await expect(page.locator('.composer > .player-change-phone.review-bar')).toBeVisible({ timeout: 30_000 });
    if (lang === 'en') await expect(page.locator('.chat .week-note')).toHaveText(`Next idea on ${day(w.nextAt, 'en-US')}.`);
    else await expect(page.locator('.chat .week-note')).toHaveText(/^الفكرة الجاية يوم \S+، \d{1,2} \S+\.$/);
    await shot(page, `phone-${lang}-2-track-made`);

    // a later day: "Your track for this week" in the chip's place
    await aDayLater(page, to);
    await expect(block(page)).toBeVisible({ timeout: 30_000 });
    await expect(chip(page)).toHaveCount(0);
    await expect(block(page).locator('.continue-card')).toContainText(name);
    await expect(block(page).locator('.week-same')).toHaveText(lang === 'ar' ? 'لحنك لهالأسبوع' : 'Your track for this week');
    await expect(block(page).locator('.week-card')).toHaveCount(0);
    await shot(page, `phone-${lang}-3-your-track`);

    if (lang === 'ar') await page.goto('/');   // the next spec starts in English
  });
}

test('phone: on the question screen the chip is the last idea, marked; with the week\'s track made, the track shows in its place', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await noTracks(request);
  await page.goto('/');
  await expect(question(page)).toBeVisible();
  const w = await week(request);
  const group = page.getByRole('group', { name: 'Ideas' }).getByRole('button');
  await expect(group).toHaveCount(7);
  await expect(group.last()).toHaveText(`This week: ${w.idea.en}`);
  const b = (await group.last().boundingBox())!;
  expect(b.height).toBeGreaterThanOrEqual(43.5);
  expect(b.x + b.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await shot(page, 'phone-en-4-question-chip');
  await group.last().click();
  await expect(question(page)).toBeHidden();
  await expect(page.locator('.chat .msg.user')).toHaveText([new RegExp(`This week: ${w.idea.en}$`)]);
  const name = title(w.idea.en);
  await expect.poll(async () => (await tracks(request)).some((p) => p.name === name)).toBe(true);
  const made = (await tracks(request)).find((p) => p.name === name)!;
  await expect.poll(async () => (await stored(request, made.id)).code, { timeout: 30_000 }).toContain('[~ hh]*8');
});

// Now it stays, on its own line above the pickers (the mark above the question steps aside for it), and the box
// still ends on the first screen.
for (const size of [{ width: 390, height: 664 }, { width: 390, height: 844 }]) {
  test(`phone ${size.width}x${size.height}, Arabic mode on: this week's chip is on the question screen, above the pickers; the box stays on the first screen`, async ({ page, request }) => {
    await page.setViewportSize(size);
    await noTracks(request);
    await page.goto('/ar');
    await page.evaluate(() => localStorage.removeItem('shawarma.arabicMode'));
    await page.reload();
    await expect(question(page, 'وش تبغى تسمع؟')).toBeVisible();
    await expect(page.getByRole('switch', { name: 'الوضع العربي' })).toBeChecked();
    await page.evaluate(() => document.fonts.ready);
    const w = await week(request);
    await expect(chip(page)).toHaveCount(1);
    await expect(chip(page)).toHaveText(`هالأسبوع: ${w.idea.ar}`);
    await expect(page.locator('.idea-chip:not(.week)')).toHaveCount(0);   // the six ideas still wait while the pickers show
    await shot(page, `phone-ar-${size.height}-arabic-mode-week-chip`);
    const [c, card, field] = [(await chip(page).boundingBox())!, (await page.locator('.arabic-mode').boundingBox())!, (await page.getByRole('textbox', { name: 'وش تبغى تسمع؟' }).boundingBox())!];
    expect(c.height).toBeGreaterThanOrEqual(43.5);
    expect(c.x).toBeGreaterThanOrEqual(0);
    expect(c.x + c.width).toBeLessThanOrEqual(size.width);
    expect(c.y + c.height).toBeLessThanOrEqual(card.y);
    expect(field.y + field.height).toBeLessThanOrEqual(size.height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
    await chip(page).click();
    await expect(question(page, 'وش تبغى تسمع؟')).toBeHidden();
    await expect.poll(async () => (await tracks(request)).some((p) => p.name === w.idea.ar)).toBe(true);
  });
}
