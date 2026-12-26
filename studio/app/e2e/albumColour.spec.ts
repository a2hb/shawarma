import { expect, test } from '@playwright/test';

// An album's ⋯ > Colour: a dot by the album's name in the sidebar, kept after a reload; "No colour" takes it away.
test.use({ viewport: { width: 1280, height: 900 } });

test('album colour: pick, see the dot, keep it, clear it', async ({ page, request }) => {
  const album = `Cart ${Date.now()}`;
  const g = await (await request.post('/api/groups', { data: { name: album } })).json();
  const song = `cart-song-${Date.now()}`;
  await request.post('/api/projects', { data: { name: song, code: 's("bd")' } });
  expect((await request.put(`/api/projects/${song}/group`, { data: { groupId: g.id } })).ok()).toBe(true);
  await page.goto('/');
  const section = page.getByRole('navigation', { name: 'Your tracks' }).getByRole('region', { name: album });
  await expect(section).toBeVisible();
  await section.hover();
  await section.getByRole('button', { name: `More actions for ${album}` }).click();
  await page.getByRole('menuitemradio', { name: 'Blue' }).click();
  const dot = section.locator('.sidebar-label .album-dot');
  await expect(dot).toHaveClass(/c2/);
  await page.screenshot({ path: '/tmp/combined/album-colour.png', clip: { x: 0, y: 0, width: 300, height: 500 } });
  await page.reload();
  await expect(section.locator('.sidebar-label .album-dot')).toHaveClass(/c2/);
  await section.hover();
  await section.getByRole('button', { name: `More actions for ${album}` }).click();
  await expect(page.getByRole('menuitemradio', { name: 'Blue' })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('menuitemradio', { name: 'No colour' }).click();
  await expect(section.locator('.album-dot')).toHaveCount(0);
});
