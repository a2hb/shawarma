// The home page right after a visitor's first track, signed out. One free change with no account (three chips or
// typed words), made by the server on the visitors' path: the changed track takes the playing one's place, and a
// reload, a second tab or a script cannot get a second change. "Keep my track" is the main button and opens the
// sign-up sheet: one tick, never ticked for the person, above Google and the email code; a new account stores the
// yes (by code and by Google), and Settings can switch it off. What is kept is the CHANGED track. Against the
// production build with the fake AI and the fake Google, on a phone and a laptop, in English and Arabic. SHOTS_DIR
// saves the screens for review.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Browser, Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { databaseUrl, oidcPort, prodDbName, prodUrl } from './env';
import { signInCode } from './mail';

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
async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36';
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: ANDROID, baseURL: prodUrl };
const LAPTOP = { viewport: { width: 1440, height: 900 }, baseURL: prodUrl };

const WORDS = {
  en: {
    home: '/', yours: 'Your track', changeIt: 'Change it', oneFree: '1 free change', chips: ['Faster', 'Add bass', 'Darker'], hint: 'Or type a change',
    changed: 'Changed: faster', used: 'Free change used', usedLine: 'Keep your track to change it more. You get 5 free changes a week.', now: 'Playing · now faster',
    keep: 'Keep my track', free: 'Free: this track saved, 5 changes a week, 3 projects.', share: 'Share link', laptop: 'Send to my laptop',
    sheet: 'Keep your track', tick: 'Email me about my track', google: 'Continue with Google', or: 'or with a code by email', sendCode: 'Send code', dir: 'ltr',
  },
  ar: {
    home: '/ar', yours: 'لحنك', changeIt: 'عدّله', oneFree: 'تعديل واحد ببلاش', chips: ['أسرع', 'زيد الباص', 'أغمق'], hint: 'أو اكتب تعديل',
    changed: 'تعدّل: أسرع', used: 'خلص التعديل المجاني', usedLine: 'احتفظ بلحنك عشان تعدّل فيه أكثر. لك 5 تعديلات ببلاش كل أسبوع.', now: 'يشتغل · صار أسرع',
    keep: 'احتفظ بلحني', free: 'ببلاش: لحنك محفوظ، 5 تعديلات كل أسبوع، 3 مشاريع.', share: 'شارك الرابط', laptop: 'أرسله للابتوب',
    sheet: 'احتفظ بلحنك', tick: 'راسلوني عن لحني', google: 'كمّل مع Google', or: 'أو برمز يوصلك على الإيميل', sendCode: 'أرسل الرمز', dir: 'rtl',
  },
} as const;
type Lang = keyof typeof WORDS;

// room for this spec's tracks and changes (the specs before it made some), and the seeded budgets again after
let budgets: { pool: string; daily_usd: string }[] = [];
test.beforeAll(async () => {
  budgets = await prodSql(`select pool, daily_usd from daily_budgets where pool in ('visitor', 'global')`);
  await prodSql(`update daily_budgets set daily_usd = 50 where pool in ('visitor', 'global')`);
});
test.afterAll(async () => { for (const b of budgets) await prodSql('update daily_budgets set daily_usd = $2 where pool = $1', [b.pool, b.daily_usd]); });
// every phone here is 127.0.0.1: the address's tracks and changes of the day start again for each test
test.beforeEach(async () => { await prodSql(`delete from rate_limits where key like 'tryIp:%' or key like 'tryChangeIp:%'`); });

