// The first screen: with no projects the app asks what to hear (e2e/ask.spec.ts) instead of an empty editor; the
// ready tracks are behind "Start from a ready track" (the styles wall): a card's "Make it mine" opens its copy and the click starts it. Deleting the last
// project brings the first screen back, and the trash is a way out of it. Headless and muted like every spec.
import { expect, test, type Page } from '@playwright/test';

const nav = (page: Page) => page.getByRole('navigation', { name: 'Your tracks' });
const rms = async (page: Page) => Number(await page.getByTestId('level-meter').getAttribute('data-rms'));
const chooser = (page: Page) => page.getByRole('heading', { name: 'What do you want to hear?' });
const ready = (page: Page) => page.getByRole('link', { name: 'Start from a ready track' });

test('no projects: the chooser; a card opens and plays its song; deleting the last one brings the chooser back', async ({ page, request }) => {
  // other specs' projects (and one of our own) go to the trash
  await request.post('/api/projects', { data: { name: 'Old song' } });
  for (const p of (await (await request.get('/api/projects')).json()) as { id: string }[]) await request.delete(`/api/projects/${p.id}`);

  await page.goto('/');
  await expect(chooser(page)).toBeVisible();
  await expect(page.locator('.start-trash').getByRole('button', { name: 'Trash' })).toBeVisible();
  await ready(page).click();
  // the ready tracks are the styles wall (e2e/stylesWall.spec.ts): every ready track the product ships
  const cards = page.getByRole('list', { name: 'Tracks to start from' }).getByRole('button');
  await expect(cards).toHaveCount(65);
  await expect(cards.filter({ hasText: 'House groove' })).toContainText('A steady dance beat with a bouncing bass and piano chords.');
  await expect(page.getByRole('button', { name: 'Start with a beat' })).toBeVisible();
  await expect(page.locator('.start-trash').getByRole('button', { name: 'Trash' })).toBeVisible();

  // Ambient pad is synths only: nothing to download before it sounds
  await page.getByRole('button', { name: 'Play: Ambient pad', exact: true }).click();
  await page.getByRole('button', { name: 'Make it mine', exact: true }).click();
  await expect(page.locator('.start-page')).toBeHidden();
  await expect(page.getByRole('heading', { level: 2, name: /Ambient pad/ })).toBeVisible();
  await expect(page.locator('.cm-content')).toContainText('attack(1.5)');
  await expect.poll(() => rms(page), { timeout: 30_000 }).toBeGreaterThan(0.001);
  await page.getByRole('button', { name: 'Stop track' }).first().click();
  expect(((await (await request.get('/api/projects')).json()) as { name: string }[]).map((p) => p.name)).toEqual(['Ambient pad']);

  // the last project deleted: the chooser again, and the trash brings one back instead
  await nav(page).getByRole('button', { name: 'More actions for Ambient pad', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Delete…' }).click();
  await page.getByRole('dialog', { name: 'Delete track' }).getByRole('button', { name: 'Delete track' }).click();
  await expect(chooser(page)).toBeVisible();
  await page.locator('.start-trash').getByRole('button', { name: 'Trash' }).click();
  const trash = page.getByRole('dialog', { name: 'Trash' });
  await trash.getByRole('button', { name: 'Restore Ambient pad' }).first().click();   // (an earlier spec may have left one of the same name)
  await expect(chooser(page)).toBeHidden();
  await expect(page.getByRole('heading', { level: 2, name: /Ambient pad/ })).toBeVisible();

  // with a project, a visit opens it: no chooser
  await page.reload();
  await expect(page.locator('.cm-content')).toBeVisible();
  await expect(chooser(page)).toHaveCount(0);
});
