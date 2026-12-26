// A song with many parts makes the player long; Shawarma's change (the review bar: Before / After, Undo, Try
// another) must be on screen without scrolling, in a laptop-sized window.
import { expect, test, type Page } from '@playwright/test';

const parts = Array.from({ length: 14 }, (_, i) => `const p${i} = s("${i === 0 ? 'bd sd' : 'bd'}").gain(.1)`).join('\n');
const SONG = `setcpm(30)\n${parts}\narrange(\n  [4, stack(${Array.from({ length: 14 }, (_, i) => `p${i}`).join(', ')})],\n)\n`;
const editorCode = (page: Page) => page.evaluate(() => (window as any).__editor.current.getCode() as string);

test.afterEach(async ({ request }) => { await request.put('/api/view', { data: { showCode: true } }); });

test("a long player keeps Shawarma's change on screen", async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await request.put('/api/view', { data: { showCode: false } });
  const name = `long-${Date.now()}`;
  await request.post('/api/projects', { data: { name, code: SONG } });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect.poll(() => editorCode(page)).toBe(SONG);
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  await page.getByPlaceholder('Type a change, like “more bass”').fill('add a clap');
  await page.getByRole('button', { name: /Send/ }).click();
  const strip = page.getByRole('region', { name: "New version" });
  await expect(strip).toBeVisible({ timeout: 30_000 });
  // inside the window, without scrolling the player
  await expect(strip.getByRole('button', { name: 'Try another' })).toBeInViewport();
  await expect(strip.getByRole('button', { name: 'Undo', exact: true })).toBeInViewport();
  await expect(strip.getByRole('button', { name: 'Before' })).toBeInViewport();
});
