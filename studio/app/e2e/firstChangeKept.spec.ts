// Each comes with the review bar (Before / After, Undo, Try another); nothing asks to be kept.
import { expect, test, type Page } from '@playwright/test';
import { BLANK_TEMPLATE } from '../src/projects/templates';

const editorCode = (page: Page) => page.evaluate(() => (window as any).__editor.current.getCode() as string);
const lastPlayed = (page: Page) => page.evaluate(() => (window as any).__lastPlayed as string | undefined);

test.afterEach(async ({ request }) => { await request.put('/api/view', { data: { showCode: true } }); });

test("a new song's first change is kept and played; so is the next one", async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await request.put('/api/view', { data: { showCode: false } });
  const name = `starter-${Date.now()}`;
  const { id } = (await (await request.post('/api/projects', { data: { name, code: BLANK_TEMPLATE.code } })).json()) as { id: string };
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect.poll(() => editorCode(page)).toBe(BLANK_TEMPLATE.code);
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  const player = page.getByRole('region', { name: 'Player', exact: true });
  await player.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(player.getByRole('button', { name: 'Stop', exact: true })).toBeVisible({ timeout: 15_000 });

  await page.getByPlaceholder('Type a change, like “more bass”').fill('e2e:beat busier hats');
  await page.getByRole('button', { name: /Send/ }).click();
  // kept without asking: saved as Shawarma's version, in the editor, and playing
  await expect.poll(async () => (await (await request.get(`/api/projects/${id}`)).json()).code, { timeout: 30_000 }).toContain('[~ hh]*8');
  await expect.poll(() => editorCode(page)).toContain('[~ hh]*8');
  await expect.poll(() => lastPlayed(page), { timeout: 15_000 }).toContain('[~ hh]*8');
  await expect(player.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: "New version" })).toBeVisible();
  const versions = (await (await request.get(`/api/projects/${id}`)).json()).versions as { source: string }[];
  expect(versions.filter((v) => v.source === 'ai')).toHaveLength(1);
  // the card shows it was kept; the bar under the track can take it back
  const card = page.locator('.diffcard').last();
  await expect(card.locator('.pill.ok')).toHaveText('Kept');
  await expect(card.getByRole('button', { name: 'Undo this change' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: "New version" }).getByRole('button', { name: 'Undo', exact: true })).toBeVisible();
  await page.screenshot({ path: '/tmp/shawarma-dfgi-shots/first-change-kept-desktop-light.png' });

  // the second request is kept by itself too, with the bar now for it
  // (once the first reply has ended: a message sent while it runs would be added to it instead)
  await expect.poll(async () => ((await (await request.get(`/api/projects/${id}`)).json()).chat as { role: string }[]).some((m) => m.role === 'proposal'), { timeout: 15_000 }).toBe(true);
  await page.getByPlaceholder('Type a change, like “more bass”').fill('e2e:room some room');
  await page.getByRole('button', { name: /Send/ }).click();
  await expect.poll(async () => (await (await request.get(`/api/projects/${id}`)).json()).code, { timeout: 30_000 }).toContain('room(');
  await expect(page.getByRole('region', { name: "New version" })).toContainText('Some room');
  await expect(page.getByRole('region', { name: "New version" })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Keep', exact: true })).toHaveCount(0);
});

test('a song that is not an untouched starter: its change is kept by itself too', async ({ page, request }) => {
  await request.put('/api/view', { data: { showCode: false } });
  const name = `edited-starter-${Date.now()}`;
  const code = BLANK_TEMPLATE.code.replace('.gain(.8)', '.gain(.7)');
  const { id } = (await (await request.post('/api/projects', { data: { name, code } })).json()) as { id: string };
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect.poll(() => editorCode(page)).toBe(code);
  await page.getByPlaceholder('Type a change, like “more bass”').fill('e2e:beat busier hats');
  await page.getByRole('button', { name: /Send/ }).click();
  await expect(page.getByRole('region', { name: "New version" })).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await (await request.get(`/api/projects/${id}`)).json()).code).toBe(code.replace('[~ hh]*4', '[~ hh]*8'));
});
