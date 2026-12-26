//  - "The feel" on the home page: a visitor's request that names a band gets its track AND, in the same reply, a
//    card of five plain lines with no name on it; it is there again after a reload.
//  - The styles wall on Free: a copy is one of the person's own tracks, so Free's limit applies; at the limit "Make
//    it mine" says so in the server's words, with the way to Pro, and makes nothing.
// The home page against the production build (it is server-rendered), with the fake AI: "the Copper Owls" is an
// invented band the script also writes into one line, as a model might; the server takes it out. e2e/stylesWall.spec.ts
// and e2e/feel.spec.ts cover the screens themselves; homeFirst.spec.ts the box's style chips.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { plainTest as test } from './fixtures';
import { databaseUrl, oidcPort, prodDbName, prodUrl } from './env';
import { sql } from './phoneKit';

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

const ASK = 'something like the Copper Owls, for a night drive';
const LINES = { tempo: '100 to 110 BPM, steady', groove: 'a kick on every beat, light shakers', key: 'minor, a little dark', sounds: 'warm bass, bright plucks, soft pads', mood: 'calm, but it moves' };
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36';
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: ANDROID, baseURL: prodUrl };
const LAPTOP = { viewport: { width: 1440, height: 900 }, baseURL: prodUrl };
const WORDS = {
  en: { home: '/', dir: 'ltr', make: 'Make my track', yours: 'Your track', lead: 'I do not copy an artist. This is the feel I aim for.', title: 'The feel', from: 'from your words',
    labels: ['Tempo', 'Groove', 'Key', 'Sounds', 'Mood'], note: 'A new melody, not a copy. Nothing was uploaded.', change: 'Change feel', faster: 'Faster' },
  ar: { home: '/ar', dir: 'rtl', make: 'سوّ لحني', yours: 'لحنك', lead: 'ما أنسخ من أي فنان. هذا الجو اللي أمشي عليه.', title: 'الجو', from: 'من كلامك',
    labels: ['السرعة', 'الإيقاع', 'السلّم', 'الأصوات', 'الإحساس'], note: 'نغمة جديدة، مو نسخة. وما انرفع أي ملف.', change: 'غيّر الجو', faster: 'أسرع' },
} as const;

