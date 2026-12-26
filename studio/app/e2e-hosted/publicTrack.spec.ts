// The public page of a shared track, player first. A friend opens /s/<id>: Play is the largest thing, the track's
// parts are drawn as blocks with a line that moves while it plays, "Make your own" is the main button, and "Change
// it and send it back" opens a box on the page where one change is made with NO sign-in, once per visitor per track.
// After it the friend hears their version, sees "Sent to the maker" and gets a link to it; the maker's track is
// never changed. The code sits behind "See how it is made"; "Report this track" still works. Against the production
// build (the page's head is the server's), with the fake AI and the fake Google, on a phone (390x844 and 390x664)
// and a laptop (1440x900), in English and Arabic. SHOTS_DIR saves the screens for review.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Browser, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { databaseUrl, oidcPort, prodDbName, prodUrl } from './env';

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
/** A screenshot of the window, or (`fullPage`) of the whole page: the page scrolls inside .song-page, so the window is made as tall as it for the shot. */
async function shoot(page: Page, name: string, fullPage = false) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  const size = page.viewportSize()!;
  if (fullPage) await page.setViewportSize({ width: size.width, height: Math.max(size.height, await page.locator('.song-page').evaluate((el) => el.scrollHeight)) });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
  if (fullPage) await page.setViewportSize(size);
}
const toTop = (page: Page) => page.locator('.song-page').evaluate((el) => el.scrollTo(0, 0));

const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36';
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: ANDROID, baseURL: prodUrl };
const SHORT_PHONE = { ...PHONE, viewport: { width: 390, height: 664 } };
const LAPTOP = { viewport: { width: 1440, height: 900 }, baseURL: prodUrl };

// the fake AI knows this track: "Make it faster" raises its tempo, and "e2e:parts" changes the drums, swaps the bass
// for a lead and adds an outro (server/src/index.ts)
const TRACK = `setcpm(30)
const drums = s("bd sd")
const bass = note("c2 g2").s("sawtooth").gain(.2)
arrange(
  [2, drums],                 // intro
  [2, stack(drums, bass)],    // groove
)
`;
const NAME = 'Tavern night';
const MAKER = 'Quiet Fox 27';

const WORDS = {
  en: {
    path: '', dir: 'ltr', by: `by ${MAKER}`, withAi: 'Made in Shawarma, with AI.', make: 'Make your own', change: 'Or type one change', box: 'Change it and send it back',
    send: 'Send it back', tempo: 'Tempo', hint: `No sign-in. ${MAKER} gets a message with both versions.`, free: 'Your first change is free. No sign-in.', chips: ['Faster', 'Add bass', 'Darker'],
    yours: `your version of a track by ${MAKER}`, ownLink: 'Your version has its own link', copy: 'Copy link', sent: 'Sent to the maker.',
    used: 'Your free change is used. Sign up to keep this version and change it more. You get 5 free changes a week.', keep: 'Keep my version', newTrack: 'Make a new track',
    how: 'See how it is made', report: 'Report this track', play: 'Play', stop: 'Stop', sections: 'Sections', lanes: ['Drums', 'Bass'],
  },
  ar: {
    path: '/ar', dir: 'rtl', by: `من ${MAKER}`, withAi: 'انسوى في شاورما، بالذكاء الاصطناعي.', make: 'سوّ لحنك', change: 'أو اكتب تعديل واحد', box: 'عدّله ورجّعه لصاحبه',
    send: 'رجّعه لصاحبه', tempo: 'السرعة', hint: `بدون تسجيل دخول. توصل ${MAKER} رسالة فيها النسختين.`, free: 'أول تعديل ببلاش. بدون تسجيل دخول.', chips: ['أسرع', 'زيد الباص', 'أغمق'],
    yours: `نسختك من لحن سوّاه ${MAKER}`, ownLink: 'نسختك لها رابطها', copy: 'انسخ الرابط', sent: 'انرسلت لصاحب اللحن.',
    used: 'خلص تعديلك المجاني. سجّل عشان تحتفظ بهالنسخة وتعدّل فيها أكثر. لك 5 تعديلات ببلاش كل أسبوع.', keep: 'احتفظ بنسختي', newTrack: 'سوّ لحن جديد',
    how: 'شوف كيف انسوى', report: 'بلّغ عن هاللحن', play: 'شغّل', stop: 'وقّف', sections: 'المقاطع', lanes: ['طبول', 'باص'],
  },
} as const;
type Lang = keyof typeof WORDS;

