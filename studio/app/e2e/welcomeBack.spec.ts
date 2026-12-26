// "Welcome-back screen". A returning person landed on the old chat, silent. On the first open of a new day the
// chat's place shows "Welcome back": the last track as a card with its own Play, three ideas to tap (each sends that
// change), "Make a new track", and "Show the earlier chat". It never gets in the way: not in an account's first
// session, not from a link, not mid-reply. Each test here fails on the code before (no such block). The free-changes
// line and the state with none left are hosted only (e2e-hosted/welcomeBack.spec.ts).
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
// (undefined while the editor is still being built: its handle is there a moment before its text)
const editorCode = (page: Page) => page.evaluate(() => { try { return (window as any).__editor?.current?.getCode() as string | undefined; } catch { return undefined; } });
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
};

const WORDS = {
  en: { path: '/', title: 'Welcome back', earlier: 'Show the earlier chat', cont: 'Continue', tryIt: 'Try a change', make: 'Make a new track', play: 'Play', pause: 'Pause', stop: 'Stop', idea: 'Vary the drums', week: 'New this week', changed: 'changed today', ask: 'What do you want to hear?' },
  ar: { path: '/ar', title: 'هلا بك من جديد', earlier: 'اعرض الشات اللي قبل', cont: 'كمّل', tryIt: 'جرّب تعديل', make: 'سوّ لحن جديد', play: 'شغّل', pause: 'وقّف', stop: 'وقّف', idea: 'نوّع الطبول', week: 'جديد هالأسبوع', changed: 'تغيّر اليوم', ask: 'وش تبغى تسمع؟' },
};
type Lang = keyof typeof WORDS;

const block = (page: Page) => page.locator('.chat .welcome-back');
const card = (page: Page) => block(page).locator('.continue-card');
// the three ideas for this track (this week's idea is one more chip, of its own: weekTrack.spec.ts)
const ideas = (page: Page) => block(page).locator('.idea-chip:not(.week)');

/** A track with one message in its chat (the earlier chat), made now: the account's last track. */
async function track(request: APIRequestContext, tag: string) {
  const name = `back-${tag}-${Date.now()}`;
  const { id } = await (await request.post('/api/projects', { data: { name, code: SONG } })).json() as { id: string };
  return { id, name };
}
/** This device last saw the account on an earlier day: the next open is a return. */
async function aDayLater(page: Page, to: string) {
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('shawarma-seen-day:')) localStorage.setItem(k, '2026-01-01|1767225600000'); });
  await page.goto(to);
}
async function ready(page: Page) {
  await expect.poll(() => editorCode(page)).toBe(SONG);
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  await page.evaluate(() => document.fonts.ready);
}
/** A return to the app, `lang` and size given: first an open that this device remembers, then one a day later. */
async function comeBack(page: Page, request: APIRequestContext, lang: Lang, size: { width: number; height: number }, tag: string) {
  await page.setViewportSize(size);
  await request.put('/api/view', { data: { showCode: false } });
  const made = await track(request, tag);
  await page.goto(WORDS[lang].path);
  await ready(page);
  // the first session: no block, the chat as it is
  await expect(block(page)).toHaveCount(0);
  await aDayLater(page, WORDS[lang].path);
  await ready(page);
  return made;
}

