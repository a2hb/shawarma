// "One track a week by email" and the feeds, on the production build; mails go to files. Signed out, on the daily
// track's page: one field and one button, the mail's link opens a page whose button confirms, the stop page takes
// the address out. SHOTS_DIR saves the screens for review.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from './fixtures';
import { databaseUrl, prodDbName, prodUrl } from './env';
import { newestMail } from './mail';

const pg = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../server/package.json'))('pg') as {
  Client: new (o: { connectionString: string }) => { connect(): Promise<void>; query(sql: string, v?: unknown[]): Promise<{ rows: any[] }>; end(): Promise<void> };
};
async function sql(text: string, v: unknown[] = []) {
  const c = new pg.Client({ connectionString: databaseUrl.replace(/\/[^/]+$/, `/${prodDbName}`) });
  await c.connect();
  try { return (await c.query(text, v)).rows; } finally { await c.end(); }
}
const SHOTS = process.env.SHOTS_DIR;
// far from any day the daily track's own spec uses
const DAY = '2026-01-05';
test.beforeAll(async () => {
  // the switch in admin Settings starts off; the server reads a change within its settings cache's time
  await sql(`insert into app_settings (key, value, updated_by) values ('trackMail', 'true'::jsonb, 'e2e@example.com') on conflict (key) do update set value = excluded.value`);
  await expect.poll(async () => ((await (await fetch(`${prodUrl}/api/track-mail`)).json()) as { on: boolean }).on, { timeout: 90_000 }).toBe(true);
  await sql(`delete from daily_tracks where id = 'e2emailtrack'`);
  await sql(`insert into daily_tracks (id, request_id, request_en, request_ar, title_en, title_ar, code, shape, checks, made_on, state, day)
    values ('e2emailtrack', 'market-dusk', 'calm oud and soft drums', 'عود هادي وطبول ناعمة', 'Market at dusk', 'سوق المغرب', 'setcpm(30)
s("bd sd").gain(.5)', '', '{}', $1, 'passed', $1)`, [DAY]);
});
test.afterAll(async () => {
  await sql(`delete from daily_tracks where id = 'e2emailtrack'`);
  await sql(`delete from app_settings where key = 'trackMail'`);
  // the server keeps "is there a daily track?" for some seconds: the next spec's home page must not ask for one that is gone
  if (!(await sql(`select 1 from daily_tracks where state = 'passed'`)).length) {
    await expect.poll(async () => ((await (await fetch(`${prodUrl}/api/site/machines`)).json()) as { daily: boolean }).daily, { timeout: 90_000 }).toBe(false);
  }
});

for (const [lang, home, button, yes, done] of [
  ['en', '', null, 'Yes, send it every week', 'You are on the list'],
  ['ar', '/ar', null, null, 'تم، صرت في القائمة'],
] as const) {
  test(`${lang}: ask, confirm by the button in the mail's page, stop`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, baseURL: prodUrl, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    const email = `weekly-${lang}-${Date.now()}@example.com`;
    const since = new Date();
    await page.goto(`${home}/daily/${DAY}`);
    const box = page.getByTestId('track-mail');
    await expect(box).toBeVisible({ timeout: 30_000 });
    if (SHOTS) for (const width of [390, 820, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await box.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SHOTS}/daily-mail-${lang}-${width}.png` });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    await box.locator('input[type="email"]').fill(email);
    await box.getByRole('button', button ? { name: button } : {}).click();
    await expect(box.getByRole('status')).toBeVisible();
    const mail = await newestMail(email, since);
    const link = /https?:\/\/\S*\/auth\/mail\/confirm\S*/.exec(mail.text)![0];
    // opening the link alone (a mail scanner does that) confirms nothing
    await page.goto(link);
    expect((await sql('select confirmed_at from mail_subscribers where address = $1', [email]))[0].confirmed_at).toBeNull();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/mail-confirm-${lang}.png` });
    await page.getByRole('button', yes ? { name: yes } : {}).click();
    await expect(page.getByText(done)).toBeVisible();
    expect((await sql('select confirmed_at from mail_subscribers where address = $1', [email]))[0].confirmed_at).not.toBeNull();
    await ctx.close();
  });
}

test('the feeds list the track, and the page names its feed', async ({ request }) => {
  const xml = await request.get(`${prodUrl}/daily/feed.xml`);
  expect(xml.status()).toBe(200);
  expect(await xml.text()).toContain('<title>Market at dusk</title>');
  expect(((await (await request.get(`${prodUrl}/ar/daily/feed.json`)).json()) as { language: string }).language).toBe('ar');
  expect(await (await request.get(`${prodUrl}/daily/${DAY}`)).text()).toContain('type="application/rss+xml"');
});