// room for this spec's changes (the specs before it used some of the visitors' day), and the seeded budgets again after
let budgets: { pool: string; daily_usd: string }[] = [];
test.beforeAll(async () => {
  budgets = await prodSql(`select pool, daily_usd from daily_budgets where pool in ('visitor', 'global')`);
  await prodSql(`update daily_budgets set daily_usd = 50 where pool in ('visitor', 'global')`);
});
test.afterAll(async () => {
  for (const b of budgets) await prodSql('update daily_budgets set daily_usd = $2 where pool = $1', [b.pool, b.daily_usd]);
});
// every browser here is 127.0.0.1: the address's free-change turns of the day start again for each test
// and the maker's nickname is free again (a nickname belongs to one maker; each test has its own maker)
test.beforeEach(async () => {
  await prodSql(`delete from rate_limits where key like 'tryChangeIp:%' or key like 'shareReport:%'`);
  await prodSql('update users set nickname = null where nickname = $1', [MAKER]);
});

/** A maker's account on the production build with one shared track; the maker's page stays open (signed in). */
async function sharedTrack(browser: Browser, opts: { name?: string; nickname?: string | null } = {}) {
  const ctx = await browser.newContext(LAPTOP);
  const page = await ctx.newPage();
  await page.goto('/');
  await page.getByRole('link', { name: /Continue with Google/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill(`maker-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`);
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
    return { id: share.id as string, slug: project.id as string };
  }, { name: opts.name ?? NAME, code: TRACK, nickname });
  return { ...made, maker: page, makerCtx: ctx };
}
const versions = (id: string) => prodSql('select id, request, chip, code, tries, user_id from share_versions where share_id = $1 order by created_at', [id]);
const shareRow = async (id: string) => (await prodSql('select code, plays, reports from shares where id = $1', [id]))[0];
const usage = async () => (await prodSql(`select count(*)::int as n from usage_events where audience = 'visitor' and user_id is null`))[0].n as number;
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);

/**
 * State 1 of the page, as a friend who may change the track sees it since "Pass the track": Play first, the tap
 * controls in the place of the parts picture (a row per part and the tempo), the AI line, "Send it back" as the one
 * main button (off until something is tapped), the typed change second, Make your own as a link, the code closed.
 * The parts picture with its moving line is on a version's page (and for a visitor with no change to make).
 */
