import { expect, test } from '@playwright/test';

// Phone: in My tracks a track's name starts at the row's start, and its search field is 16px or more so iOS does not
// zoom in when it takes focus. A tablet: the sidebar drawer's rows start at the left; Delete album is last on its page.
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test('phone: My tracks rows start at the start; its search field does not zoom', async ({ page, request }) => {
  const name = `tracks-${Date.now()}`;
  await request.post('/api/projects', { data: { name, code: 's("bd")' } });
  await page.goto('/');
  await page.locator('.phone-bar .phone-round').click();
  const screen = page.getByRole('dialog', { name: 'My tracks' });
  const row = screen.getByRole('button', { name: new RegExp(`^${name}`) });
  await expect(row).toBeVisible();
  const gap = await row.evaluate((el) => el.querySelector('strong')!.getBoundingClientRect().left - el.getBoundingClientRect().left);
  expect(gap).toBeLessThan(20);
  for (const field of [screen.getByRole('searchbox'), page.locator('.composer textarea')]) {
    expect(await field.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
  }
});

test.describe('tablet', () => {
  test.use({ viewport: { width: 800, height: 1000 } });
  test('the sidebar drawer rows start at the left; Delete album is last on the album page', async ({ page, request }) => {
    const name = `drawer-${Date.now()}`;
    await request.post('/api/projects', { data: { name, code: 's("bd")' } });
    await page.goto('/');
    await page.locator('.chat-songs').click();
    const drawer = page.getByRole('dialog', { name: 'Tracks' });
    const row = drawer.getByRole('button', { name: new RegExp(`^${name}`) });
    await expect(row).toBeVisible();
    const gap = await row.evaluate((el) => el.querySelector('.project-name')!.getBoundingClientRect().left - el.getBoundingClientRect().left);
    expect(gap).toBeLessThan(20);
    await drawer.getByRole('button', { name: 'Albums', exact: true }).click();
    await page.getByRole('button', { name: 'New album' }).click();
    const albumPage = page.locator('.albums-page');
    await expect(albumPage.getByLabel('Name')).toBeVisible();
    const last = await albumPage.evaluate((el) => el.lastElementChild?.className);
    expect(last).toBe('albums-delete');
  });
});
