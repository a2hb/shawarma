// "Phone track screen: thumb first". On a phone Play sat in the top 3% of the screen and no control sat between
// about 15% and 92% of the height. Now: a play bar right above the text box (Play 48 px, the track's name, time, a
// seek line, More), "Ideas for this track" as one-tap chips above it, the picture of the track's parts above those,
// and only "My tracks" in the top bar. A change that landed puts the one review bar in the play bar's place, with
// Play at its left. Each test here fails on the code before (Play was in the top bar).
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const SONG = `setcpm(30)
const drums = s("bd sd")
const bass = note("c2 g2").s("sawtooth").gain(.2)
arrange(
  [2, drums],                 // intro
  [2, stack(drums, bass)],    // groove
)
`;
const KEPT = SONG.replace('bd sd', 'bd sd cp');
const editorCode = (page: Page) => page.evaluate(() => (window as any).__editor.current.getCode() as string);
/** Screenshots for the build report, only when asked for (E2E_SHOTS=<dir>). */
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
};

const WORDS = {
  en: { path: '/', tracks: 'My tracks', play: 'Play', pause: 'Pause', more: 'More', ideas: 'Ideas for this track', idea: 'Vary the drums', undo: 'Undo', hint: 'Tell me what to change' },
  ar: { path: '/ar', tracks: 'ألحاني', play: 'شغّل', pause: 'وقّف', more: 'المزيد', ideas: 'أفكار لهذا اللحن', idea: 'نوّع الطبول', undo: 'تراجع', hint: 'قل لي وش تبغى أغيّر' },
};
type Lang = keyof typeof WORDS;

async function open(page: Page, request: APIRequestContext, lang: Lang, height: number) {
  await page.setViewportSize({ width: 390, height });
  await request.put('/api/view', { data: { showCode: false } });
  const name = `thumb-${lang}-${height}-${Date.now()}`;
  const { id } = await (await request.post('/api/projects', { data: { name, code: SONG } })).json() as { id: string };
  await page.goto(WORDS[lang].path);
  await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
  await page.locator('.phone-bar .phone-round').click();
  await page.locator('.phone-tracks').getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect.poll(() => editorCode(page)).toBe(SONG);
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  await page.evaluate(() => document.fonts.ready);
  return { id, name };
}

/** Where Play (or Pause) is: the centre of the round button at the foot, as a share of the screen's height and width. */
async function playCentre(page: Page) {
  const b = (await page.locator('.composer .player-play').boundingBox())!;
  const v = page.viewportSize()!;
  return { y: (b.y + b.height / 2) / v.height, x: (b.x + b.width / 2) / v.width, size: Math.min(b.width, b.height) };
}

/**
 * Every control on the chat screen with the keyboard closed: at least 44 px (a part of the picture is as wide as its
 * share of the track, so only its height counts), wholly on the screen, and no two of them over each other. A control
 * in the chat is measured where the chat shows it (the chat scrolls; the rest never does).
 */