async function expectFirstState(page: Page, lang: Lang, phone: boolean) {
  const w = WORDS[lang];
  await expect(page.locator('html')).toHaveAttribute('dir', w.dir);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(NAME);
  await expect(page.locator('.song-title p')).toHaveText(w.by);
  const play = page.getByRole('button', { name: w.play, exact: true });
  await expect(play).toBeInViewport({ ratio: 1 });
  const box = (await play.boundingBox())!;
  // the whole orb is Play: a big first tap
  expect(Math.round(box.width)).toBeGreaterThanOrEqual(96);
  expect(Math.round(box.height)).toBeGreaterThanOrEqual(96);
  // a row per part, and the tempo; the picture of the parts is not here
  await expect(page.locator('.pt-rows .pt-name strong')).toHaveText([...w.lanes, w.tempo]);
  await expect(page.locator('.song-parts')).toHaveCount(0);
  await expect(page.locator('.song-made')).toHaveText(w.withAi);
  // Send it back is the one main button (nothing tapped yet); the typed change is second, with its line; Make your own is a link
  const actions = page.locator('.song-actions.stack');
  await expect(actions.locator('.btn-primary')).toHaveText([w.send]);
  await expect(actions.locator('.btn-primary')).toBeDisabled();
  await expect(actions.getByRole('button', { name: w.change })).toBeVisible();
  await expect(page.locator('.song-try')).toHaveText(w.hint);
  await expect(page.locator('.pt-own a')).toHaveText(w.make);
  await expect(page.locator('.pt-own a')).toHaveAttribute('href', lang === 'ar' ? '/ar' : '/');
  // the code is on the page, closed
  await expect(page.locator('details.song-how')).not.toHaveAttribute('open', '');
  await expect(page.locator('.song-code')).toBeHidden();
  await expect(page.getByRole('link', { name: 'Remix in Shawarma' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: w.report })).toBeVisible();
  if (phone) {
    for (const el of [actions.locator('.btn-primary'), actions.getByRole('button', { name: w.change }), page.locator('.song-how summary'), page.getByRole('button', { name: w.report }), page.locator('.song-make')]) {
      expect((await el.boundingBox())!.height, await el.innerText()).toBeGreaterThanOrEqual(44);
    }
  }
  await noSideScroll(page);
}
/** `picture`: the page draws the parts (a version's page): the line shows while it plays. */
async function playIt(page: Page, lang: Lang, picture = false) {
  const w = WORDS[lang];
  await page.getByRole('button', { name: w.play, exact: true }).click();
  await expect(page.getByRole('button', { name: w.stop, exact: true })).toBeVisible({ timeout: 60_000 });
  if (picture) await expect(page.locator('.song-parts .player-playhead')).toBeVisible({ timeout: 30_000 });
}
/** The state after the change: the friend's version plays, has its link, and was sent to the maker. */
async function expectSentState(page: Page, lang: Lang, id: string) {
  const w = WORDS[lang];
  const card = page.locator('.sent-card');
  await expect(card).toBeVisible({ timeout: 45_000 });
  await expect(page.locator('.song-title p')).toHaveText(w.yours);
  await expect(card.getByRole('heading', { level: 2 })).toHaveText(w.ownLink);
  const [row] = await versions(id);
  await expect(card.locator('.sent-link code')).toHaveText(`${prodUrl.replace('http://', '')}/s/${id}/v/${row.id}`);
  await expect(card.getByRole('button', { name: w.copy })).toBeVisible();
  await expect(card.locator('.sent-ok strong')).toHaveText(w.sent);
  await expect(card.locator('.sent-ok')).toContainText(MAKER);
  await expect(card.locator('p').last()).toHaveText(w.used);
  await expect(page.locator('.song-actions.stack .btn')).toHaveText([w.keep, w.newTrack]);
  await expect(page.locator('.song-actions.stack .btn-primary')).toHaveAttribute('href', `${w.path}/open?share=${id}&v=${row.id}`);
  await expect(page.locator('.song-change')).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`${w.path}/s/${id}/v/${row.id}$`));
  return row;
}

