// The daily track end to end, on the production build with the fake AI: the machine's run (woken in the database)
// makes tracks, its checks pass them and they go public with nobody asked; the admin's Activity page lists them
// (Play, the coming days); /daily shows today's to a signed-out visitor, player first, with the honest label and the
// request; "Make your own from this" opens the home page with the request in its box (signed in: the question screen
// with it); a phone at 390x844, a laptop at 1440x900, and the Arabic page; Take down (with a reason) is the undo.
// SHOTS_DIR=<dir> saves the screens for review.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { databaseUrl, firstSong, oidcPort, prodDbName, prodUrl } from './env';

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
async function shoot(page: Page, name: string, fullPage = false) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(400);
  // the pages scroll inside themselves (.song-page, .admin): for the whole page, let the document grow instead
  if (fullPage) {
    await page.evaluate(() => {
      for (const el of [document.documentElement, document.body, document.getElementById('root'), ...Array.from(document.querySelectorAll<HTMLElement>('.song-page, .admin, .adm-main'))]) {
        if (el) { el.style.height = 'auto'; el.style.overflow = 'visible'; el.style.position = 'static'; }
      }
    });
  }
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage });
  if (fullPage) await page.reload();
}
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36';
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: ANDROID, baseURL: prodUrl };
const LAPTOP = { viewport: { width: 1440, height: 900 }, baseURL: prodUrl };
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);

/** The hourly scan runs now (it is a waiting job; the worker polls every second). */
const wakeHourlyScan = () => prodSql(`update jobs set run_after = now(), attempts = 0, locked_at = null where kind = 'operator_hourly' and done_at is null`);
/** Earlier daily tracks, passed on days before today (for "Yesterday and before"). */
async function earlierTracks() {
  const rows: [string, string, string, string, string][] = [
    ['tavern-night', 'Tavern night', 'ليلة الخان', 'slow tavern music with flute and hand drum for a game night', 'لحن خان بطيء بفلوت وطبلة يد لليلة ألعاب'],
    ['rain-roof', 'Rain on the roof', 'مطر على السطح', 'soft piano and rain for study', 'بيانو ناعم ومطر للمذاكرة'],
    ['oud-bass-drive', 'Desert drive', 'مشوار البر', 'a steady beat with oud and deep bass for a long drive', 'إيقاع ثابت بعود وباص عميق لمشوار طويل'],
  ];
  for (const [i, [rid, en, ar, req, reqAr]] of rows.entries()) {
    await prodSql(
      `insert into daily_tracks (id, request_id, request_en, request_ar, title_en, title_ar, code, shape, checks, made_on, state, day, decided_by, decided_at, plays, make_own)
       values ($1, $2, $3, $4, $5, $6, $7, '', '{}', $8, 'passed', $8, 'e2e-admin@example.com', now(), $9, $10)`,
      [`e2eearlier${i}0`, rid, req, reqAr, en, ar, `setcpm(26)\ns("bd*2, hh*4").bank("808").gain(.6)\nnote("c4 e4 g4").s("triangle").gain(.3)`, daysAgo(i + 1), 40 - i * 10, i]);
  }
}

/** The hourly scan is not running now (the server's first one, at its start, makes the day's candidates too). */
const scanIdle = async () => Number((await prodSql(`select count(*)::int as n from jobs where done_at is null and (kind = 'machines_run' or (kind = 'operator_hourly' and locked_at is not null))`))[0].n) === 0
  && Number((await prodSql(`select coalesce(sum(held_usd), 0)::float8 as h from daily_track_runs`))[0].h) === 0;

test.beforeAll(async () => {
  // a clean day: after the server's own first scan has finished, its candidates and its run are wiped
  await expect.poll(scanIdle, { timeout: 120_000 }).toBe(true);
  await prodSql(`delete from daily_tracks; delete from daily_track_runs; delete from comeback_mail_alerts where key like 'daily:%'`);
  await prodSql(`delete from rate_limits where key like 'daily%'`);
});

