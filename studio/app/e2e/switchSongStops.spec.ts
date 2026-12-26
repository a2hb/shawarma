// Opening another song (or making a new one) stops the one playing; the new song starts silent.
import { expect, test, type Page } from '@playwright/test';

const playing = (page: Page) => page.evaluate(() => Boolean((window as any).__runtime?.started));

test('opening another song stops the one playing', async ({ page, request }) => {
  const a = `first-${Date.now()}`, b = `second-${Date.now()}`;
  await request.post('/api/projects', { data: { name: a, code: 'setcpm(30)\ns("bd sd")' } });
  await request.post('/api/projects', { data: { name: b, code: 'setcpm(30)\ns("hh*4")' } });
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Your tracks' });
  await nav.getByRole('button', { name: new RegExp(`^${a}`) }).click();
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  await page.evaluate(() => (window as any).__editor.current.play((window as any).__editor.current.getCode()));
  await expect.poll(() => playing(page), { timeout: 15_000 }).toBe(true);
  await nav.getByRole('button', { name: new RegExp(`^${b}`) }).click();
  await expect.poll(() => playing(page), { timeout: 5000 }).toBe(false);
});