/** A new visitor on the home page who makes a first track with one tap (the fake AI writes it, at 30 cycles a minute). */
async function firstTrack(browser: Browser, device: object, lang: Lang) {
  const ctx = await browser.newContext({ ...device, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.goto(WORDS[lang].home);
  await expect(page.locator('html')).toHaveAttribute('dir', WORDS[lang].dir);
  const box = page.locator('.ld-hero [data-try]');
  await expect(box).toHaveAttribute('data-try-ready', '');
  // (a track is made by its words and the button)
  await box.locator('textarea').fill('Lofi to study');
  await box.locator('.ld-make').click();
  const card = page.locator('[data-try-song]');
  await expect(card.getByText(WORDS[lang].yours, { exact: true })).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready);
  const id = (await card.getAttribute('data-try-song'))!;
  return { ctx, page, card, id };
}
/** The track plays (it starts by itself after the tap that made it; where the browser wants a tap, it gets one). */
async function playing(card: Locator) {
  const play = card.locator('[data-try-play]');
  await expect.poll(async () => {
    if (await play.getAttribute('data-playing') === 'true') return true;
    if (await play.getAttribute('data-tap') === 'true') await play.click();
    return false;
  }, { timeout: 45_000 }).toBe(true);
}
const usage = async () => (await prodSql(`select count(*)::int as n from usage_events where audience = 'visitor' and user_id is null`))[0].n as number;
const track = async (id: string) => (await prodSql('select code, changed_code, change_chip, change_request, change_tries from visitor_songs where id = $1', [id]))[0];
const account = async (email: string) => (await prodSql('select id, mail_consent, mail_consent_at, mail_consent_version from users where email = $1', [email]))[0];
/** The code of the account's project (the kept track), once the editor made it. */
const keptCode = (email: string) => expect.poll(async () => (await prodSql(
  'select p.code from projects p join users u on u.id = p.owner_id where u.email = $1 order by p.created_at desc limit 1', [email]))[0]?.code ?? '', { timeout: 30_000 });

/** State 1 of the card: the change row with its three chips and small box, Keep my track as the one main button. */
async function expectStateOne(page: Page, card: Locator, lang: Lang, phone: boolean) {
  const w = WORDS[lang];
  const change = card.locator('[data-change]');
  await expect(change).toHaveAttribute('data-change-state', 'open');
  await expect(change.locator('.ld-change-head')).toHaveText(`${w.changeIt}${w.oneFree}`);
  await expect(change.locator('[data-change-chip]')).toHaveText([...w.chips]);
  await expect(change.locator('input')).toHaveAttribute('placeholder', w.hint);
  await expect(card.locator('.ld-make-big:visible')).toHaveText([w.keep]);
  await expect(card.locator('.ld-own-keep .ld-prompt-hint')).toHaveText(w.free);
  await expect(card.locator('.ld-own-second button')).toHaveText(phone ? [w.share, w.laptop] : [w.share]);
  // a finger's size on a phone, and nothing wider than the screen
  if (phone) for (const chip of await change.locator('[data-change-chip]').all()) expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
}
async function expectStateTwo(card: Locator, lang: Lang) {
  const w = WORDS[lang];
  const change = card.locator('[data-change]');
  await expect(change).toHaveAttribute('data-change-state', 'used', { timeout: 30_000 });
  await expect(change.locator('.ld-change-head')).toHaveText(`${w.changed}${w.used}`);
  await expect(change.locator('.ld-used-line')).toHaveText(w.usedLine);
  await expect(change.locator('[data-change-chip]')).toHaveCount(0);
  await expect(card.locator('.ld-make-big:visible')).toHaveText([w.keep]);
}

test('a phone: one free change with no account, the changed track plays; a reload, a second tab and a script get no second one; tick + email code keeps the changed track', async ({ browser }) => {
  const { ctx, page, card, id } = await firstTrack(browser, PHONE, 'en');
  // state 1: the track plays, the whole card is on the screen
  await playing(card);
  await expect(card.locator('[data-try-status]')).toHaveText('Playing');
  await expectStateOne(page, card, 'en', true);
  await expect(card.getByRole('button', { name: 'Keep my track' })).toBeInViewport({ ratio: 1 });
  await shoot(page, 'phone-en-1-change-it');
  expect((await track(id)).changed_code).toBeNull();

  // one tap on Faster: it keeps playing, then the changed track plays in its place
  const before = await usage();
  await card.getByRole('button', { name: 'Faster' }).click();
  await expectStateTwo(card, 'en');
  await expect(card.locator('[data-try-status]')).toHaveText('Playing · now faster', { timeout: 30_000 });
  await expect(card.locator('[data-try-play]')).toHaveAttribute('data-playing', 'true');
  await shoot(page, 'phone-en-2-change-used');
  const made = await track(id);
  expect(made.code).toContain('setcpm(30)');
  expect(made.changed_code).toContain('setcpm(40)');
  expect(made).toMatchObject({ change_chip: 'faster', change_request: 'Make it faster', change_tries: 1 });
  // counted in the visitors' budget
  const after = await usage();
  expect(after).toBeGreaterThan(before);

  // a reload: the same card, the change used; no chips to tap
  await page.reload();
  await expectStateTwo(page.locator('[data-try-song]'), 'en');
  // a second tab of the same phone: the same
  const tab = await ctx.newPage();
  await tab.goto('/');
  await expectStateTwo(tab.locator('[data-try-song]'), 'en');
  // a script with this phone's cookie: the same changed track back, and no model call
  const again = await tab.evaluate(async (songId) => {
    const ask = (body: object) => fetch(`/api/try/${songId}/change`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));
    return [await ask({ chip: 'darker' }), await ask({ change: 'add a choir' }), await ask({ chip: 'faster', model: 'big' })];
  }, id);
  expect(again.map((a) => a.status)).toEqual([200, 200, 400]);
  expect(again[0].body).toMatchObject({ used: true, change: { left: false, chip: 'faster' } });
  expect(again[1].body.song.code).toContain('setcpm(40)');
  expect(await usage()).toBe(after);
  expect((await track(id)).change_tries).toBe(1);
  await tab.close();
  // another phone that knows the track's id cannot change it
  const stranger = await (await browser.newContext({ ...PHONE })).newPage();
  await stranger.goto('/learn');
  expect(await stranger.evaluate(async (songId) => (await fetch(`/api/try/${songId}/change`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chip: 'faster' }) })).status, id)).toBe(404);
  await stranger.context().close();

  // the small links work: Share link gives the track's own address; Send to my laptop opens the address in the card
  const own = page.locator('[data-try-song]');
  await page.evaluate(() => {
    (window as unknown as { __shared: string[] }).__shared = [];
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (d: { url: string }) => { (window as unknown as { __shared: string[] }).__shared.push(d.url); } });
  });
  await own.getByRole('button', { name: 'Share link' }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __shared: string[] }).__shared)).toEqual([`${prodUrl}/open?try=${id}`]);
  await own.getByRole('button', { name: 'Send to my laptop' }).click();
  await expect(own.getByRole('textbox', { name: 'Your email' })).toBeVisible();
  await expect(own.getByRole('button', { name: 'Keep my track' })).toBeHidden();
  await page.reload();

  // Keep my track: the sign-up sheet, its tick not ticked
  await page.locator('[data-try-song]').getByRole('button', { name: 'Keep my track' }).click();
  const sheet = page.getByRole('dialog', { name: 'Keep your track' });
  const tick = sheet.getByRole('checkbox', { name: /Email me about my track/ });
  await expect(tick).not.toBeChecked();
  await expect(sheet).toContainText('A link to play it, a note when your free changes are back, and one idea a week. Stop any time.');
  await expect(sheet.getByRole('link', { name: 'Continue with Google' })).toHaveAttribute('href', `/auth/google?return=${encodeURIComponent(`/open?try=${id}`)}`);
  const ys = await Promise.all([tick, sheet.getByRole('link', { name: 'Continue with Google' }), sheet.getByText('or with a code by email'), sheet.getByRole('textbox', { name: 'Email' }), sheet.getByRole('button', { name: 'Send code' })]
    .map(async (l) => (await l.boundingBox())!.y));
  expect([...ys].sort((a, b) => a - b)).toEqual(ys);
  await shoot(page, 'phone-en-3-keep-sheet');
  // ticked: Google's link carries the yes; then the email code
  await tick.check();
  await expect(sheet.getByRole('link', { name: 'Continue with Google' })).toHaveAttribute('href', /&mail=1$/);
  await shoot(page, 'phone-en-3-keep-sheet-ticked');
  const email = `r2-change-code-${Date.now()}@example.com`;
  await sheet.getByRole('textbox', { name: 'Email' }).fill(email);
  const since = new Date();
  await sheet.getByRole('button', { name: 'Send code' }).click();
  await sheet.getByRole('textbox', { name: '6-digit code' }).fill(await signInCode(email, since));
  // the account has the yes, with when and the wording; the kept track is the changed one
  await keptCode(email).toContain('setcpm(40)');
  const who = await account(email);
  expect(who.mail_consent).toBe(true);
  expect(who.mail_consent_version).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(who.mail_consent_at).toBeTruthy();
  await expect.poll(async () => (await prodSql('select kept_by is not null as kept from visitor_songs where id = $1', [id]))[0].kept, { timeout: 30_000 }).toBe(true);
  // no mail about the track went out: only the code and the welcome every new account gets
  const mails = await prodSql(`select kind from email_log where user_id = $1 order by kind`, [who.id]);
  expect(mails.map((m) => m.kind).filter((k) => !['welcome', 'sign_in_code', 'code'].includes(k))).toEqual([]);

  // Settings on the phone (the sheet): the switch is on, and turns it off
  await expect(page.locator('.phone-bar')).toBeVisible({ timeout: 30_000 });
  await page.locator('.phone-bar .phone-round').first().click();
  await page.locator('.phone-tracks-foot .account-button').click();
  await page.locator('.phone-tracks-foot').getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.locator('[role=dialog][aria-labelledby="settings-title"]');
  const sw = settings.getByRole('switch', { name: 'Email me about my track' });
  await sw.scrollIntoViewIfNeeded();
  await expect(sw).toBeChecked();
  await shoot(page, 'phone-en-4-settings-switch');
  await sw.click();
  await expect(sw).not.toBeChecked();
  await expect.poll(async () => (await account(email)).mail_consent).toBe(false);
  await ctx.close();
});