/** As thumb.spec.ts: every control at least 44 px, on the screen, none over another, and the page does not scroll. */
async function expectPhoneGeometry(page: Page, state: string) {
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
      return { el, r, left: r.left, right: r.right, top: inChat ? Math.max(r.top, chat.top) : r.top, bottom: inChat ? Math.min(r.bottom, chat.bottom) : r.bottom };
    }).filter((b) => b.bottom - b.top > 1);
    for (const b of boxes) {
      if (b.r.height < 43.5 || b.r.width < 43.5) out.push(`small (${Math.round(b.r.width)}x${Math.round(b.r.height)}): ${name(b.el)}`);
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
    // the whole block is in sight without scrolling the chat
    const blockEl = document.querySelector('.welcome-back');
    const c = document.querySelector('.chat-panel > .chat')!;
    if (blockEl && c.scrollHeight > c.clientHeight + 1) out.push(`the chat scrolls (${c.scrollHeight} in ${c.clientHeight})`);
    const doc = document.documentElement;
    if (doc.scrollWidth > window.innerWidth || doc.scrollHeight > window.innerHeight) out.push(`the page scrolls (${doc.scrollWidth}x${doc.scrollHeight})`);
    return out;
  });
  expect(problems, `${state}: every control is 44 px or more, on the screen, and none overlap`).toEqual([]);
}

test.afterEach(async ({ request }) => { await request.put('/api/view', { data: { showCode: true } }); });

