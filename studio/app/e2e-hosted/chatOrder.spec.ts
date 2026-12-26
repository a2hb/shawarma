// Here, on a phone at 390x664 and 390x844 (and once in Arabic), with ALL of them true for one account at once: a.
// never two cards that ask for a decision: a friend's version > the limit card > the test's ask card > an offered
// version (the day-3 mail's) > the share line (the owner's order after the review); the one that lost waits and
// shows when the stronger one is gone; "Keep theirs" works at the weekly limit; the test's ask has a quiet "Later"
// for the visit; nothing lies over the play bar or the text box; b. the link the share line gives opens the new
// public page, and "They can change it" is true: a friend with no account changes the freshly shared, default-named
// track and sends it back; the maker gets it; e. the test's banner and ask card show the price the one price helper
// gives for the visitor's address: riyals on a Saudi network, dollars elsewhere. With CHAT_ORDER_SHOTS=<folder> it
// saves a screenshot of each state.
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { polarPort } from './env';
import { expect, test } from './fixtures';
import { hearAgain, home, seededBudgets, signedIn, sql, word, type Lang, type Phone } from './phoneKit';
import { launch } from '../e2e/browsers';

const CHROME_ARGS = ['--mute-audio', '--disable-audio-output', '--site-per-process', '--autoplay-policy=document-user-activation-required'];
const phoneOf = (height: number, more: object = {}): Phone => ({
  name: `Phone 390x${height} (Chromium)`, type: chromium, args: CHROME_ARGS,
  device: { viewport: { width: 390, height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, ...more },
});
const ADMIN = 'e2e-admin@example.com';
const TEST_NAME = 'Game night test';
const CODE = 'setcpm(30)\ns("bd sd").gain(0.5)';
const CHANGED = 'setcpm(30)\ns("bd sd").gain(0.7)';
const THEIRS = 'setcpm(130/4)\ns("bd sd").gain(0.5)';
const HOUR = 3600e3;
const DAY = 24 * HOUR;

const shot = async (page: Page, name: string) => {
  const dir = process.env.CHAT_ORDER_SHOTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
};
const post = (page: Page, url: string, body: unknown = {}) => page.evaluate(async ([u, b]) => {
  const r = await fetch(u as string, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  return { status: r.status, body: await r.json() };
}, [url, body] as const);
async function stubLinkOut(context: BrowserContext) {
  await context.addInitScript(() => {
    const w = window as unknown as { __copied: string[]; __sheet: string[] };
    w.__copied = []; w.__sheet = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { w.__copied.push(text); } } });
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (d: { url: string }) => { w.__sheet.push(d.url); } });
  });
}

/**
 * The owner makes a named test and adds the account, through the admin routes (so everything a real member has is
 * there: the grant, and the note that the test was their free time). Then the test's end is moved to `end` in the
 * database, as time passing would (the product has no way to move it).
 */
async function inTest(browser: Browser, baseURL: string | undefined, email: string, end: Date): Promise<string> {
  const owner = await signedIn(browser, { ...phoneOf(844), device: { viewport: { width: 1280, height: 800 } } }, baseURL, ADMIN);
  try {
    const t = await post(owner.page, '/api/admin/tests', { name: TEST_NAME, days: 14, endsAt: new Date(Date.now() + 14 * DAY).toISOString() });
    expect(t.status, JSON.stringify(t.body)).toBe(200);
    const added = await post(owner.page, `/api/admin/tests/${t.body.id}/members`, { people: [email] });
    expect(added.body.results, JSON.stringify(added.body)).toEqual([{ who: email, result: 'added' }]);
    await moveEnd(t.body.id as string, end);
    return t.body.id as string;
  } finally { await owner.context.close(); }
}
async function moveEnd(testId: string, end: Date) {
  await sql(`update tests set ends_at = $2, starts_at = $2::timestamptz - make_interval(days => days) where id = $1`, [testId, end]);
  await sql('update plan_overrides set until = $2 where test_id = $1', [testId, end]);
}

let made = 0;
/**
 * A new track of this account, opened for the first time in `lang`. `change`: a finished change waits in its chat (the
 * app keeps it by itself at this first open: the review bar, and the share line's moment). `friend`: the track is
 * shared and a friend's version of it waits for the maker's answer.
 */
