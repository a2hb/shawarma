// The parts pack: a paid account asks for "Get the parts" in Downloads, the real render worker makes one zip (each
// part alone, the whole track, the MIDI file, the loop file, credits.txt), and the zip holds exactly the listed
// files: WAVs with their headers and equal lengths. Free sees the Pro mark and the upgrade dialog, and the server
// refuses it. The phone has "Get the parts" under Download MP3, then a sheet; Arabic reads right to left.
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from './fixtures';
import { databaseUrl, firstSong, oidcPort } from './env';
import { openPanel } from '../e2e/panels';

type PgClient = { connect(): Promise<void>; query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>; end(): Promise<void> };
const pg = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../server/package.json'))('pg') as {
  Client: new (o: { connectionString: string }) => PgClient;
};
async function sql(q: string, values: unknown[] = []) {
  const c = new pg.Client({ connectionString: databaseUrl });
  await c.connect();
  try { return (await c.query(q, values)).rows; } finally { await c.end(); }
}
async function signIn(page: Page, email: string, path_ = '/') {
  await page.goto(path_);
  await page.getByRole('link', { name: /Continue with Google|Google/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('textbox', { name: 'Name' }).fill('Parts Person');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
}
const SHOTS = process.env.PARTS_SHOTS;
async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), animations: 'disabled' });
}

/** A typical track: six parts, three sections, 16 bars at 26 a minute (about 37 seconds). */
const SIX = `setcpm(26)
const kick = note("c1*4").s("sine").decay(0.2).sustain(0)
const hats = note("c6*8").s("square").decay(0.03).sustain(0).gain(0.2)
const clap = note("~ c4 ~ c4").s("triangle").decay(0.08).sustain(0).gain(0.5)
const bass = note("c2 c2 g1 bb1").s("sawtooth").lpf(600)
const chords = note("<[c3,eb3,g3] [ab2,c3,eb3]>").s("triangle").gain(0.4)
const melody = note("c5 eb5 g5 bb4").s("square").gain(0.25)
arrange([4, stack(kick, hats, bass)], [8, stack(kick, hats, clap, bass, chords, melody)], [4, stack(chords, melody)])
`;

/** Signs in, opens a first track, gives it the six parts (a saved version) and the name; `pro`: a paid Pro plan. */
async function setUp(page: Page, email: string, o: { pro: boolean; lang?: 'ar' }) {
  await signIn(page, email);
  await firstSong(page);
  const user = (await sql('select id from users where email = $1', [email]))[0].id as string;
  if (o.pro) await sql(`insert into subscriptions (user_id, plan, status, current_period_start, current_period_end) values ($1, 'pro', 'active', now(), now() + interval '30 days')`, [user]);
  const headers = { origin: new URL(page.url()).origin };
  const id = ((await (await page.request.get('/api/projects')).json()) as { id: string }[])[0].id;
  expect((await page.request.put(`/api/projects/${id}`, { data: { code: SIX, message: 'six parts' }, headers })).ok()).toBe(true);
  expect((await page.request.patch(`/api/projects/${id}`, { data: { name: 'Tavern night' }, headers })).ok()).toBe(true);
  if (o.lang === 'ar') await page.goto('/ar'); else await page.reload();
  return { id, user, headers };
}

/** The members of a zip, read the standard way (the central directory), each inflated. */
function readZip(z: Buffer): { name: string; data: Buffer }[] {
  const end = z.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  expect(end).toBeGreaterThan(0);
  const count = z.readUInt16LE(end + 10);
  let at = z.readUInt32LE(end + 16);
  const out: { name: string; data: Buffer }[] = [];
  for (let i = 0; i < count; i++) {
    expect(z.readUInt32LE(at)).toBe(0x02014b50);
    const method = z.readUInt16LE(at + 10);
    const zipped = z.readUInt32LE(at + 20);
    const nameLen = z.readUInt16LE(at + 28);
    const extra = z.readUInt16LE(at + 30);
    const note = z.readUInt16LE(at + 32);
    const local = z.readUInt32LE(at + 42);
    const name = z.subarray(at + 46, at + 46 + nameLen).toString('utf8');
    const start = local + 30 + z.readUInt16LE(local + 26) + z.readUInt16LE(local + 28);
    const raw = z.subarray(start, start + zipped);
    out.push({ name, data: method === 8 ? zlib.inflateRawSync(raw) : Buffer.from(raw) });
    at += 46 + nameLen + extra + note;
  }
  return out;
}
/** A WAV's format and its sample frames. */
function wav(b: Buffer) {
  expect(b.subarray(0, 4).toString()).toBe('RIFF');
  expect(b.subarray(8, 12).toString()).toBe('WAVE');
  const channels = b.readUInt16LE(22);
  const sampleRate = b.readUInt32LE(24);
  const bits = b.readUInt16LE(34);
  const data = b.indexOf('data', 12);
  const bytes = b.readUInt32LE(data + 4);
  return { channels, sampleRate, bits, frames: bytes / (channels * bits / 8) };
}

