// Studio, the third plan, against the local fakes: /pricing's three cards -> "Get Studio" signed out -> fake Google
// -> back at /billing/studio -> Studio's checkout ($29 a month, no trial) -> fake Polar "Pay (test)" -> "You're on
// Studio." -> the app shows Studio and starts the chat in Careful mode.
import { expect, test } from './fixtures';
import { firstSong, oidcPort, polarPort } from './env';

test('pricing shows Free, Pro (most chosen) and Studio; Get Studio signs in, pays at once with no trial, and the app is on Studio', async ({ page }) => {
  const email = `e2e-studio-${Date.now()}@example.com`;

  await page.goto('/pricing');
  const cards = page.locator('.ld-plans > .ld-plan');
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(1)).toContainText('Recommended');
  const studio = page.locator('section[aria-labelledby="plan-studio"]');
  await expect(studio).toContainText('$29 a month');
  await expect(studio).toContainText('$290 a year (two months free)');
  await expect(studio).toContainText('About 150 changes in the chat a month');

  // signed out: straight to sign-in, then back to Studio's checkout
  await studio.getByRole('link', { name: 'Get Studio' }).click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('textbox', { name: 'Name' }).fill('Studio Tester');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();

  const dialog = page.getByRole('dialog', { name: 'Get Studio' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Studio starts today at $29 a month. There is no free trial.');
  await dialog.getByRole('button', { name: 'Continue to checkout' }).click();

  // the fake Polar: Studio, paid now (no trial even on a first checkout)
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${polarPort}/checkout/`));
  await expect(page.getByRole('heading', { name: 'Shawarma Studio' })).toBeVisible();
  await expect(page.getByText('$29.00 / month')).toBeVisible();
  await expect(page.getByText(/free trial/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Pay (test)' }).click();

  await expect(page.getByRole('heading', { name: "You're on Studio." })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Back to your tracks' }).click();
  await firstSong(page);

  // the app: Studio's badge, and the chat starts in Careful mode (it can be switched off)
  await expect(page.getByRole('button', { name: /^Account: Studio Tester, Studio plan$/ }).first()).toBeVisible();
  const careful = page.locator('label.toggle', { hasText: 'Careful mode' }).first();
  await expect(careful.locator('input[type="checkbox"]')).toBeChecked();
  const billing = await (await page.request.get('/api/billing/status')).json();
  expect(billing).toMatchObject({ plan: 'studio', trial: false, canStudio: false, interval: 'month' });

  // a second visit to /billing/studio says Studio is already there
  await page.goto('/billing/studio');
  await expect(page.getByRole('heading', { name: "You're already on Studio." })).toBeVisible();
});
