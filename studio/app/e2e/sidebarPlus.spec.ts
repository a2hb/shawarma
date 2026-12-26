// The sidebar's headings (an album's name, Recents) show a "+" on hover, like the Claude desktop app: a new
// track in that album, or a new track (the same as "+ New track"). Reachable by keyboard, hidden until hover.
import { expect, test } from '@playwright/test';

test('the + on an album heading makes a new track in that album; on Recents a new track', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const stamp = Date.now();
  const album = (await (await request.post('/api/groups', { data: { name: `Plus album ${stamp}` } })).json()) as { id: string; name: string };
  const song = (await (await request.post('/api/projects', { data: { name: `plus-song-${stamp}`, code: 's("bd sd")' } })).json()) as { id: string };
  await request.put(`/api/projects/${song.id}/group`, { data: { groupId: album.id } });
  await page.goto('/');
  const side = page.getByRole('navigation', { name: 'Your tracks' });
  const plus = side.getByRole('button', { name: `New track in ${album.name}` });
  const recentsPlus = side.getByRole('button', { name: 'New track in Recents' });
  await expect(plus).toBeAttached();
  // hidden until the heading is hovered (or the button has focus)
  await expect(plus).toHaveCSS('opacity', '0');
  await side.getByRole('heading', { name: album.name }).hover();
  await expect(plus).toHaveCSS('opacity', '1');
  await expect(recentsPlus).toHaveCSS('opacity', '0');
  const box = await plus.boundingBox();
  const headBox = await side.getByRole('heading', { name: album.name }).boundingBox();
  expect(box!.x + box!.width).toBeGreaterThan(headBox!.x + headBox!.width - 24);   // at the right of the heading

  await plus.click();
  await page.getByRole('link', { name: 'Start from a ready track' }).click();   // New track asks what to hear first; the box is behind its link
  const create = page.getByRole('dialog', { name: 'New track' });
  await create.getByLabel('Track name').fill(`in-album-${stamp}`);
  await create.getByRole('button', { name: 'Create track' }).click();
  await expect.poll(async () => (await (await request.get('/api/groups')).json()).groups.find((x: { id: string }) => x.id === album.id).songs, { timeout: 15_000 }).toBe(2);
  await expect(page.locator('.chat-crumb')).toHaveText(new RegExp(album.name));

  // Recents by keyboard: focus shows it, Enter opens New track, and the new track is in no album
  await recentsPlus.focus();
  await expect(recentsPlus).toHaveCSS('opacity', '1');
  await page.keyboard.press('Enter');
  await page.getByRole('link', { name: 'Start from a ready track' }).click();
  await expect(create).toBeVisible();
  const before = ((await (await request.get('/api/projects')).json()) as { groupId?: string | null }[]).length;
  await create.getByLabel('Track name').fill(`in-recents-${stamp}`);
  await create.getByRole('button', { name: 'Create track' }).click();
  await expect.poll(async () => ((await (await request.get('/api/projects')).json()) as unknown[]).length, { timeout: 15_000 }).toBe(before + 1);
  await expect(page.locator('.chat-crumb')).toHaveCount(0);
  expect((await (await request.get('/api/groups')).json()).groups.find((x: { id: string }) => x.id === album.id).songs).toBe(2);
});
