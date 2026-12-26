import { expect, test } from '@playwright/test';

// Albums open as a page over the chat and the song panel (no pop-up): the sidebar stays, Back returns to the song,
// changes save as you go, and the colour is picked here too.
test.use({ viewport: { width: 1440, height: 900 } });

test('album page: in place of chat and player, saves as you go, back to the song', async ({ page, request }) => {
  const song = `page-song-${Date.now()}`;
  await request.post('/api/projects', { data: { name: song, code: 's("bd")' } });
  const album = `Page album ${Date.now()}`;
  const g = await (await request.post('/api/groups', { data: { name: album } })).json();
  await request.put(`/api/projects/${song}/group`, { data: { groupId: g.id } });
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Your tracks' });
  await nav.getByRole('button', { name: new RegExp(`^${song}`) }).click();
  await nav.getByRole('region', { name: album }).locator('.sidebar-label-link').click();
  const albumPage = page.getByRole('region', { name: `Album: ${album}` });
  await expect(albumPage).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(nav).toBeVisible();
  // it covers the chat and the song panel
  const box = (await albumPage.boundingBox())!, side = (await nav.boundingBox())!;
  expect(Math.round(box.x)).toBeGreaterThanOrEqual(Math.round(side.x + side.width) - 1);
  expect(box.x + box.width).toBeGreaterThan(1430);
  await albumPage.getByLabel('What Shawarma should remember').fill('8-bit, old games');
  await expect(albumPage.getByText('Saved', { exact: true })).toBeVisible();
  await albumPage.getByRole('radio', { name: 'Green' }).click();
  await expect(nav.locator('.sidebar-label .album-dot')).toHaveClass(/c3/);
  await page.screenshot({ path: '/tmp/combined/album-page.png' });
  const saved = (await (await request.get('/api/groups')).json()).groups.find((x: { id: string }) => x.id === g.id);
  expect(saved).toMatchObject({ memory: '8-bit, old games', color: 3 });
  // a song picked in the sidebar closes the page; Back does too
  await nav.getByRole('button', { name: new RegExp(`^${song}`) }).click();
  await expect(albumPage).toHaveCount(0);
  await nav.getByRole('region', { name: album }).locator('.sidebar-label-link').click();
  await albumPage.getByRole('button', { name: `Back to ${song}` }).click();
  await expect(albumPage).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 2, name: new RegExp(song) })).toBeVisible();
});
