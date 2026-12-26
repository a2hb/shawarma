// "Report this problem": an error the app shows links to the contact page, which opens as a problem
// report with the error, the page and the time already in the message.
import { expect, test } from '@playwright/test';
import { openPanel } from './panels';

test('an error links to a pre-filled problem report; a field check does not', async ({ page, request, context }) => {
  const name = `Report ${Date.now()}`;
  await request.post('/api/projects', { data: { name, code: 's("bd")' } });
  await page.route('**/api/projects/*/export-files', (route) => (route.request().method() === 'GET'
    ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Something went wrong on our side.' }) })
    : route.continue()));
  await page.goto('/');
  await page.getByRole('button', { name }).first().click();
  await openPanel(page, 'Downloads');
  const alert = page.getByRole('alert').filter({ hasText: 'Could not load your downloads' });
  await expect(alert).toBeVisible();
  const [contact] = await Promise.all([context.waitForEvent('page'), alert.getByRole('link', { name: 'Report this problem' }).click()]);
  await contact.waitForLoadState();
  expect(new URL(contact.url()).pathname).toBe('/contact');
  await expect(contact.getByRole('radio', { name: 'A problem' })).toBeChecked();
  const message = await contact.locator('#contact-message').inputValue();
  expect(message).toContain('What I saw: Could not load your downloads');
  expect(message).toMatch(/Page: \/\nTime: \d{4}-\d\d-\d\dT/);
  await contact.close();

  // a name check is the person's to fix, not a problem to report
  await page.getByRole('button', { name: /^Chat: / }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.getByLabel('Track name').fill('   ');
  await page.getByLabel('Track name').press('Enter');
  await expect(page.getByRole('link', { name: 'Report this problem' })).toHaveCount(1);   // the Exports one only
});
