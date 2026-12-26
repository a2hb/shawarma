// "Pass the track". A friend opens a shared track and, with NO sign-in and NO AI, taps: mutes a part, swaps a sound,
// moves the tempo, hearing each tap at once; "Send it back" stores the tapped track as their one version and shows
// "Sent back to <maker>". The maker, on their next visit, has a dot on the track in My tracks, a quiet line and a
// card in the track's chat, hears Before / Theirs (both versions side by side on a laptop, a bar on the message box
// on a phone) and picks Keep mine or Keep theirs; Keep theirs is a new version that History shows and Undo takes
// back, and it costs no free change. Against the production build, with the fake Google, on a phone (390x844) and a
// laptop (1440x900), in English and Arabic. SHOTS_DIR saves the screens.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { databaseUrl, oidcPort, prodDbName, prodUrl } from './env';
import { openPanel } from '../e2e/panels';

/** The Player view, by the panel's way back (two panels). With a friend's version waiting, the Player's place holds the
 *  two versions side by side (no "Player" region then), so this waits for the way back to go, not for the player. */
async function toPlayer(page: Page) {
  const back = page.locator('.panel-back-button', { hasText: /^Player$/ });
  if (await back.isVisible()) await back.click();
  await expect(back).toHaveCount(0);
}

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
/** A screenshot of the window, or (`fullPage`, the public page) of the whole page: it scrolls inside .song-page. */
async function shoot(page: Page, name: string, fullPage = false) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  const size = page.viewportSize()!;
  if (fullPage) await page.setViewportSize({ width: size.width, height: Math.max(size.height, await page.locator('.song-page').evaluate((el) => el.scrollHeight)) });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
  if (fullPage) await page.setViewportSize(size);
}

const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36';
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: ANDROID, baseURL: prodUrl };
const LAPTOP = { viewport: { width: 1440, height: 900 }, baseURL: prodUrl };

// the fake AI knows "Make it faster" on a track that says setcpm(30) (server/src/index.ts)
const TRACK = `setcpm(30)
const drums = s("bd sd, hh*4").gain(.4)
const bass = note("c2 g2").s("sawtooth").gain(.2)
const lead = note("c4 e4 g4 e4").s("triangle").gain(.2)
arrange(
  [2, drums],                       // intro
  [2, stack(drums, bass)],          // groove
  [4, stack(drums, bass, lead)],    // full
)
`;
// the friend's taps in these tests: the lead plays a square synth, the bass is off, 130 BPM
const TAPPED = TRACK.replace('setcpm(30)', 'setcpm(130/4)').replace('const bass = note("c2 g2").s("sawtooth").gain(.2)', 'const bass = silence').replace('.s("triangle")', '.s("square")');
const NAME = 'Tavern night';
const MAKER = 'Quiet Fox 27';

// room for the one typed change of this spec (the specs before it used some of the visitors' day), and the seeded budgets again after
let budgets: { pool: string; daily_usd: string }[] = [];
test.beforeAll(async () => {
  budgets = await prodSql(`select pool, daily_usd from daily_budgets where pool in ('visitor', 'global')`);
  await prodSql(`update daily_budgets set daily_usd = 50 where pool in ('visitor', 'global')`);
});
test.afterAll(async () => {
  for (const b of budgets) await prodSql('update daily_budgets set daily_usd = $2 where pool = $1', [b.pool, b.daily_usd]);
});
// every browser here is 127.0.0.1: the address's sends of the day start again for each test; the nickname is free again
test.beforeEach(async () => {
  await prodSql(`delete from rate_limits where key like 'shareTap%' or key like 'tryChangeIp:%' or key like 'shareReport:%'`);
  await prodSql('update users set nickname = null where nickname = $1', [MAKER]);
});

