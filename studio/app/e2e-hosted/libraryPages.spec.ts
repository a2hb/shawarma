// The library pages and the monthly loop pack end to end, on the production build with the fake AI: the machines'
// run (woken in the database) makes tracks, its checks pass them, and a page with enough tracks and a pack with its
// 8 loops go public with nobody asked: a signed-out visitor hears a track (phone 390x844, laptop 1440x900, Arabic
// right to left) and "Make your own from this" fills the home page's box; the pack's page plays and its zip
// downloads with 8 WAV files. The admin's Activity page lists it all; Take off (with a reason) and Put back are the
// undo; Automations shows the rows. SHOTS_DIR=<dir> keeps the screens.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { LIBRARY_PAGES, themeOf } from '@shawarma/shared';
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
  // the public pages scroll inside .landing: for the whole page, let the document grow
  if (fullPage) {
    await page.evaluate(() => {
      for (const el of [document.documentElement, document.body, document.getElementById('root'), ...Array.from(document.querySelectorAll<HTMLElement>('.landing'))]) {
        if (el) { el.style.height = 'auto'; el.style.overflow = 'visible'; }
      }
    });
  }
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage });
}
/** The admin view scrolls inside itself: for the whole page, let the document grow. */
async function shootAdmin(page: Page, name: string) {
  if (!SHOTS) return;
  await page.evaluate(() => {
    for (const el of [document.documentElement, document.body, document.getElementById('root'), ...Array.from(document.querySelectorAll<HTMLElement>('.admin, .adm-main, .landing'))]) {
      if (el) { el.style.height = 'auto'; el.style.overflow = 'visible'; el.style.position = 'static'; }
    }
  });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
  await page.reload();
}
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36';
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: ANDROID, baseURL: prodUrl };
const LAPTOP = { viewport: { width: 1440, height: 900 }, baseURL: prodUrl };
const PAGE = LIBRARY_PAGES[0];
const MONTH = new Date().toISOString().slice(0, 7);

const wakeHourlyScan = () => prodSql(`update jobs set run_after = now(), attempts = 0, locked_at = null where kind = 'operator_hourly' and done_at is null`);
const scanIdle = async () => Number((await prodSql(`select count(*)::int as n from jobs where done_at is null and (kind = 'machines_run' or (kind = 'operator_hourly' and locked_at is not null))`))[0].n) === 0
  && Number((await prodSql(`select coalesce(sum(held_usd), 0)::float8 as h from machine_runs`))[0].h) === 0;
