// A track's ⋯ menu has one "Move to album…" (a menu item per album did not scale): a small dialog with a search
// box, New album… first, No album, then the albums (the current one marked and not pickable). Arrows and Enter
// pick, Escape closes.
import { expect, test, type APIRequestContext } from '@playwright/test';

const groupOf = async (request: APIRequestContext, id: string) =>
  ((await (await request.get('/api/projects')).json()) as { id: string; groupId?: string | null }[]).find((p) => p.id === id)?.groupId ?? null;

test('Move to album…: search, keyboard, No album and New album', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const stamp = Date.now();
  const mk = async (name: string) => (await (await request.post('/api/groups', { data: { name } })).json()) as { id: string; name: string };
  const a = await mk(`Alpha ${stamp}`);
  const b = await mk(`Bravo ${stamp}`);
  const name = `mover-${stamp}`;
  const { id } = (await (await request.post('/api/projects', { data: { name, code: 's("bd sd")' } })).json()) as { id: string };
  await request.put(`/api/projects/${id}/group`, { data: { groupId: a.id } });
  await page.goto('/');
  const side = page.getByRole('navigation', { name: 'Your tracks' });
  const openMove = async () => {
    await side.getByRole('button', { name: `More actions for ${name}` }).click();
    await expect(side.getByRole('menuitem', { name: /^Move to (?!album)/ })).toHaveCount(0);   // no item per album any more
    await side.getByRole('menuitem', { name: 'Move to album…' }).click();
    return page.getByRole('dialog', { name: 'Move to album' });
  };

  let dialog = await openMove();
  const list = dialog.getByRole('listbox', { name: 'Albums' });
  await expect(list.getByRole('option').first()).toHaveText(/New album/);
  const current = list.getByRole('option', { name: new RegExp(a.name) });
  await expect(current).toHaveAttribute('aria-disabled', 'true');
  await expect(current).toContainText('Current');
  await page.screenshot({ path: '/tmp/shawarma-dfgi-shots/move-album-desktop-light.png' });
  // the search filters as you type; arrows and Enter pick
  await dialog.getByRole('combobox', { name: 'Find an album' }).fill('brav');
  await expect(list.getByRole('option', { name: new RegExp(a.name) })).toHaveCount(0);
  await expect(list.getByRole('option', { name: new RegExp(b.name) })).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(list.getByRole('option', { name: new RegExp(b.name) })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect.poll(() => groupOf(request, id)).toBe(b.id);

  // Escape closes without moving
  dialog = await openMove();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(await groupOf(request, id)).toBe(b.id);

  // No album takes it out
  dialog = await openMove();
  await dialog.getByRole('option', { name: 'No album' }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => groupOf(request, id)).toBe(null);

  // New album: the typed name, first in the list, made and the track moved in
  dialog = await openMove();
  await expect(dialog.getByRole('option', { name: 'No album' })).toHaveCount(0);   // already in no album
  await dialog.getByRole('combobox', { name: 'Find an album' }).fill(`Fresh ${stamp}`);
  await expect(list.getByRole('option').first()).toHaveText(`New album “Fresh ${stamp}”`);
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect.poll(async () => {
    const groups = (await (await request.get('/api/groups')).json()).groups as { id: string; name: string }[];
    const fresh = groups.find((g) => g.name === `Fresh ${stamp}`);
    return fresh ? (await groupOf(request, id)) === fresh.id : false;
  }).toBe(true);
});
