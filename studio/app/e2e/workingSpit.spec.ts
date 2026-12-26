import { expect, test } from '@playwright/test';

// While Shawarma works on a reply, the chat shows the swaying spit, what it is doing in words and a clock (no three dots).
test('the chat shows the working spit while a reply runs', async ({ page, request }) => {
  const name = `working-${Date.now()}`;
  await request.post('/api/projects', { data: { name, code: 's("bd sd")' } });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await page.getByPlaceholder('Type a change, like “more bass”').fill('e2e:hang');
  await page.getByRole('button', { name: /Send/ }).click();
  const working = page.getByRole('status', { name: 'Working on your change…' });
  await expect(working).toBeVisible();
  await expect(working.locator('svg.spit .slice')).toHaveCount(3);
  await expect(working.locator('.wait-clock')).toHaveText(/^0:0\d · most changes take about 30 seconds$/);
  expect(await working.locator('.slice').first().evaluate((el) => getComputedStyle(el).animationName)).toBe('spit-shave');
  await working.screenshot({ path: '/tmp/combined/working.png' });
  await page.getByRole('button', { name: /^Stop/ }).first().click();
});
