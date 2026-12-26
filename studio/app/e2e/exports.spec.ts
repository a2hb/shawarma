// Exports: range/section export and the Exports tab. Rendering is offline (no sound); the tab's
// <audio> players are only checked, never played.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { exportsDir } from './env';
import { openPanel } from './panels';

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const openProject = async (page: Page, name: string) => {
  await page.goto('/');
  await expect(page.locator('.cm-content')).toBeVisible();
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${escape(name)}`) }).click();
};
const editorCode = (page: Page) => page.evaluate(() => (window as any).__editor.current.getCode() as string);

/** A 24-bit stereo 48 kHz WAV of silence lasting `sec` seconds. */
function wav(sec: number): Buffer {
  const bytes = Math.round(sec * 48000) * 6;
  const b = Buffer.alloc(44 + bytes);
  b.write('RIFF', 0); b.writeUInt32LE(36 + bytes, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(48000, 24); b.writeUInt32LE(48000 * 6, 28); b.writeUInt16LE(6, 32); b.writeUInt16LE(24, 34);
  b.write('data', 36); b.writeUInt32LE(bytes, 40);
  return b;
}

const SHOTS = process.env.EXPORT_SHOTS;
async function exactShot(page: Page, width: number, height: number) {
  if (!SHOTS) return;
  await page.setViewportSize({ width, height });
  await page.screenshot({ path: path.join(SHOTS, `en-${width}-exact.png`), animations: 'disabled' });
}

test('Exports tab lists past exports newest first, with players, sizes and delete', async ({ page, request }) => {
  const name = `Exports ${Date.now()}`;
  const { id } = (await (await request.post('/api/projects', { data: { name, code: 's("bd")' } })).json()) as { id: string };
  const dir = await exportsDir(request, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${id}.wav`), wav(3));
  fs.writeFileSync(path.join(dir, `${id}.mp3`), Buffer.alloc(2048));
  const old = new Date(Date.now() - 3600_000);
  fs.utimesSync(path.join(dir, `${id}.wav`), old, old);
  fs.utimesSync(path.join(dir, `${id}.mp3`), old, old);
  fs.writeFileSync(path.join(dir, `${id}-section-1-intro.wav`), wav(1));
  fs.writeFileSync(path.join(dir, `${id}-section-1-intro.mp3`), Buffer.alloc(1024));

  await openProject(page, name);
  await openPanel(page, 'Downloads');
  const items = page.getByRole('list', { name: 'Past downloads' }).getByRole('listitem');
  await expect(items).toHaveCount(2);
  await expect(items.first()).toContainText(`${id}-section-1-intro`);
  await expect(items.first()).toContainText('0:01');
  await expect(items.last()).toContainText('0:03');
  await expect(items.last()).toContainText('WAV');
  await expect(items.last()).toContainText('MP3 · 2 KB');

  // the player is a plain <audio> pointing at the server; nothing loads or plays on its own
  const audio = items.last().locator('audio');
  await expect(audio).toHaveAttribute('src', `/api/projects/${encodeURIComponent(id)}/export-files/${encodeURIComponent(`${id}.mp3`)}`);
  await expect(audio).toHaveAttribute('preload', 'none');
  expect(await audio.evaluate((a: HTMLAudioElement) => a.paused)).toBe(true);
  const served = await request.get(`/api/projects/${id}/export-files/${id}.mp3`, { headers: { range: 'bytes=0-9' } });
  expect(served.status()).toBe(206);
  expect(served.headers()['content-type']).toBe('audio/mpeg');

  await items.first().getByRole('button', { name: `Delete ${id}-section-1-intro` }).click();
  const confirm = page.getByRole('dialog', { name: 'Delete download' });
  await confirm.getByRole('button', { name: 'Delete download' }).click();
  await expect(items).toHaveCount(1);
  expect(fs.readdirSync(dir).filter((f) => f.includes('section-1-intro'))).toEqual([]);
});

test('an empty Exports tab invites an export', async ({ page, request }) => {
  const name = `No exports ${Date.now()}`;
  await request.post('/api/projects', { data: { name, code: 's("bd")' } });
  await openProject(page, name);
  await openPanel(page, 'Downloads');
  await expect(page.getByText('No downloads yet.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download the track' })).toBeVisible();
});

