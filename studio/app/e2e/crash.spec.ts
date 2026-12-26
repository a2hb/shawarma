// A screen that fails to draw shows the crash screen (feedback/CrashScreen.tsx) instead of a blank page.
import fs from 'node:fs';
import { expect, test } from '@playwright/test';

test('a crash shows "Something went wrong" with Reload and a filled-in problem report', async ({ page }) => {
  page.on('pageerror', () => {});   // the test crash is expected
  await page.goto('/?__crash');
  await expect(page.getByRole('heading', { name: 'Something went wrong' })).toBeVisible();
  // plain words on the screen, never the error's own text (the problem report still carries it, for us)
  await expect(page.locator('.crash-what')).toHaveText('Something went wrong on our side. Try again in a moment.');
  await expect(page.getByText('Test crash (dev only)')).toHaveCount(0);
  const report = page.getByRole('link', { name: 'Report this problem' });
  await expect(report).toHaveAttribute('href', /^\/contact\?from=app&problem=.*Test\+crash/);
  await expect(page.getByRole('link', { name: 'Back to the start' })).toHaveAttribute('href', '/');
  const shots = process.env.SHOTS_DIR;
  if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: `${shots}/e-crash.png` }); }
  // Reload brings the app back (without the test switch)
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Something went wrong' })).toHaveCount(0);
  await expect(page.locator('.cm-content').or(page.getByRole('heading', { name: 'What do you want to hear?' })).first()).toBeVisible();
});
