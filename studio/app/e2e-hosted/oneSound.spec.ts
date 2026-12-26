// One sound at a time on the home page (audio/oneSound.ts). Its players knew nothing of each other: the example
// songs (learn/listen.ts) and the visitor's own song (tryBox.ts, the real engine). A visitor reported two playing
// over each other: starting any one must stop the others.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from './fixtures';
import { databaseUrl, prodDbName, prodUrl } from './env';

const TIKTOK_ANDROID = 'Mozilla/5.0 (Linux; Android 14; SM-A156M Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/129.0.6668.100 Mobile Safari/537.36 trill_370104 BytedanceWebview/d8a21c6';
type PgClient = { connect(): Promise<void>; query(sql: string, values?: unknown[]): Promise<{ rows: any[] }>; end(): Promise<void> };
const pg = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../server/package.json'))('pg') as {
  Client: new (o: { connectionString: string }) => PgClient;
};
async function prodSql(text: string, values: unknown[] = []) {
  const c = new pg.Client({ connectionString: databaseUrl.replace(/\/[^/]+$/, `/${prodDbName}`) });
  await c.connect();
  try { return (await c.query(text, values)).rows; } finally { await c.end(); }
}

test('the visitor\'s own song and an example song stop each other', async ({ browser }) => {
  await prodSql(`delete from rate_limits where key like 'tryIp:%'`);
  await prodSql(`update daily_budgets set daily_usd = 20 where pool in ('visitor', 'global')`);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: TIKTOK_ANDROID, baseURL: prodUrl });
  const page = await ctx.newPage();
  await page.goto('/go/tiktok');
  const box = page.locator('[data-try]');
  await expect(box).toHaveAttribute('data-try-ready', '');
  // on Android the song plays by itself once it is made
  await box.getByRole('button', { name: 'Make my track' }).tap();
  const song = page.locator('[data-try-song]');
  await expect(song.getByRole('button', { name: 'Stop your track' })).toBeVisible({ timeout: 30_000 });
  const example = page.locator('button[data-listen]').first();
  await example.scrollIntoViewIfNeeded();
  await example.tap();
  await expect(example).toHaveAttribute('data-playing', 'true');
  await expect(song.getByRole('button', { name: 'Play your track' })).toBeVisible();
  // and the other way round
  await song.scrollIntoViewIfNeeded();
  await song.getByRole('button', { name: 'Play your track' }).tap();
  await expect(song.getByRole('button', { name: 'Stop your track' })).toBeVisible({ timeout: 30_000 });
  await expect(example).toHaveAttribute('data-playing', 'false');
  await ctx.close();
});
