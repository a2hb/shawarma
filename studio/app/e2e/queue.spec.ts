// Now (like Claude Code) it waits in grey, is read by that reply at its next step and shown where it was read; it
// can be edited or removed until then; and after Stop (or a reply that never got to it) it goes out next.
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const SONG = 'setcpm(30)\nstack(s("bd sd"), note("c3 e3").s("sawtooth").gain(0.2))\n';
const editorCode = (page: Page) => page.evaluate(() => (window as any).__editor.current.getCode() as string);

async function openSong(page: Page, request: APIRequestContext, prefix: string) {
  const name = `${prefix}-${Date.now()}`;
  const { id } = await (await request.post('/api/projects', { data: { name, code: SONG } })).json() as { id: string };
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect.poll(() => editorCode(page)).toBe(SONG);
  return id;
}
const box = (page: Page) => page.getByPlaceholder('Type a change, like “more bass”');
const type = async (page: Page, text: string) => { await box(page).fill(text); await page.getByRole('button', { name: /^Send/ }).click(); };
const waiting = (page: Page) => page.getByLabel('Waiting for Shawarma');
const chatTexts = (page: Page) => page.locator('.chat .msg.user:not(.queued)').allInnerTexts();

test('typed mid-reply: waits in grey, is read at the next step, shown above the reply, kept in the chat', async ({ page, request }) => {
  const id = await openSong(page, request, 'queue-read');
  await type(page, 'e2e:slow add a clap');
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  // the box stays usable: Send adds to the running reply
  await type(page, 'and make it slower');
  await expect(waiting(page)).toHaveCount(1);
  await expect(waiting(page)).toContainText('and make it slower');
  await expect(box(page)).toHaveValue('');
  // read at the next step: no longer waiting, shown in the chat above the reply
  await expect(page.getByText('Done, and I read what you added.')).toBeVisible({ timeout: 15_000 });
  await expect(waiting(page)).toHaveCount(0);
  await expect.poll(() => chatTexts(page)).toEqual(['e2e:slow add a clap', 'and make it slower']);
  // and the server kept it in that place
  const { chat } = await (await request.get(`/api/projects/${id}`)).json() as { chat: { role: string; text?: string }[] };
  expect(chat.filter((m) => m.role !== 'card').map((m) => `${m.role}:${m.text}`)).toEqual(['user:e2e:slow add a clap', 'user:and make it slower', 'assistant:Done, and I read what you added.']);
  // the same after a reload
  await page.reload();
  await expect.poll(() => chatTexts(page), { timeout: 15_000 }).toEqual(['e2e:slow add a clap', 'and make it slower']);
});

test('a waiting message can be edited (back into the box) or removed before the reply reads it', async ({ page, request }) => {
  await openSong(page, request, 'queue-edit');
  await type(page, 'e2e:slow add a clap');
  await type(page, 'oops, wrong idea');
  await type(page, 'and darker');
  await expect(waiting(page)).toHaveCount(2);
  await waiting(page).filter({ hasText: 'oops' }).getByRole('button', { name: 'Remove' }).click();
  await waiting(page).filter({ hasText: 'and darker' }).getByRole('button', { name: 'Edit' }).click();
  await expect(waiting(page)).toHaveCount(0);
  await expect(box(page)).toHaveValue('and darker');
  await expect(page.getByText('Done, and I read what you added.')).toBeVisible({ timeout: 15_000 });
  // neither reached the reply
  expect(await chatTexts(page)).toEqual(['e2e:slow add a clap']);
});

test('Stop: what was waiting goes out next, on its own', async ({ page, request }) => {
  await openSong(page, request, 'queue-stop');
  await type(page, 'e2e:hang write a longer groove');
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await page.waitForTimeout(500);
  await type(page, 'add a clap');
  await expect(waiting(page)).toHaveCount(1);
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(page.getByText('Stopped.', { exact: true })).toBeVisible();
  // sent next as its own message, and answered
  await expect(page.getByText('Added a clap after the snare.')).toBeVisible({ timeout: 15_000 });
  await expect(waiting(page)).toHaveCount(0);
  await expect.poll(() => chatTexts(page)).toEqual(['e2e:hang write a longer groove', 'add a clap']);
});

test('Cmd+Enter while a reply runs adds the message too', async ({ page, request }) => {
  await openSong(page, request, 'queue-keys');
  await type(page, 'e2e:slow add a clap');
  await box(page).fill('and slower');
  await box(page).press('ControlOrMeta+Enter');
  await expect(waiting(page)).toHaveCount(1);
  await expect(page.getByText('Done, and I read what you added.')).toBeVisible({ timeout: 15_000 });
});
