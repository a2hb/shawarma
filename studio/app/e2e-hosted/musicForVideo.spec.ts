// "Music for my video" on the hosted stack (real accounts, real plans): the track is fitted to a length by rule (no AI
// call), and its download follows the plan rules as every track download does. Free meets the download wall, on a
// laptop and on a phone, and nothing is exported; an account with downloads gets the fitted track, exactly 15 s long.
// The clip itself, the cuts and the video saved on the device are in e2e/musicForVideo.spec.ts (no server is involved).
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
  await page.getByRole('textbox', { name: 'Name' }).fill('Video Person');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
}
const exportsOf = async (email: string) => (await sql(
  'select count(*)::int as n from exports e join projects p on p.id = e.project_id join users u on u.id = p.owner_id where u.email = $1', [email]))[0].n as number;

const CODE = `setcpm(96/4)
const drums = note("c1 ~ c1 ~").s("square").lpf(300).decay(.1)
const bass = note("c2 ~ g1 ~").s("sawtooth").lpf(800)
arrange(
  [2, stack(bass)],          // intro
  [4, stack(drums, bass)],   // lift
  [2, stack(drums, bass)],   // end
)
`;

/** A track with sections, made through the API (the account's own), opened as the last one worked on. */
async function sectionedTrack(page: Page): Promise<string> {
  await firstSong(page);
  const origin = { origin: new URL(page.url()).origin };
  const made = await page.request.post('/api/projects', { data: { name: `Beach day ${Date.now()}`, code: CODE }, headers: origin });
  expect(made.ok()).toBe(true);
  const { id } = (await made.json()) as { id: string };
  await page.reload();
  await expect.poll(() => page.evaluate(() => (window as any).__editor?.current?.getCode?.() ?? '')).toContain('arrange(');
  return id;
}

test.beforeAll(async () => { await sql(`delete from rate_limits where key like 'signIn:%'`); });

test('Free, laptop: fitted by rule, its track download meets the wall, nothing is exported', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  const email = `video-free-${Date.now()}@example.com`;
  await signIn(page, email);
  await sectionedTrack(page);
  const chats: string[] = [];
  page.on('request', (r) => { if (r.method() === 'POST' && /\/chat/.test(r.url())) chats.push(r.url()); });
  await page.locator('.export-opts summary').click();
  await page.locator('.export-opts').getByRole('button', { name: 'Music for my video' }).click();
  const card = page.locator('.vf-card');
  await card.getByRole('button', { name: '0:15' }).click();
  await card.getByRole('button', { name: 'Fit the track' }).click();
  await expect(card.getByText('Fits your clip')).toBeVisible();
  await expect(card.locator('.vf-name')).toHaveText('Made to 0:15');
  expect(chats).toEqual([]);   // by rule: no AI call
  await card.getByRole('button', { name: 'Download the track' }).click();
  const wall = page.getByRole('dialog', { name: 'Take this track with you' });
  await expect(wall).toBeVisible();
  await expect(wall.getByText('Every track: Pro')).toBeVisible();
  await expect(wall.getByText(/It does not include the parts pack/)).toBeVisible();
  // choosing Pro there opens today's upgrade dialog
  await wall.locator('.upgrade-option').nth(1).click();
  await wall.getByRole('button', { name: 'Start 7-day free trial' }).click();
  await expect(page.getByRole('dialog', { name: /Start 7-day free trial/ }).getByText('Every track as WAV and MP3 is part of Pro.')).toBeVisible();
  expect(await exportsOf(email)).toBe(0);
});

test('Free, phone: the sheet from the ⋯ list, the wall over it, nothing is exported', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const email = `video-free-phone-${Date.now()}@example.com`;
  await signIn(page, email);
  await sectionedTrack(page);
  await page.locator('.play-bar-more').first().click();
  await page.locator('.action-sheet-item', { hasText: 'Music for my video' }).click();
  const sheet = page.locator('.phone-sheet.vf-sheet');
  await sheet.getByRole('button', { name: '0:30' }).click();
  await sheet.getByRole('button', { name: 'Fit the track' }).click();
  await expect(sheet.getByText('Fits your clip')).toBeVisible();
  await sheet.locator('.vf-foot').getByRole('button', { name: 'Download the track' }).click();
  await expect(page.getByRole('dialog', { name: 'Take this track with you' })).toBeVisible();
  expect(await exportsOf(email)).toBe(0);
  await context.close();
});

test('an account with downloads: the fitted track downloads, 15 s to the sample', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  const email = `video-dl-${Date.now()}@example.com`;
  await signIn(page, email);
  await firstSong(page);
  // an account from before downloads moved to Pro keeps them (as proExport.spec.ts)
  await sql('update users set keeps_free_export = true where email = $1', [email]);
  const id = await sectionedTrack(page);
  await page.locator('.export-opts summary').click();
  await page.locator('.export-opts').getByRole('button', { name: 'Music for my video' }).click();
  const card = page.locator('.vf-card');
  await card.getByRole('button', { name: '0:15' }).click();
  await card.getByRole('button', { name: 'Fit the track' }).click();
  const download = page.waitForEvent('download', { timeout: 90_000 });
  await card.getByRole('button', { name: 'Download the track' }).click();
  expect((await download).suggestedFilename()).toMatch(/-video-15s\.mp3$/);
  const files = ((await (await page.request.get(`/api/projects/${id}/export-files`)).json()) as { files: { file: string; kind: string }[] }[]).flatMap((e) => e.files);
  const wav = files.find((f) => f.kind === 'wav' && /-video-15s\.wav$/.test(f.file))!;
  const bytes = Buffer.from(await (await page.request.get(`/api/projects/${id}/export-files/${encodeURIComponent(wav.file)}`)).body());
  const at = bytes.indexOf('data');
  expect(bytes.readUInt32LE(24)).toBe(48000);
  expect(bytes.readUInt32LE(at + 4) / bytes.readUInt16LE(32)).toBe(15 * 48000);
});