async function expectThumbGeometry(page: Page, state: string) {
  const problems = await page.evaluate(() => {
    const out: string[] = [];
    const app = document.querySelector('.app.phone')!;
    const chat = document.querySelector('.chat-panel > .chat')!.getBoundingClientRect();
    const name = (el: Element) => `${el.tagName.toLowerCase()}.${(el as HTMLElement).className || ''} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 24)}"`;
    const all = Array.from(app.querySelectorAll<HTMLElement>('button, input, textarea, a[href], select'))
      .filter((el) => !el.closest('.toast-area') && el.offsetParent !== null && el.getBoundingClientRect().width > 0);
    const boxes = all.map((el) => {
      const r = el.getBoundingClientRect();
      const inChat = Boolean(el.closest('.chat-panel > .chat'));
      const top = inChat ? Math.max(r.top, chat.top) : r.top;
      const bottom = inChat ? Math.min(r.bottom, chat.bottom) : r.bottom;
      return { el, r, left: r.left, right: r.right, top, bottom };
    }).filter((b) => b.bottom - b.top > 1);
    for (const b of boxes) {
      const part = b.el.classList.contains('player-section');
      if (b.r.height < 43.5 || (!part && b.r.width < 43.5)) out.push(`small (${Math.round(b.r.width)}x${Math.round(b.r.height)}): ${name(b.el)}`);
      if (b.left < -0.5 || b.right > window.innerWidth + 0.5 || b.top < -0.5 || b.bottom > window.innerHeight + 0.5)
        out.push(`off the screen (${Math.round(b.left)},${Math.round(b.top)} to ${Math.round(b.right)},${Math.round(b.bottom)}): ${name(b.el)}`);
    }
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (w > 1 && h > 1) out.push(`overlap ${Math.round(w)}x${Math.round(h)}: ${name(a.el)} and ${name(b.el)}`);
    }
    const doc = document.documentElement;
    if (doc.scrollWidth > window.innerWidth || doc.scrollHeight > window.innerHeight) out.push(`the page scrolls (${doc.scrollWidth}x${doc.scrollHeight})`);
    return out;
  });
  expect(problems, `${state}: every control is 44 px or more, on the screen, and none overlap`).toEqual([]);
}

async function expectPlayInReach(page: Page, state: string) {
  const c = await playCentre(page);
  expect(c.y, `${state}: Play's centre as a share of the height`).toBeGreaterThanOrEqual(0.70);
  expect(c.y, `${state}: Play's centre as a share of the height`).toBeLessThanOrEqual(0.90);
  expect(c.size, `${state}: Play's size`).toBeGreaterThanOrEqual(47.5);
}