async function track(page: Page, lang: Lang, name: string, o: { change?: boolean; friend?: boolean; long?: boolean; offer?: boolean }) {
  const p = await post(page, '/api/projects', { name, code: CODE });
  expect(p.status, JSON.stringify(p.body)).toBe(200);
  const slug = p.body.id as string;
  const row = (await sql('select id from projects where name = $1 order by created_at desc limit 1', [name]))[0].id as string;
  let shareId: string | null = null;
  if (o.friend) {
    const s = await post(page, `/api/projects/${slug}/share`, {});
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    shareId = s.body.share.id as string;
    const id = `e2eord${String(Date.now() % 1e5).padStart(5, '0')}${made++ % 10}`.slice(0, 12);
    await sql(
      `insert into share_versions (id, share_id, visitor_id, request, code, base_code, base_updated_at, made_at, notified_at)
       select $1, s.id, $2, 'faster', $3, s.code, s.updated_at, now(), now() from shares s where s.id = $4`, [id, `visitor-${id}`, THEIRS, shareId]);
  }
  if (o.change) {
    const now = Date.now();
    // a long chat: far more than a screen of earlier turns above the change
    const earlier = o.long ? Array.from({ length: 24 }, (_, i) => (i % 2
      ? { role: 'assistant', at: new Date(now - (60 - i) * 60_000), body: { text: `Done, turn ${i}: the drums sit a little lower in the mix now, and the bass line holds one note longer before it moves on.` } }
      : { role: 'user', at: new Date(now - (60 - i) * 60_000), body: { text: `an earlier change, number ${i}` } })) : [];
    const entries = [
      ...earlier,
      { role: 'user', at: new Date(now - 60_000), body: { text: 'make the drums louder' } },
      { role: 'proposal', at: new Date(now), body: { id: `e2e-order-${now}-${made++}`, lands: true, baseCode: CODE, code: CHANGED, summary: ['louder drums'] } },
    ];
    for (const e of entries) await sql('insert into chat_entries (project_id, role, body, created_at) values ($1, $2, $3, $4)', [row, e.role, JSON.stringify({ at: e.at.toISOString(), ...e.body }), e.at]);
  }
  if (o.offer) {
    // a version the product made by itself (the day-3 come-back mail's): stored with `offer`, never kept by itself
    const now = Date.now();
    const id = `e2e-offer-${now}-${made++}`;
    const entries = [
      { role: 'assistant', at: new Date(now - 1000), body: { text: 'We made a new version of your track: slower, with softer drums.', offer: id } },
      { role: 'proposal', at: new Date(now), body: { id, baseCode: CODE, code: THEIRS.replace('130', '100'), summary: ['slower, with softer drums'], offer: id } },
    ];
    for (const e of entries) await sql('insert into chat_entries (project_id, role, body, created_at) values ($1, $2, $3, $4)', [row, e.role, JSON.stringify({ at: e.at.toISOString(), ...e.body }), e.at]);
  }
  await page.goto(home(lang));
  await page.locator('.app').waitFor();
  return { slug, shareId };
}

const cards = (page: Page) => ({
  limit: page.locator('.chat-limit:not(.test-ask)'),
  ask: page.getByTestId('test-ask'),
  friend: page.locator('[data-friend-card]'),
  friendWaits: page.locator('[data-friend-waits]'),
  /** The two versions to hear and choose from: the bar on a phone's text box, side by side in a laptop's Track panel. */
  friendBar: page.locator('.friend-bar, .friend-choice'),
  offer: page.getByTestId('offer-card'),
  offerWaits: page.locator('[data-offer-waits]'),
  share: page.locator('.share-ask'),
  shared: page.locator('.share-done'),
  review: page.locator('.review-bar:not(.friend-bar)'),
  banner: page.getByTestId('test-banner'),
  box: page.locator('.composer-box'),
});

/** The one rule: of the cards that ask for a decision, exactly `only` is on screen (null: none). */
async function expectOnly(page: Page, only: 'friend' | 'limit' | 'ask' | 'offer' | 'share' | null, what: string) {
  const c = cards(page);
  for (const [name, card] of [['friend', c.friend], ['limit', c.limit], ['ask', c.ask], ['offer', c.offer], ['share', c.share]] as const) {
    if (name === only) await expect(card, `${what}: the ${name} card shows`).toBeVisible();
    else await expect(card, `${what}: no ${name} card`).toHaveCount(0);
  }
}

/**
 * Nothing lies over anything: the parts of the chat column that are on screen sit one under the other, in the one
 * order (src/chat/asks.ts CHAT_ORDER), inside the window, with no side scroll; the text box is the last of them and
 * whole; the dock (the play bar, or the bar in its place) is whole and its Play can really be tapped.
 */