test('a laptop: the card beside the orb, typed words as the change; Google with no tick keeps the changed track and stores no yes', async ({ browser }) => {
  const { ctx, page, card, id } = await firstTrack(browser, LAPTOP, 'en');
  await playing(card);
  await expectStateOne(page, card, 'en', false);
  // in the column beside the orb: the track, its change, the main button, then Share link; nothing about a laptop
  const [row, change, keep, share] = await Promise.all([card.locator('[data-try-play]').boundingBox(), card.locator('[data-change]').boundingBox(),
    card.getByRole('button', { name: 'Keep my track' }).boundingBox(), card.getByRole('button', { name: 'Share link' }).boundingBox()]);
  expect(change!.y).toBeGreaterThanOrEqual(row!.y + row!.height - 1);
  const orb = (await page.locator('[data-orb]').boundingBox())!;
  expect(orb.x).toBeGreaterThanOrEqual(row!.x + row!.width);
  expect(keep!.y).toBeGreaterThanOrEqual(change!.y + change!.height - 1);
  expect(share!.y).toBeGreaterThanOrEqual(keep!.y + keep!.height - 1);
  await expect(card.getByRole('button', { name: 'Send to my laptop' })).toHaveCount(0);
  await expect(card).toBeInViewport({ ratio: 1 });
  await shoot(page, 'laptop-en-1-change-it');
  // typed words, sent with Enter
  await card.getByRole('textbox', { name: 'Type a change' }).fill('Make it faster, a lot');
  await card.getByRole('textbox', { name: 'Type a change' }).press('Enter');
  const used = card.locator('[data-change]');
  await expect(used).toHaveAttribute('data-change-state', 'used', { timeout: 30_000 });
  await expect(used.locator('.ld-change-head')).toHaveText('Changed: Make it faster, a lotFree change used');
  await expect(card.locator('[data-try-status]')).toHaveText('Playing · changed', { timeout: 30_000 });
  expect(await track(id)).toMatchObject({ change_chip: null, change_request: 'Make it faster, a lot', change_tries: 1 });
  await shoot(page, 'laptop-en-2-change-used');

  // Keep my track, the tick left alone, Continue with Google (the fake one)
  await card.getByRole('button', { name: 'Keep my track' }).click();
  const sheet = page.getByRole('dialog', { name: 'Keep your track' });
  await expect(sheet.getByRole('checkbox', { name: /Email me about my track/ })).not.toBeChecked();
  await shoot(page, 'laptop-en-3-keep-sheet');
  await sheet.getByRole('link', { name: 'Continue with Google' }).click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  const email = `r2-change-google-no-${Date.now()}@example.com`;
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
  await keptCode(email).toContain('setcpm(40)');
  expect(await account(email)).toMatchObject({ mail_consent: false, mail_consent_at: null, mail_consent_version: null });

  // Settings on the laptop (the dialog): the switch is off; turning it on stores the yes
  await page.locator('.account-button').click();
  await page.locator('.account-panel').getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const sw = settings.getByRole('switch', { name: 'Email me about my track' });
  await sw.scrollIntoViewIfNeeded();
  await expect(sw).not.toBeChecked();
  await shoot(page, 'laptop-en-4-settings-switch');
  await sw.click();
  await expect(sw).toBeChecked();
  await expect.poll(async () => (await account(email)).mail_consent).toBe(true);
  await ctx.close();
});

