// The first sign-in asks once how to see songs: the code, or just a player. The answer is kept.
import { expect } from '@playwright/test';
import { plainTest as test } from './fixtures';

test.use({ tracksOpen: false });
import { firstSong, oidcPort } from './env';
import { sql } from './phoneKit';


test('a new account chooses the player once; it stays chosen', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: /Continue with Google/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill(`view-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Name' }).fill('View Tester');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
  // the first song comes from the start chooser; then the question
  await firstSong(page);
  const ask = page.getByRole('dialog', { name: 'How do you want to work?' });
  await expect(ask).toBeVisible({ timeout: 15_000 });
  await ask.getByRole('button', { name: /Listen and chat/ }).click();
  await expect(page.getByRole('region', { name: 'Player', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('region', { name: 'Player', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'How do you want to work?' })).toHaveCount(0);
});