test.beforeAll(async () => { await sql(`delete from rate_limits where key like 'signIn:%'`); });

test('Pro: Get the parts makes one zip with each part alone, the whole track, MIDI, the loop file and the credits', async ({ page }) => {
  test.setTimeout(600_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const email = `parts-pro-${Date.now()}@example.com`;
  const { id } = await setUp(page, email, { pro: true });
  await openPanel(page, 'Downloads');
  const card = page.getByRole('region', { name: 'Parts pack' });
  await expect(card).toBeVisible();
  const list = card.getByRole('list', { name: 'Files in the parts pack' });
  await expect(list.getByRole('listitem')).toHaveCount(10);   // 6 parts, the whole track, MIDI, the loop, the credits
  await expect(list).toContainText('kick.wav');
  await expect(list).toContainText('tavern-night-loop.wav');

  const started = Date.now();
  await card.getByRole('button', { name: 'Get the parts' }).click();
  await expect(card.getByRole('button', { name: /^Making the parts: \d+ of 9$/ })).toBeVisible();
  await shot(page, 'laptop-making');
  const download = card.getByRole('button', { name: /^Download the zip · [\d.]+ MB$/ });
  await expect(download).toBeVisible({ timeout: 540_000 });
  const seconds = (Date.now() - started) / 1000;
  await expect(list).toContainText(/kick\.wav.*MB/);
  await shot(page, 'laptop-ready');

  const saving = page.waitForEvent('download');
  await download.click();
  const file = await saving;
  expect(file.suggestedFilename()).toBe('tavern-night-parts.zip');
  const zip = readZip(await fs.readFile((await file.path())!));
  const names = zip.map((m) => m.name);
  expect(names).toEqual(['kick.wav', 'hats.wav', 'clap.wav', 'bass.wav', 'chords.wav', 'melody.wav', 'tavern-night.wav', 'tavern-night.mid', 'tavern-night-loop.wav', 'credits.txt', 'certificate.txt']);
  await expect(list).toContainText('Rights certificate');
  // every WAV but the loop: the same format and the very same number of samples
  const wavs = zip.filter((m) => m.name.endsWith('.wav') && !m.name.endsWith('-loop.wav')).map((m) => ({ name: m.name, ...wav(m.data) }));
  expect(new Set(wavs.map((w) => w.frames)).size).toBe(1);
  expect(wavs.every((w) => w.channels === 2 && w.sampleRate === 48000 && w.bits === 24)).toBe(true);
  // the loop: whole bars at 26 a minute (the section where all six parts play: 8 bars), to the sample
  const loop = wav(zip.find((m) => m.name === 'tavern-night-loop.wav')!.data);
  expect(loop.frames).toBe(Math.round((8 / (26 / 60)) * 48000));
  // MIDI: a standard file, one track per part after the tempo track
  const midi = zip.find((m) => m.name === 'tavern-night.mid')!.data;
  expect(midi.subarray(0, 4).toString()).toBe('MThd');
  expect(midi.readUInt16BE(8)).toBe(1);    // format 1
  expect(midi.readUInt16BE(10)).toBe(7);   // the tempo track and the six parts
  const credits = zip.find((m) => m.name === 'credits.txt')!.data.toString('utf8');
  expect(credits).toContain('You own what you make: your code, the sounds you upload, the audio you download.');
  expect(credits).not.toMatch(/royalty|stems?\b/i);

  // what it took on this machine, for the report
  const row = (await sql('select p.make_ms, p.bytes, p.manifest from part_packs p join users u on u.id = p.owner_id where u.email = $1 order by p.created_at desc limit 1', [email]))[0];
  const sizes = (row.manifest as { files: { file: string; bytes: number }[] }).files.map((f) => `${f.file} ${(f.bytes / 1024 / 1024).toFixed(2)} MB`);
  console.log(`[parts] 6 parts, ${(wavs[0].frames / 48000).toFixed(1)} s track: made in ${seconds.toFixed(1)} s (server ${row.make_ms} ms), zip ${(Number(row.bytes) / 1024 / 1024).toFixed(1)} MB; ${sizes.join(', ')}`);

  // asking again for the same version makes nothing new; Delete removes it and frees the storage
  const again = await page.request.post(`/api/projects/${id}/parts`, { data: {}, headers: { origin: new URL(page.url()).origin } });
  expect((await again.json()).pack.status).toBe('done');
  await card.getByRole('button', { name: 'Delete' }).click();
  await expect(card.getByRole('button', { name: 'Get the parts' })).toBeVisible();
});

test('Free: the card has a Pro mark and opens the one download wall, which says the pack is Pro; the server refuses it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const email = `parts-free-${Date.now()}@example.com`;
  const { id, headers } = await setUp(page, email, { pro: false });
  await openPanel(page, 'Downloads');
  const card = page.getByRole('region', { name: 'Parts pack' });
  await expect(card).toContainText('Pro');
  await expect(card.getByRole('list')).toHaveCount(0);
  await card.getByRole('button', { name: 'Get the parts' }).click();
  const wall = page.getByRole('dialog', { name: 'Take this track with you' });
  await expect(wall.getByText('The parts pack is part of Pro. Taking this track gives its WAV and MP3, without the parts pack.')).toBeVisible();
  await expect(wall.locator('input[value=pro]')).toBeChecked();
  await shot(page, 'laptop-free-wall');
  await wall.getByRole('button', { name: 'Start 7-day free trial' }).click();
  const dialog = page.getByRole('dialog', { name: /Start 7-day free trial/ });
  await expect(dialog.getByText('The parts pack is part of Pro.')).toBeVisible();
  const refused = await page.request.post(`/api/projects/${id}/parts`, { data: {}, headers });
  expect(refused.status()).toBe(402);
  expect((await refused.json()).code).toBe('pro_parts');
  expect((await sql('select count(*)::int as n from part_packs p join users u on u.id = p.owner_id where u.email = $1', [email]))[0].n).toBe(0);
});

