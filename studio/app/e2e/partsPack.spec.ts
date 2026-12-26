// The parts pack on this Mac (local mode): there is no render worker here, so Downloads offers no "Parts pack" card
// and the server says so; a pack's zip in the exports folder never shows as an audio download. The pack itself is
// made in the hosted e2e (e2e-hosted/partsPack.spec.ts), where the real render worker runs.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { exportsDir } from './env';
import { openPanel } from './panels';

test('local mode: no Parts pack card without a render worker; a zip in the folder is not listed as a download', async ({ page, request }) => {
  const name = `Parts ${Date.now()}`;
  const { id } = (await (await request.post('/api/projects', { data: { name, code: 'setcpm(30)\nconst drums = s("bd*2")\nconst bass = note("c2").s("sawtooth")\nstack(drums, bass)' } })).json()) as { id: string };
  const view = await (await request.get(`/api/projects/${id}/parts`)).json();
  expect(view).toMatchObject({ available: false, maxParts: 12 });
  const dir = await exportsDir(request, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${id}-parts.zip`), Buffer.from('PK\u0005\u0006'.padEnd(22, '\u0000')));
  fs.writeFileSync(path.join(dir, `${id}.mp3`), Buffer.alloc(2048));

  await page.goto('/');
  await expect(page.locator('.cm-content')).toBeVisible();
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await openPanel(page, 'Downloads');
  const items = page.getByRole('list', { name: 'Past downloads' }).getByRole('listitem');
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText('MP3');
  await expect(page.getByRole('region', { name: 'Parts pack' })).toHaveCount(0);
  // and the server refuses to make one here, in words
  const refused = await request.post(`/api/projects/${id}/parts`, { data: {} });
  expect(refused.status()).toBe(503);
  expect((await refused.json()).code).toBe('pack_unavailable');
});
