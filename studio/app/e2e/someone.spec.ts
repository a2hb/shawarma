// "A track for someone", local mode with the fake AI: the question screen's For someone card, its steps inside the
// panel (a progress bar, big boxes, the answers given as chips above), and the track made from them through the
// question screen's own request (one reply, kept by itself), named after the occasion, on a laptop and a phone, in
// English and Arabic. Nothing is asked twice: "A friend" skips "Who is it for?". Sharing, the public page's line and
// the limits are hosted only: e2e-hosted/someone.spec.ts.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

type Listed = { id: string; name: string };
const tracks = async (request: APIRequestContext) => (await (await request.get('/api/projects')).json()) as Listed[];
const stored = async (request: APIRequestContext, id: string) => (await (await request.get(`/api/projects/${id}`)).json()) as { code: string; chat: { role: string; text?: string; content?: string }[] };
const noTracks = async (request: APIRequestContext) => { for (const p of await tracks(request)) await request.delete(`/api/projects/${p.id}`); };
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
};
const LAPTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

test.afterEach(async ({ request }) => { await request.put('/api/view', { data: { showCode: true } }); });

const card = (page: Page, name = /^For someone/) => page.getByRole('button', { name });
const panel = (page: Page) => page.locator('.someone-panel');

for (const size of [LAPTOP, PHONE]) {
  const where = size === PHONE ? 'phone' : 'laptop';
  test(`${where}: the For someone card, its steps in the panel, and the track made from them (one reply, kept)`, async ({ page, request }) => {
    await page.setViewportSize(size);
    await request.put('/api/view', { data: { showCode: false } });
    await noTracks(request);
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: 'What do you want to hear?' })).toBeVisible();

    // the card is one of the four; choosing it shows only its panel (no box, no board)
    await card(page).click();
    await expect(card(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('textbox', { name: 'What do you want to hear?' })).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const p = panel(page);
    await expect(p.getByText('Step 1 of 3')).toBeVisible();
    await expect(p.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1');
    const occasions = p.getByRole('group', { name: 'What is the occasion?' }).getByRole('button');
    await expect(occasions.locator('.someone-box-name')).toHaveText(['Birthday', 'Graduation', 'Eid', 'A friend']);
    if (size === PHONE) for (const b of await occasions.all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await shot(page, `${where}-1-occasion`);

    // one tap answers and moves on: step 2 asks who it is for, the occasion is a chip above (never asked again)
    await occasions.nth(1).click();
    await expect(p.getByText('Step 2 of 3')).toBeVisible();
    await expect(p.getByRole('group', { name: 'Your answers' }).getByRole('button')).toHaveText(['Graduation']);
    await expect(p.getByRole('group', { name: 'What is the occasion?' })).toHaveCount(0);
    const who = p.getByRole('group', { name: 'Who is it for?' });
    await expect(who.getByRole('button')).toHaveText(['A friend', 'My mum', 'My dad', 'My sister', 'My brother', 'My family']);
    await expect(who.locator('[aria-pressed="true"]')).toHaveCount(0);
    await expect(p.getByRole('textbox')).toHaveCount(0);
    await shot(page, `${where}-2-who`);
    await who.getByRole('button', { name: 'My sister' }).click();

    // step 3: how it feels and which sound leads, chosen already from the occasion (Graduation: Proud)
    await expect(p.getByText('Step 3 of 3')).toBeVisible();
    await expect(p.getByRole('group', { name: 'Your answers' }).getByRole('button')).toHaveText(['Graduation', 'My sister']);
    await expect(p.getByRole('group', { name: 'How should it feel?' }).getByRole('button', { name: 'Proud' })).toHaveAttribute('aria-pressed', 'true');
    await expect(p.getByText('The page you send says “Made for my sister · Graduation”. No names.')).toBeVisible();
    await p.getByRole('group', { name: 'Which sound leads?' }).getByRole('button', { name: 'Oud and drums' }).click();
    await shot(page, `${where}-3-style`);

    // Make the track: a new track named after the occasion, the sentence sent as its request, one reply that is kept
    await p.getByRole('button', { name: 'Make the track' }).click();
    const words = 'A proud graduation track for my sister, led by oud and hand drums. Start small and build to a big ending.';
    await expect(page.locator('.msg.user')).toHaveText(new RegExp(`${words.replace(/[.]/g, '\\.')}$`));
    await expect(page.locator('.msg.user')).toHaveCount(1);
    const made = (await tracks(request)).find((x) => x.name === 'Graduation day')!;
    expect(made).toBeTruthy();
    expect(await tracks(request)).toHaveLength(1);
    await expect.poll(async () => (await stored(request, made.id)).code, { timeout: 30_000 }).toContain('[~ hh]*8');
    await expect(page.getByRole('region', { name: 'New version' })).toBeVisible({ timeout: 30_000 });
    // the browser remembers the two values for the share line (only those)
    expect(await page.evaluate(() => localStorage.getItem('shawarma.someone'))).toBe(JSON.stringify({ [made.id]: { occasion: 'graduation', relation: 'sister' } }));
    await shot(page, `${where}-4-made`);
  });
}

