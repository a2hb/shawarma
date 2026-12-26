// "The feel". A request that names one gets a card in the SAME reply: tempo, groove, key, sounds and mood in plain words, the
// line that it is a new melody and not a copy and that nothing was uploaded, and Play / Undo / Change feel. The
// product never writes the name: the fake AI here puts "the Copper Owls" (an invented band) into one line, as a
// model might, and the server takes it out.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const ASK = 'something like the Copper Owls, for a night drive';
const LINES = { tempo: '100 to 110 BPM, steady', groove: 'a kick on every beat, light shakers', key: 'minor, a little dark', sounds: 'warm bass, bright plucks, soft pads', mood: 'calm, but it moves' };
type Listed = { id: string; name: string };
const tracks = async (request: APIRequestContext) => (await (await request.get('/api/projects')).json()) as Listed[];
const stored = async (request: APIRequestContext, id: string) => (await (await request.get(`/api/projects/${id}`)).json()) as { code: string; chat: { role: string; text?: string; feel?: Record<string, string>; svg?: string }[] };
const noTracks = async (request: APIRequestContext) => { for (const p of await tracks(request)) await request.delete(`/api/projects/${p.id}`); };
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
};
const feel = (page: Page, name = 'The feel') => page.getByRole('region', { name });

test.afterEach(async ({ request }) => { await request.put('/api/view', { data: { showCode: true } }); });

test('laptop: a request that names a band gets the feel card in the same reply, with no name on it; Play, Undo and Change feel work', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await request.put('/api/view', { data: { showCode: false } });
  await noTracks(request);
  await page.goto('/');
  await page.getByRole('textbox', { name: 'What do you want to hear?' }).fill(ASK);
  await page.getByRole('button', { name: 'Make my track' }).click();
  // the person's own message shows what they typed
  await expect(page.locator('.msg.user')).toContainText('the Copper Owls');
  // the card: the line that nothing is copied, five plain lines, the note
  await expect(feel(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.feel-lead')).toHaveText('I do not copy an artist. This is the feel I aim for.');
  await expect(feel(page).getByText('from your words')).toBeVisible();
  await expect(feel(page).locator('dt')).toHaveText(['Tempo', 'Groove', 'Key', 'Sounds', 'Mood']);
  for (const [k, v] of Object.entries(LINES)) await expect(feel(page).locator(`[data-feel-line="${k}"]`)).toHaveText(v);
  await expect(feel(page).getByText('A new melody, not a copy. Nothing was uploaded.')).toBeVisible();
  await expect(feel(page).getByRole('button')).toHaveText(['Play', 'Undo', 'Change feel']);
  // no name on anything the product wrote: the card, the reply, the change list
  await expect(page.locator('.msg.ai').last()).toContainText('A steady groove for the road, with a new melody.', { timeout: 30_000 });
  expect(await page.locator('.msg-feel').innerText()).not.toMatch(/copper|owls/i);
  for (const text of await page.locator('.msg.ai, .diff-card, .change-strip').allInnerTexts()) expect(text).not.toMatch(/copper|owls/i);
  expect(await page.locator('body').innerText()).not.toMatch(/sounds like/i);
  // one reply made it: one message of the person's, one reply, and the card kept with the chat as five lines and no picture
  const made = (await tracks(request))[0];
  await expect.poll(async () => (await stored(request, made.id)).code, { timeout: 30_000 }).toContain('[~ hh]*8');
  const chat = (await stored(request, made.id)).chat;
  expect(chat.filter((m) => m.role === 'user')).toHaveLength(1);
  expect(chat.filter((m) => m.role === 'assistant')).toHaveLength(1);
  const kept = chat.filter((m) => m.role === 'card');
  expect(kept).toHaveLength(1);
  expect(kept[0].feel).toEqual(LINES);
  expect(JSON.stringify(chat.filter((m) => m.role !== 'user'))).not.toMatch(/copper|owls/i);
  await shot(page, 'feel-laptop-1');

  // Change feel: the box is ready for the words (nothing is sent by itself)
  await feel(page).getByRole('button', { name: 'Change feel' }).click();
  const box = page.getByRole('textbox', { name: 'Write in the chat' });
  await expect(box).toHaveValue('Change the feel: ');
  await expect(box).toBeFocused();
  await box.fill('');
  // Play plays the track as it is now
  await feel(page).getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__lastPlayed as string | undefined), { timeout: 30_000 }).toContain('[~ hh]*8');
  // Undo takes the change back out
  await feel(page).getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(async () => (await stored(request, made.id)).code, { timeout: 30_000 }).toContain('[~ hh]*4');
  await expect(feel(page).getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();

  // a reload: the card comes back from the stored chat, still with no name
  await page.reload();
  await expect(feel(page)).toBeVisible();
  for (const [k, v] of Object.entries(LINES)) await expect(feel(page).locator(`[data-feel-line="${k}"]`)).toHaveText(v);
  expect(await page.locator('.msg-feel').innerText()).not.toMatch(/copper|owls/i);
});