/** A maker's account with one shared track and a second, newer track (so the app opens on the other one). */
async function sharedTrack(browser: Browser, opts: { nickname?: string | null; context?: object } = {}) {
  const ctx = await browser.newContext(opts.context ?? LAPTOP);
  const page = await ctx.newPage();
  await page.goto('/');
  await page.getByRole('link', { name: /Continue with Google/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  const email = `maker-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('textbox', { name: 'Name' }).fill('Maker Person');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
  await page.waitForURL((u) => u.origin === prodUrl);
  const nickname = opts.nickname === undefined ? MAKER : opts.nickname;
  const made = await page.evaluate(async ({ name, code, nickname }) => {
    const call = async (url: string, method: string, body: unknown) => {
      const r = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      if (!r.ok) throw new Error(`${method} ${url}: ${r.status} ${await r.text()}`);
      return r.json();
    };
    const project = await call('/api/projects', 'POST', { name, code });
    if (nickname) await call('/api/account/nickname', 'PUT', { nickname });
    const share = (await call(`/api/projects/${project.id}/share`, 'POST', nickname ? {} : { noNickname: true })).share;
    const other = await call('/api/projects', 'POST', { name: 'Desert night drive', code: 'setcpm(30)\ns("bd sd")\n' });
    return { id: share.id as string, slug: project.id as string, other: other.id as string };
  }, { name: NAME, code: TRACK, nickname });
  return { ...made, email, maker: page, makerCtx: ctx };
}
const versions = (id: string) => prodSql('select id, request, code, taps, tries, cost_usd::float8 as cost, user_id, decision, seen_at, notified_at from share_versions where share_id = $1 order by created_at', [id]);
const usage = async () => (await prodSql('select count(*)::int as n from usage_events'))[0].n as number;
/** The maker's track as it is saved now (by its share: a slug is one maker's own). */
const project = async (shareId: string) => (await prodSql('select p.code from projects p join shares s on s.project_id = p.id where s.id = $1', [shareId]))[0].code as string;
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
const api = (page: Page, url: string) => page.evaluate(async (u) => (await fetch(u)).json(), url);

/** The friend taps on the track's page: plays it, swaps the lead's sound, mutes the bass, moves the tempo to 130. */
async function tapAndSend(page: Page, id: string, w: { play: string; stop: string; muteBass: string; soundOfLead: string; tempo: string; send: string }) {
  const prechecks: unknown[] = [];
  page.on('request', (r) => { if (r.url().endsWith(`/api/shares/${id}/taps/precheck`)) prechecks.push(r.postDataJSON()); });
  await page.getByRole('button', { name: w.play, exact: true }).click();
  await expect(page.getByRole('button', { name: w.stop, exact: true })).toBeVisible({ timeout: 60_000 });
  // each tap is heard at once: the track plays on with it (its own code went through the pre-flight check, as taps)
  await page.getByRole('combobox', { name: w.soundOfLead }).selectOption('square');
  await expect.poll(() => prechecks.length).toBe(1);
  expect(prechecks[0]).toEqual({ taps: { muted: [], sounds: { 'const:lead': 'square' }, tempo: null } });
  await page.getByRole('button', { name: w.muteBass }).click();
  await expect(page.getByRole('button', { name: w.muteBass })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => prechecks.length).toBe(2);
  // the tempo, by the keyboard (ten steps of 1 BPM); the last place of the slider is what plays
  await page.getByRole('slider', { name: w.tempo }).focus();
  for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowRight');
  await expect.poll(() => prechecks.at(-1)).toEqual({ taps: { muted: ['const:bass'], sounds: { 'const:lead': 'square' }, tempo: 130 } });
  await expect(page.getByRole('button', { name: w.stop, exact: true })).toBeVisible();
  return prechecks;
}

test('a phone friend taps, hears and sends back with no sign-in and no AI; the maker on a laptop sees the dot, the line and both versions, keeps theirs, History shows it, Undo takes it back', async ({ browser }) => {
  const { id, maker, makerCtx } = await sharedTrack(browser);
  const ctx = await browser.newContext({ ...PHONE, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.goto(`/s/${id}`);
  // ---- the friend's page: who sent it, Play, a row per part with Mute and a sound, the tempo, Send it back ----
  await expect(page.locator('.pt-from')).toHaveText(`${MAKER} sent you this track. Change it and send it back.`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(NAME);
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeInViewport({ ratio: 1 });
  const rows = page.locator('.pt-rows .pt-row');
  await expect(rows.locator('.pt-name strong')).toHaveText(['Drums', 'Bass', 'Lead', 'Tempo']);
  await expect(rows.locator('.pt-name span')).toHaveText(['as sent', 'as sent', 'as sent']);
  await expect(page.locator('.pt-tempo .pt-name b')).toHaveText('120 BPM');
  await expect(page.getByRole('combobox', { name: 'Sound of Drums' }).locator('option')).toHaveText(['Classic drums', '808 drums', '909 drums']);
  await expect(page.getByRole('combobox', { name: 'Sound of Lead' })).toHaveValue('triangle');
  const send = page.getByRole('button', { name: 'Send it back' });
  await expect(send).toBeDisabled();
  await expect(page.locator('.pt-sum')).toHaveText('You hear each tap at once.');
  await expect(page.locator('.song-actions.stack .btn')).toHaveText(['Send it back', 'Or type one change']);
  await expect(page.getByText(`No sign-in. ${MAKER} gets a message with both versions.`)).toBeVisible();
  await expect(page.locator('.pt-own a')).toHaveText('Make your own');
  // big enough for a thumb
  for (const el of [page.getByRole('button', { name: 'Mute Bass' }), page.locator('.pt-row .swap').first(), send, page.getByRole('slider', { name: 'Tempo' }), page.locator('.pt-own a')]) {
    expect((await el.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await noSideScroll(page);
  await shoot(page, 'phone-en-1-tap-controls', true);
  const before = await usage();
  await tapAndSend(page, id, { play: 'Play', stop: 'Stop', muteBass: 'Mute Bass', soundOfLead: 'Sound of Lead', tempo: 'Tempo', send: 'Send it back' });
  await expect(rows.locator('.pt-name span')).toHaveText(['as sent', 'off', 'now square synth']);
  await expect(page.getByRole('button', { name: 'Mute Bass' })).toHaveText('Muted');
  await expect(page.locator('.pt-tempo .pt-name b')).toHaveText('130 BPM');
  await expect(page.locator('.pt-sum')).toHaveText('You hear each tap at once. Your changes: square synth in place of lead, bass off, faster.');
  await noSideScroll(page);
  await shoot(page, 'phone-en-2-tapped', true);
  // nothing is stored by tapping
  expect(await versions(id)).toHaveLength(0);
  await expect(send).toBeEnabled();
  await send.click();
  // ---- "Sent back": their version plays, its link, Make your own ----
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Sent back to ${MAKER}`, { timeout: 30_000 });
  await expect(page.locator('.pt-done p')).toHaveText('They get a message with both versions: before, and yours.');
  const [row] = await versions(id);
  expect(row).toMatchObject({ code: TAPPED, request: '', tries: 0, cost: 0, user_id: null, decision: null, seen_at: null, taps: { muted: ['const:bass'], sounds: { 'const:lead': 'square' }, tempo: 130 } });
  expect(row.notified_at).not.toBeNull();
  await expect(page).toHaveURL(new RegExp(`/s/${id}/v/${row.id}$`));
  const mine = page.locator('.pt-mine');
  await expect(mine.locator('.song-title strong')).toHaveText(`${NAME}, your version`);
  await expect(mine.locator('.song-title span')).toHaveText('Square synth in place of lead · bass off · 130 BPM');
  await expect(mine.locator('.player-lane-name')).toHaveText(['Drums', 'Bass', 'Lead']);
  await expect(mine.locator('.player-lane.is-off .player-badge')).toHaveText('Off');
  await expect(mine.locator('.player-lane.is-changed .player-badge')).toHaveText('Changed');
  await expect(page.locator('.pt-link span')).toHaveText(`${prodUrl.replace('http://', '')}/s/${id}/v/${row.id}`);
  await expect(page.locator('.pt-link').getByRole('button', { name: 'Copy link' })).toBeVisible();
  await expect(page.locator('.song-actions.stack .btn-primary')).toHaveText('Make your own');
  await expect(page.getByText('Free. No sign-up for your first track.')).toBeVisible();
  // it plays on: the friend still hears their version
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible({ timeout: 30_000 });
  // no AI, no money, no account, and none of the address's free AI changes
  expect(await usage()).toBe(before);
  expect(await prodSql(`select 1 from rate_limits where key like 'tryChangeIp:%' and count > 0`)).toHaveLength(0);
  expect((await ctx.cookies()).some((c) => /session/i.test(c.name))).toBe(false);
  await noSideScroll(page);
  await shoot(page, 'phone-en-3-sent-back', true);
  // a reload stays on it; the track's own page offers no second change of either kind
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Sent back to ${MAKER}`);
  await page.goto(`/s/${id}`);
  await expect(page.getByRole('link', { name: 'Hear your version' })).toBeVisible();
  await expect(page.locator('.pt-rows')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Send it back' })).toHaveCount(0);
  await ctx.close();

  // ---- the maker's next visit, on a laptop: the dot in My tracks, then the line, the card and both versions ----
  await maker.goto('/');
  await maker.locator('.app').waitFor();
  const item = maker.locator('.project-item', { hasText: NAME });
  await expect(item.locator('.friend-dot')).toBeVisible({ timeout: 30_000 });
  await expect(maker.locator('.project-item', { hasText: 'Desert night drive' }).locator('.friend-dot')).toHaveCount(0);
  await shoot(maker, 'laptop-en-4-dot-in-my-tracks');
  await item.click();
  const card = maker.locator('[data-friend-card]');
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(maker.locator('.friend-line')).toHaveText('A friend changed your track and sent it back.');
  await expect(card.locator('.diffcard-title')).toHaveText(`A friend sent ${NAME} back`);
  await expect(card.locator('.pill')).toHaveText('New');
  await expect(card.locator('.diff-summary li')).toHaveText(['square synth in place of lead', 'bass off', 'faster: 130 BPM (was 120)']);
  // seen: the dot goes
  await expect(item.locator('.friend-dot')).toHaveCount(0);
  expect((await versions(id))[0].seen_at).not.toBeNull();
  // the Code view (a laptop's first view): the choice alone, over the code
  const over = maker.locator('.code-tab > .friend-choice');
  await expect(over.getByRole('button')).toHaveText(['Before', 'Theirs', 'Keep mine', 'Keep theirs', 'Later', 'Report']);
  await expect(maker.locator('.friend-compare')).toHaveCount(0);
  await shoot(maker, 'laptop-en-5a-code-view-choice');
  // the Player view: both versions side by side
  await toPlayer(maker);
  const side = maker.locator('.friend-compare');
  await expect(side.locator('.player-meta')).toHaveText('A friend sent it back2 versions, side by side');
  await expect(side.locator('.ver')).toHaveCount(2);
  const [mineVer, theirVer] = [side.locator('.ver[data-ver="mine"]'), side.locator('.ver[data-ver="theirs"]')];
  await expect(mineVer.locator('.ver-head strong')).toHaveText('Before');
  await expect(mineVer.locator('.ver-head span')).toHaveText('Yours · 120 BPM');
  await expect(theirVer.locator('.ver-head strong')).toHaveText('Theirs');
  await expect(theirVer.locator('.ver-head span')).toHaveText('A friend · 130 BPM');
  await expect(mineVer.locator('.player-lane-name')).toHaveText(['Drums', 'Bass', 'Lead']);
  await expect(theirVer.locator('.player-lane.is-off .player-lane-name')).toHaveText('Bass');
  await expect(theirVer.locator('.player-lane.is-changed .player-lane-name')).toHaveText('Lead');
  // the two cards stand beside each other
  const [a, b] = [(await mineVer.boundingBox())!, (await theirVer.boundingBox())!];
  expect(Math.abs(a.y - b.y)).toBeLessThan(2);
  expect(b.x).toBeGreaterThan(a.x + a.width - 1);
  const choice = side.locator('.friend-choice');
  await expect(choice.locator('strong')).toHaveText(`A friend’s version of ${NAME}`);
  await expect(choice.getByRole('button')).toHaveText(['Before', 'Theirs', 'Keep mine', 'Keep theirs', 'Later', 'Report']);
  await shoot(maker, 'laptop-en-5-both-versions');
  // Theirs plays the friend's version, Before the maker's own; nothing is saved by listening
  await choice.getByRole('button', { name: 'Theirs', exact: true }).click();
  await expect(theirVer).toHaveClass(/\bon\b/, { timeout: 60_000 });
  await expect(theirVer.locator('.ver-head span')).toHaveText('A friend · 130 BPM · playing');
  await expect(theirVer.locator('.player-playhead')).toBeVisible({ timeout: 30_000 });
  await expect(choice.locator('.friend-choice-text span').first()).toContainText('Playing theirs. Your own version is safe.');
  await shoot(maker, 'laptop-en-6-theirs-playing');
  await choice.getByRole('button', { name: 'Before', exact: true }).click();
  await expect(mineVer).toHaveClass(/\bon\b/, { timeout: 30_000 });
  await expect(theirVer).not.toHaveClass(/\bon\b/);
  expect(await project(id)).toBe(TRACK);
  // Keep theirs: a new version of the maker's track, with no AI and no free change used
  const taste = async () => (await prodSql('select free_taste_replies as n from users where id = (select owner_id from shares where id = $1)', [id]))[0].n as number;
  const [tasteBefore, usageBefore] = [await taste(), await usage()];
  await choice.getByRole('button', { name: 'Keep theirs' }).click();
  const done = maker.locator('.friend-done');
  await expect(done).toContainText('You kept the friend’s version. Yours is in History.', { timeout: 30_000 });
  await expect(card).toHaveCount(0);
  await expect(side).toHaveCount(0);
  expect(await project(id)).toBe(TAPPED);
  expect(await taste()).toBe(tasteBefore);
  expect(await usage()).toBe(usageBefore);
  expect((await versions(id))[0]).toMatchObject({ decision: 'theirs' });
  // the friend's version stays at its own address
  expect((await maker.request.get(`/api/shares/${id}/versions/${row.id}`)).status()).toBe(200);
  // History shows it, on top of the maker's own
  await openPanel(maker, 'History');
  const list = maker.locator('.version-list .version-item');
  await expect(list).toHaveCount(2);
  await expect(list.nth(0).locator('.version-label')).toHaveText('A friend’s version');
  await expect(list.nth(1).locator('.version-label')).toHaveText('Created');
  await shoot(maker, 'laptop-en-7-kept-theirs-history');
  // Undo: the maker's own version is back, as a new version
  await done.getByRole('button', { name: 'Undo' }).click();
  await expect(done).toHaveText('Your version is back.', { timeout: 30_000 });
  expect(await project(id)).toBe(TRACK);
  await expect(list).toHaveCount(3);
  await expect(list.nth(0).locator('.version-label')).toHaveText('Back to my version');
  await shoot(maker, 'laptop-en-8-undone');
  await makerCtx.close();
});

test('Arabic, right to left: the friend taps and sends back; the maker on a phone hears Before / Theirs in the bar on the message box and keeps their own', async ({ browser }) => {
  const { id, makerCtx } = await sharedTrack(browser);
  const ctx = await browser.newContext({ ...PHONE, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.goto(`/ar/s/${id}`);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('.pt-from')).toHaveText(`${MAKER} أرسل لك هاللحن. عدّله ورجّعه له.`);
  const rows = page.locator('.pt-rows .pt-row');
  await expect(rows.locator('.pt-name strong')).toHaveText(['طبول', 'باص', 'ليد', 'السرعة']);
  // right to left: the part's name starts at the right, its buttons are to its left
  const nameBox = (await rows.nth(1).locator('.pt-name').boundingBox())!;
  const muteBox = (await page.getByRole('button', { name: 'اكتم باص' }).boundingBox())!;
  expect(nameBox.x).toBeGreaterThan(muteBox.x);
  await noSideScroll(page);
  await shoot(page, 'phone-ar-1-tap-controls', true);
  await tapAndSend(page, id, { play: 'شغّل', stop: 'وقّف', muteBass: 'اكتم باص', soundOfLead: 'صوت ليد', tempo: 'السرعة', send: 'رجّعه لصاحبه' });
  await expect(rows.locator('.pt-name span')).toHaveText(['مثل ما وصلك', 'مطفي', 'صار سنث مربّع']);
  await expect(page.locator('.pt-sum')).toHaveText('تسمع كل ضغطة على طول. تعديلاتك: سنث مربّع بدل ليد، باص مطفي، أسرع.');
  await shoot(page, 'phone-ar-2-tapped', true);
  await page.getByRole('button', { name: 'رجّعه لصاحبه' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`رجع اللحن لـ ${MAKER}`, { timeout: 30_000 });
  await expect(page.locator('.pt-mine .song-title strong')).toHaveText(`نسختك من ${NAME}`);
  await expect(page.locator('.pt-mine .player-lane.is-off .player-badge')).toHaveText('مطفي');
  await expect(page.locator('.song-actions.stack .btn-primary')).toHaveText('سوّ لحنك');
  await expect(page).toHaveURL(new RegExp(`/ar/s/${id}/v/[a-z0-9]{12}$`));
  await noSideScroll(page);
  await shoot(page, 'phone-ar-3-sent-back', true);
  await ctx.close();

  // ---- the maker, on a phone, in Arabic ----
  const state = await makerCtx.storageState();
  await makerCtx.close();
  const phoneCtx = await browser.newContext({ ...PHONE, reducedMotion: 'reduce', storageState: state });
  const maker = await phoneCtx.newPage();
  await maker.goto('/ar');
  await maker.locator('.app').waitFor();
  // My tracks: the dot is on the track a friend changed
  await maker.getByRole('button', { name: 'ألحاني' }).first().click();
  const trackRow = maker.locator('.phone-track-row', { hasText: NAME });
  await expect(trackRow.locator('.friend-dot')).toBeVisible({ timeout: 30_000 });
  await shoot(maker, 'phone-ar-4-dot-in-my-tracks');
  await trackRow.click();
  await expect(maker.locator('.friend-line')).toHaveText('صديق عدّل لحنك ورجّعه لك.', { timeout: 30_000 });
  const card = maker.locator('[data-friend-card]');
  await expect(card.locator('.track-card-text strong')).toHaveText(`نسخة صديق من ${NAME}`);
  await expect(card.locator('.track-card-text span').first()).toHaveText('رجع لك · سنث مربّع بدل ليد · باص مطفي · \u2066130 BPM\u2069');
  const bar = maker.locator('.friend-bar');
  await expect(bar.locator('.player-change-text strong')).toHaveText('نسخة صديق');
  await expect(bar.locator('.player-change-text span')).toHaveText('نسختك محفوظة.');
  await expect(bar.locator('.segmented button')).toHaveText(['قبل', 'نسخته']);
  await expect(bar.locator('.player-change-actions .btn')).toHaveText(['خلّ نسختي', 'خلّ نسخته']);
  for (const el of await bar.getByRole('button').all()) expect((await el.boundingBox())!.height, await el.innerText()).toBeGreaterThanOrEqual(44);
  // nothing plays yet: neither side is marked; the bar keeps the More button the play bar had
  await expect(bar.locator('.segmented button[aria-pressed="true"]')).toHaveCount(0);
  await expect(bar.locator('.play-bar-more')).toBeVisible();
  // the bar sits on the message box
  expect((await bar.boundingBox())!.y).toBeLessThan((await maker.locator('.composer-box').boundingBox())!.y);
  await noSideScroll(maker);
  await shoot(maker, 'phone-ar-5-friend-bar');
  await bar.locator('.segmented').getByRole('button', { name: 'نسخته' }).click();
  await expect(bar.locator('.player-change-text span')).toHaveText('تشتغل نسخته. نسختك محفوظة.', { timeout: 60_000 });
  await shoot(maker, 'phone-ar-6-theirs-playing');
  await bar.locator('.segmented').getByRole('button', { name: 'قبل' }).click();
  await expect(bar.locator('.player-change-text span')).toHaveText('تشتغل نسختك، مثل ما كانت.', { timeout: 30_000 });
  await bar.getByRole('button', { name: 'خلّ نسختي' }).click();
  await expect(maker.locator('.friend-done')).toHaveText('خلّيت نسختك.', { timeout: 30_000 });
  await expect(bar).toHaveCount(0);
  await expect(card).toHaveCount(0);
  expect(await project(id)).toBe(TRACK);
  expect((await versions(id))[0]).toMatchObject({ decision: 'mine' });
  await shoot(maker, 'phone-ar-7-kept-mine');
  await phoneCtx.close();
});

test('a laptop friend (1440x900); several friends: a short list, newest first; a friend\'s typed words never reach the maker; Later, Report, and the maker\'s own phone bar in English', async ({ browser }) => {
  const { id, slug, maker, makerCtx } = await sharedTrack(browser, { nickname: null });
  // friend 1, on a laptop, by taps
  const one = await (await browser.newContext(LAPTOP)).newPage();
  await one.goto(`/s/${id}`);
  await expect(one.locator('.pt-from')).toHaveText('Change this track and send it back.');
  await expect(one.locator('.pt-rows')).toBeInViewport({ ratio: 1 });
  await expect(one.getByRole('button', { name: 'Send it back' })).toBeInViewport({ ratio: 1 });
  await one.getByRole('combobox', { name: 'Sound of Drums' }).selectOption('kit808');
  await expect(one.locator('.pt-sum')).toHaveText('You hear each tap at once. Your changes: 808 drums in place of classic drums.');
  await shoot(one, 'laptop-en-1-tap-controls');
  await one.getByRole('button', { name: 'Send it back' }).click();
  await expect(one.getByRole('heading', { level: 1 })).toHaveText('Sent back to the maker', { timeout: 30_000 });
  await shoot(one, 'laptop-en-2-sent-back');
  await one.context().close();
  // friend 2 types a change in words (the fake AI makes it faster), with markup in it
  const two = await (await browser.newContext(PHONE)).newPage();
  await two.goto(`/s/${id}`);
  await two.getByRole('button', { name: 'Or type one change' }).click();
  await two.getByRole('textbox', { name: 'Your change' }).fill('<img src=x onerror="window.__xss=1"> Make it faster');
  await two.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(two.locator('.sent-card')).toBeVisible({ timeout: 45_000 });
  await two.context().close();
  expect(await versions(id)).toHaveLength(2);

  await maker.goto('/');
  await maker.locator('.app').waitFor();
  await maker.locator('.project-item', { hasText: NAME }).click();
  const card = maker.locator('[data-friend-card]');
  await expect(card).toBeVisible({ timeout: 30_000 });
  // the newest first: the typed one, described by what differs, never by the friend's words
  const picks = card.locator('.friend-list button');
  await expect(picks).toHaveCount(2);
  await expect(picks.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await expect(picks.nth(1)).toContainText('808 drums in place of classic drums');
  await expect(maker.getByText('onerror')).toHaveCount(0);
  expect(await maker.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
  expect(JSON.stringify(await api(maker, `/api/projects/${slug}/share/versions`))).not.toContain('onerror');
  await shoot(maker, 'laptop-en-3-two-friends');
  await toPlayer(maker);
  // the other friend's version can be picked; the compare follows
  await picks.nth(1).click();
  await expect(maker.locator('.friend-compare .ver[data-ver="theirs"] .player-lane.is-changed .player-lane-name')).toHaveText('Drums');
  // Later: the compare steps aside for this visit and the player is back; the card offers it again
  await maker.locator('.friend-choice').getByRole('button', { name: 'Later' }).click();
  await expect(maker.locator('.friend-compare')).toHaveCount(0);
  await expect(maker.locator('.player .player-play').first()).toBeVisible();
  await card.getByRole('button', { name: 'Compare the two versions' }).click();
  await expect(maker.locator('.friend-compare')).toBeVisible();
  // Report: it leaves the list, the other stays; nothing of the maker's track changes
  await maker.locator('.friend-choice').getByRole('button', { name: 'Report' }).click();
  await expect(maker.locator('.friend-done')).toHaveText('Reported. It is off your list.', { timeout: 30_000 });
  await expect(card.locator('.friend-list')).toHaveCount(0);
  await expect(card).toBeVisible();
  expect(await project(id)).toBe(TRACK);
  expect((await versions(id)).map((v) => v.decision).sort()).toEqual(['reported', null].sort());
  // the same maker on a phone, in English: the bar on the message box
  const state = await makerCtx.storageState();
  await makerCtx.close();
  const phoneCtx = await browser.newContext({ ...PHONE, reducedMotion: 'reduce', storageState: state });
  const phone = await phoneCtx.newPage();
  await phone.goto('/');
  await phone.locator('.app').waitFor();
  await phone.getByRole('button', { name: 'My tracks' }).first().click();
  await phone.locator('.phone-track-row', { hasText: NAME }).click();
  const bar = phone.locator('.friend-bar');
  await expect(bar).toBeVisible({ timeout: 30_000 });
  await expect(phone.locator('.friend-line')).toHaveText('A friend changed your track and sent it back.');
  await expect(bar.locator('.segmented button')).toHaveText(['Before', 'Theirs']);
  // Later puts the bar away (the play bar is back); the card in the chat brings it back
  await bar.getByRole('button', { name: 'Later' }).click();
  await expect(bar).toHaveCount(0);
  await expect(phone.locator('.play-bar')).toBeVisible();
  await phone.locator('[data-friend-card] .track-card').click();
  await expect(bar).toBeVisible();
  await bar.locator('.segmented').getByRole('button', { name: 'Theirs' }).click();
  await expect(bar.locator('.player-change-text span')).toHaveText('Playing theirs. Your own version is safe.', { timeout: 60_000 });
  await noSideScroll(phone);
  await shoot(phone, 'phone-en-4-friend-bar-theirs');
  // Keep theirs on the phone: the fake AI's faster track is the maker's now
  await bar.getByRole('button', { name: 'Keep theirs' }).click();
  await expect(phone.locator('.friend-done')).toContainText('You kept the friend’s version.', { timeout: 30_000 });
  expect(await project(id)).not.toBe(TRACK);
  await shoot(phone, 'phone-en-5-kept-theirs');
  await phoneCtx.close();
});