const count = async (sql: string) => Number((await prodSql(sql))[0].n);
/** The names in a stored zip's central directory. */
function zipNames(zip: Buffer): { name: string; size: number }[] {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const n = zip.readUInt16LE(end + 10);
  let p = zip.readUInt32LE(end + 16);
  const out: { name: string; size: number }[] = [];
  for (let i = 0; i < n; i++) {
    const len = zip.readUInt16LE(p + 28);
    out.push({ name: zip.subarray(p + 46, p + 46 + len).toString('ascii'), size: zip.readUInt32LE(p + 24) });
    p += 46 + len + zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32);
  }
  return out;
}
async function signInAdmin(page: Page) {
  await page.goto('/');
  await page.getByRole('link', { name: /Continue with Google/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill('e2e-admin@example.com');
  await page.getByRole('textbox', { name: 'Name' }).fill('Admin Person');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
  await page.waitForURL((u) => u.origin === prodUrl);
  await firstSong(page);
}

test.beforeAll(async () => {
  // a clean start: after the server's own first scan has finished, the machines' candidates and runs are wiped
  await expect.poll(scanIdle, { timeout: 180_000 }).toBe(true);
  await prodSql(`delete from machine_tracks; delete from machine_runs; delete from library_pages; delete from loop_packs; delete from loop_pack_terms;
    delete from comeback_mail_alerts where key like 'library:%' or key like 'loop:%'; delete from rate_limits where key like 'library%' or key like 'loopZip%'`);
});

test('the machines publish a page and a pack by themselves; a visitor hears the page and makes their own; the zip; Take off and Put back; Automations', async ({ browser }) => {
  test.setTimeout(420_000);
  const anon = await browser.newContext(PHONE);
  const phone = await anon.newPage();
  await phone.route('**/api/try', (r) => r.fulfill({ json: { available: false } }));
  await phone.route('**/api/try/event', (r) => r.fulfill({ json: { ok: true } }));
  // ---- nothing yet
  for (const url of [`/library/${PAGE.id}`, `/loops/${MONTH}`, `/loops/${MONTH}.zip`]) {
    const r = await phone.request.get(`${prodUrl}${url}`);
    expect(r.status(), url).toBe(404);
    expect(r.headers()['x-robots-tag'], url).toBe('noindex');
  }

  // ---- the machines' run: woken now (they run from the hourly scan)
  await wakeHourlyScan();
  await expect.poll(() => count(`select count(*)::int as n from library_pages where page_id = '${PAGE.id}' and unpublished_at is null`), { timeout: 240_000 }).toBe(1);
  await expect.poll(() => count(`select count(*)::int as n from loop_packs where month = '${MONTH}' and unpublished_at is null`), { timeout: 300_000 }).toBe(1);
  await expect.poll(scanIdle, { timeout: 180_000 }).toBe(true);
  expect(await count(`select count(*)::int as n from machine_tracks where state = 'waiting'`)).toBe(0);
  expect((await prodSql(`select published_by from library_pages where page_id = '${PAGE.id}'`))[0].published_by).toBe('checks');
  const cards = await count(`select count(*)::int as n from machine_tracks where kind = 'library' and target = '${PAGE.id}' and state = 'passed'`);
  expect(cards).toBeGreaterThanOrEqual(3);
  for (const u of await prodSql(`select distinct audience, visitor_id from usage_events where visitor_id in ('library-pages', 'loop-pack')`)) expect(u.audience).toBe('machine');

  // ---- the admin's Activity page, on a laptop
  const adminCtx = await browser.newContext(LAPTOP);
  const admin = await adminCtx.newPage();
  await signInAdmin(admin);
  await admin.goto('/admin/approvals?tab=library');
  await expect(admin).toHaveURL(/\/admin\/activity\?tab=library$/);
  await admin.getByText('How this works').click();
  await expect(admin.getByTestId('library-machine')).toContainText('The library machine is on');
  await expect(admin.getByTestId('loop-machine')).toContainText('The loop pack machine is on');
  await admin.getByRole('tab', { name: 'Library' }).click();
  const pageRow = admin.getByTestId(`page-${PAGE.id}`);
  await expect(pageRow.locator('.adm-pill')).toHaveText('Published');
  await expect(admin.getByRole('button', { name: /^(Approve|Reject|Publish)/ })).toHaveCount(0);
  const first = admin.getByRole('row').filter({ has: admin.getByRole('button', { name: /^(Play|Stop) / }) }).first();
  const title = (await first.locator('strong').first().textContent())!;
  await first.getByRole('button', { name: `Play ${title}` }).click();
  await expect(first.getByRole('button', { name: `Stop ${title}` })).toBeVisible({ timeout: 30_000 });
  await first.getByRole('button', { name: `Stop ${title}` }).click();
  await admin.getByRole('tab', { name: 'Loop pack' }).click();
  const packRow = admin.getByTestId(`pack-${MONTH}`);
  await expect(packRow.locator('.adm-pill')).toHaveText('Published');
  await shootAdmin(admin, 'laptop-admin-1-activity-packs');

  // ---- a signed-out visitor on a phone: the page, a track plays, "Make your own from this" fills the home box
  const res = await phone.goto(`/library/${PAGE.id}`);
  expect(res!.status()).toBe(200);
  expect(res!.headers()['x-robots-tag']).toBeUndefined();
  await expect(phone.getByRole('heading', { level: 1 })).toHaveText(PAGE.words.en.title);
  await expect(phone.getByTestId('library-label')).toContainText('Made by Shawarma’s machine');
  await expect(phone.locator('.lib-card')).toHaveCount(cards);
  await expect(phone).toHaveTitle(`${PAGE.words.en.title} · Shawarma`);
  await shoot(phone, 'phone-1-library');
  await shoot(phone, 'phone-1-library-full', true);
  const card = phone.locator('.lib-card').first();
  const name = (await card.locator('h3').textContent())!;
  await card.locator('.lib-play').click();
  await expect(card.locator('.lib-play')).toHaveAttribute('aria-label', 'Stop', { timeout: 30_000 });
  await card.locator('.lib-play').click();
  const slot = PAGE.words.en.tracks.findIndex((x) => x.name === name);
  await card.getByRole('link', { name: 'Make your own from this' }).click();
  await phone.waitForURL((u) => u.pathname === '/');
  await expect(phone.locator('#try-request')).toHaveValue(PAGE.words.en.tracks[slot].request);
  await shoot(phone, 'phone-2-home-prefilled');
  await expect.poll(async () => count(`select coalesce(sum(make_own), 0)::int as n from machine_tracks where kind = 'library' and target = '${PAGE.id}'`)).toBe(1);

  // the same page on a laptop, and in Arabic
  const lap = await (await browser.newContext(LAPTOP)).newPage();
  await lap.goto(`/library/${PAGE.id}`);
  await expect(lap.getByRole('heading', { level: 1 })).toHaveText(PAGE.words.en.title);
  await shoot(lap, 'laptop-1-library');
  await shoot(lap, 'laptop-1-library-full', true);
  const ar = await (await browser.newContext(PHONE)).newPage();
  await ar.goto(`/ar/library/${PAGE.id}`);
  await expect(ar.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(ar.getByRole('heading', { level: 1 })).toHaveText(PAGE.words.ar.title);
  await expect(ar.getByTestId('library-label')).toContainText('سوّاه شاورما');
  await expect(ar.getByRole('link', { name: 'سوّ لحنك من هذا' }).first()).toBeVisible();
  await shoot(ar, 'phone-ar-1-library');
  await shoot(ar, 'phone-ar-1-library-full', true);
  const arLap = await (await browser.newContext(LAPTOP)).newPage();
  await arLap.goto(`/ar/library/${PAGE.id}`);
  await shoot(arLap, 'laptop-ar-1-library-full', true);
  // the index, the sitemap and the list page's link
  await lap.goto('/library');
  await expect(lap.getByRole('link', { name: PAGE.words.en.title })).toBeVisible();
  await expect(lap.getByRole('link', { name: LIBRARY_PAGES[1].words.en.title })).toHaveCount(0);
  await shoot(lap, 'laptop-2-library-index');
  expect(await (await lap.request.get(`${prodUrl}/library/sitemap.xml`)).text()).toContain(`/library/${PAGE.id}</loc>`);
  await lap.goto('/make');
  // the link comes once the page exists (the site asks the server, whose answer is at most 10 seconds old)
  await expect.poll(async () => { await lap.goto('/make'); const l = lap.getByRole('link', { name: 'The library: tracks for a use and a sound, and the monthly loop pack' }); await l.waitFor({ timeout: 3000 }).catch(() => {}); return l.count(); }, { timeout: 30_000 }).toBe(1);
  await expect(lap.getByRole('link', { name: 'The library: tracks for a use and a sound, and the monthly loop pack' })).toHaveAttribute('href', '/library');

  // ---- the loop pack
  const packPage = await (await browser.newContext(PHONE)).newPage();
  const pr = await packPage.goto(`/loops/${MONTH}`);
  expect(pr!.status()).toBe(200);
  await expect(packPage.getByRole('heading', { level: 1 })).toHaveText(`Eight loops for ${themeOf(MONTH).words.en.name}`);
  await expect(packPage.locator('.lib-card')).toHaveCount(8);
  await expect(packPage.getByTestId('pack-use')).toContainText('personal use, videos you post on social media and video sites');
  await shoot(packPage, 'phone-3-loop-pack');
  await shoot(packPage, 'phone-3-loop-pack-full', true);
  const loopCard = packPage.locator('.lib-card').first();
  await loopCard.locator('.lib-play').click();
  await expect(loopCard.locator('.lib-play')).toHaveAttribute('aria-label', 'Stop', { timeout: 30_000 });
  await loopCard.locator('.lib-play').click();
  const lapPack = await (await browser.newContext(LAPTOP)).newPage();
  await lapPack.goto(`/loops/${MONTH}`);
  await shoot(lapPack, 'laptop-3-loop-pack-full', true);
  const arPack = await (await browser.newContext(PHONE)).newPage();
  await arPack.goto(`/ar/loops/${MONTH}`);
  await expect(arPack.locator('html')).toHaveAttribute('dir', 'rtl');
  await shoot(arPack, 'phone-ar-3-loop-pack-full', true);
  // the zip downloads with 8 WAV files (and a note)
  const download = packPage.waitForEvent('download');
  await packPage.getByRole('link', { name: 'Download the zip' }).click();
  const file = await (await download).path();
  const entries = zipNames(fs.readFileSync(file!));
  expect(entries.filter((e) => e.name.endsWith('.wav'))).toHaveLength(8);
  for (const e of entries) { expect(e.name).toMatch(/^(\d{2}-[a-z0-9-]+\.wav|README\.txt)$/); expect(e.size).toBeGreaterThan(40); }
  await expect.poll(async () => count(`select downloads as n from loop_packs where month = '${MONTH}'`)).toBe(1);

  // ---- Automations (was Machines): one row per job, the money against $50
  await admin.goto('/admin/machines');
  await expect(admin).toHaveURL(/\/admin\/automations$/);
  await expect(admin.getByRole('link', { name: 'Automations' })).toHaveAttribute('aria-current', 'page');
  for (const id of ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7']) await expect(admin.getByTestId(`machine-${id}`)).toBeVisible();
  await expect(admin.getByTestId('machine-M4')).toContainText('Running');
  await expect(admin.getByTestId('machine-M5')).toContainText('Running');
  await expect(admin.getByTestId('machine-M6')).toContainText('Not built');
  await expect(admin.getByTestId('machines-cost')).toContainText('of $50.00');
  await expect(admin.getByTestId('machine-M4')).toContainText(' of 20 pages public');
  await shootAdmin(admin, 'laptop-admin-3-machines');
  // the weekly mail and an offer's last-day mail have their rows under the come-back mail
  await expect(admin.getByTestId('machine-M1-weekly')).toBeVisible();
  await expect(admin.getByTestId('machine-M1-test_end')).toBeVisible();
  // push messages: on here (the hosted production server has its keys)
  await expect(admin.getByTestId('machine-M1-push')).toContainText('Running');
  // ---- the undo: Take off asks for one line and the page or pack leaves the site; Put back brings it back
  for (const [type, id, url] of [['library', `page-${PAGE.id}`, `/library/${PAGE.id}`], ['pack', `pack-${MONTH}`, `/loops/${MONTH}.zip`]] as const) {
    await admin.goto(`/admin/activity?type=${type}`);
    const box = admin.getByTestId(id);
    await box.getByRole('button', { name: 'Take off' }).click();
    await expect(box.getByRole('button', { name: 'Take off' })).toBeDisabled();
    await box.getByRole('textbox').fill('e2e: taken off on purpose');
    await box.getByRole('button', { name: 'Take off' }).click();
    await expect(box.getByRole('button', { name: 'Put back' })).toBeVisible();
    await expect(box).toContainText('e2e: taken off on purpose');
    expect((await admin.request.get(`${prodUrl}${url}`)).status(), url).toBe(404);
    await box.getByRole('button', { name: 'Put back' }).click();
    await expect(box.locator('.adm-pill')).toHaveText('Published');
    expect((await admin.request.get(`${prodUrl}${url}`)).status(), url).toBe(200);
  }
  await shootAdmin(admin, 'laptop-admin-4-put-back');
  await adminCtx.close();
  await anon.close();
});