test('never asked twice: "A friend" skips "Who is it for?"; Eid comes with My family chosen; a chip goes back with its answer kept', async ({ page, request }) => {
  await page.setViewportSize(LAPTOP);
  await request.put('/api/view', { data: { showCode: false } });
  await noTracks(request);
  await page.goto('/');
  await card(page).click();
  const p = panel(page);
  await p.getByRole('group', { name: 'What is the occasion?' }).getByRole('button', { name: /^A friend/ }).click();
  await expect(p.getByText('Step 2 of 2')).toBeVisible();
  await expect(p.getByText('Who is it for?')).toHaveCount(0);
  await expect(p.getByRole('group', { name: 'Who is it for?' })).toHaveCount(0);
  await expect(p.getByRole('group', { name: 'How should it feel?' })).toBeVisible();
  // "A friend" shows once: as the answer given
  await expect(p.getByText('A friend', { exact: true })).toHaveCount(1);
  await expect(p.getByText('The page you send says “Made for a friend”. No names.')).toBeVisible();
  await shot(page, 'laptop-friend-no-repeat');

  // the chip goes back to the occasion, with it still chosen; Eid then asks who, with My family chosen
  await p.getByRole('group', { name: 'Your answers' }).getByRole('button', { name: 'A friend' }).click();
  await expect(p.getByText('Step 1 of 2')).toBeVisible();
  await expect(p.getByRole('button', { name: /^A friend/ })).toHaveAttribute('aria-pressed', 'true');
  await p.getByRole('button', { name: /^Eid/ }).click();
  await expect(p.getByText('Step 2 of 3')).toBeVisible();
  await expect(p.getByRole('group', { name: 'Who is it for?' }).getByRole('button', { name: 'My family' })).toHaveAttribute('aria-pressed', 'true');
  await expect(p.getByRole('group', { name: 'Who is it for?' }).getByRole('button', { name: 'A friend' })).toHaveAttribute('aria-pressed', 'false');
  await p.getByRole('button', { name: 'Next' }).click();
  await expect(p.getByText('Step 3 of 3')).toBeVisible();
  await expect(p.getByText('The page you send says “Made for my family · Eid”. No names.')).toBeVisible();

  // another card and back: the panel starts again, and nothing was made
  await page.getByRole('button', { name: /^Describe it/ }).click();
  await expect(panel(page)).toHaveCount(0);
  expect(await tracks(request)).toHaveLength(0);

  // "A friend" to the end: the request says it once
  await card(page).click();
  await panel(page).getByRole('button', { name: /^A friend/ }).click();
  await panel(page).getByRole('button', { name: 'Make the track' }).click();
  await expect(page.locator('.msg.user')).toHaveText(/A calm track for a friend, led by soft piano\. No occasion, just a small gift\.$/);
  await expect.poll(async () => (await tracks(request)).map((x) => x.name)).toEqual(['Just because']);
});