async function expectPhoneColumn(page: Page, what: string) {
  const got = await page.evaluate(() => {
    const parts: [string, string][] = [
      ['banners', '[data-testid="test-banner"]'], ['messages', '.chat'], ['ideas', '.composer .ideas'],
      ['dock', '.composer .play-bar, .composer .review-bar'], ['ask', '[data-testid="test-ask"]'], ['limit', '.chat-limit:not(.test-ask)'],
      ['box', '.composer-box'], ['counter', '.composer-note'],
    ];
    const out: { name: string; top: number; bottom: number; left: number; right: number }[] = [];
    for (const [name, sel] of parts) {
      for (const el of Array.from(document.querySelectorAll(sel))) {
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1 || getComputedStyle(el).visibility === 'hidden') continue;
        out.push({ name, top: r.top, bottom: r.bottom, left: r.left, right: r.right });
      }
    }
    const play = document.querySelector('.composer .player-play');
    const pr = play?.getBoundingClientRect();
    const hit = pr ? document.elementFromPoint(pr.left + pr.width / 2, pr.top + pr.height / 2) : null;
    return { out, h: window.visualViewport?.height ?? innerHeight, w: innerWidth, side: document.documentElement.scrollWidth, playTappable: Boolean(play && hit && (hit === play || play.contains(hit))) };
  });
  const order = ['banners', 'messages', 'ideas', 'dock', 'ask', 'limit', 'box', 'counter'];
  const names = got.out.map((p) => p.name);
  expect(names, `${what}: one of each part at most`).toEqual([...new Set(names)]);
  expect([...names].sort((a, b) => order.indexOf(a) - order.indexOf(b)), `${what}: the parts in the one order`).toEqual(got.out.slice().sort((a, b) => a.top - b.top).map((p) => p.name));
  const sorted = got.out.slice().sort((a, b) => a.top - b.top);
  for (const p of sorted) {
    expect(p.top, `${what}: ${p.name} starts inside the window`).toBeGreaterThanOrEqual(-0.5);
    expect(p.bottom, `${what}: ${p.name} ends inside the window (${Math.round(p.bottom)} of ${got.h})`).toBeLessThanOrEqual(got.h + 0.5);
    expect(p.left, `${what}: ${p.name} inside the window's width`).toBeGreaterThanOrEqual(-0.5);
    expect(p.right, `${what}: ${p.name} inside the window's width`).toBeLessThanOrEqual(got.w + 0.5);
  }
  for (let i = 1; i < sorted.length; i += 1) {
    expect(sorted[i].top, `${what}: ${sorted[i].name} does not lie over ${sorted[i - 1].name}`).toBeGreaterThanOrEqual(sorted[i - 1].bottom - 0.5);
  }
  expect(names, `${what}: the text box is there`).toContain('box');
  expect(names, `${what}: the chat is there`).toContain('messages');
  // the chat keeps room to read in: at least two lines' worth, whatever is docked under it
  const chat = got.out.find((p) => p.name === 'messages')!;
  expect(chat.bottom - chat.top, `${what}: the chat keeps room to read`).toBeGreaterThanOrEqual(56);
  if (names.includes('dock')) expect(got.playTappable, `${what}: Play on the dock can be tapped`).toBe(true);
  expect(got.side, `${what}: no side scroll`).toBeLessThanOrEqual(got.w);
}

test.afterAll(seededBudgets);