for (const lang of ['en', 'ar'] as Lang[]) for (const height of [844, 664]) {
  test(`phone ${height}, ${lang}: Play by the thumb in each state; ideas send a change; the review bar takes the play bar's place`, async ({ page, request }) => {
    const w = WORDS[lang];
    const { id, name } = await open(page, request, lang, height);
    const playBar = page.locator('.composer > .play-bar');
    const review = page.locator('.composer > .player-change-phone.review-bar');
    const ideas = page.locator('.composer .idea-chip');
    const tag = `${lang}-${height}`;

    // ---- state 1: the track is open, nothing plays ----
    // the top bar: only the menu, with its name
    await expect(page.locator('.phone-bar').getByRole('button')).toHaveText([w.tracks]);
    await expect(page.locator('.phone-pill')).toHaveCount(0);
    // the play bar on the text box: Play, the name, the time, the seek line, More
    await expect(playBar).toBeVisible();
    await expect(playBar.getByRole('button', { name: w.play, exact: true })).toBeVisible();
    await expect(playBar.locator('.play-bar-text')).toContainText(name);
    await expect(playBar.locator('.play-bar-text')).toContainText(/0:00 \/ 0:08/, { timeout: 30_000 });
    await expect(playBar.locator('.player-seek-input')).toBeVisible();
    await expect(playBar.getByRole('button', { name: w.more, exact: true })).toBeVisible();
    // the ideas, from the product's own suggestions, and the picture of the parts
    await expect(page.locator('.composer .ideas-label')).toHaveText(w.ideas);
    expect(await ideas.count()).toBeGreaterThanOrEqual(3);
    if (w.idea) await expect(ideas.first()).toHaveText(w.idea);
    const strip = page.locator('.chat .phone-strip');
    await expect(strip.locator('.player-lane')).toHaveCount(2);
    await expect(strip.locator('.player-section')).toHaveText(['intro', 'groove']);
    // the line that only said what to do is gone
    await expect(page.locator('.chat')).not.toContainText(w.hint);
    await expectPlayInReach(page, 'track open');
    await expectThumbGeometry(page, 'track open');
    // mirrored in Arabic: Play on the reading side, More on the other
    const x = (await playCentre(page)).x;
    if (lang === 'ar') expect(x).toBeGreaterThan(0.5); else expect(x).toBeLessThan(0.5);
    const order = await playBar.locator('.play-bar-row > *').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().left)));
    expect(order).toEqual([...order].sort((a, b) => (lang === 'ar' ? b - a : a - b)));
    await shot(page, `${tag}-1-open`);

    // ---- state 2: playing ----
    await playBar.getByRole('button', { name: w.play, exact: true }).click();
    await expect(playBar.getByRole('button', { name: w.pause, exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(strip.locator('.player-playhead')).toBeVisible();
    await expectPlayInReach(page, 'playing');
    await expectThumbGeometry(page, 'playing');
    await shot(page, `${tag}-2-playing`);
    await playBar.getByRole('button', { name: w.pause, exact: true }).click();
    await expect(playBar.getByRole('button', { name: w.play, exact: true })).toBeVisible();

    // More is in the play bar: it opens the track's list
    await playBar.getByRole('button', { name: w.more, exact: true }).click();
    await expect(page.locator('.action-sheet')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.action-sheet')).toHaveCount(0);

    // ---- an idea is one tap: it sends that change ----
    const idea = (await ideas.first().textContent())!;
    await ideas.first().click();
    await expect(page.locator('.chat .msg.user').last()).toContainText(idea);
    // ---- state 3: the change landed; the one review bar is where the play bar was, Play at its left ----
    await expect(review).toBeVisible({ timeout: 30_000 });
    await expect(playBar).toHaveCount(0);
    await expect(ideas).toHaveCount(0);
    await expect(page.locator('.composer .ideas-label')).toHaveCount(0);
    await expect.poll(async () => ((await (await request.get(`/api/projects/${id}`)).json()) as { code: string }).code).toBe(KEPT);
    // (it plays as it lands: the bar's round button is Pause then)
    await expect(review.locator('.review-head > .player-play')).toBeVisible();
    await expect(review.locator('.review-head').getByRole('button', { name: w.pause, exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(review.locator('.review-head').getByRole('button', { name: w.more, exact: true })).toBeVisible();
    await expect(strip.locator('.player-lane.is-changed .player-badge')).toBeVisible({ timeout: 15_000 });
    await expectPlayInReach(page, 'change landed');
    await expectThumbGeometry(page, 'change landed');
    const headOrder = await review.locator('.review-head > *').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().left)));
    expect(headOrder).toEqual([...headOrder].sort((a, b) => (lang === 'ar' ? b - a : a - b)));
    await shot(page, `${tag}-3-landed`);
    // its round button pauses and plays the new version
    await review.locator('.review-head').getByRole('button', { name: w.pause, exact: true }).click();
    await expect(review.locator('.review-head').getByRole('button', { name: w.play, exact: true })).toBeVisible();

    // Undo: the play bar and the ideas come back
    await review.getByRole('button', { name: w.undo, exact: true }).click();
    await expect(review).toHaveCount(0, { timeout: 15_000 });
    await expect(playBar).toBeVisible();
    await expect(ideas.first()).toBeVisible();
    await expectPlayInReach(page, 'after Undo');
    await expectThumbGeometry(page, 'after Undo');
    if (lang === 'ar') await page.goto('/');   // the next spec starts in English
  });
}

test('laptop: no play bar, no ideas chips at touch size, no parts strip in the chat (unchanged)', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await request.put('/api/view', { data: { showCode: false } });
  const name = `thumb-laptop-${Date.now()}`;
  await request.post('/api/projects', { data: { name, code: SONG } });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect.poll(() => editorCode(page)).toBe(SONG);
  await expect(page.locator('.quick-chips .quick-chip').first()).toBeVisible();
  for (const sel of ['.play-bar', '.idea-chip', '.phone-strip', '.phone-bar']) await expect(page.locator(sel)).toHaveCount(0);
  await shot(page, 'laptop-1440-unchanged');
  await request.put('/api/view', { data: { showCode: true } });
});