test('the machine publishes today\'s track by itself; a signed-out visitor hears it and makes their own from it; Take down is the undo', async ({ browser }) => {
  // ---- nothing yet
  const anon = await browser.newContext(PHONE);
  const phone = await anon.newPage();
  expect((await phone.request.get(`${prodUrl}/daily`)).status()).toBe(404);

  // ---- the machine's run: woken now (it runs from the hourly scan, once a day)
  await wakeHourlyScan();
  // it decides by itself: a track for today, and none left undecided
  await expect.poll(async () => Number((await prodSql(`select count(*)::int as n from daily_tracks where state = 'passed' and day = $1`, [today()]))[0].n), { timeout: 120_000 }).toBe(1);
  await expect.poll(scanIdle, { timeout: 120_000 }).toBe(true);
  expect(Number((await prodSql(`select count(*)::int as n from daily_tracks where state = 'waiting'`))[0].n)).toBe(0);
  const made = (await prodSql(`select id, title_en, request_en, decided_by from daily_tracks where day = $1`, [today()]))[0] as { id: string; title_en: string; request_en: string; decided_by: string };
  expect(made.decided_by).toBe('checks');
  const title = made.title_en;
  const request = made.request_en;
  const used = await prodSql(`select audience, visitor_id from usage_events where visitor_id = 'daily-track'`);
  expect(used.length).toBeGreaterThan(0);
  for (const u of used) expect(u).toEqual({ audience: 'machine', visitor_id: 'daily-track' });
  await earlierTracks();

  // ---- the admin's Activity page, on a laptop
  const adminCtx = await browser.newContext(LAPTOP);
  const admin = await adminCtx.newPage();
  await admin.goto('/');
  await admin.getByRole('link', { name: /Continue with Google/ }).first().click();
  await expect(admin).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await admin.getByRole('textbox', { name: 'Email' }).fill('e2e-admin@example.com');
  await admin.getByRole('textbox', { name: 'Name' }).fill('Admin Person');
  await admin.getByRole('button', { name: 'Sign in as this person' }).click();
  await admin.waitForURL((u) => u.origin === prodUrl);
  await firstSong(admin);
  await admin.goto('/admin/daily');
  await expect(admin).toHaveURL(/\/admin\/activity$/);
  await admin.getByRole('tab', { name: 'Daily track' }).click();
  const row = admin.getByTestId(`daily-${made.id}`);
  await expect(row).toContainText(title);
  await expect(row.locator('.adm-pill')).toHaveText('Published');
  await expect(row.getByRole('link', { name: 'View ↗' })).toHaveAttribute('href', `/daily/${today()}`);
  await expect(admin.getByRole('button', { name: /^(Approve|Reject|Pass)/ })).toHaveCount(0);
  await expect(admin.locator('.adm-strip li')).toHaveCount(7);
  await expect(admin.locator('.adm-strip li').first()).toContainText(title);
  await admin.getByText('How this works').click();
  await expect(admin.getByTestId('daily-machine')).toContainText('The daily track is on');
  await expect(admin.getByTestId('daily-stop')).toContainText('Stop rule: after 30 posted tracks, if fewer than 1 in 100 plays');
  await shoot(admin, 'laptop-admin-1-activity');
  await row.getByRole('button', { name: `Play ${title}` }).click();
  await expect(row.getByRole('button', { name: `Stop ${title}` })).toBeVisible({ timeout: 30_000 });
  await row.getByRole('button', { name: `Stop ${title}` }).click();

  // ---- a signed-out visitor on a phone: /daily, player first
  await phone.route('**/api/try', (r) => r.fulfill({ json: { available: false } }));
  await phone.route('**/api/try/event', (r) => r.fulfill({ json: { ok: true } }));
  const res = await phone.goto('/daily');
  expect(res!.status()).toBe(200);
  expect(res!.headers()['x-robots-tag']).toBeUndefined();
  await expect(phone.getByRole('heading', { level: 1, name: title })).toBeVisible();
  await expect(phone.getByTestId('daily-label')).toHaveText('Made by Shawarma’s machine');
  await expect(phone.locator('.daily-request')).toHaveText(request);
  await expect(phone.locator('.song-parts')).toBeVisible();
  await expect(phone.locator('.daily-row')).toHaveCount(3);
  await expect(phone.locator('.daily-row').first()).toContainText('Tavern night');
  await expect(phone.getByRole('link', { name: 'Make your own from this' })).toHaveCount(1);
  await expect(phone.locator('.daily-ideas a')).toHaveText(['Make it faster', 'Add a flute', 'Darker, for a night scene']);
  await expect(phone).toHaveTitle(`${title} · Daily track · Shawarma`);
  await shoot(phone, 'phone-1-daily');
  await shoot(phone, 'phone-1-daily-full', true);
  await phone.locator('.song-head .song-play').click();
  await expect(phone.locator('.song-head .song-play')).toHaveAttribute('aria-label', 'Stop', { timeout: 30_000 });
  await phone.locator('.song-head .song-play').click();
  // "Make your own from this": the home page's box with the request in it, ready to make
  await phone.getByRole('link', { name: 'Make your own from this' }).click();
  await phone.waitForURL((u) => u.pathname === '/');
  await expect(phone.locator('#try-request')).toHaveValue(request);
  expect(new URL(phone.url()).search).toBe('');
  await shoot(phone, 'phone-2-home-prefilled');
  await expect.poll(async () => Number((await prodSql(`select make_own from daily_tracks where title_en = $1 and state = 'passed'`, [title]))[0].make_own)).toBe(1);
  // a change idea goes to the same place, with the idea added
  await phone.goto('/daily');
  await phone.locator('.daily-ideas a', { hasText: 'Make it faster' }).click();
  await phone.waitForURL((u) => u.pathname === '/');
  await expect(phone.locator('#try-request')).toHaveValue(`${request}, make it faster`);

  // ---- the same page on a laptop, and a day's own address
  const lap = await (await browser.newContext(LAPTOP)).newPage();
  await lap.goto(`/daily/${today()}`);
  await expect(lap.getByRole('heading', { level: 1, name: title })).toBeVisible();
  await shoot(lap, 'laptop-1-daily');
  await shoot(lap, 'laptop-1-daily-full', true);
  // an earlier day, and a future day (404)
  await lap.locator('.daily-row-words').first().click();
  await expect(lap.getByRole('heading', { level: 1, name: 'Tavern night' })).toBeVisible();
  expect((await lap.request.get(`${prodUrl}/daily/2099-01-01`)).status()).toBe(404);

  // ---- Arabic, right to left
  const ar = await (await browser.newContext(PHONE)).newPage();
  await ar.goto('/ar/daily');
  await expect(ar.locator('html')).toHaveAttribute('dir', 'rtl');
  // the label, and the play counted on the phone above (once per visitor a day, as a shared track's)
  await expect(ar.getByTestId('daily-label')).toHaveText('سوّاه شاورما، تشغيلة وحدة');
  await expect(ar.getByRole('link', { name: 'سوّ لحنك من هذا' })).toBeVisible();
  await expect(ar.locator('.daily-row').first()).toContainText('ليلة الخان');
  await shoot(ar, 'phone-ar-1-daily');
  await shoot(ar, 'phone-ar-1-daily-full', true);
  // the smallest phone: the header (name, language, look) fits, and nothing scrolls sideways
  for (const url of ['/ar/daily', '/daily']) {
    await ar.setViewportSize({ width: 320, height: 568 });
    await ar.goto(url);
    await expect(ar.getByTestId('daily-label')).toBeVisible();
    expect(await ar.locator('.song-page').evaluate((el) => el.scrollWidth - el.clientWidth), url).toBeLessThanOrEqual(0);
  }

  // ---- signed in: "Make your own from this" opens the question screen with the request in its box
  await admin.goto(`/?ask=${encodeURIComponent(request)}`);
  await expect(admin.getByRole('heading', { name: 'What do you want to hear?', level: 1 })).toBeVisible();
  await expect(admin.locator('.start-page textarea')).toHaveValue(request);
  await shoot(admin, 'laptop-2-signed-in-question-prefilled');
  // a track made in Arabic mode: its "Make your own from this" carries the picks; the question screen opens with the
  // mode on and the same maqam, rhythm and lead chosen, and the words in the box
  await admin.goto(`/?ask=${encodeURIComponent(request)}&arabic=${encodeURIComponent('hijaz,saidi,ney')}`);
  await expect(admin.locator('.start-page textarea')).toHaveValue(request);
  await expect(admin.getByRole('switch', { name: 'Arabic mode الوضع العربي' })).toBeChecked();
  for (const [g, n] of [['Maqam المقام', 'Hijaz'], ['Rhythm الإيقاع', 'Saidi'], ['Lead instrument الآلة الرئيسية', 'Ney']] as const) {
    await expect(admin.getByRole('group', { name: g }).getByRole('button', { name: new RegExp(`^${n}`) })).toHaveAttribute('aria-pressed', 'true');
  }
  // the address loses the words and the picks once used
  await expect.poll(() => new URL(admin.url()).search).toBe('');

  // the "What you can make" page links the daily page once
  await lap.goto('/make');
  // the link comes once the page exists (the site asks the server, whose answer is at most 10 seconds old)
  await expect.poll(async () => { await lap.goto('/make'); const l = lap.getByRole('link', { name: 'Hear today’s track, made by Shawarma’s machine' }); await l.waitFor({ timeout: 3000 }).catch(() => {}); return l.count(); }, { timeout: 30_000 }).toBe(1);
  await expect(lap.getByRole('link', { name: 'Hear today’s track, made by Shawarma’s machine' })).toHaveAttribute('href', '/daily');
  // the sitemap lists the day
  expect(await (await lap.request.get(`${prodUrl}/daily/sitemap.xml`)).text()).toContain(`/daily/${today()}`);

  // ---- the undo: Take down asks for one line, then the track is off the site
  await admin.goto('/admin/activity?type=daily');
  await row.getByRole('button', { name: 'Take down' }).click();
  await expect(row.getByRole('button', { name: 'Take down' })).toBeDisabled();
  expect(await admin.evaluate(async (id) => (await fetch(`/api/admin/daily/${id}/take-down`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, made.id)).toBe(400);
  await row.getByRole('textbox').fill('e2e: melody repeats too much');
  await row.getByRole('button', { name: 'Take down' }).click();
  await expect(row.locator('.adm-pill')).toHaveText('Taken off');
  await expect(row).toContainText('e2e: melody repeats too much');
  expect((await lap.request.get(`${prodUrl}/daily/${today()}`)).status()).toBe(404);
  await adminCtx.close();
  await anon.close();
});