// (a laptop has no dock on the text box: the review bar and the two versions side by side are in the Track panel. The
// one-card rule is the same there; "nothing lies over" is the phone's question)
const CASES: { height: number; lang: Lang; laptop?: boolean }[] = [
  { height: 664, lang: 'en' }, { height: 844, lang: 'en' }, { height: 664, lang: 'ar' }, { height: 844, lang: 'ar' },
  { height: 900, lang: 'en', laptop: true }, { height: 900, lang: 'ar', laptop: true },
];
for (const c of CASES) {
  const tag = c.laptop ? `laptop-1440x900-${c.lang}` : `phone-390x${c.height}-${c.lang}`;
  test(`${tag}: with a kept change, a friend's version, a test's ask and the weekly limit all there, one card asks at a time${c.laptop ? '' : ' and nothing lies over the play bar or the text box'}`, async ({ baseURL }) => {
    test.setTimeout(300_000);
    const size: Phone = c.laptop ? { name: 'Laptop 1440x900 (Chromium)', type: chromium, args: CHROME_ARGS, device: { viewport: { width: 1440, height: 900 } } } : phoneOf(c.height);
    const expectColumn = c.laptop
      ? async (pg: Page, what: string) => { await expect(pg.locator('.composer-box'), `${what}: the text box`).toBeInViewport({ ratio: 1 }); expect(await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${what}: no side scroll`).toBe(true); }
      : expectPhoneColumn;
    const browser = await launch(size.type, { args: size.args });
    const email = `order-${tag}-${Date.now()}@example.com`;
    const { context, page } = await signedIn(browser, size, baseURL, email);
    const w = (key: Parameters<typeof word>[1], vars: Record<string, string | number> = {}) => word(c.lang, key, vars);
    try {
      await stubLinkOut(context);
      // a new account on a laptop is asked once how it wants to work: "Listen and chat" (the player)
      await page.addLocatorHandler(page.locator('.view-choice-options'), async (d) => { await d.locator('.view-choice-option').first().click(); });
      const k = cards(page);
      // the named test ended an hour ago: the account is Free, the ask is due (the end day and 3 days after); and this
      // week's 5 free changes are used
      const testId = await inTest(browser, baseURL, email, new Date(Date.now() - HOUR));
      await sql('update users set free_taste_replies = 5 where email = $1', [email]);

      // ---- 1. everything at once: the friend's version is the one that asks ----
      const first = await track(page, c.lang, 'Tavern night', { change: true, friend: true });
      await expect(k.review.first(), 'the kept change has its review bar').toBeVisible({ timeout: 60_000 });
      await expectOnly(page, 'friend', 'all at once');
      // the weekly limit holds, though its card waits: the text box is switched off and the counter says why
      await expect(page.locator('.composer textarea')).toBeDisabled();
      await expect(page.getByTestId('free-counter')).toContainText(c.lang === 'ar' ? 'هالأسبوع' : '0 of 5 free changes left this week.');
      await expect(k.shared).toHaveCount(0);
      // after the end there is no banner (the ask took its place on the end day)
      await expect(k.banner).toHaveCount(0);
      if (c.lang === 'ar') await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
      await expectColumn(page, 'all at once');
      await shot(page, `${tag}-1-all-at-once-friend-card`);
      // the kept change's review is still up: Undo it, and the two versions take its place
      await k.review.first().getByRole('button', { name: w('studio.change.undo'), exact: true }).click();
      await expect(k.friendBar).toBeVisible({ timeout: 30_000 });
      await expectOnly(page, 'friend', 'the compare at the limit');
      await expectColumn(page, 'the compare at the limit');
      await shot(page, `${tag}-2-mine-theirs-at-the-weekly-limit`);
      // "Keep theirs" works at the weekly limit: it costs no free change
      await k.friendBar.getByRole('button', { name: w('chat.pass.keepTheirs'), exact: true }).click();
      await expect(page.locator('.friend-done')).toContainText(w('chat.pass.keptTheirs'));
      expect((await sql('select code from projects where slug = $1 and owner_id = (select id from users where email = $2)', [first.slug, email]))[0].code).toBe(THEIRS);
      expect(Number((await sql('select free_taste_replies as n from users where email = $1', [email]))[0].n)).toBe(5);
      // the friend is answered: now the limit card is the one
      await expectOnly(page, 'limit', 'the friend is answered');
      await expect(k.limit).toContainText(c.lang === 'ar' ? 'هالأسبوع' : "You've used your 5 free changes for this week.");
      // the test was this person's free time: the card offers Pro, never a second free week
      await expect(k.limit).not.toContainText(/7-day|free trial|٧|7 أيام/);
      await expectColumn(page, 'the friend is answered');
      await shot(page, `${tag}-3-limit-card`);

      // the welcome-back block (the first open of a new day) with this week's idea chip, the limit and the ask all true:
      // still one card, and the chip waits with the limit
      await page.evaluate(() => { for (const key of Object.keys(localStorage)) if (key.startsWith('shawarma-seen-day:')) localStorage.setItem(key, '2026-01-01|1767225600000'); });
      await page.goto(home(c.lang));
      await expect(page.locator('.chat.welcome')).toBeVisible({ timeout: 30_000 });
      const chip = page.locator('.chat.welcome .idea-chip.week');
      await expect(chip).toBeDisabled();
      if (c.laptop || c.height > 700) await expect(chip).toBeVisible(); else await expect(chip).toBeHidden();
      await expectOnly(page, 'limit', 'welcome back');
      await expectColumn(page, 'welcome back');
      await shot(page, `${tag}-4-welcome-back-chip-and-limit`);

      // ---- 2. Monday: the free changes are back. A friend's version and the test's ask: the friend first ----
      await sql('update users set free_taste_replies = 0 where email = $1', [email]);
      await track(page, c.lang, 'Dungeon door', { change: true, friend: true });
      await expect(k.review.first()).toBeVisible({ timeout: 60_000 });
      await expectOnly(page, 'friend', 'the limit is gone');
      await expect(page.locator('.composer textarea')).toBeEnabled();
      await expectColumn(page, 'the limit is gone');
      await k.review.first().getByRole('button', { name: w('studio.change.undo'), exact: true }).click();
      await expect(k.friendBar).toBeVisible({ timeout: 30_000 });
      // "Later" on the friend's version: the test's ask card gets its turn; the friend's line keeps the way back
      await k.friendBar.getByRole('button', { name: w('chat.pass.later'), exact: true }).click();
      await expectOnly(page, 'ask', 'the friend is put off');
      await expect(k.friendBar).toHaveCount(0);
      await expect(k.friendWaits).toContainText(w('chat.pass.line'));
      await expect(k.friendWaits.getByRole('button', { name: w('chat.pass.compare'), exact: true })).toBeVisible();
      await expectColumn(page, 'the friend is put off');
      await shot(page, `${tag}-5-test-ask-card`);
      // the ask's own quiet "Later": gone for this visit, nothing stored, and back at the next visit
      const later = k.ask.getByRole('button', { name: w('account.test.later'), exact: true });
      await expect(later).toBeVisible();
      await later.click();
      await expect(k.ask).toHaveCount(0);
      expect((await sql('select back_to_free_at, keep_pro_at from test_members where test_id = $1', [testId]))[0]).toEqual({ back_to_free_at: null, keep_pro_at: null });
      await expectColumn(page, 'both put off');
      await page.goto(home(c.lang));
      await page.locator('.app').waitFor();
      // the next visit: the friend's version asks again first (the change's review is over, so the two versions show)
      await expectOnly(page, 'friend', 'the next visit');
      await expect(k.friendBar).toBeVisible({ timeout: 30_000 });
      await expectColumn(page, 'the next visit');
      await shot(page, `${tag}-6-friend-compare-bar`);
      await k.friendBar.getByRole('button', { name: w('chat.pass.keepMine'), exact: true }).click();
      await expect(page.locator('.friend-done')).toHaveText(w('chat.pass.keptMine'));
      // and with the friend answered, the ask that was put off is back
      await expectOnly(page, 'ask', 'the ask is back at the next visit');
      await expectColumn(page, 'the ask is back at the next visit');
      await k.ask.getByRole('button', { name: w('account.test.back'), exact: true }).click();
      await expectOnly(page, null, 'the ask is answered');
      await expect.poll(async () => Boolean((await sql('select back_to_free_at from test_members where test_id = $1', [testId]))[0].back_to_free_at)).toBe(true);

      // ---- 3. an offered version (the day-3 mail's) waits behind the limit card, and shows when the limit is gone ----
      // (Free keeps 3 tracks of its own: the first one goes to the trash to make room)
      expect((await page.evaluate(async (slug) => (await fetch(`/api/projects/${slug}`, { method: 'DELETE' })).status, first.slug))).toBe(200);
      await sql('update users set free_taste_replies = 5 where email = $1', [email]);
      await track(page, c.lang, 'Long road', { offer: true });
      await expectOnly(page, 'limit', 'an offer at the limit');
      await expect(k.offerWaits).toHaveText(w('chat.offer.waits'));
      await expectColumn(page, 'an offer at the limit');
      await sql('update users set free_taste_replies = 0 where email = $1', [email]);
      await page.goto(home(c.lang));
      await page.locator('.app').waitFor();
      await expectOnly(page, 'offer', 'the offer');
      await expect(k.offerWaits).toHaveCount(0);
      await expectColumn(page, 'the offer');
      await shot(page, `${tag}-7-offered-version-card`);
      await k.offer.getByRole('button', { name: w('chat.offer.dismiss'), exact: true }).click();
      await expectOnly(page, null, 'the offer is answered');

      // ---- 4. a kept change with nothing stronger: the share line ----
      await track(page, c.lang, 'Dragon fight', { change: true });
      await expect(k.review.first()).toBeVisible({ timeout: 60_000 });
      await hearAgain(page);
      const link = k.share.getByRole('button', { name: w(c.laptop ? 'chat.shareLine.copy' : 'chat.shareLine.send'), exact: true });
      await expectOnly(page, 'share', 'only a kept change');
      await expect(link).toBeVisible();
      await expectColumn(page, 'only a kept change');
      await shot(page, `${tag}-8-share-line`);
      // the line sits under the kept change and above the dock (a phone), above the text box (a laptop)
      const [line, under] = await Promise.all([k.share.boundingBox(), (c.laptop ? k.box : k.review.first()).boundingBox()]);
      expect(line!.y + line!.height).toBeLessThanOrEqual(under!.y + 1);
      await link.click();
      await expect(k.shared).toBeVisible();
      if (c.laptop) await expect(k.shared.locator('.pill')).toHaveText(w('chat.shareLine.copied'));
      await expectOnly(page, null, 'shared');
      await expectColumn(page, 'shared');
      await shot(page, `${tag}-9-link-${c.laptop ? 'copied' : 'ready'}`);
    } finally { await context.close(); await browser.close(); }
  });
}

/** The chat list is at its newest: its last thing is inside the list's box, and nothing is left to scroll under it (stress.spec.ts's own check). */
const atNewest = (page: Page) => page.evaluate(() => {
  const list = document.querySelector('.chat');
  const last = list?.lastElementChild;
  if (!list || !last) return false;
  const [l, r] = [list.getBoundingClientRect(), last.getBoundingClientRect()];
  return r.height > 0 && r.bottom <= l.bottom + 1 && list.scrollHeight - list.scrollTop - list.clientHeight <= 32;
});
for (const laptop of [false, true]) {
  test(`${laptop ? 'laptop 1440x900' : 'phone 390x664'}: in a long chat the share line, and a friend's line and card, come up IN view (they are asked from the server after the chat is in), and the chat stays at its newest`, async ({ baseURL }) => {
    test.setTimeout(240_000);
    const size: Phone = laptop ? { name: 'Laptop 1440x900 (Chromium)', type: chromium, args: CHROME_ARGS, device: { viewport: { width: 1440, height: 900 } } } : phoneOf(664);
    const browser = await launch(size.type, { args: size.args });
    const { context, page } = await signedIn(browser, size, baseURL, `order-long-${laptop ? 'laptop' : 'phone'}-${Date.now()}@example.com`);
    try {
      await page.addLocatorHandler(page.locator('.view-choice-options'), async (d) => { await d.locator('.view-choice-option').first().click(); });
      const k = cards(page);
      // the share line: slowed on purpose, so it comes after the chat is drawn and at its newest
      await page.route((u) => /\/api\/projects\/[^/]+\/share$/.test(u.pathname), async (r) => { if (r.request().method() === 'GET') await new Promise((done) => setTimeout(done, 1200)); await r.continue(); });
      await track(page, 'en', 'Long road', { change: true, long: true });
      await expect(k.review.first()).toBeVisible({ timeout: 60_000 });
      await hearAgain(page);
      await expect(k.share.getByRole('button', { name: laptop ? 'Copy link' : 'Send link', exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(k.share, 'the share line is on screen, not under the fold').toBeInViewport({ ratio: 1 });
      await expect.poll(() => atNewest(page), { message: 'the chat is at its newest with the line in it' }).toBe(true);
      // a friend's version: its line and card come from the server after the chat is in, too
      await page.unroute((u) => /\/api\/projects\/[^/]+\/share$/.test(u.pathname));
      await page.route((u) => /\/api\/projects\/[^/]+\/share\/versions$/.test(u.pathname), async (r) => { await new Promise((done) => setTimeout(done, 1200)); await r.continue(); });
      await track(page, 'en', 'Long way back', { change: true, friend: true, long: true });
      await expect(k.review.first()).toBeVisible({ timeout: 60_000 });
      await expect(k.friend).toBeVisible({ timeout: 30_000 });
      await expect(k.friend, 'the friend\'s card is on screen, not under the fold').toBeInViewport({ ratio: 1 });
      await expect.poll(() => atNewest(page), { message: 'the chat is at its newest with the card in it' }).toBe(true);
      // a reader who scrolled up is left where they are: nothing jumps
      await page.evaluate(() => { document.querySelector('.chat')!.scrollTop = 0; });
      await page.waitForTimeout(600);
      expect(await page.evaluate(() => document.querySelector('.chat')!.scrollTop)).toBe(0);
    } finally { await context.close(); await browser.close(); }
  });
}

test('the share line\'s link opens the new public page, and "They can change it" is true: a friend with no account changes the default-named track and sends it back; the maker gets it', async ({ baseURL }) => {
  test.setTimeout(240_000);
  const size = phoneOf(844);
  const browser = await launch(size.type, { args: size.args });
  const email = `order-share-${Date.now()}@example.com`;
  const { context, page } = await signedIn(browser, size, baseURL, email);
  try {
    await stubLinkOut(context);
    await sql(`delete from rate_limits where key like 'shareTap%'`);
    const k = cards(page);
    // a track with three parts, so the friend's page has something to tap
    const TRACK = 'setcpm(30)\nconst drums = s("bd sd, hh*4").gain(.4)\nconst bass = note("c2 g2").s("sawtooth").gain(.2)\nconst lead = note("c4 e4 g4 e4").s("triangle").gain(.2)\nstack(drums, bass, lead)\n';
    const p = await post(page, '/api/projects', { name: 'Tavern night', code: TRACK });
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    const row = (await sql('select p.id from projects p join users u on u.id = p.owner_id where u.email = $1', [email]))[0].id as string;
    const now = Date.now();
    await sql('insert into chat_entries (project_id, role, body, created_at) values ($1, $2, $3, $4)', [row, 'user', JSON.stringify({ at: new Date(now - 60_000).toISOString(), text: 'softer drums' }), new Date(now - 60_000)]);
    await sql('insert into chat_entries (project_id, role, body, created_at) values ($1, $2, $3, $4)',
      [row, 'proposal', JSON.stringify({ at: new Date(now).toISOString(), id: `e2e-order-share-${now}`, lands: true, baseCode: TRACK, code: TRACK.replace('.gain(.4)', '.gain(.3)'), summary: ['softer drums'] }), new Date(now)]);
    await page.goto('/');
    await page.locator('.app').waitFor();
    await expect(k.review).toBeVisible({ timeout: 60_000 });
    await hearAgain(page);
    // the line says a friend can change it
    await expect(k.share.locator('.share-ask-text')).toHaveText('Send it to a friend. They can change it.');
    expect((await sql('select nickname from users where email = $1', [email]))[0].nickname).toBeNull();
    await k.share.getByRole('button', { name: 'Send link', exact: true }).click();
    await expect(k.shared).toBeVisible();
    const sheet = (await page.evaluate(() => (window as unknown as { __sheet: string[] }).__sheet));
    expect(sheet).toHaveLength(1);
    const link = sheet[0];
    expect(link).toMatch(/^http:\/\/localhost:\d+\/s\/[a-km-np-z2-9]{6}$/);
    const maker = (await sql('select nickname from users where email = $1', [email]))[0].nickname as string;
    expect(maker, 'the first share gave the account a default public name').toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+ \d{2,4}$/);

    // ---- the friend: no account, another browser.
    const friendCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, baseURL, reducedMotion: 'reduce' });
    const friend = await friendCtx.newPage();
    await friend.goto(new URL(link).pathname);
    await expect(friend.getByRole('heading', { level: 1 })).toHaveText('Tavern night');
    await expect(friend.locator('.pt-from')).toHaveText(`${maker} sent you this track. Change it and send it back.`);
    await expect(friend.getByRole('button', { name: 'Play', exact: true })).toBeInViewport({ ratio: 1 });
    await expect(friend.locator('.pt-rows .pt-row .pt-name strong')).toHaveText(['Drums', 'Bass', 'Lead', 'Tempo']);
    await expect(friend.getByRole('link', { name: /Continue with Google|Sign in/ })).toHaveCount(0);
    const send = friend.getByRole('button', { name: 'Send it back' });
    await expect(send).toBeDisabled();
    // one tap: the bass off. The change is theirs to send, with no sign-in
    await friend.getByRole('button', { name: 'Mute Bass' }).click();
    await expect(friend.getByRole('button', { name: 'Mute Bass' })).toHaveAttribute('aria-pressed', 'true');
    await expect(send).toBeEnabled();
    await send.click();
    await expect(friend.getByText(`Sent back to ${maker}`).first()).toBeVisible({ timeout: 60_000 });
    const versions = await sql('select v.code, v.user_id, v.notified_at from share_versions v join shares s on s.id = v.share_id where s.project_id = $1', [row]);
    expect(versions).toHaveLength(1);
    expect(versions[0].code).toContain('const bass = silence');
    expect(versions[0].user_id).toBeNull();
    expect(versions[0].notified_at).not.toBeNull();
    await friendCtx.close();

    // ---- the maker's next visit: the friend's line and card (the change's review is over, so the compare bar too) ----
    // as shared, the card says nothing about a change of the maker's own
    await page.goto('/');
    await page.locator('.app').waitFor();
    await expect(k.friend).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-friend-since]')).toHaveCount(0);
    // the maker changes the track after sharing it (a new line the friend's version does not hold): the card says so
    const slug = p.body.id as string;
    const present = `${TRACK.replace('.gain(.4)', '.gain(.3)')}// the maker's own change since\n`.replace('stack(drums, bass, lead)', 'stack(drums, bass, lead, note("g5").s("sine").gain(.1))');
    expect(await page.evaluate(async ([id, code]) => (await fetch(`/api/projects/${id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) })).status, [slug, present] as const)).toBe(200);
    await page.goto('/');
    await page.locator('.app').waitFor();
    await expect(k.friend).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.friend-line')).toHaveText('A friend changed your track and sent it back.');
    await expect(k.friendBar).toBeVisible();
    await expect(page.locator('[data-friend-since]')).toHaveText('Your track changed since you shared it. Keeping theirs replaces your present version; Undo and History bring it back.');
    await expectOnly(page, 'friend', 'the maker\'s next visit');
    await expectPhoneColumn(page, 'the maker\'s next visit');
  } finally { await context.close(); await browser.close(); }
});

for (const where of ['Saudi Arabia', 'elsewhere'] as const) {
  test(`a test member in ${where}: the banner and the ask card say ${where === 'Saudi Arabia' ? 'SAR 49 a month' : '$12 a month'}, and Keep Pro opens a checkout of that price with no free week`, async ({ baseURL }) => {
    test.setTimeout(180_000);
    // the address the server trusts (TRUST_PROXY=1; priceSar.spec.ts): 2.88.0.1 is in the bundled Saudi ranges, 8.8.8.8 is not
    const sa = where === 'Saudi Arabia';
    const size = phoneOf(844, { extraHTTPHeaders: { 'x-forwarded-for': sa ? '2.88.0.1' : '8.8.8.8' } });
    const browser = await launch(size.type, { args: size.args });
    const email = `order-price-${sa ? 'sa' : 'out'}-${Date.now()}@example.com`;
    const { context, page } = await signedIn(browser, size, baseURL, email);
    try {
      const k = cards(page);
      const price = sa ? 'SAR 49' : '$12';
      const testId = await inTest(browser, baseURL, email, new Date(Date.now() + 9 * DAY));
      await track(page, 'en', 'Tavern night', {});
      await expect(k.banner).toBeVisible();
      await expect(k.banner).toContainText(`After that, Pro is ${price} a month, only if you choose it.`);
      await expect(k.banner).not.toContainText(sa ? '$12' : 'SAR');
      await shot(page, `price-${sa ? 'sa' : 'elsewhere'}-1-banner`);
      // the end day: the ask card, the same price
      await moveEnd(testId, new Date(Date.now() + 6 * HOUR));
      await page.reload();
      await page.locator('.app').waitFor();
      await expect(k.ask).toBeVisible();
      await expect(k.ask).toContainText(sa ? 'Keep Pro for SAR 49 a month, VAT included.' : 'Keep Pro for $12 a month.');
      await expect(k.ask).not.toContainText(sa ? '$12' : 'SAR');
      const keep = k.ask.getByRole('button', { name: `Keep Pro, ${price} a month`, exact: true });
      await expect(keep).toBeVisible();
      await expectOnly(page, 'ask', 'the end day');
      await expectPhoneColumn(page, 'the end day');
      await shot(page, `price-${sa ? 'sa' : 'elsewhere'}-2-ask`);
      // Keep Pro: the fake Polar's checkout page, in that currency, with no trial (the test was the free time)
      await keep.click();
      await page.waitForURL(new RegExp(`^http://127\\.0\\.0\\.1:${polarPort}/checkout/`), { timeout: 30_000 });
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Shawarma Pro');
      await expect(page.locator('body')).toContainText(sa ? /SAR\s?49/ : '$12.00 / month');
      await expect(page.locator('body')).not.toContainText(sa ? '$12' : 'SAR');
      await expect(page.getByText(/free trial/i)).toHaveCount(0);
      await expect(page.getByRole('button', { name: /Start trial/ })).toHaveCount(0);
      await expect.poll(async () => (await sql(`select 1 from test_members where test_id = $1 and keep_pro_at is not null`, [testId])).length).toBe(1);
    } finally { await context.close(); await browser.close(); }
  });
}

test('the owner\'s Free Pro offers warn before an offer starts when the day\'s budget for everyone not paying is lower than a test\'s own pool, with the two numbers', async ({ baseURL }) => {
  const size: Phone = { name: 'Laptop 1440x900 (Chromium)', type: chromium, args: CHROME_ARGS, device: { viewport: { width: 1440, height: 900 } } };
  const browser = await launch(size.type, { args: size.args });
  const owner = await signedIn(browser, size, baseURL, ADMIN);
  try {
    const warning = owner.page.getByTestId('test-pool-warning');
    // (signing in set the budget high for the specs' own replies: here the seeded $5, then room)
    await sql(`update daily_budgets set daily_usd = 5 where pool = 'global'`);
    await owner.page.goto('/admin/free-pro');
    await expect(warning).toBeVisible();
    await expect(warning).toContainText('The day’s budget for everyone not paying is $5.00. An offer’s own budget is $10.00 a day.');
    await expect(warning.getByRole('link', { name: 'Open AI spending' })).toHaveAttribute('href', '/admin/ai-spending');
    await sql(`update daily_budgets set daily_usd = 40 where pool = 'global'`);
    await owner.page.reload();
    await expect(owner.page.getByRole('heading', { name: 'New offer' })).toBeVisible();
    await expect(warning).toHaveCount(0);
  } finally { await owner.context.close(); await browser.close(); }
});