test.describe('the feel on the home page', () => {
  // room for these tracks (the specs before made some), and the seeded budgets again after
  let budgets: { pool: string; daily_usd: string }[] = [];
  test.beforeAll(async () => {
    budgets = await prodSql(`select pool, daily_usd from daily_budgets where pool in ('visitor', 'global')`);
    await prodSql(`update daily_budgets set daily_usd = 50 where pool in ('visitor', 'global')`);
  });
  test.afterAll(async () => { for (const b of budgets) await prodSql('update daily_budgets set daily_usd = $2 where pool = $1', [b.pool, b.daily_usd]); });
  // every visitor here is 127.0.0.1: the address's tracks and changes of the day start again for each test
  test.beforeEach(async () => { await prodSql(`delete from rate_limits where key like 'tryIp:%' or key like 'tryChangeIp:%'`); });

  for (const [size, device] of [['phone', PHONE], ['laptop', LAPTOP]] as const) {
    for (const lang of ['en', 'ar'] as const) {
      test(`${size} ${lang}: a request that names a band gets its track and the feel card, with no name on it; it is there after a reload`, async ({ browser }) => {
        const w = WORDS[lang];
        const ctx = await browser.newContext({ ...device, reducedMotion: 'reduce' });
        const page = await ctx.newPage();
        const posts: string[] = [];
        page.on('request', (r) => { if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/try') posts.push(r.postData() ?? ''); });
        await page.goto(w.home);
        await expect(page.locator('html')).toHaveAttribute('dir', w.dir);
        const box = page.locator('.ld-hero [data-try]');
        await expect(box).toHaveAttribute('data-try-ready', '');
        await box.locator('textarea').fill(ASK);
        await box.getByRole('button', { name: w.make }).click();
        const card = page.locator('[data-try-song]');
        await expect(card.getByText(w.yours, { exact: true })).toBeVisible({ timeout: 30_000 });
        await page.evaluate(() => document.fonts.ready);
        // the visitor's own request shows what they typed
        await expect(card.locator('.ld-song-name')).toContainText('the Copper Owls');
        // the feel: the line that nothing is copied, five plain lines, the note; one request made it all
        const feel = card.locator('[data-feel]');
        await expect(feel).toBeVisible();
        await expect(feel.locator('.ld-feel-lead')).toHaveText(w.lead);
        await expect(feel.getByText(w.title, { exact: true })).toBeVisible();
        await expect(feel.getByText(w.from, { exact: true })).toBeVisible();
        await expect(feel.locator('dt')).toHaveText([...w.labels]);
        for (const [k, v] of Object.entries(LINES)) await expect(feel.locator(`[data-feel-line="${k}"]`)).toHaveText(v);
        await expect(feel.getByText(w.note, { exact: true })).toBeVisible();
        expect(await feel.innerText()).not.toMatch(/copper|owls/i);
        expect(await page.locator('body').innerText()).not.toMatch(/sounds like/i);
        expect(posts).toHaveLength(1);
        // the card and the feel fit the screen
        const r = (await feel.boundingBox())!;
        expect(r.x).toBeGreaterThanOrEqual(0);
        expect(r.x + r.width).toBeLessThanOrEqual(device.viewport.width);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(device.viewport.width);
        await feel.scrollIntoViewIfNeeded();
        await shoot(page, `r5-home-feel-${size}-${lang}`);
        // "Change feel" leads to the track's one free change
        const change = feel.getByRole('button', { name: w.change, exact: true });
        await change.click();
        await expect(card.locator('[data-change-form] input')).toBeFocused();

        // a reload: the same card, from the stored lines, still with no name
        await page.reload();
        const again = page.locator('[data-try-song] [data-feel]');
        await expect(again).toBeVisible({ timeout: 30_000 });
        for (const [k, v] of Object.entries(LINES)) await expect(again.locator(`[data-feel-line="${k}"]`)).toHaveText(v);
        expect(await again.innerText()).not.toMatch(/copper|owls/i);
        // the free change used: nothing left for "Change feel" to lead to; the lines stay
        await page.locator('[data-try-song]').getByRole('button', { name: w.faster, exact: true }).click();
        await expect(page.locator('[data-try-song] [data-change]')).toHaveAttribute('data-change-state', 'used', { timeout: 30_000 });
        await expect(again.getByRole('button', { name: w.change, exact: true })).toBeHidden();
        await expect(again.locator('[data-feel-line="tempo"]')).toHaveText(LINES.tempo);
        // what the server kept: the five lines, never the name
        const id = (await page.locator('[data-try-song]').getAttribute('data-try-song'))!;
        const row = (await prodSql('select feel from visitor_songs where id = $1', [id]))[0];
        expect(row.feel).toEqual(LINES);
        await ctx.close();
      });
    }
  }

  test('a request that names nobody has no feel card', async ({ browser }) => {
    const ctx = await browser.newContext({ ...PHONE, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await page.goto('/');
    const box = page.locator('.ld-hero [data-try]');
    await expect(box).toHaveAttribute('data-try-ready', '');
    await box.locator('textarea').fill('a calm track for the evening');
    await box.getByRole('button', { name: 'Make my track' }).click();
    const card = page.locator('[data-try-song]');
    await expect(card.getByText('Your track', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(card.locator('[data-feel]')).toHaveCount(0);
    const id = (await card.getAttribute('data-try-song'))!;
    expect((await prodSql('select feel from visitor_songs where id = $1', [id]))[0].feel).toBeNull();
    await ctx.close();
  });
});

test.describe('the styles wall on Free', () => {
  async function signIn(page: Page, email: string) {
    await page.route('**/api/try**', (r) => r.abort());   // the home page's box never spends the visitors' budget here
    await page.goto('/');
    await page.getByRole('link', { name: /Continue with Google/ }).first().click();
    await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
    await page.getByRole('textbox', { name: 'Email' }).fill(email);
    await page.getByRole('textbox', { name: 'Name' }).fill('Wall Person');
    await page.getByRole('button', { name: 'Sign in as this person' }).click();
  }
  const projects = (email: string) => sql('select p.name from projects p join users u on u.id = p.owner_id where u.email = $1 and p.trashed_at is null order by p.created_at', [email]);

  test('a copy counts as one of the person\'s own tracks: at Free\'s limit "Make it mine" says so, offers Pro, and makes nothing', async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 390, height: 844 });
    const email = `wall-${Date.now()}@example.com`;
    await signIn(page, email);
    await expect(page.getByRole('heading', { level: 1, name: 'What do you want to hear?' })).toBeVisible();
    // a new account's wall: the first copy is the person's first track
    await page.getByRole('link', { name: 'Start from a ready track' }).click();
    await expect(page.getByRole('list', { name: 'Tracks to start from' }).getByRole('button')).toHaveCount(65);
    await page.getByRole('button', { name: 'Play: Tavern at night', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Now playing' })).toBeVisible();
    await page.getByRole('region', { name: 'Now playing' }).getByRole('button', { name: 'Make it mine', exact: true }).click();
    await expect(page.locator('.start-page')).toBeHidden();
    await expect(page.locator('[data-copy-note]')).toContainText('This is your own copy of Tavern at night.');
    expect((await projects(email)).map((p) => p.name)).toEqual(['Tavern at night']);
    // the copy used no free change (it is a stored track: no AI)
    expect(Number((await sql('select free_taste_replies as n from users where email = $1', [email]))[0].n)).toBe(0);

    // two more tracks: Free's three
    for (const name of ['Second', 'Third']) {
      expect(await page.evaluate(async (n) => (await fetch('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: n, code: 's("bd*4")' }) })).status, name)).toBe(200);
    }
    await page.reload();
    await expect(page.locator('.app.phone')).toBeVisible({ timeout: 45_000 });
    // New track → the question → the wall
    await page.getByRole('button', { name: 'My tracks' }).click();
    await page.getByRole('button', { name: 'New track', exact: true }).click();
    await page.getByRole('link', { name: 'Start from a ready track' }).click();
    await page.getByRole('button', { name: 'Play: Boss fight', exact: true }).click();
    const bar = page.getByRole('region', { name: 'Now playing' });
    await bar.getByRole('button', { name: 'Make it mine', exact: true }).click();
    // the server's own words, in sight with the bar, and the way to Pro; no fourth track, and the wall is still there
    const alert = page.locator('.wall-foot').getByRole('alert');
    await expect(alert).toContainText('You have 3 projects, the most on the Free plan.');
    await expect(alert.getByRole('button')).toBeVisible();
    await expect(alert).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('heading', { level: 1, name: 'Tap to hear. Then make it yours.' })).toBeVisible();
    expect((await projects(email)).map((p) => p.name)).toEqual(['Tavern at night', 'Second', 'Third']);
    await shoot(page, 'r5-wall-phone-limit');
    // the bar still works: the card can be played again
    await expect(bar.getByRole('button', { name: 'Make it mine', exact: true })).toBeEnabled();
  });

  test('with this week\'s track made: two copies still fit Free\'s 3; the fourth is refused in the server\'s words; the week\'s track stays as it was', async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 390, height: 844 });
    const email = `wall-week-${Date.now()}@example.com`;
    await signIn(page, email);
    await expect(page.getByRole('heading', { level: 1, name: 'What do you want to hear?' })).toBeVisible();
    type Week = { week: string; made: { id: string; name: string } | null };
    const week = () => page.evaluate(async () => (await (await fetch('/api/week')).json()) as Week);
    const now = await week();
    expect(now.made).toBeNull();
    const made = await page.evaluate(async (wk) => (await fetch('/api/week/track', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ week: wk, name: 'This week', code: 's("bd*4")' }) })).status, now.week);
    expect(made).toBe(200);
    const weekTrack = (await week()).made!;
    expect(weekTrack.name).toBe('This week');
    // one track of the person's own: two copies from the wall make Free's three, the week's track not counted
    expect(await page.evaluate(async () => (await fetch('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Own', code: 's("bd*4")' }) })).status)).toBe(200);
    for (const [card, name] of [['Play: Tavern at night', 'Tavern at night'], ['Play: Boss fight', 'Boss fight']] as const) {
      await page.reload();
      await expect(page.locator('.app.phone')).toBeVisible({ timeout: 45_000 });
      await page.getByRole('button', { name: 'My tracks' }).click();
      await page.getByRole('button', { name: 'New track', exact: true }).click();
      await page.getByRole('link', { name: 'Start from a ready track' }).click();
      await page.getByRole('button', { name: card, exact: true }).click();
      await page.getByRole('region', { name: 'Now playing' }).getByRole('button', { name: 'Make it mine', exact: true }).click();
      await expect(page.locator('.start-page')).toBeHidden();
      await expect(page.locator('[data-copy-note]')).toContainText(`This is your own copy of ${name}.`);
    }
    expect((await projects(email)).map((p) => p.name)).toEqual(['This week', 'Own', 'Tavern at night', 'Boss fight']);
    // the fourth of the person's own: refused at the wall in the server's words, with the way to Pro
    await page.getByRole('button', { name: 'My tracks' }).click();
    await page.getByRole('button', { name: 'New track', exact: true }).click();
    await page.getByRole('link', { name: 'Start from a ready track' }).click();
    await page.getByRole('button', { name: 'Play: Maqam groove', exact: true }).click();
    await page.getByRole('region', { name: 'Now playing' }).getByRole('button', { name: 'Make it mine', exact: true }).click();
    const alert = page.locator('.wall-foot').getByRole('alert');
    await expect(alert).toContainText('You have 3 projects, the most on the Free plan.');
    await expect(alert.getByRole('button')).toBeVisible();
    await shoot(page, 'r5-wall-phone-limit-with-week-track');
    // nothing made, and the week's track is still the week's, as it was
    expect((await projects(email)).map((p) => p.name)).toEqual(['This week', 'Own', 'Tavern at night', 'Boss fight']);
    expect((await week()).made).toEqual(weekTrack);
    expect(Number((await sql('select count(*)::int as n from week_tracks w join users u on u.id = w.user_id where u.email = $1', [email]))[0].n)).toBe(1);
  });
});
