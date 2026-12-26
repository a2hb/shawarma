// The studio in Arabic: it draws in IBM Plex Sans Arabic, nothing is wider than the screen at phone and laptop size,
// Settings > Appearance > Language goes to English and back, and the dots under a final ي stay in the one-line
// fields (Chromium clipped them with an Arabic face's own descent).
import { expect, test, type Locator, type Page } from '@playwright/test';

async function openArabic(page: Page) {
  await page.goto('/ar');
  // a fresh database has no tracks yet: the question comes first; the ready tracks (in Arabic, with the templates'
  // Arabic words) are behind its link
  const ready = page.getByRole('link', { name: 'ابدأ من لحن جاهز' });
  await ready.or(page.locator('.cm-content')).first().waitFor({ state: 'attached' });
  if (await ready.isVisible()) {
    await ready.click();
    await expect(page.getByRole('list', { name: 'ألحان تبدأ منها' })).toContainText('إيقاع مقامي');
    await page.getByRole('button', { name: 'ابدأ بإيقاع بسيط' }).click();
  }
  // (a phone shows the player first; the editor is there, out of sight)
  await expect(page.locator('.cm-content')).toBeAttached();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await page.evaluate(() => document.fonts.ready);
}

/** The field drawn with «عربي» (dotted ي) and with «عربى» (dotless ى): if the dots were clipped, both look the same. */
async function keepsYehDots(field: Locator) {
  const shot = async (text: string) => {
    await field.fill(text);
    await field.evaluate((el) => (el as HTMLElement).blur());
    return field.screenshot({ animations: 'disabled', caret: 'hide' });
  };
  const dotted = await shot('عربي');
  const dotless = await shot('عربى');
  expect(dotted.equals(dotless), 'the dots under the final ي are missing').toBe(false);
  expect((await shot('عربي')).equals(dotted)).toBe(true);
  await field.fill('');
}

test('the Arabic studio draws in IBM Plex Sans Arabic, and its code stays left to right', async ({ page }) => {
  await openArabic(page);
  expect(await page.evaluate(() => document.fonts.check('16px "IBM Plex Sans Arabic"', 'عربي'))).toBe(true);
  const ui = await page.locator('body').evaluate((b) => getComputedStyle(b).fontFamily);
  expect(ui).toMatch(/^"?IBM Plex Sans Arabic"?/);
  expect(await page.locator('.cm-content').evaluate((c) => getComputedStyle(c).direction)).toBe('ltr');
});

for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
  test(`the Arabic studio is never wider than the screen (${viewport.width})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openArabic(page);
    const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    expect(sw).toBeLessThanOrEqual(cw);
  });
}

test('Settings > Appearance > Language: to English and back to Arabic', async ({ page }) => {
  await openArabic(page);
  await page.getByRole('button', { name: 'الإعدادات' }).click();
  await page.getByRole('dialog').getByRole('tab', { name: 'المظهر' }).click();
  await page.getByRole('dialog').locator('a[data-lang-switch="en"]').click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('.cm-content')).toBeVisible();
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('dialog').getByRole('tab', { name: 'Appearance' }).click();
  await page.getByRole('dialog').locator('a[data-lang-switch="ar"]').click();
  await expect(page).toHaveURL(/\/ar$/);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
});

test('the dots under a final ي stay in the studio\'s one-line fields', async ({ page }) => {
  await openArabic(page);
  await page.locator('.sidebar-head-tools button[aria-pressed]').click();
  await keepsYehDots(page.locator('.sidebar-search'));
  await keepsYehDots(page.locator('.chat textarea, textarea').first());
});