test('laptop: a return shows the block in place of the old chat; Play plays the last track; an idea sends a change and it lands', async ({ page, request }) => {
  const w = WORDS.en;
  await page.setViewportSize({ width: 1440, height: 900 });
  await request.put('/api/view', { data: { showCode: false } });
  const { id, name } = await track(request, 'laptop');
  await page.goto('/');
  await ready(page);
  await expect(block(page)).toHaveCount(0);
  // an earlier chat: one request and its kept change
  await page.getByPlaceholder('Type a change, like “more bass”').fill('Add a clap');
  await page.getByRole('button', { name: /Send/ }).click();
  await expect.poll(async () => ((await (await request.get(`/api/projects/${id}`)).json()) as { code: string }).code, { timeout: 30_000 }).toBe(KEPT);
  await expect(page.locator('.chat .msg.user')).toContainText(['Add a clap']);

  // the same day again: the old chat, no block
  await page.reload();
  await expect(page.locator('.chat .msg.user')).toContainText(['Add a clap']);
  await expect(block(page)).toHaveCount(0);

  // a day later
  await aDayLater(page, '/');
  await expect(block(page)).toBeVisible({ timeout: 30_000 });
  await expect(block(page).getByRole('heading', { name: w.title })).toBeVisible();
  await expect(page.locator('.chat .msg')).toHaveCount(0);
  await expect(page.getByRole('button', { name: w.earlier })).toBeVisible();
  await expect(block(page).locator('.block-label')).toHaveText([w.cont, w.week, w.tryIt]);
  await expect(card(page)).toContainText(name);
  await expect(card(page)).toContainText(/0:08 · changed today/, { timeout: 30_000 });
  await expect(ideas(page)).toHaveCount(3);
  await expect(ideas(page).first()).toHaveText(w.idea);
  await expect(block(page).getByRole('button', { name: w.make })).toBeVisible();
  // the three small chips above the text box give way to the three ideas
  await expect(page.locator('.quick-chips')).toHaveCount(0);
  // local mode has no plan: no free-changes line
  await expect(page.locator('.composer-note')).toHaveCount(0);
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  await page.evaluate(() => document.fonts.ready);
  await shot(page, 'laptop-1440-welcome');

  // Play on the card plays the last track (the player beside it follows)
  await card(page).getByRole('button', { name: w.play, exact: true }).click();
  await expect(card(page).getByRole('button', { name: w.stop, exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.player .player-play.on')).toBeVisible();
  await expect(block(page)).toBeVisible();
  await card(page).getByRole('button', { name: w.stop, exact: true }).click();
  await expect(card(page).getByRole('button', { name: w.play, exact: true })).toBeVisible();

  // an idea is one tap: it is sent in this track's chat, and the change lands as any change does
  await ideas(page).first().click();
  await expect(block(page)).toHaveCount(0);
  await expect(page.locator('.chat .msg.user').last()).toContainText(w.idea);
  await expect(page.locator('.chat .msg.user').first()).toContainText('Add a clap');   // the earlier chat is above it
  await expect(page.getByRole('region', { name: 'New version' })).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => ((await (await request.get(`/api/projects/${id}`)).json()) as { versions: unknown[] }).versions.length, { timeout: 30_000 }).toBeGreaterThanOrEqual(3);
  // and it does not come back on a reload the same day
  await page.reload();
  await expect(page.locator('.chat .msg.user').first()).toContainText('Add a clap');
  await expect(block(page)).toHaveCount(0);
});

test('laptop: "Show the earlier chat" and the card bring the chat back; "Make a new track" opens the question', async ({ page, request }) => {
  const w = WORDS.en;
  const { name } = await comeBack(page, request, 'en', { width: 1440, height: 900 }, 'links');
  await expect(block(page)).toBeVisible();
  await page.getByRole('button', { name: w.earlier }).click();
  await expect(block(page)).toHaveCount(0);
  await expect(page.locator('.quick-chips .quick-chip').first()).toBeVisible();
  await expect(page.locator('.chat-empty')).toBeVisible();   // this track's chat (it has no messages yet)

  // the card itself opens the track's chat too
  await aDayLater(page, '/');
  await expect(block(page)).toBeVisible();
  await card(page).getByRole('button', { name: new RegExp(name) }).click();
  await expect(block(page)).toHaveCount(0);
  await expect(page.locator('.chat-title-text')).toHaveText(name);

  // "Make a new track": the question screen; Cancel comes back to the block
  await aDayLater(page, '/');
  await block(page).getByRole('button', { name: w.make }).click();
  await expect(page.getByRole('heading', { name: w.ask, level: 1 })).toBeVisible();
});

test('it never gets in the way: a reply still running, and a link to a track, go straight there', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await request.put('/api/view', { data: { showCode: false } });
  const first = await track(request, 'link-a');
  const last = await track(request, 'link-b');
  await page.goto('/');
  await ready(page);
  await expect(page.locator('.chat-title-text')).toHaveText(last.name);

  // mid-reply: the reply runs on the server while the page is away; the return shows the wait, not the block
  await page.getByPlaceholder('Type a change, like “more bass”').fill('e2e:away add a clap');
  await page.getByRole('button', { name: /Send/ }).click();
  await expect(page.locator('.wait')).toBeVisible({ timeout: 15_000 });
  await aDayLater(page, '/');
  await expect(page.locator('.chat-title-text')).toHaveText(last.name);
  await expect(page.locator('.wait').or(page.getByRole('region', { name: 'New version' })).first()).toBeVisible({ timeout: 30_000 });
  await expect(block(page)).toHaveCount(0);
  // the finished change is there, with its review bar, and still no block
  await expect(page.getByRole('region', { name: 'New version' })).toBeVisible({ timeout: 60_000 });
  await expect(block(page)).toHaveCount(0);
  await expect(page.locator('.chat .msg.user')).toContainText(['e2e:away add a clap']);

  // a link to one of the account's tracks (the come-back mail's and an agent's link): that track, no block
  await aDayLater(page, `/open?song=${encodeURIComponent(first.id)}`);
  await expect(page.locator('.chat-title-text')).toHaveText(first.name);
  await ready(page);
  await expect(block(page)).toHaveCount(0);
  // and that open counted as today's: a plain open after it shows the chat
  await page.goto('/');
  await expect(page.locator('.chat-title-text')).toHaveText(last.name);
  await expect(page.locator('.chat .msg.user')).toContainText(['e2e:away add a clap']);
  await expect(block(page)).toHaveCount(0);
  // a guide's "Open in Shawarma": the new track, no block
  await aDayLater(page, '/open?example=house');
  await expect(page.locator('.chat-title-text')).toHaveText(/House/);
  await expect(page.locator('.quick-chips .quick-chip').first()).toBeVisible();
  await expect(block(page)).toHaveCount(0);
});

for (const lang of ['en', 'ar'] as Lang[]) for (const height of [844, 664]) {
  test(`phone ${height}, ${lang}: the block at the foot, one Play (the card's), 44 px targets; an idea sends a change`, async ({ page, request }) => {
    const w = WORDS[lang];
    const tag = `${lang}-${height}`;
    const { id, name } = await comeBack(page, request, lang, { width: 390, height }, `phone-${tag}`);
    await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
    await expect(block(page)).toBeVisible({ timeout: 30_000 });
    await expect(block(page).getByRole('heading', { name: w.title })).toBeVisible();
    await expect(page.getByRole('button', { name: w.earlier })).toBeVisible();
    await expect(block(page).locator('.block-label')).toHaveText([w.cont, w.week, w.tryIt]);
    await expect(card(page)).toContainText(name);
    await expect(card(page)).toContainText(w.changed);
    await expect(card(page)).toContainText('0:08', { timeout: 30_000 });
    await expect(ideas(page)).toHaveCount(3);
    await expect(ideas(page).first()).toHaveText(w.idea);
    await expect(block(page).getByRole('button', { name: w.make })).toBeVisible();
    // one Play for the track: the card's. No play bar, no second list of ideas
    await expect(page.locator('.play-bar')).toHaveCount(0);
    await expect(page.locator('.composer .ideas')).toHaveCount(0);
    await expect(page.locator('.app.phone').getByRole('button', { name: w.play, exact: true })).toHaveCount(1);
    // by the thumb: the block sits on the text box, its Play at least 48 px (three ideas of this length take three rows
    // on a phone, more so on the short phone)
    const b = (await card(page).locator('.player-play').boundingBox())!;
    expect((b.y + b.height / 2) / height).toBeGreaterThanOrEqual(height > 700 ? 0.44 : 0.35);
    const foot = (await block(page).boundingBox())!, box = (await page.locator('.composer').boundingBox())!;
    expect(box.y - (foot.y + foot.height)).toBeLessThanOrEqual(32);
    expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(47.5);
    // mirrored in Arabic: Play at the card's end
    const cx = (b.x + b.width / 2) / 390;
    if (lang === 'ar') expect(cx).toBeLessThan(0.5); else expect(cx).toBeGreaterThan(0.5);
    await expectPhoneGeometry(page, 'welcome back');
    await shot(page, `phone-${tag}-welcome`);

    // Play, then Pause: the block stays
    await card(page).getByRole('button', { name: w.play, exact: true }).click();
    await expect(card(page).getByRole('button', { name: w.pause, exact: true })).toBeVisible({ timeout: 30_000 });
    await expectPhoneGeometry(page, 'playing');
    await card(page).getByRole('button', { name: w.pause, exact: true }).click();
    await expect(card(page).getByRole('button', { name: w.play, exact: true })).toBeVisible();

    // an idea: sent in this track's chat; the change lands with the one review bar in the play bar's place
    await ideas(page).first().click();
    await expect(block(page)).toHaveCount(0);
    await expect(page.locator('.chat .msg.user').last()).toContainText(w.idea);
    await expect(page.locator('.composer > .player-change-phone.review-bar')).toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => ((await (await request.get(`/api/projects/${id}`)).json()) as { code: string }).code).toBe(KEPT);
    if (lang === 'ar') await page.goto('/');   // the next spec starts in English
  });
}

test('phone: "Show the earlier chat" brings back the chat with its play bar and ideas', async ({ page, request }) => {
  const w = WORDS.en;
  await comeBack(page, request, 'en', { width: 390, height: 844 }, 'phone-earlier');
  await expect(block(page)).toBeVisible({ timeout: 30_000 });
  const link = page.getByRole('button', { name: w.earlier });
  expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
  await link.click();
  await expect(block(page)).toHaveCount(0);
  await expect(page.locator('.composer > .play-bar')).toBeVisible();
  await expect(page.locator('.composer .idea-chip').first()).toBeVisible();
  await expect(page.locator('.chat .phone-strip')).toBeVisible();
});