test('export options: a bad cycle range is explained; a section exports only that section', async ({ page, request }) => {
  const name = `Range ${Date.now()}`;
  const code = 'setcpm(60)\narrange(\n  [2, s("bd*2")], // intro\n  [3, s("hh*4")], // groove\n)';
  const { id } = (await (await request.post('/api/projects', { data: { name, code } })).json()) as { id: string };
  await openProject(page, name);
  await expect.poll(() => editorCode(page)).toBe(code);
  await expect(page.locator('.cm-section-widget.cm-sw-entry')).toHaveCount(2);

  await page.getByLabel('Download options').click();
  await page.getByRole('radio', { name: 'Cycles' }).check();
  await page.getByLabel('Start cycle').fill('4');
  await page.getByLabel('End cycle').fill('2');
  await expect(page.locator('.export-range').getByRole('alert')).toHaveText('The end cycle must be after the start cycle.');
  await page.getByLabel('End cycle').fill('9');
  await expect(page.locator('.export-range').getByRole('alert')).toContainText('5 cycles long');

  await page.getByRole('radio', { name: 'Section' }).check();
  await page.getByLabel('Which section').selectOption({ label: '2. groove (3 cycles)' });
  await expect(page.locator('.export-range')).toContainText('0:03 · cycles 2–5');
  await page.getByLabel('Download options').click();   // close the popover
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  await expect(page.getByText(/Ready: groove: .*\.wav/)).toBeVisible({ timeout: 90_000 });

  const file = path.join(await exportsDir(request, id), `${id}-section-2-groove.wav`);
  const seconds = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString());
  expect(seconds).toBeCloseTo(3, 1);
  await openPanel(page, 'Downloads');
  await expect(page.getByRole('list', { name: 'Past downloads' })).toContainText(`${id}-section-2-groove`);
});

test('an exact length: 15 seconds, by its button, comes out 15 seconds long and quiet at the end; your own is checked', async ({ page, request }) => {
  const name = `Exact ${Date.now()}`;
  const code = 'setcpm(30)\nconst lead = note("<[a4 c5 e5 d5] [c5 b4 a4 g4]>").s("triangle")\nconst low = note("<a2 f2>").s("sawtooth").lpf(500)\narrange(\n  [4, stack(lead, low)], // intro\n  [8, stack(lead, low)], // groove\n)';
  const { id } = (await (await request.post('/api/projects', { data: { name, code } })).json()) as { id: string };
  await openProject(page, name);
  await expect.poll(() => editorCode(page)).toBe(code);
  await page.getByLabel('Download options').click();
  await page.getByRole('radio', { name: 'An exact length' }).check();
  const own = page.locator('.export-lengths input');
  await own.fill('2');
  await expect(page.locator('.export-range').getByRole('alert')).toBeVisible();
  await page.locator('.export-lengths').getByRole('button', { name: '0:15' }).click();
  await expect(own).toHaveValue('15');
  await expect(page.locator('.export-range').getByRole('alert')).toHaveCount(0);
  for (const [w, h] of [[1280, 800], [820, 1000]] as const) await exactShot(page, w, h);
  await page.getByLabel('Download options').click();
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  await expect(page.getByText(/Ready: .*15s\.wav/)).toBeVisible({ timeout: 90_000 });
  const dir = await exportsDir(request, id);
  const bytes = fs.readFileSync(path.join(dir, fs.readdirSync(dir).find((f) => f.endsWith('-15s.wav'))!));
  const at = bytes.indexOf('data') + 8;
  const frame = bytes.readUInt16LE(32), rate = bytes.readUInt32LE(24), width = bytes.readUInt16LE(34) / 8;
  expect(Math.abs(bytes.readUInt32LE(at - 4) / frame / rate - 15)).toBeLessThan(0.1);
  const stop = at + bytes.readUInt32LE(at - 4);
  // the last tenth of a second is quiet, and the seconds before it are not
  const peak = (from: number, to: number) => { let p = 0; for (let i = stop - Math.round(from * rate) * frame; i < stop - Math.round(to * rate) * frame; i += frame) p = Math.max(p, Math.abs(width === 3 ? bytes.readIntLE(i, 3) / 2 ** 23 : width === 4 ? bytes.readFloatLE(i) : bytes.readInt16LE(i) / 2 ** 15)); return p; };
  expect(peak(0.1, 0)).toBeLessThan(0.02);
  expect(peak(4, 1.5)).toBeGreaterThan(0.05);
  // the track itself is as it was
  await expect.poll(() => editorCode(page)).toBe(code);
});
