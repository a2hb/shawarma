// Free downloads 3 MP3s a month (billing/entitlements.ts). Before: downloading the track (WAV and MP3) is Pro and
// its trial. On Free, Export says so and offers the trial instead of rendering; nothing is uploaded or stored.
// Accounts made before the change keep exporting (the video for TikTok stays free: sharing.spec.ts makes one on a new
// Free account).
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from './fixtures';
import { databaseUrl, firstSong, oidcPort } from './env';

type PgClient = { connect(): Promise<void>; query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>; end(): Promise<void> };
const pg = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../server/package.json'))('pg') as {
  Client: new (o: { connectionString: string }) => PgClient;
};
async function sql(q: string, values: unknown[] = []) {
  const c = new pg.Client({ connectionString: databaseUrl });
  await c.connect();
  try { return (await c.query(q, values)).rows; } finally { await c.end(); }
}
async function signIn(page: Page, email: string) {
  await page.goto('/');
  await page.getByRole('link', { name: /Continue with Google/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('textbox', { name: 'Name' }).fill('Free Person');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
}
const exportsOf = async (email: string) => (await sql(
  'select count(*)::int as n from exports e join projects p on p.id = e.project_id join users u on u.id = p.owner_id where u.email = $1', [email]))[0].n as number;

test('Free: 3 MP3s a month, never a WAV; the WAV and the 4th MP3 open the wall; an older account still gets both', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  const email = `free-export-${Date.now()}@example.com`;
  await signIn(page, email);
  await firstSong(page);
  const files = async () => (await sql('select e.kind from exports e join projects p on p.id = e.project_id join users u on u.id = p.owner_id where u.email = $1', [email])).map((r) => r.kind as string);

  // the first MP3 of the month, and no WAV beside it
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  await expect(page.getByText(/Ready: [^ ]*\.mp3/)).toBeVisible({ timeout: 90_000 });
  expect((await files()).some((k) => /mp3/.test(k))).toBe(true);
  expect((await files()).some((k) => /wav/.test(k))).toBe(false);

  // the WAV: the wall with the two offers (takeTrack.spec.ts); choosing Pro there opens the upgrade dialog
  await page.getByLabel('Download options').click();
  await expect(page.getByText('MP3. 2 of 3 left this month. WAV comes with Pro.')).toBeVisible();
  await page.getByRole('button', { name: 'Get the WAV' }).click();
  const wall = page.getByRole('dialog', { name: 'Take this track with you' });
  await expect(wall).toBeVisible();
  await wall.locator('.upgrade-option').nth(1).click();
  await wall.getByRole('button', { name: 'Start 7-day free trial' }).click();
  const dialog = page.getByRole('dialog', { name: /Start 7-day free trial/ });
  await expect(dialog.getByText('Every track as WAV and MP3 is part of Pro.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Not now' }).click();
  await expect(dialog).toBeHidden();

  // the month's three used, on versions of other tracks: the same version again is free, a new one is refused in words
  await sql(`insert into free_downloads (email_hash, month, project_id, code_hash)
    select f.email_hash, f.month, gen_random_uuid(), x::text from free_downloads f join projects p on p.id = f.project_id join users u on u.id = p.owner_id, generate_series(1, 2) x where u.email = $1`, [email]);
  const id = ((await (await page.request.get('/api/projects')).json()) as { id: string }[])[0].id;
  const start = () => page.request.post(`/api/projects/${id}/exports/start`, { data: { name: 'x' }, headers: { origin: new URL(page.url()).origin } });
  await sql(`update free_downloads set code_hash = 'another version' where project_id = (select p.id from projects p join users u on u.id = p.owner_id where u.email = $1)`, [email]);
  const refused = await start();
  expect(refused.status()).toBe(402);
  expect((await refused.json()).code).toBe('free_mp3');
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  await expect(wall).toBeVisible();
  await expect(page.getByText(/You've used your 3 free MP3 downloads for this month\./).first()).toBeVisible();
  await wall.getByRole('button', { name: 'Not now' }).click();

  // an account from before the change exports as it always did
  await sql('update users set keeps_free_export = true where email = $1', [email]);
  await page.reload();
  await expect(page.locator('.cm-content')).toBeVisible();
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  await expect.poll(async () => (await files()).some((k) => /wav/.test(k)), { timeout: 90_000 }).toBe(true);
});

test('Free: Download album (ZIP) offers the trial too, nothing is exported', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  const email = `free-album-${Date.now()}@example.com`;
  await signIn(page, email);
  await firstSong(page);
  const origin = { origin: new URL(page.url()).origin };
  const album = (await (await page.request.post('/api/groups', { data: { name: 'Free album' }, headers: origin })).json()) as { id: string };
  const id = ((await (await page.request.get('/api/projects')).json()) as { id: string }[])[0].id;
  await page.request.put(`/api/projects/${id}/group`, { data: { groupId: album.id }, headers: origin });
  await page.reload();
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: 'Free album', exact: true }).click();
  await page.getByRole('region', { name: 'Album: Free album' }).getByRole('button', { name: /^Download album \(ZIP\)/ }).click();
  const upgrade = page.getByRole('dialog', { name: /Start 7-day free trial/ });
  await expect(upgrade).toBeVisible();
  await expect(upgrade.getByText('Every track as WAV and MP3 is part of Pro.')).toBeVisible();
  expect(await exportsOf(email)).toBe(0);
});
