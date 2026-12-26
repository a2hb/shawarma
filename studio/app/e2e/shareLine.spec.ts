// "Share after Keep" in local mode: Shawarma on your own computer has no accounts and no public pages, so a kept
// change gets no "Share this track" line (the hosted flow: e2e-hosted/shareAfterKeep.spec.ts).
import { expect, test } from '@playwright/test';

const SONG = 'setcpm(30)\ns("bd sd").gain(0.5)\n';

// the Player view is a setting of the whole local app: back to the code for the specs after this one
test.afterEach(async ({ request }) => { await request.put('/api/view', { data: { showCode: true } }); });

for (const phone of [false, true]) {
  test(`local mode, ${phone ? 'a phone' : 'a laptop'}: a kept change has its review bar and no share line`, async ({ page, request }) => {
    await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
    await request.put('/api/view', { data: { showCode: false } });
    const name = `share-line-${Date.now()}-${Math.round(Math.random() * 1e4)}`;
    await request.post('/api/projects', { data: { name, code: SONG } });
    await page.goto('/');
    if (phone) {
      await page.locator('.phone-bar .phone-round').click();
      await page.getByRole('dialog', { name: 'My tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
    } else {
      await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
    }
    await expect.poll(() => page.evaluate(() => (window as any).__editor.current.getCode() as string)).toBe(SONG);
    await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
    await page.getByPlaceholder('Type a change, like “more bass”').fill('add a clap');
    if (phone) await page.locator('.composer .send-round').click(); else await page.getByRole('button', { name: /Send/ }).click();
    await expect(page.getByRole('region', { name: 'New version' })).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(1500);
    await expect(page.locator('.share-ask')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Share this track' })).toHaveCount(0);
  });
}