test('Arabic, right to left: the card, the occasion, the questions and the Arabic request, on a phone and a laptop', async ({ page, request }) => {
  for (const size of [PHONE, LAPTOP]) {
    const where = size === PHONE ? 'phone' : 'laptop';
    await page.setViewportSize(size);
    await request.put('/api/view', { data: { showCode: false } });
    await noTracks(request);
    await page.goto('/ar');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await card(page, /^لشخص تحبه/).click();
    const p = panel(page);
    expect(await p.evaluate((el) => getComputedStyle(el).direction)).toBe('rtl');
    await expect(p.getByText('الخطوة 1 من 3')).toBeVisible();
    const occasions = p.getByRole('group', { name: 'وش المناسبة؟' }).getByRole('button');
    await expect(occasions.locator('.someone-box-name')).toHaveText(['عيد ميلاد', 'تخرّج', 'العيد', 'صديق']);
    // the first occasion is on the right
    const [a, b] = [(await occasions.nth(0).boundingBox())!, (await occasions.nth(1).boundingBox())!];
    expect(a.x).toBeGreaterThan(b.x);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
    await shot(page, `${where}-ar-1-occasion`);
    await occasions.nth(2).click();
    // العيد: «أهلي» chosen already
    await expect(p.getByRole('group', { name: 'لمين اللحن؟' }).getByRole('button', { name: 'أهلي' })).toHaveAttribute('aria-pressed', 'true');
    await p.getByRole('group', { name: 'لمين اللحن؟' }).getByRole('button', { name: 'أهلي' }).click();
    await expect(p.getByText('الصفحة اللي ترسلها مكتوب فيها «لحن لأهلي · العيد». بدون أسماء.')).toBeVisible();
    await shot(page, `${where}-ar-2-questions`);
    await p.getByRole('button', { name: 'سوّ اللحن' }).click();
    await expect(page.locator('.msg.user')).toHaveText(/لحن عيد هادي لأهلي، يقوده العود والطبول\. دافي وفيه فرحة، مثل صباح العيد مع الأهل\.$/);
    const made = (await tracks(request)).find((x) => x.name === 'صباح العيد')!;
    expect(made).toBeTruthy();
    await expect.poll(async () => (await stored(request, made.id)).code, { timeout: 30_000 }).toContain('[~ hh]*8');
    await shot(page, `${where}-ar-3-made`);
  }
});

for (const who of ['local', 'free'] as const) {
  test(`phone 390x664 (${who}): the question screen's parts in order, none over another, all on the screen`, async ({ page, request }) => {
    const size = { width: 390, height: 664 };
    await page.setViewportSize(size);
    await request.put('/api/view', { data: { showCode: false } });
    await noTracks(request);
    if (who === 'free') {
      const billing = {
        plan: 'free', status: 'none', ok: true, usedPercent: 0, resetsAt: '2026-12-01T00:00:00Z', trial: false, trialEndsAt: null, trialDays: 7, canUpgrade: true,
        cancelAtPeriodEnd: false, periodEnd: null, hasBillingAccount: false, freeReplies: { total: 5, left: 3 }, canStudio: true,
        prices: { month: 12, year: 120, currency: 'usd' }, planPrices: { pro: { month: 12, year: 120, currency: 'usd' }, studio: { month: 29, year: 290, currency: 'usd' } },
      };
      const me = {
        mode: 'hosted', user: { id: 'u-ask', email: 'quietfox27@example.com', name: 'Quiet Fox 27', avatarUrl: null }, plan: 'free', billing, showCode: false,
        limits: { maxProjects: 3, thinkDeeper: false, storageBytes: 1e8, exportRetentionDays: 7, canExport: false },
      };
      const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
      await page.route('**/api/me', (r) => r.fulfill(json(me)));
      await page.route('**/api/billing/status', (r) => r.fulfill(json(billing)));
      await page.route('**/api/ai-model', (r) => r.fulfill(json({ alwaysBest: false, available: false })));
    }
    await page.goto('/');
    const heading = page.getByRole('heading', { level: 1, name: 'What do you want to hear?' });
    await expect(heading).toBeVisible();
    const week = page.locator('.idea-chip.week');
    await expect(week).toBeVisible();
    const parts = [
      heading,
      page.getByRole('group', { name: 'Ways to start' }),
      page.getByRole('textbox', { name: 'What do you want to hear?' }),
      page.getByRole('group', { name: 'Ideas' }),
      page.getByRole('button', { name: 'Make my track' }),
      ...(who === 'free' ? [page.locator('.ask-note')] : []),
    ];
    const boxes = await Promise.all(parts.map(async (x) => (await x.boundingBox())!));
    for (const b of boxes) {
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height).toBeLessThanOrEqual(size.height + 0.5);
      expect(b.x).toBeGreaterThanOrEqual(-0.5);
    }
    for (let i = 1; i < boxes.length; i++) expect(boxes[i].y).toBeGreaterThanOrEqual(boxes[i - 1].y + boxes[i - 1].height - 0.5);
    // this week's chip leads the row of ideas on a phone, so it is seen without scrolling the row
    await expect(week).toBeInViewport({ ratio: 1 });
    if (who === 'free') await expect(page.locator('.ask-note')).toBeInViewport({ ratio: 1 });
    await shot(page, `phone-664-${who}-question`);
  });
}
