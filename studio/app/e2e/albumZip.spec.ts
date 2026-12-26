// Download album (ZIP): from the album's page, each song is exported as MP3 in turn (a fresh export of a song is
// reused), with progress, then one ZIP named after the album, made in the browser, downloads.
import { readFileSync } from 'node:fs';
import { expect, test, type APIRequestContext } from '@playwright/test';

/** The file names inside a ZIP (its central directory). */
function zipNames(buf: Buffer): string[] {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    const len = buf.readUInt16LE(at + 28);
    names.push(buf.subarray(at + 46, at + 46 + len).toString('utf8'));
    at += 46 + len + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return names;
}
const exportsOf = async (request: APIRequestContext, id: string) => (await (await request.get(`/api/projects/${id}/export-files`)).json()) as { name: string }[];

test('Download album (ZIP): one MP3 per song, progress, fresh exports reused', async ({ page, request }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const stamp = Date.now();
  const album = (await (await request.post('/api/groups', { data: { name: `Night set ${stamp}` } })).json()) as { id: string; name: string };
  const ids: string[] = [];
  for (const [n, code] of [['Opening', 's("bd sd")'], ['Closer', 'note("c3 e3").s("triangle")']]) {
    const p = (await (await request.post('/api/projects', { data: { name: `${n} ${stamp}`, code } })).json()) as { id: string };
    await request.put(`/api/projects/${p.id}/group`, { data: { groupId: album.id } });
    ids.push(p.id);
  }
  await page.goto('/');
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  const side = page.getByRole('navigation', { name: 'Your tracks' });
  await side.getByRole('button', { name: album.name, exact: true }).click();
  const dialog = page.getByRole('region', { name: `Album: ${album.name}` });
  const button = dialog.getByRole('button', { name: 'Download album (ZIP)' });

  const first = page.waitForEvent('download', { timeout: 180_000 });
  await button.click();
  await expect(dialog.getByRole('status')).toContainText(/of 2/);
  await page.screenshot({ path: '/tmp/shawarma-dfgi-shots/album-zip-progress-desktop-light.png' });
  const download = await first;
  expect(download.suggestedFilename()).toBe(`${album.name}.zip`);
  const names = zipNames(readFileSync(await download.path()));
  expect(names.sort()).toEqual([`Closer ${stamp}.mp3`, `Opening ${stamp}.mp3`]);
  // each song's export is in its own Exports, as with Export
  for (const id of ids) expect((await exportsOf(request, id)).length).toBe(1);
  await expect(page.getByText(/Downloaded Night set .*\.zip: 2 tracks as MP3/).first()).toBeVisible();

  // again: nothing changed, so both MP3s are reused (no new exports)
  const again = page.waitForEvent('download', { timeout: 60_000 });
  await button.click();
  await again;
  await expect(page.getByText(/2 from earlier downloads/).first()).toBeVisible();
});
