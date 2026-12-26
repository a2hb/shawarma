import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from './fixtures';
import { databaseUrl, prodDbName, prodUrl } from './env';

type PgClient = { connect(): Promise<void>; query(sql: string, values?: unknown[]): Promise<{ rows: any[] }>; end(): Promise<void> };
const pg = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../server/package.json'))('pg') as {
  Client: new (o: { connectionString: string }) => PgClient;
};
async function prodSql(text: string, values: unknown[] = []) {
  const c = new pg.Client({ connectionString: databaseUrl.replace(/\/[^/]+$/, `/${prodDbName}`) });
  await c.connect();
  try { return (await c.query(text, values)).rows; } finally { await c.end(); }
}

test('three quick taps on one spot are reported as rage taps, once; a mouse selecting text is not', async ({ browser }) => {
  await prodSql(`delete from error_events where type = 'PageCheck'`);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, baseURL: prodUrl });
  const page = await ctx.newPage();
  await page.goto('/');
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toBeVisible();
  // a mouse's triple-click on text selects it to copy: no report
  for (let i = 0; i < 6; i++) await heading.click({ delay: 0 });
  await page.waitForTimeout(2000);
  expect(await prodSql(`select message from error_events where type = 'PageCheck'`)).toEqual([]);
  // a finger's: one report
  for (let i = 0; i < 6; i++) await heading.tap();
  await expect.poll(async () => (await prodSql(`select message from error_events where type = 'PageCheck'`)).map((r) => r.message), { timeout: 10_000 })
    .toEqual([expect.stringMatching(/^rage taps on ".+" \(\/\)$/)]);
  await ctx.close();
});
