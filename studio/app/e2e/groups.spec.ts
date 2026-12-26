// Projects, like Claude's: folders of songs with a memory and chosen sounds. Make one, move a song in,
// see it before the song's title, start a new chat inside it, delete it (the songs stay).
import { expect, test } from '@playwright/test';

test('a project: memory and sounds, a song moved in, a new chat in it, deleted with its songs kept', async ({ page, request }) => {
  const name = `grouped-${Date.now()}`;
  await request.post('/api/projects', { data: { name, code: 's("bd sd")' } });
  await page.goto('/');
  const side = page.getByRole('navigation', { name: 'Your tracks' });
  await expect(side.getByRole('heading', { name: 'Recents' })).toBeVisible();
  await side.getByRole('button', { name: new RegExp(`^${name}`) }).click();

  await side.getByRole('button', { name: 'Albums', exact: true }).click();
  const dialog = page.locator('section.albums-page');
  await dialog.getByRole('button', { name: 'New album' }).click();
  await dialog.getByLabel('Name').fill('Night album');
  await dialog.getByLabel('What Shawarma should remember').fill('Dark, slow, 90 BPM.');
  // saves as you go (no Save button)
  await expect(dialog.getByText('Saved', { exact: true })).toBeVisible();

  // the album's sounds: described once, one row per role; listen, cycle, keep, swap one piece of the kit
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  await dialog.getByLabel("Describe the album's sound").fill('dark Gulf trap, darbuka up front');
  await dialog.getByRole('button', { name: 'Suggest sounds' }).click();
  const roles = dialog.getByRole('list', { name: 'Sounds by role' });
  await expect(roles.getByRole('listitem')).toHaveCount(3);
  await expect(roles).toContainText('Classic 808');
  await roles.getByRole('button', { name: 'Play Raw saw bass' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__lastPlayed as string)).toContain('s("sawtooth")');
  await roles.getByRole('button', { name: 'Next Bass' }).click();
  await expect(roles).toContainText('Hollow square');
  await roles.getByRole('listitem').filter({ hasText: 'Drum kit' }).getByRole('button', { name: 'Keep' }).click();
  await roles.getByRole('button', { name: 'More for Drum kit' }).click();
  await roles.getByRole('group', { name: 'Drum kit pieces' }).getByRole('button', { name: /^sd/ }).click();
  await expect(roles.getByRole('group', { name: 'Drum kit pieces' }).getByRole('button', { name: /^sd/ })).toContainText('909_sd');
  await page.keyboard.press('Escape');

  // the song's menu moves it in; the chat shows the project before the title
  await side.getByRole('button', { name: `More actions for ${name}` }).click();
  await side.getByRole('menuitem', { name: 'Move to album…' }).click();
  await page.getByRole('dialog', { name: 'Move to album' }).getByRole('option', { name: 'Night album' }).click();
  await expect(page.locator('.chat-crumb')).toHaveText(/Night album/);
  const groups = (await (await request.get('/api/groups')).json()).groups;
  const g = groups.find((x: { name: string }) => x.name === 'Night album');
  expect(g).toMatchObject({ memory: 'Dark, slow, 90 BPM.', songs: 1 });
  expect(g.palette.roles.map((r: any) => [r.name, r.chosen, r.kept])).toEqual([['Drum kit', 0, true], ['Percussion', 0, false], ['Bass', 1, false]]);
  expect(g.palette.roles[0].swaps).toEqual({ sd: '909_sd' });

  // the crumb opens the project: its song, and New chat in it
  await page.locator('.chat-crumb').click();
  await expect(dialog.getByRole('heading', { name: 'Night album' })).toBeVisible();
  await expect(dialog.getByRole('button', { name, exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'New track here' }).click();
  await page.getByRole('link', { name: 'Start from a ready track' }).click();   // New track asks what to hear first; the box is behind its link
  const create = page.getByRole('dialog', { name: 'New track' });
  await create.getByRole('button', { name: 'Create track' }).click();
  await expect.poll(async () => (await (await request.get('/api/groups')).json()).groups.find((x: { id: string }) => x.id === g.id).songs, { timeout: 15_000 }).toBe(2);
  await expect(page.getByRole('heading', { level: 2, name: /^Chat: (?!grouped)/ })).toBeVisible();
  await expect(page.locator('.chat-crumb')).toHaveText(/Night album/);

  // deleting the project keeps both songs
  await page.locator('.chat-crumb').click();
  await dialog.getByRole('button', { name: 'Delete album' }).click();
  await dialog.getByRole('button', { name: 'Delete this album' }).click();
  await expect(dialog.getByRole('button', { name: 'New album' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /^Night album/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('.chat-crumb')).toHaveCount(0);
  await expect(side.getByRole('button', { name: new RegExp(`^${name}`) })).toBeVisible();
});
