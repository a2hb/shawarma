// "Request box first" for a new account: after sign-in the first screen asks "What do you want to hear?" and says
// how many free changes there are, in today's words. An idea tap makes the first track, with no "How do you want to
// work?" box on top of the wait, and costs one free change, as any reply does. e2e/ask.spec.ts covers the screen
// itself (typed request, ready tracks, Arabic, phone sizes). The plain Playwright test: the fixture would answer the
// view question by itself.
import fs from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { plainTest as test } from './fixtures';
import { oidcPort } from './env';
import { seededBudgets, sql } from './phoneKit';

const question = (page: Page) => page.getByRole('heading', { level: 1, name: 'What do you want to hear?' });
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
};
async function signIn(page: Page, email: string) {
  await page.route('**/api/try**', (r) => r.abort());   // the home page's box never spends the visitors' budget here
  await page.goto('/');
  await page.getByRole('link', { name: /Continue with Google/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('textbox', { name: 'Name' }).fill('Ask Person');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
}
const used = async (email: string) => Number((await sql('select free_taste_replies as n from users where email = $1', [email]))[0].n);

// the idea tap below is a free reply: room for it, then back to the seeded budgets for the specs after this
test.beforeAll(async () => { await sql(`update daily_budgets set daily_usd = 1000 where pool in ('free', 'global')`); });
test.afterAll(seededBudgets);

test('a new account lands on the question; an idea tap makes its first track, which plays, for one free change', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const email = `ask-${Date.now()}@example.com`;
  await signIn(page, email);
  await expect(question(page)).toBeVisible({ timeout: 30_000 });
  // today's words and count for the free changes; Sign out; no cards, no view question
  await expect(page.locator('.ask-note')).toContainText('You have 5 free changes this week.');
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Start from a ready track' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Tracks to start from' })).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'How do you want to work?' })).toHaveCount(0);
  expect(await used(email)).toBe(0);
  await shot(page, 'hosted-laptop-1-question');

  await page.getByRole('group', { name: 'Ideas' }).getByRole('button', { name: 'Oud and hand drums' }).click();
  await expect(question(page)).toBeHidden({ timeout: 30_000 });
  await expect(page.locator('.chat-title')).toContainText('Oud and hand drums');
  await expect(page.locator('.msg.user')).toContainText('Oud and hand drums');
  // the wait, with nothing on top of it
  await expect(page.locator('.wait')).toBeVisible();
  await expect(page.locator('.wait .wait-clock')).toHaveText(/^0:0\d · /);
  await expect(page.getByRole('dialog', { name: 'How do you want to work?' })).toHaveCount(0);
  // the first reply makes the track: kept by itself and played
  await expect.poll(() => page.evaluate(() => (window as any).__editor?.current?.getCode() as string | undefined), { timeout: 60_000 }).toContain('[~ hh]*8');
  await expect(page.getByRole('region', { name: 'New version' })).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => page.evaluate(() => (window as any).__lastPlayed as string | undefined), { timeout: 30_000 }).toContain('[~ hh]*8');
  await expect(page.getByRole('dialog', { name: 'How do you want to work?' })).toHaveCount(0);
  await expect(page.locator('.msg.user')).toHaveCount(1);
  const tracksOf = async () => (await sql(`select p.name from projects p join users u on u.id = p.owner_id where u.email = $1 and p.trashed_at is null`, [email])).map((r) => r.name);
  expect(await tracksOf()).toEqual(['Oud and hand drums']);
  // it cost what any reply costs: one of the free changes
  await expect.poll(() => used(email), { timeout: 15_000 }).toBe(1);
  await shot(page, 'hosted-laptop-2-made');

  // New track: the same question, with the count that is left
  await page.getByRole('button', { name: 'New track', exact: true }).click();
  await expect(question(page)).toBeVisible();
  await expect(page.locator('.ask-note')).toContainText('4 of 5 free changes left this week.');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(question(page)).toHaveCount(0);
  expect(await tracksOf()).toEqual(['Oud and hand drums']);
});

test('a new account on a phone: the four cards, the box and Make my track, with the free changes under them', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `ask-phone-${Date.now()}@example.com`);
  await expect(question(page)).toBeVisible({ timeout: 30_000 });
  const note = page.locator('.ask-note');
  await expect(note).toHaveText('You have 5 free changes this week.');
  // the four cards, then the Describe it panel (the box, Make my track), then the free changes, all on the first screen
  const field = page.getByRole('textbox', { name: 'What do you want to hear?' });
  const make = page.getByRole('button', { name: 'Make my track' });
  const [f, m, n] = [(await field.boundingBox())!, (await make.boundingBox())!, (await note.boundingBox())!];
  expect(m.y).toBeGreaterThanOrEqual(f.y + f.height - 1);
  expect(n.y).toBeGreaterThanOrEqual(m.y + m.height - 1);
  expect(n.y + n.height).toBeLessThanOrEqual(844);
  await expect(page.locator('.play-bar')).toHaveCount(0);
  const out = page.getByRole('button', { name: 'Sign out' });
  await expect(out).toBeVisible();
  await shot(page, 'hosted-phone-1-question');
});

test('Free with no changes left: an idea tap opens the way to Pro and makes no track; with that closed, the question takes taps again', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const email = `ask-used-${Date.now()}@example.com`;
  await signIn(page, email);
  await expect(question(page)).toBeVisible({ timeout: 30_000 });
  await sql('update users set free_taste_replies = 5 where email = $1', [email]);
  await page.reload();
  await expect(question(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.ask-note')).toContainText('0 of 5 free changes left this week.');
  // the six ideas; this week's idea is one more chip, and with no free changes left it alone is switched off
  // (it says when the new ones come: weekTrack.spec.ts)
  const ideas = page.getByRole('group', { name: 'Ideas' }).locator('button:not(.week)');
  await expect(page.getByRole('group', { name: 'Ideas' }).locator('button.week')).toBeDisabled();
  const field = page.getByRole('textbox', { name: 'What do you want to hear?' });
  for (const how of ['idea', 'typed'] as const) {
    if (how === 'idea') await ideas.first().click();
    else { await field.fill('slow tavern music'); await page.getByRole('button', { name: 'Make my track' }).click(); }
    const pro = page.locator('.modal-backdrop [role=dialog]');
    await expect(pro).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(pro).toHaveCount(0);
    // the question is still here, and nothing on it is disabled
    await expect(question(page)).toBeVisible();
    for (const idea of await ideas.all()) await expect(idea).toBeEnabled();
    await expect(field).toBeEnabled();
    await expect(page.getByRole('link', { name: 'Start from a ready track' })).not.toHaveAttribute('aria-disabled', 'true');
  }
  await expect(page.getByRole('button', { name: 'Make my track' })).toBeEnabled();
  expect(await sql(`select p.id from projects p join users u on u.id = p.owner_id where u.email = $1`, [email])).toEqual([]);
});
