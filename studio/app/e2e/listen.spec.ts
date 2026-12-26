// Listening: the assistant asks the browser to render and measure the song (request_audio_analysis); the
// server answers with a picture that shows in the chat and stays there after a reload. The picture is the
// server's (an image), so this only checks that one arrives, is described for screen readers and is kept.
import { expect, test } from '@playwright/test';

test('a listen turn shows the server picture in the chat, kept after a reload', async ({ page, request }) => {
  const name = `Listen ${Date.now()}`;
  await request.post('/api/projects', { data: { name, code: 'setcpm(30)\nstack(s("bd*4"), note("c2 eb2").s("sawtooth").lpf(400))' } });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect(page.locator('.cm-content')).toBeVisible();
  await page.getByPlaceholder('Type a change, like “more bass”').fill('e2e:listen how does it sound?');
  await page.getByRole('button', { name: /Send/ }).click();
  const card = page.locator('figure.msg-card img');
  await expect(card).toBeVisible({ timeout: 60_000 });
  expect((await card.getAttribute('alt'))?.length).toBeGreaterThan(10);
  expect(await card.getAttribute('src')).toMatch(/^data:image\/svg\+xml/);
  // the image really drew (an SVG that fails to parse has no size)
  await expect.poll(() => card.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(100);
  await expect(page.getByText('Listened. Want me to change anything?')).toBeVisible();
  await page.reload();
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect(page.locator('figure.msg-card img')).toBeVisible();
});
