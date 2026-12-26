import { expect, test } from '@playwright/test';

// Dragging the line between the chat and the song panel: the panel follows the pointer at once,
// with no easing and no steps, and the width it ends at is kept.
test.use({ viewport: { width: 1600, height: 1000 } });

test('the song panel follows the drag smoothly and keeps the width', async ({ page }) => {
  await page.goto('/');
  const work = page.locator('section.work');
  await expect(work).toBeVisible();
  const handle = page.getByRole('separator', { name: 'Resize the track panel' });
  const box = (await handle.boundingBox())!;
  const x0 = box.x + box.width / 2, y = box.y + box.height / 2;
  const w0 = (await work.boundingBox())!.width;
  await page.mouse.move(x0, y);
  await page.mouse.down();
  const seen: number[] = [];
  for (let d = 7; d <= 63; d += 7) {
    await page.mouse.move(x0 - d, y);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    seen.push(Math.round((await work.boundingBox())!.width - w0));
  }
  // each step lands where the pointer is (no easing lag, no jumps)
  expect(seen).toEqual([7, 14, 21, 28, 35, 42, 49, 56, 63]);
  await page.mouse.up();
  await page.reload();
  await expect.poll(async () => Math.round((await work.boundingBox())!.width - w0)).toBe(63);
});