test('Arabic on a phone: the three states right to left; the tick goes to Google and back, and the new account has the yes and the changed track', async ({ browser }) => {
  const { ctx, page, card, id } = await firstTrack(browser, PHONE, 'ar');
  await playing(card);
  await expectStateOne(page, card, 'ar', true);
  await expect(card.getByRole('button', { name: WORDS.ar.keep })).toBeInViewport({ ratio: 1 });
  // right to left: the first chip is at the right
  const chips = await card.locator('[data-change-chip]').all();
  expect((await chips[0].boundingBox())!.x).toBeGreaterThan((await chips[2].boundingBox())!.x);
  await shoot(page, 'phone-ar-1-change-it');
  await card.getByRole('button', { name: WORDS.ar.chips[0] }).click();
  await expectStateTwo(card, 'ar');
  await expect(card.locator('[data-try-status]')).toHaveText(WORDS.ar.now, { timeout: 30_000 });
  await shoot(page, 'phone-ar-2-change-used');
  expect((await track(id)).changed_code).toContain('setcpm(40)');

  await card.getByRole('button', { name: WORDS.ar.keep }).click();
  const sheet = page.getByRole('dialog', { name: WORDS.ar.sheet });
  const tick = sheet.getByRole('checkbox', { name: new RegExp(WORDS.ar.tick) });
  await expect(tick).not.toBeChecked();
  await expect(sheet.getByText(WORDS.ar.or)).toBeVisible();
  await shoot(page, 'phone-ar-3-keep-sheet');
  await tick.check();
  await sheet.getByRole('link', { name: WORDS.ar.google }).click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  const email = `r2-change-google-yes-${Date.now()}@example.com`;
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
  await keptCode(email).toContain('setcpm(40)');
  const who = await account(email);
  expect(who.mail_consent).toBe(true);
  expect(who.mail_consent_version).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  await ctx.close();
});

