// Slash commands: the menu shows the server's list when the message starts with "/", and app commands
// (run by the editor, no AI) do what their buttons do. What each command means is the server's.
import { expect, test } from '@playwright/test';

const editorCode = (page: import('@playwright/test').Page) => page.evaluate(() => (window as any).__editor.current.getCode() as string);

test('the / menu filters, fills in with Tab, closes with Esc; app commands change the song', async ({ page, request }) => {
  const name = `Slash ${Date.now()}`;
  const { id } = await (await request.post('/api/projects', { data: { name, code: 'setcpm(30)\narrange([2, s("bd*4")], [2, s("bd*4, hh*8")])' } })).json() as { id: string };
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect(page.locator('.cm-content')).toBeVisible();
  const box = page.getByPlaceholder('Type a change, like “more bass”');

  await box.fill('/');
  const menu = page.getByRole('listbox', { name: 'Commands' });
  await expect(menu).toBeVisible();
  expect(await menu.getByRole('option').count()).toBeGreaterThan(5);
  await box.fill('/tem');
  await expect(menu.getByRole('option')).toHaveCount(1);
  await box.press('Tab');
  await expect(box).toHaveValue('/tempo ');
  await expect(menu).toBeHidden();
  await expect(page.locator('.slash-current')).toContainText('/tempo');

  // an app command: the tempo changes in the code, and the chat says so
  await box.fill('/tempo 124');
  await box.press('ControlOrMeta+Enter');
  await expect.poll(() => editorCode(page)).toContain('setcpm(124/4)');
  await expect(page.getByText('Tempo set to 124 BPM.')).toBeVisible();

  // a section that does not exist is explained, and the words go back into the box
  await box.fill('/play bridge');
  await box.press('ControlOrMeta+Enter');
  await expect(page.getByRole('alert').filter({ hasText: 'No section called "bridge"' })).toBeVisible();
  await expect(box).toHaveValue('/play bridge');

  // /save with a note makes a version with that note
  await box.fill('/save before the rework');
  await box.press('ControlOrMeta+Enter');
  await expect(page.getByText('Saved a new version: before the rework')).toBeVisible();
  const versions = (await (await request.get(`/api/projects/${id}`)).json()).versions as { message?: string }[];
  expect(versions.at(-1)?.message).toBe('before the rework');

  // Esc closes the menu without clearing what was typed
  await box.fill('/');
  await expect(menu).toBeVisible();
  await box.press('Escape');
  await expect(menu).toBeHidden();
  await expect(box).toHaveValue('/');
});

test('a command that needs words, sent without them, says so and puts the text back', async ({ page, request }) => {
  const name = `Slash words ${Date.now()}`;
  await request.post('/api/projects', { data: { name, code: 's("bd*4")' } });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  const box = page.getByPlaceholder('Type a change, like “more bass”');
  await box.fill('/style');
  await page.getByRole('button', { name: /Send/ }).click();
  const alert = page.getByRole('alert').filter({ hasText: 'after /style' });
  await expect(alert).toBeVisible();
  await expect(alert.getByRole('link', { name: 'Report this problem' })).toHaveCount(0);
  await expect(box).toHaveValue('/style');
});

test('the chat commands on /learn (production build) are what the server offers', async ({ page }) => {
  const { prodPort } = await import('./env');
  await page.goto(`http://localhost:${prodPort}/learn`);
  await expect(page.getByRole('heading', { name: 'Chat commands', level: 2 })).toBeVisible();
  const list = page.locator('[data-commands]');
  await expect(list.locator('dt code').first()).toHaveText(/^\/\w+/);
  const names = await list.locator('dt code').allInnerTexts();
  const served = (await (await page.request.get(`http://localhost:${prodPort}/api/commands`)).json()) as { name: string }[];
  expect(names).toEqual(served.map((c) => `/${c.name}`));
});