test('a phone, English: Play first, the parts with a moving line, one change with no sign-in, the version sent to the maker; a second change is refused', async ({ browser }) => {
  const { id, slug, makerCtx } = await sharedTrack(browser);
  const ctx = await browser.newContext({ ...PHONE, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.goto(`/s/${id}`);
  // state 1
  await expectFirstState(page, 'en', true);
  await shoot(page, 'phone-en-1-first');
  await shoot(page, 'phone-en-1-first-full', true);
  // the page is taller than the screen, and a finger scrolls it to its end (the app fixes html and body to the window)
  await expect(page.locator('.song-foot')).not.toBeInViewport({ ratio: 0.9 });
  await page.mouse.move(195, 500);
  await page.mouse.wheel(0, 2000);
  await expect(page.locator('.song-foot')).toBeInViewport({ ratio: 0.95 });
  await toTop(page);
  // it plays; the play is counted once (the line that moves across the parts is checked on the version's page, below)
  await playIt(page, 'en');
  await expect.poll(async () => Number((await shareRow(id)).plays)).toBe(1);
  // state 2: the box opens on the page, under the parts and above Make your own
  await page.getByRole('button', { name: 'Or type one change' }).click();
  const form = page.locator('.song-change');
  await expect(form.getByRole('heading', { level: 2 })).toHaveText('Change it and send it back');
  await expect(form.locator('p').first()).toHaveText(WORDS.en.free);
  await expect(form.locator('.song-chip')).toHaveText([...WORDS.en.chips]);
  const input = form.getByRole('textbox', { name: 'Your change' });
  await expect(input).toBeFocused();
  for (const el of [input, form.getByRole('button', { name: 'Send' }), ...(await form.locator('.song-chip').all())]) expect((await el.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect((await form.boundingBox())!.y).toBeLessThan((await page.locator('.song-actions.stack .btn-primary').boundingBox())!.y);
  await expect(page.locator('.song-actions.stack .btn')).toHaveText(['Send it back']);
  await input.fill('e2e:parts swap the bass for a lead');
  await noSideScroll(page);
  await shoot(page, 'phone-en-2-change-open');
  // the change: no sign-in anywhere, a visitor's cost, one model turn
  const before = await usage();
  await form.getByRole('button', { name: 'Send' }).click();
  await expect(form.getByRole('status')).toHaveText('Making your version…');
  const row = await expectSentState(page, 'en', id);
  expect(row).toMatchObject({ request: 'e2e:parts swap the bass for a lead', chip: null, tries: 1, user_id: null });
  expect(await usage()).toBeGreaterThan(before);
  expect((await ctx.cookies()).some((c) => /session/i.test(c.name))).toBe(false);
  // the friend hears their version, and sees what changed: a new part, a changed one, a new section
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible({ timeout: 30_000 });
  const parts = page.locator('.song-parts');
  await expect(parts.locator('.player-lane-name')).toHaveText(['Drums', 'Lead']);
  await expect(parts.locator('.player-lane.is-new .player-badge')).toHaveText('New');
  await expect(parts.locator('.player-lane.is-changed .player-badge')).toHaveText('Changed');
  await expect(parts.locator('.player-section')).toHaveText(['intro', 'groove', 'outro']);
  await page.locator('.song-how summary').scrollIntoViewIfNeeded();
  await page.locator('.song-how summary').click();
  await expect(page.locator('.song-code')).toContainText('const lead = note("g4 a4")');
  await page.locator('.song-how summary').click();
  await toTop(page);
  await shoot(page, 'phone-en-3-sent');
  await shoot(page, 'phone-en-3-sent-full', true);
  // the maker's track is as it was, and the version's play counted nothing
  const share = await shareRow(id);
  expect(share.code).toBe(TRACK);
  expect(Number(share.plays)).toBe(1);
  // a second change: the server makes none (a script, another tab, a reload)
  const used = await usage();
  const again = await page.evaluate(async (shareId) => (await fetch(`/api/shares/${shareId}/change`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chip: 'darker' }) })).json(), id);
  expect(again).toMatchObject({ used: true, version: { id: row.id } });
  expect(await versions(id)).toHaveLength(1);
  expect(await usage()).toBe(used);
  // a reload stays on the version; the track's own page offers no second change, and links to the version
  await page.reload();
  await expect(page.locator('.sent-card')).toBeVisible();
  await page.goto(`/s/${id}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(NAME);
  await expect(page.getByText('You sent the maker a change.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Or type one change' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Send it back' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Hear your version' }).click();
  await expect(page.locator('.sent-card')).toBeVisible();
  // another visitor opens the version's link: it plays for them, it is not "theirs", and the page is never indexed
  const other = await (await browser.newContext(PHONE)).newPage();
  const res = await other.goto(`/s/${id}/v/${row.id}`);
  expect(res!.headers()['x-robots-tag']).toBe('noindex');
  const html = await res!.text();
  expect(html).toContain('<meta name="robots" content="noindex">');
  expect(html).not.toContain('rel="canonical"');
  expect(html).toContain('<title>A version of Tavern night · Shawarma</title>');
  expect(html).not.toContain('e2e:parts');
  await expect(other.locator('.song-title p')).toHaveText(`a version of a track by ${MAKER}`);
  await expect(other.locator('.sent-card')).toHaveCount(0);
  await expect(other.locator('.song-actions.stack .btn')).toHaveText(['Make your own', 'Hear the first track']);
  await expect(other.getByText('e2e:parts')).toHaveCount(0);
  await playIt(other, 'en', true);
  // the line moves across the parts
  const at = async () => Number(await other.locator('.player-playhead').evaluate((el) => (el as HTMLElement).style.getPropertyValue('--at')));
  const first = await at();
  await expect.poll(at, { timeout: 15_000 }).not.toBe(first);
  expect(Number((await shareRow(id)).plays)).toBe(1);
  await shoot(other, 'phone-en-4-version-for-others');
  // the maker sees the count in the share info they already have
  const info = await makerCtx.pages()[0].evaluate(async (project) => (await (await fetch(`/api/projects/${project}/share`)).json()).share, slug);
  expect(info).toMatchObject({ versions: 1, shared: true });
  await other.context().close();
  await ctx.close();
  await makerCtx.close();
});

test('a short phone (390x664): Play and the title are on the first screen without scrolling', async ({ browser }) => {
  const { id, makerCtx } = await sharedTrack(browser);
  const page = await (await browser.newContext(SHORT_PHONE)).newPage();
  await page.goto(`/s/${id}`);
  await expectFirstState(page, 'en', true);
  await expect(page.getByRole('heading', { level: 1 })).toBeInViewport({ ratio: 1 });
  await expect(page.locator('.pt-rows')).toBeInViewport({ ratio: 1 });
  await shoot(page, 'phone-short-en-1-first');
  await page.context().close();
  await makerCtx.close();
});

test('a phone, Arabic, right to left: the same page and the change with one tap on a suggestion', async ({ browser }) => {
  const { id, makerCtx } = await sharedTrack(browser);
  const ctx = await browser.newContext({ ...PHONE, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  const res = await page.goto(`/ar/s/${id}`);
  // the Arabic twin's head is the server's: its own address, both languages named
  const html = await res!.text();
  expect(html).toContain(`<link rel="canonical" href="${prodUrl}/ar/s/${id}">`);
  expect(html).toContain(`hreflang="en" href="${prodUrl}/s/${id}"`);
  expect(html).toContain('<html lang="ar" dir="rtl">');
  await expectFirstState(page, 'ar', true);
  // right to left: Play sits at the right of the title (the picture of the parts, on the version's page below, keeps time left to right)
  expect((await page.getByRole('button', { name: 'شغّل', exact: true }).boundingBox())!.x).toBeGreaterThan((await page.getByRole('heading', { level: 1 }).boundingBox())!.x);
  await shoot(page, 'phone-ar-1-first');
  await page.getByRole('button', { name: WORDS.ar.change }).click();
  const form = page.locator('.song-change');
  await expect(form.locator('p').first()).toHaveText(WORDS.ar.free);
  await expect(form.locator('.song-chip')).toHaveText([...WORDS.ar.chips]);
  await noSideScroll(page);
  await shoot(page, 'phone-ar-2-change-open');
  await form.locator('.song-chip').first().click();
  const row = await expectSentState(page, 'ar', id);
  expect(row).toMatchObject({ chip: 'faster', request: 'Make it faster' });
  expect(String(row.code)).toContain('setcpm(40)');
  expect((await shareRow(id)).code).toBe(TRACK);
  await expect(page.locator('.player-arrange')).toHaveCSS('direction', 'ltr');
  await noSideScroll(page);
  await toTop(page);
  await shoot(page, 'phone-ar-3-sent');
  await shoot(page, 'phone-ar-3-sent-full', true);
  await ctx.close();
  await makerCtx.close();
});

test('a laptop (1440x900): the first state, then playing with the change box open; the code behind its fold; a report still arrives', async ({ browser }) => {
  const { id, makerCtx } = await sharedTrack(browser);
  const page = await (await browser.newContext({ ...LAPTOP, reducedMotion: 'reduce' })).newPage();
  await page.goto(`/s/${id}`);
  await expectFirstState(page, 'en', false);
  // everything a friend needs is on the first screen
  for (const el of [page.locator('.pt-rows'), page.locator('.song-actions.stack .btn-primary'), page.getByRole('button', { name: 'Or type one change' })]) await expect(el).toBeInViewport({ ratio: 1 });
  await shoot(page, 'laptop-en-1-first');
  await playIt(page, 'en');
  await page.getByRole('button', { name: 'Or type one change' }).click();
  await page.getByRole('textbox', { name: 'Your change' }).fill('make it faster and add a hand drum');
  await expect(page.locator('.song-change .send-round')).toHaveClass(/\bon\b/);
  await expect(page.locator('.song-actions.stack .btn-primary')).toBeInViewport({ ratio: 1 });
  await shoot(page, 'laptop-en-2-playing-change-open');
  // the code: closed, opened by its own line, and it is the track's code
  const how = page.locator('details.song-how');
  await how.locator('summary').click();
  await expect(how).toHaveAttribute('open', '');
  await expect(page.getByLabel("The track's code")).toContainText('const bass = note("c2 g2")');
  await shoot(page, 'laptop-en-3-code-open', true);
  // the report
  await page.getByRole('button', { name: 'Report this track' }).click();
  await page.getByLabel('What’s wrong with it?').fill('e2e report of the track');
  await page.getByRole('button', { name: 'Send report' }).click();
  await expect(page.getByText('Thanks. We’ll take a look.')).toBeVisible();
  expect((await prodSql('select reason, version_id from share_reports where share_id = $1', [id]))).toEqual([{ reason: 'e2e report of the track', version_id: null }]);
  await page.context().close();
  await makerCtx.close();
});

test('the maker on their own link is offered no change; a version can be reported; words typed by a friend never run as markup; stop sharing takes the versions away', async ({ browser }) => {
  const { id, slug, maker, makerCtx } = await sharedTrack(browser, { name: 'Night <img src=x onerror="window.__xss=1"> drive' });
  await maker.goto(`/s/${id}`);
  await expect(maker.getByRole('heading', { level: 1 })).toHaveText('Night <img src=x onerror="window.__xss=1"> drive');
  await expect(maker.getByText('This is your track. A friend who opens this link can change it once and send you their version.')).toBeVisible();
  await expect(maker.getByRole('button', { name: 'Change and send back' })).toHaveCount(0);
  await expect(maker.getByRole('button', { name: 'Or type one change' })).toHaveCount(0);
  await expect(maker.getByRole('button', { name: 'Send it back' })).toHaveCount(0);
  await expect(maker.locator('.pt-rows')).toHaveCount(0);
  expect((await maker.evaluate(async (shareId) => (await fetch(`/api/shares/${shareId}/change`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chip: 'faster' }) })).status, id))).toBe(409);
  // a friend, with markup in the change
  const page = await (await browser.newContext({ ...LAPTOP, reducedMotion: 'reduce' })).newPage();
  await page.goto(`/s/${id}`);
  await page.getByRole('button', { name: 'Or type one change' }).click();
  await page.getByRole('textbox', { name: 'Your change' }).fill('<img src=x onerror="window.__xss=2"> e2e:parts');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.sent-card')).toBeVisible({ timeout: 45_000 });
  const [row] = await versions(id);
  expect(row.request).toBe('<img src=x onerror="window.__xss=2"> e2e:parts');
  expect(await page.evaluate(() => (window as any).__xss)).toBeUndefined();
  expect(await page.locator('.song-main img').count()).toBe(0);
  // the version is reported on its own
  await page.getByRole('button', { name: 'Report this track' }).click();
  await page.getByLabel('What’s wrong with it?').fill('e2e report of a version');
  await page.getByRole('button', { name: 'Send report' }).click();
  await expect(page.getByText('Thanks. We’ll take a look.')).toBeVisible();
  const reports = await prodSql('select reason, version_id from share_reports where share_id = $1', [id]);
  expect(reports).toHaveLength(1);
  expect(reports[0].version_id).toBe(row.id);
  // "Keep my version": the sign-up, then the version (not the maker's track) is the new account's track, the maker credited
  const keeper = await page.context().newPage();
  await keeper.goto(`/s/${id}/v/${row.id}`);
  await keeper.getByRole('link', { name: 'Keep my version' }).click();
  await expect(keeper).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await keeper.getByRole('textbox', { name: 'Email' }).fill(`friend-${Date.now()}@example.com`);
  await keeper.getByRole('textbox', { name: 'Name' }).fill('Friend Person');
  await keeper.getByRole('button', { name: 'Sign in as this person' }).click();
  await expect.poll(async () => (await prodSql(
    `select p.code from projects p join users u on u.id = p.owner_id where u.email like 'friend-%' order by p.created_at desc limit 1`))[0]?.code ?? '', { timeout: 30_000 })
    .toContain(`shawarma.example/s/${id}\nsetcpm(30)\nconst drums = s("bd sd cp")\nconst lead = note("g4 a4")`);
  expect((await shareRow(id)).code).toBe(TRACK);
  await keeper.close();
  // the maker stops sharing: the version's page is gone with the track's, and its row deleted
  expect(await maker.evaluate(async (project) => (await fetch(`/api/projects/${project}/share`, { method: 'DELETE' })).status, slug)).toBe(200);
  expect(await versions(id)).toHaveLength(0);
  const gone = await page.goto(`/s/${id}/v/${row.id}`);
  expect(gone!.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'This track isn’t shared any more' })).toBeVisible();
  await shoot(page, 'laptop-en-4-unshared');
  await page.context().close();
  await makerCtx.close();
});