test('Arabic on a laptop: the card on the right of the orb', async ({ browser }) => {
  const { ctx, page, card } = await firstTrack(browser, LAPTOP, 'ar');
  await playing(card);
  await expectStateOne(page, card, 'ar', false);
  const [row, change] = await Promise.all([card.locator('[data-try-play]').boundingBox(), card.locator('[data-change]').boundingBox()]);
  expect(change!.y).toBeGreaterThanOrEqual(row!.y + row!.height - 1);
  const orb = (await page.locator('[data-orb]').boundingBox())!;
  expect(orb.x + orb.width).toBeLessThanOrEqual(row!.x);
  await expect(card).toBeInViewport({ ratio: 1 });
  await shoot(page, 'laptop-ar-1-change-it');
  await ctx.close();
});

test('an app\'s own browser (TikTok): the sign-up sheet has the tick and the code, and no Google', async ({ browser }) => {
  const TIKTOK = 'Mozilla/5.0 (Linux; Android 14; SM-A156M Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/129.0.6668.100 Mobile Safari/537.36 trill_370104 BytedanceWebview/d8a21c6';
  const ctx = await browser.newContext({ ...PHONE, userAgent: TIKTOK });
  // this visitor's track is answered here: no model call, no budget
  await ctx.route((u) => u.pathname === '/api/try', (r) => r.fulfill({ json: { available: false, kept: false, song: { id: 'r2change0001', request: 'slow tavern music', code: 'note("c3 eb3").s("piano")' }, change: { left: true } } }));
  await ctx.route(/\/api\/try\/event$/, (r) => r.fulfill({ json: { ok: true } }));
  const page = await ctx.newPage();
  await page.goto('/go/tiktok');
  const card = page.locator('[data-try-song]');
  await card.getByRole('button', { name: 'Keep my track' }).click();
  const sheet = page.getByRole('dialog', { name: 'Keep your track' });
  await expect(sheet.getByRole('checkbox', { name: /Email me about my track/ })).not.toBeChecked();
  await expect(sheet.getByRole('link', { name: 'Continue with Google' })).toBeHidden();
  await expect(sheet.getByText('or with a code by email')).toBeHidden();
  await expect(sheet.getByText('The tick counts for email and for Google.')).toBeHidden();
  await expect(sheet.getByRole('button', { name: 'Send code' })).toBeVisible();
  await ctx.close();
});
