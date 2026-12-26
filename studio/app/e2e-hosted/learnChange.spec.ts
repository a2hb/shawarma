// "Change this beat by asking" on the Learn pages, signed out, on the production build with the fake AI: an example
// plays, one tap changes it on the server's visitor path, and the changed track is the visitor's own card (Keep my
// track, Share link). The page sends the example's key only. SHOTS_DIR saves the screens for review.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { databaseUrl, prodDbName, prodUrl } from './env';

const pg = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../server/package.json'))('pg') as {
  Client: new (o: { connectionString: string }) => { connect(): Promise<void>; query(sql: string, v?: unknown[]): Promise<{ rows: any[] }>; end(): Promise<void> };
};
async function sql(text: string, v: unknown[] = []) {
  const c = new pg.Client({ connectionString: databaseUrl.replace(/\/[^/]+$/, `/${prodDbName}`) });
  await c.connect();
  try { return (await c.query(text, v)).rows; } finally { await c.end(); }
}
const SHOTS = process.env.SHOTS_DIR;
const shoot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

let budgets: { pool: string; daily_usd: string }[] = [];
test.beforeAll(async () => {
  budgets = await sql(`select pool, daily_usd from daily_budgets where pool in ('visitor', 'global')`);
  await sql(`update daily_budgets set daily_usd = 50 where pool in ('visitor', 'global')`);
});
test.afterAll(async () => { for (const b of budgets) await sql('update daily_budgets set daily_usd = $2 where pool = $1', [b.pool, b.daily_usd]); });
test.beforeEach(async () => { await sql(`delete from rate_limits where key like 'tryChangeIp:%'`); });

for (const [lang, width, words] of [
  ['en', 390, { faster: 'Faster', keep: 'Keep my track', changed: 'Changed: faster', home: '' }],
  ['ar', 1440, { faster: 'أسرع', keep: 'احتفظ بلحني', changed: 'تعدّل: أسرع', home: '/ar' }],
] as const) {
  test(`${lang} at ${width}: an example plays, one tap changes it, and it is the visitor's own track`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, baseURL: prodUrl, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    const refused: string[] = [];
    page.on('console', (m) => { if (/Content Security Policy|Refused to/.test(m.text())) refused.push(m.text()); });
    const asked: unknown[] = [];
    page.on('request', (r) => { if (r.url().endsWith('/api/try/example')) asked.push(r.postDataJSON()); });
    await page.goto(`${words.home}/learn/examples`);
    const house = page.locator('section.ld-example', { has: page.locator('#house') });
    await house.locator('.ld-explay-play').click();
    await expect(house.locator('.ld-explay-play')).toHaveAttribute('data-playing', 'true');
    await expect(house.locator('.ld-explay-on')).toBeVisible();
    await page.waitForTimeout(1500);
    await house.scrollIntoViewIfNeeded();
    await shoot(page, `learn-play-${lang}-${width}`);

    await house.locator('.ld-change-ex').getByRole('button', { name: words.faster, exact: true }).click();
    const card = house.locator('[data-try-song]');
    await expect(card).toBeVisible({ timeout: 45_000 });
    await expect(card.locator('.ld-change-head')).toContainText(words.changed);
    await expect(card.getByRole('button', { name: words.keep })).toBeVisible();
    expect(asked).toEqual([{ example: 'example-house', chip: 'faster' }]);
    // it plays by itself, or after one tap where the browser wants one; the recording stopped
    const play = card.locator('[data-try-play]');
    await expect.poll(async () => {
      if (await play.getAttribute('data-playing') === 'true') return true;
      if (await play.getAttribute('data-tap') === 'true') await play.click();
      return false;
    }, { timeout: 45_000 }).toBe(true);
    await expect(house.locator('.ld-explay-play')).not.toHaveAttribute('data-playing', 'true');
    await card.scrollIntoViewIfNeeded();
    await shoot(page, `learn-changed-${lang}-${width}`);
    const row = (await sql('select example, code, changed_code from visitor_songs where id = $1', [await card.getAttribute('data-try-song')]))[0];
    expect(row.example).toBe('example-house');
    expect(row.changed_code).not.toBe(row.code);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(refused).toEqual([]);
    // the home page still offers its own first track
    const home = await page.request.get('/api/try');
    expect((await home.json() as { song?: unknown }).song).toBeUndefined();
    await ctx.close();
  });
}

test('a guide\'s small beat: the box opens from one line and draws its controls then', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, baseURL: prodUrl });
  const page = await ctx.newPage();
  await page.goto('/learn/tutorial');
  const box = page.locator('[data-example-change="first"]');
  await expect(box.locator('[data-change-chip]')).toHaveCount(0);
  await box.locator('summary').click();
  await expect(box.locator('[data-change-chip]')).toHaveCount(3);
  await box.locator('input').fill('hi');
  await box.locator('button[type="submit"]').click();
  await expect(box.getByRole('alert')).toHaveText('Say what to change, in a few words.');
  await shoot(page, 'tutorial-box-open-390');
  await ctx.close();
});
