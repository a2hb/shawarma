// Retention, Emails and push, and Unmet requests end to end: a new account asks for a voice in
// the chat, and the admin sees the sign-up in this week's cohort row, the ask in Unmet requests (its kind, never its
// words) and the emails' rows. The chat request and the first-sound moment go through the API from the signed-in page,
// so this spec does not depend on the chat panel's look.
import { expect, test, type Browser, type Page } from './fixtures';
import { firstSong, oidcPort } from './env';
import { seededBudgets, sql } from './phoneKit';

async function signIn(page: Page, email: string, name: string) {
  await page.goto('/');
  await page.getByRole('link', { name: /Continue with Google/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('textbox', { name: 'Name' }).fill(name);
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
  await firstSong(page);
}
const fresh = async (browser: Browser) => (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();

// the request below is a free reply: back to the seeded budgets for the specs after this
test.afterAll(seededBudgets);

test('week 2: a sign-up and its ask for a voice show for the admin; others are refused', async ({ browser }) => {
  // Free's free replies share one small daily budget, which the specs before this one may have used up (the chat
  // then answers 429): room for this spec's one request
  await sql(`update daily_budgets set daily_usd = 1000 where pool in ('free', 'global')`);
  const member = await fresh(browser);
  await signIn(member, `e2e-week2-${Date.now()}@example.com`, 'Week Person');
  // the first sound, then a request that asks for a voice (the fake AI answers)
  const done = await member.evaluate(async () => {
    const json = { 'content-type': 'application/json' };
    const moment = await fetch('/api/me/moments', { method: 'POST', headers: json, body: JSON.stringify({ kind: 'first_sound' }) });
    const projects = await (await fetch('/api/projects')).json() as { projects?: { id: string }[] } | { id: string }[];
    const list = Array.isArray(projects) ? projects : projects.projects ?? [];
    const chat = await fetch(`/api/projects/${list[0].id}/chat`, { method: 'POST', headers: json, body: JSON.stringify({ code: 's("bd")', message: 'add a woman singing the chorus' }) });
    await chat.text();
    return { moment: moment.status, chat: chat.status };
  });
  expect(done).toEqual({ moment: 200, chat: 200 });
  // not for a member
  expect(await member.evaluate(async () => (await fetch('/api/admin/week2')).status)).toBe(403);

  const admin = await fresh(browser);
  await signIn(admin, 'e2e-admin@example.com', 'Admin Person');
  // the old address goes to Retention
  await admin.goto('/admin/week2');
  await expect(admin).toHaveURL(/\/admin\/retention$/);
  await expect(admin.getByRole('link', { name: 'Retention' })).toHaveAttribute('aria-current', 'page');
  await expect(admin.getByRole('heading', { name: 'Retention', level: 1 })).toBeVisible();
  await expect(admin.locator('.adm-stat').filter({ hasText: 'Week-2 retention' })).toBeVisible();
  const table = admin.locator('.adm-cohort');
  await expect(table.getByRole('columnheader')).toHaveText(['Signed up', /^People/, /^First track/, /^Kept a change/, /^Back days 1–6/, /^Back days 7–13/]);
  // the newest row is this week: the member is in it (other specs' accounts may be too), its days 7 to 13 are open
  const newest = table.locator('tbody tr').first();
  expect(Number(await newest.locator('td').nth(1).textContent())).toBeGreaterThanOrEqual(1);
  await expect(newest.locator('td').nth(5)).toHaveText('open');
  // the last row is everyone from before the log began; how days are counted is folded at the foot
  await expect(table.locator('tbody tr').last()).toContainText('Before');
  await admin.getByText('How this is counted').click();
  await expect(admin.getByText(/A person’s days count from their own sign-up time/)).toBeVisible();
  // Emails and push (the hosted e2e runs with the come-back emails on): day 1, 3 and 7, and the weekly email
  await admin.getByRole('link', { name: 'Emails and push' }).click();
  await expect(admin).toHaveURL(/\/admin\/emails$/);
  const mailRows = admin.locator('.adm-panel tbody tr');
  await expect(mailRows).toHaveCount(4);
  await expect(mailRows.first()).toContainText('Day 1');
  await expect(mailRows.last()).toContainText('Weekly');
  // Unmet requests: the ask, its kind, not its words; Open person opens the person's admin page
  await admin.getByRole('link', { name: 'Unmet requests' }).click();
  await expect(admin).toHaveURL(/\/admin\/unmet$/);
  const asks = admin.locator('.adm-panel tbody tr');
  await expect(asks.first()).toContainText('Singing');
  await expect(admin.locator('.admin')).not.toContainText('woman');
  await asks.first().getByRole('link', { name: 'Open person' }).click();
  await expect(admin).toHaveURL(/\/admin\/users\/[0-9a-f-]{36}$/);
});