test('a request that names nobody gets no feel card', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await noTracks(request);
  await page.goto('/');
  await page.getByRole('textbox', { name: 'What do you want to hear?' }).fill('busier hats e2e:beat');
  await page.getByRole('button', { name: 'Make my track' }).click();
  await expect(page.locator('.msg.ai').last()).toContainText('Doubled the hats.', { timeout: 30_000 });
  await expect(feel(page)).toHaveCount(0);
  const made = (await tracks(request))[0];
  await expect.poll(async () => (await stored(request, made.id)).chat.filter((m) => m.role === 'assistant').length, { timeout: 30_000 }).toBe(1);
  expect((await stored(request, made.id)).chat.filter((m) => m.role === 'card')).toHaveLength(0);
});

for (const size of [{ width: 390, height: 844 }, { width: 390, height: 664 }]) {
  test(`phone ${size.width}x${size.height}: the feel card fits the screen's width, its buttons are 44 px, and it has no name`, async ({ page, request }) => {
    await page.setViewportSize(size);
    await noTracks(request);
    await page.goto('/');
    await page.getByRole('textbox', { name: 'What do you want to hear?' }).fill(ASK);
    await page.getByRole('button', { name: 'Make my track' }).click();
    await expect(feel(page)).toBeVisible({ timeout: 30_000 });
    await expect(feel(page).getByRole('button')).toHaveText(['Play', 'Undo', 'Change feel']);
    const card = (await feel(page).boundingBox())!;
    expect(card.x).toBeGreaterThanOrEqual(0);
    expect(card.x + card.width).toBeLessThanOrEqual(size.width);
    for (const b of await feel(page).getByRole('button').all()) {
      const r = (await b.boundingBox())!;
      expect(r.height).toBeGreaterThanOrEqual(44);
      expect(r.x + r.width).toBeLessThanOrEqual(card.x + card.width);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
    expect(await page.locator('.msg-feel').innerText()).not.toMatch(/copper|owls/i);
    await expect(page.locator('.msg.user')).toContainText('the Copper Owls');
    await feel(page).scrollIntoViewIfNeeded();
    await shot(page, `feel-phone-${size.height}`);
  });
}

test('Arabic: the feel card reads right to left, in Arabic words', async ({ page, request }) => {
  for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await noTracks(request);
    await page.setViewportSize(size);
    await page.goto('/ar');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await page.getByRole('textbox', { name: 'وش تبغى تسمع؟' }).fill(ASK);
    await page.getByRole('textbox', { name: 'وش تبغى تسمع؟' }).press('Enter');
    const card = feel(page, 'الجو');
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.feel-lead')).toHaveText('ما أنسخ من أي فنان. هذا الجو اللي أمشي عليه.');
    await expect(card.locator('dt')).toHaveText(['السرعة', 'الإيقاع', 'السلّم', 'الأصوات', 'الإحساس']);
    await expect(card.getByText('نغمة جديدة، مو نسخة. وما انرفع أي ملف.')).toBeVisible();
    await expect(card.getByRole('button')).toHaveText(['شغّل', 'تراجع', 'غيّر الجو']);
    // the labels are at the right of their lines
    const [dt, dd] = [(await card.locator('dt').first().boundingBox())!, (await card.locator('dd').first().boundingBox())!];
    expect(dt.x).toBeGreaterThan(dd.x);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
    expect(await page.locator('.msg-feel').innerText()).not.toMatch(/copper|owls/i);
    await card.scrollIntoViewIfNeeded();
    await shot(page, size.width < 700 ? 'feel-phone-ar' : 'feel-laptop-ar');
  }
});
