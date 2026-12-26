// Deep Arabic mode for a signed-in account on the hosted stack: the switch and the three picks on the question
// screen, the request sent with them for one free change (a normal reply, no extra cost), what the track used and
// the server's note check both ways, in English on a laptop and in Saudi Arabic on a phone (RTL).
// e2e/arabicMode.spec.ts covers the rest (the quarter tone measured from rendered audio, the picker taps).
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { oidcPort } from './env';
import { seededBudgets, sql } from './phoneKit';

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
  await page.getByRole('textbox', { name: 'Name' }).fill('Arabic Person');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
}
const used = async (email: string) => Number((await sql('select free_taste_replies as n from users where email = $1', [email]))[0].n);
const chatPosts = (page: Page) => {
  const sent: { message: string; arabic?: unknown }[] = [];
  page.on('request', (r) => { if (/\/api\/projects\/[^/]+\/chat$/.test(r.url()) && r.method() === 'POST') sent.push(r.postDataJSON()); });
  return sent;
};

test.beforeAll(async () => { await sql(`update daily_budgets set daily_usd = 1000 where pool in ('free', 'global')`); });
test.afterAll(seededBudgets);
test.beforeEach(async () => { await sql(`delete from rate_limits where key like 'signIn:%'`); });

test('laptop, English: the switch is off and there; on, the picks go with the request; the card says what it used and that every note is inside', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const email = `arabic-en-${Date.now()}@example.com`;
  await signIn(page, email);
  await expect(page.getByRole('heading', { level: 1, name: 'What do you want to hear?' })).toBeVisible({ timeout: 30_000 });
  const sw = page.getByRole('switch', { name: 'Arabic mode الوضع العربي' });
  await expect(sw).not.toBeChecked();
  await expect(page.getByRole('group', { name: 'Ideas' })).toBeVisible();
  await sw.check();
  await expect(page.getByRole('group', { name: 'Maqam المقام' }).getByRole('button', { name: /^Bayati/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('group', { name: 'Rhythm الإيقاع' }).getByRole('button', { name: /^Maqsum/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('group', { name: 'Lead instrument الآلة الرئيسية' }).getByRole('button')).toHaveText(['Oud عود', 'Ney ناي']);
  await expect(page.locator('.ask-note')).toContainText('You have 5 free changes this week.');
  await shot(page, 'hosted-laptop-1-pickers');

  const sent = chatPosts(page);
  await page.getByRole('textbox', { name: 'What do you want to hear?' }).fill('a calm majlis evening e2e:maqam-in');
  await page.getByRole('button', { name: 'Make my track' }).click();
  await expect(page.locator('.msg.user')).toContainText('a calm majlis evening e2e:maqam-in. Maqam Bayati on D, maqsum rhythm, oud in front.', { timeout: 30_000 });
  const reply = page.locator('[data-arabic]');
  await expect(reply.getByRole('list', { name: 'What it used' }).getByRole('listitem')).toHaveText(['Maqam Bayati', 'Maqsum, 4 beats', 'Lead: oud', '1 quarter tone'], { timeout: 60_000 });
  await expect(reply.locator('[data-check]')).toHaveText('Every note is inside the maqam.');
  expect(sent).toHaveLength(1);
  expect(sent[0].arabic).toEqual({ maqam: 'bayati', rhythm: 'maqsum', lead: 'oud' });
  // one normal reply: one free change, as any reply
  await expect.poll(() => used(email)).toBe(1);
  await shot(page, 'hosted-laptop-2-reply');
});

test('phone 390x844, Saudi Arabic: on by itself, right to left; notes outside are counted, "Fix them" brings them inside', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const email = `arabic-ar-${Date.now()}@example.com`;
  await signIn(page, email);
  await page.locator('.app, .start-page').first().waitFor({ timeout: 30_000 });
  await page.goto('/ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { level: 1, name: 'وش تبغى تسمع؟' })).toBeVisible({ timeout: 30_000 });
  const sw = page.getByRole('switch', { name: 'الوضع العربي' });
  await expect(sw).toBeChecked();
  const maqam = page.getByRole('group', { name: 'المقام' });
  const [a, b] = [(await maqam.getByRole('button').nth(0).boundingBox())!, (await maqam.getByRole('button').nth(1).boundingBox())!];
  expect(a.x).toBeGreaterThan(b.x);   // right to left
  const field = (await page.getByRole('textbox', { name: 'وش تبغى تسمع؟' }).boundingBox())!;
  expect(field.y + field.height).toBeLessThanOrEqual(844);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(page, 'hosted-phone-ar-1-pickers');

  const sent = chatPosts(page);
  await page.getByRole('textbox', { name: 'وش تبغى تسمع؟' }).fill('سهرة هادية e2e:maqam-out');
  await page.getByRole('button', { name: 'سوّ لحني', exact: true }).click();
  const first = page.locator('[data-arabic]').first();
  await expect(first.locator('[data-check]')).toContainText('نوتتين برا المقام: مي، سي.', { timeout: 60_000 });
  const fix = first.getByRole('button', { name: 'صلّحها' });
  await expect(fix).toBeEnabled({ timeout: 30_000 });
  await shot(page, 'hosted-phone-ar-2-outside');
  await fix.click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[0].arabic).toEqual({ maqam: 'bayati', rhythm: 'maqsum', lead: 'oud' });
  expect(sent[1]).toMatchObject({ message: 'انقل النوتات اللي برا مقام بياتي (مي، سي) على نوتاته: ري، مي نص بيمول، فا، صول، لا، سي بيمول، دو.', arabic: { maqam: 'bayati', rhythm: 'maqsum', lead: 'oud' } });
  await expect(page.locator('[data-arabic]')).toHaveCount(2, { timeout: 60_000 });
  await expect(page.locator('[data-arabic]').last().locator('[data-check]')).toHaveText('كل النوتات داخل المقام.');
  await expect.poll(() => used(email)).toBe(2);
  await shot(page, 'hosted-phone-ar-3-fixed');
});
