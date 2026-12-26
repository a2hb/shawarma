// The public site's header (landing/DocPage.tsx SiteHeader; hosted only: the local app has no public site): on a phone, the name, Sign in and one menu button
// that opens Learn, Developers, Pricing, Contact and dark mode; on a computer, the links in the row and no menu button.
import { expect, test } from './fixtures';

test('phone: name, Sign in and a menu with the links', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Site' });
  await expect(page.locator('.ld-brand-name')).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Sign in' })).toBeVisible();
  await expect(nav.locator('.ld-navrow')).toBeHidden();
  await nav.locator('summary[aria-label="Menu"]').click();
  for (const name of ['Learn', 'Developers', 'Pricing', 'Contact']) await expect(nav.locator('.ld-navmenu-panel').getByRole('link', { name })).toBeVisible();
  await expect(nav.locator('.ld-navmenu-panel').getByRole('button', { name: 'Dark mode' })).toBeVisible();
});

test('computer: the links in the row, no menu button', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Site' });
  await expect(nav.locator('.ld-navrow').getByRole('link', { name: 'Learn' })).toBeVisible();
  await expect(nav.locator('summary[aria-label="Menu"]')).toBeHidden();
});
