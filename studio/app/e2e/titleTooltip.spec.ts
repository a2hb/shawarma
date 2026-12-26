// A name that fits shows no tooltip; one cut off by the width still does.
import { expect, test } from '@playwright/test';

test("the song's name above the chat shows no tooltip of itself", async ({ page, request }) => {
  // short: thirteen digits after "tip-" are cut off at some widths of the digits, and a cut name shows its tooltip
  const name = `tip ${Date.now().toString(36).slice(-5)}`;
  await request.post('/api/projects', { data: { name, code: 's("bd")' } });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  const title = page.locator('.chat-title-text');
  await expect(title).toHaveText(name);
  await title.hover();
  await page.waitForTimeout(800);
  await expect(page.locator('#app-tooltip.on')).toHaveCount(0);
});
