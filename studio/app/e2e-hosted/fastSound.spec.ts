// "First sound in under 10 seconds" for a signed-in account on Free: the starter sounds within 3 s of the request,
// the parts play as they are ready, the kept track costs one free change (as any reply), its two times are kept for
// the admin view, and a reply that breaks mid-way costs nothing and leaves no track. e2e/fastSound.spec.ts covers
// the sound itself (bar lines, no hole, Undo, a change to a playing track). The plain Playwright test: the fixture
// would answer the view question by itself.
import fs from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { plainTest as test } from './fixtures';
import { oidcPort } from './env';
import { seededBudgets, sql } from './phoneKit';

const BEAT = 'setcpm(30) // 120 BPM\n\ns("bd*4, [~ hh]*4").gain(.8)\n';
const SNARE = BEAT.replace('bd*4', 'bd*4, ~ sd');
const BASS = SNARE.replace('s("bd*4, ~ sd, [~ hh]*4").gain(.8)', 'stack(s("bd*4, ~ sd, [~ hh]*4").gain(.4), note("c2 g2").s("sawtooth").gain(.3))');
const heading = (page: Page, name = 'What do you want to hear?') => page.getByRole('heading', { level: 1, name });
const field = (page: Page, name = 'What do you want to hear?') => page.getByRole('textbox', { name });
const row = (page: Page, key: string) => page.locator(`.fast-wait .step[data-step="${key}"]`);
const started = (page: Page) => page.evaluate(() => Boolean((window as any).__runtime?.started));
const lastPlayed = (page: Page) => page.evaluate(() => (window as any).__lastPlayed as string | undefined);
const sounds = (page: Page) => page.evaluate(() => [...((window as any).__runtime.sounds as Set<string>)]);
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
};
async function signIn(page: Page, email: string, o: { path?: string; name?: string } = {}) {
  await page.route('**/api/try**', (r) => r.abort());   // the home page's box never spends the visitors' budget here
  await page.goto(o.path ?? '/');
  await page.getByRole('link', { name: /Continue with Google|المتابعة عبر Google|Google/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('textbox', { name: 'Name' }).fill(o.name ?? 'Fast Person');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
}
const used = async (email: string) => Number((await sql('select free_taste_replies as n from users where email = $1', [email]))[0].n);
const times = (email: string) => sql('select t.new_track, t.first_sound_ms, t.finished_ms, t.steps from reply_sound_times t join users u on u.id = t.user_id where u.email = $1 order by t.id', [email]);
const tracksOf = async (email: string) => (await sql('select p.name from projects p join users u on u.id = p.owner_id where u.email = $1 and p.trashed_at is null', [email])).map((r) => r.name as string);

// the requests below are free replies: room for them, then back to the seeded budgets for the specs after this
test.beforeAll(async () => { await sql(`update daily_budgets set daily_usd = 1000 where pool in ('free', 'global')`); });
test.afterAll(seededBudgets);

const person = `fast-${Date.now()}@example.com`;

test('a new account: the starter sounds within 3 s, the parts tick off, the track is kept for one free change, and its two times are stored', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, person);
  await expect(heading(page)).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  const words = 'Gulf wedding beat e2e:steps';
  await field(page).fill(words);
  const asked = Date.now();
  await page.getByRole('button', { name: 'Make my track' }).click();
  await expect.poll(() => started(page), { timeout: 3000, intervals: [50] }).toBe(true);
  await expect.poll(() => sounds(page), { timeout: 3000, intervals: [50] }).toContain('darbuka_doum');
  expect(Date.now() - asked, 'first sound within 3 s of the request').toBeLessThan(3000);
  // a wedding is a fast mood: the maqsum at its fast tempo
  await expect(row(page, 'style')).toHaveText('Style: maqsum, 116 BPM');
  await expect(row(page, 'starter')).toHaveText('Starter grooveplaying');
  await expect(row(page, 'more')).toHaveText('Your own partscoming');
  await expect(page.getByRole('dialog', { name: 'How do you want to work?' })).toHaveCount(0);
  await shot(page, 'hosted-laptop-1-starter');
  await expect(row(page, 'part-0')).toHaveText('Drumsplaying', { timeout: 15_000 });
  await expect(row(page, 'starter')).toHaveClass(/gone/);
  await expect(row(page, 'part-1')).toHaveText('Bassplaying', { timeout: 15_000 });
  await shot(page, 'hosted-laptop-2-parts');
  await expect(page.getByRole('region', { name: 'New version' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('first-sound')).toHaveText(/^First sound after [123] seconds?\. Finished in \d+ seconds\.$/);
  expect(await lastPlayed(page)).toBe(BASS);
  expect(await started(page)).toBe(true);
  await shot(page, 'hosted-laptop-3-kept');
  // one track, one kept change, one free change used: the starter and the steps cost and saved nothing
  expect(await tracksOf(person)).toEqual([words]);
  await expect.poll(() => used(person), { timeout: 15_000 }).toBe(1);
  const versions = await sql('select v.source from versions v join projects p on p.id = v.project_id join users u on u.id = p.owner_id where u.email = $1 order by v.created_at', [person]);
  expect(versions.filter((v) => v.source === 'ai')).toHaveLength(1);
  expect(versions).toHaveLength(2);
  // the two times, as numbers only
  await expect.poll(async () => (await times(person)).length, { timeout: 15_000 }).toBe(1);
  const [t] = await times(person);
  expect(t.new_track).toBe(true);
  expect(t.steps).toBe(2);
  expect(t.first_sound_ms).toBeGreaterThanOrEqual(0);
  expect(t.first_sound_ms).toBeLessThan(3000);
  expect(t.finished_ms).toBeGreaterThan(8000);
  expect(t.finished_ms).toBeLessThan(60_000);
});

test('a reply that breaks mid-way costs no free change, leaves no track and stores no times; the question is back with the words', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const email = `fast-break-${Date.now()}@example.com`;
  await signIn(page, email);
  await expect(heading(page)).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  const words = 'house night e2e:stepbreak';
  await field(page).fill(words);
  await page.getByRole('button', { name: 'Make my track' }).click();
  await expect(row(page, 'style')).toHaveText('Style: house, 124 BPM', { timeout: 5000 });
  await expect(row(page, 'part-0')).toHaveText('Drumsplaying', { timeout: 15_000 });
  expect(await lastPlayed(page)).toBe(SNARE);
  await expect(heading(page)).toBeVisible({ timeout: 30_000 });
  await expect(field(page)).toHaveValue(words);
  await expect.poll(() => started(page)).toBe(false);
  expect(await tracksOf(email)).toEqual([]);
  expect(await used(email), 'a cut reply costs nothing').toBe(0);
  expect(await times(email)).toEqual([]);
});

test('Arabic on a phone (390x844): the starter, the list and the times line', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const email = `fast-ar-${Date.now()}@example.com`;
  await signIn(page, email, { path: '/ar' });
  await expect(heading(page, 'وش تبغى تسمع؟')).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  await field(page, 'وش تبغى تسمع؟').fill('لوفاي ومطر للمذاكرة e2e:steps');
  await page.getByRole('button', { name: 'سوّ لحني', exact: true }).click();
  await expect.poll(() => started(page), { timeout: 3000, intervals: [50] }).toBe(true);
  await expect(row(page, 'style')).toHaveText('اللون: مقسوم، 84 BPM');
  await expect(row(page, 'starter')).toHaveText('الإيقاع الجاهزيشتغل');
  await shot(page, 'hosted-phone-ar-1-starter');
  await expect(row(page, 'part-0')).toHaveText('طبوليشتغل', { timeout: 15_000 });
  await expect(row(page, 'part-1')).toHaveText('باصيشتغل', { timeout: 15_000 });
  await shot(page, 'hosted-phone-ar-2-parts');
  await expect(page.getByTestId('first-sound')).toHaveText(/^أول صوت بعد (ثانية|ثانيتين|3 ثواني)\. خلص في \d+ (ثواني|ثانية)\.$/, { timeout: 30_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect.poll(() => used(email), { timeout: 15_000 }).toBe(1);
  await shot(page, 'hosted-phone-ar-3-kept');
});

test('Retention shows the median time to first sound; a member cannot read it', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await signIn(page, 'e2e-admin@example.com', { name: 'Admin Person' });
  await page.locator('.app, .start-page, h1').first().waitFor({ timeout: 30_000 });
  await page.goto('/admin/retention');
  const speed = page.locator('.adm-stat').filter({ hasText: 'Time to first sound' });
  await expect(speed).toBeVisible({ timeout: 30_000 });
  await expect(speed).toContainText(/Time to first sound\d+(\.\d)? smedian, new tracks/);
  await shot(page, 'hosted-admin-retention-speed');
  const member = await (await browser.newContext()).newPage();
  await signIn(member, `fast-member-${Date.now()}@example.com`);
  await member.locator('.app, .start-page, h1').first().waitFor({ timeout: 30_000 });
  expect(await member.evaluate(async () => (await fetch('/api/admin/week2')).status)).toBe(403);
  // the times endpoint takes numbers only, from a signed-in page
  expect(await member.evaluate(async () => (await fetch('/api/me/sound-times', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ newTrack: true, firstSoundMs: 1, finishedMs: 2, steps: 0, text: 'x' }) })).status)).toBe(400);
  await member.context().close();
});
