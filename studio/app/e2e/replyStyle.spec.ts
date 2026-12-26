import { expect, test } from '@playwright/test';

// Settings > Assistant > Replies: Explain (default) or Short; the choice goes with every message and stays after a reload.
test('the reply style goes with each message and is kept', async ({ page, request }) => {
  const name = `reply-style-${Date.now()}`;
  await request.post('/api/projects', { data: { name, code: 's("bd sd")' } });
  await page.goto('/');
  const sent: string[] = [];
  page.on('request', (r) => { if (r.method() === 'POST' && /\/chat$/.test(r.url())) sent.push(JSON.parse(r.postData() ?? '{}').style); });
  await page.getByRole('button', { name: 'Settings' }).click();
  const replies = page.getByRole('group', { name: 'Replies' });
  await expect(replies.getByRole('button', { name: 'Explain' })).toHaveAttribute('aria-pressed', 'true');
  await replies.getByRole('button', { name: 'Short' }).click();
  await expect(page.getByText('Few words, simple English.')).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('group', { name: 'Replies' }).getByRole('button', { name: 'Short' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await page.getByPlaceholder('Type a change, like “more bass”').fill('make it louder');
  await page.getByRole('button', { name: /Send/ }).click();
  await expect.poll(() => sent).toEqual(['short']);
});