test('phone: Get the parts under Download MP3, then the sheet with one Download button; Free gets the wall', async ({ page, browser }) => {
  test.setTimeout(600_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const email = `parts-phone-${Date.now()}@example.com`;
  await setUp(page, email, { pro: true });
  await page.getByRole('button', { name: 'More' }).first().click();
  const more = page.getByRole('dialog', { name: 'Tavern night' });
  const items = await more.getByRole('button').allInnerTexts();
  const at = items.findIndex((t) => t.startsWith('Download MP3'));
  expect(items[at + 1]).toBe('Get the parts');
  await shot(page, 'phone-more');
  await more.getByRole('button', { name: 'Get the parts' }).click();
  const sheet = page.getByRole('dialog', { name: 'Parts pack' });
  await expect(sheet).toContainText('Each part of Tavern night as its own file');
  await expect(sheet.getByRole('listitem')).toHaveCount(10);
  const box = await sheet.boundingBox();
  expect(box!.width).toBeLessThanOrEqual(390);
  await sheet.getByRole('button', { name: 'Get the parts' }).click();
  await expect(sheet.getByRole('button', { name: /^Download the zip · [\d.]+ MB$/ })).toBeVisible({ timeout: 540_000 });
  await shot(page, 'phone-ready');
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toBeHidden();

  // Free: the line has a Pro mark and opens the one download wall at once, which says the pack is Pro
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const free = await ctx.newPage();
  await setUp(free, `parts-phone-free-${Date.now()}@example.com`, { pro: false });
  await free.getByRole('button', { name: 'More' }).first().click();
  const line = free.getByRole('dialog', { name: 'Tavern night' }).getByRole('button', { name: /Get the parts/ });
  await expect(line).toContainText('Pro');
  await shot(free, 'phone-more-free');
  await line.click();
  await expect(free.getByRole('dialog', { name: 'Take this track with you' }).getByText(/The parts pack is part of Pro\./)).toBeVisible();
  await shot(free, 'phone-free-wall');
  await ctx.close();
});

test('Arabic: the card and the sheet read right to left, file names stay as they are', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const email = `parts-ar-${Date.now()}@example.com`;
  await setUp(page, email, { pro: true, lang: 'ar' });
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await openPanel(page, 'التنزيلات');
  const card = page.getByRole('region', { name: 'حزمة الأجزاء' });
  await expect(card).toContainText('كل جزء في ملف لحاله');
  await expect(card.getByRole('list')).toContainText('kick.wav');
  await expect(card.getByRole('button', { name: 'خذ الأجزاء' })).toBeVisible();
  // right to left: the words at the card's start (the right), the button at its end (the left)
  const c = (await card.boundingBox())!;
  const b = (await card.getByRole('button', { name: 'خذ الأجزاء' }).boundingBox())!;
  expect(b.x - c.x).toBeLessThan(c.x + c.width - (b.x + b.width));
  await shot(page, 'laptop-arabic');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'المزيد' }).first().click();
  await page.getByRole('button', { name: 'خذ الأجزاء' }).click();
  const sheet = page.getByRole('dialog', { name: 'حزمة الأجزاء' });
  await expect(sheet).toContainText('كل جزء من Tavern night في ملف لحاله');
  await expect(sheet.getByRole('listitem')).toHaveCount(10);
  await expect(sheet.getByRole('button', { name: 'خذ الأجزاء' })).toBeVisible();
  await shot(page, 'phone-arabic');
});
