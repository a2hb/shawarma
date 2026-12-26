// The usage card in the sidebar, above "Learn the code", on a signed-in hosted account (the account and its billing
// answered here): Free's week with Get Pro, the warning from 80%, when changes come back at 100%, Pro's "18 of 50
// changes this month", and the folded sidebar's ring. E2E_SHOTS saves the screens.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const shot = async (page: Page, name: string, clip?: { x: number; y: number; width: number; height: number }) => {
  const dir = process.env.E2E_SHOTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`), clip });
};
async function account(page: Page, b: { plan: 'free' | 'pro'; left?: number; usedPercent?: number; changes?: { used: number; total: number }; ok?: boolean }) {
  const billing = {
    plan: b.plan, status: b.plan === 'pro' ? 'active' : 'none', ok: b.ok ?? true, usedPercent: b.usedPercent ?? 0, resetsAt: '2026-12-01T00:00:00Z', trial: false, trialEndsAt: null, trialDays: 7,
    canUpgrade: b.plan === 'free', cancelAtPeriodEnd: false, periodEnd: null, hasBillingAccount: b.plan === 'pro', canStudio: true,
    ...(b.plan === 'free' ? { freeReplies: { total: 5, left: b.left ?? 5, renewsAt: '2026-11-16T00:00:00Z' } } : {}), ...(b.changes ? { changes: b.changes } : {}),
    prices: { month: 12, year: 120, currency: 'usd' }, planPrices: { pro: { month: 12, year: 120, currency: 'usd' }, studio: { month: 29, year: 290, currency: 'usd' } },
  };
  const me = {
    mode: 'hosted', user: { id: 'u-usage', email: 'quietfox27@example.com', name: 'Quiet Fox 27', avatarUrl: null }, plan: b.plan, billing, showCode: false,
    limits: { maxProjects: b.plan === 'pro' ? 200 : 3, thinkDeeper: false, storageBytes: 1e8, exportRetentionDays: 7, canExport: b.plan === 'pro' },
  };
  await page.route('**/api/me', (r) => r.fulfill(json(me)));
  await page.route('**/api/billing/status', (r) => r.fulfill(json(billing)));
  await page.route('**/api/ai-model', (r) => r.fulfill(json({ alwaysBest: false, available: false })));
}
const oneTrack = async (request: APIRequestContext) => {
  const list = (await (await request.get('/api/projects')).json()) as unknown[];
  if (list.length === 0) await request.post('/api/projects', { data: { name: 'Rainy lo-fi', code: 'setcpm(30)\ns("bd sd")\n' } });
};

test.beforeEach(async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await request.put('/api/view', { data: { showCode: false } });
  await oneTrack(request);
});
test.afterEach(async ({ request }) => { await request.put('/api/view', { data: { showCode: true } }); });

const CASES = [
  { name: '40', b: { plan: 'free' as const, left: 3 }, used: '40% used', line: '2 of 5 free changes used this week · back Mon', level: 'ok', pro: true },
  { name: '80', b: { plan: 'free' as const, left: 1 }, used: '80% used', line: '4 of 5 free changes used this week · back Mon', level: 'warn', pro: true },
  { name: '100', b: { plan: 'free' as const, left: 0, ok: false }, used: '100% used', line: /^5 new free changes come on Monday, November 16\.$/, level: 'full', pro: true },
  { name: 'pro-36', b: { plan: 'pro' as const, usedPercent: 36, changes: { used: 18, total: 50 } }, used: '36% used', line: '18 of 50 changes this month · resets Dec 1', level: 'ok', pro: false },
];
for (const c of CASES) {
  test(`usage card ${c.name}: the plan, % used, the bar, the line${c.pro ? ', Get Pro' : ''}; above "Learn the code"`, async ({ page }) => {
    await account(page, c.b);
    await page.goto('/');
    const card = page.locator('.usage-card');
    await expect(card).toBeVisible();
    await expect(card.locator('.usage-plan')).toHaveText(c.b.plan === 'pro' ? 'Pro plan' : 'Free plan');
    await expect(card.locator('.usage-used')).toHaveText(c.used);
    await expect(card.locator('.usage-line')).toHaveText(c.line);
    await expect(card).toHaveAttribute('data-level', c.level);
    await expect(card.getByRole('button', { name: 'Get Pro' })).toHaveCount(c.pro ? 1 : 0);
    const learn = page.getByRole('navigation', { name: 'Your tracks' }).getByRole('link', { name: 'Learn the code' });
    expect((await card.boundingBox())!.y + (await card.boundingBox())!.height).toBeLessThanOrEqual((await learn.boundingBox())!.y + 1);
    // from 80% the bar takes the warning colour
    const fill = await card.locator('.usage-fill').evaluate((el) => getComputedStyle(el).backgroundColor);
    const warn = await page.evaluate(() => { const d = document.createElement('span'); d.style.color = 'var(--warn)'; document.body.append(d); const v = getComputedStyle(d).color; d.remove(); return v; });
    if (c.level === 'ok') expect(fill).not.toBe(warn); else expect(fill).toBe(warn);
    await page.evaluate(() => document.fonts.ready);
    await shot(page, `sidebar-usage-${c.name}`);
    if (c.pro) {
      await card.getByRole('button', { name: 'Get Pro' }).click();
      await expect(page.getByRole('dialog').first()).toBeVisible();
    }
  });
}

test('the folded sidebar: a small ring by "Tracks" says the share', async ({ page }) => {
  await account(page, { plan: 'pro', usedPercent: 80, changes: { used: 40, total: 50 } });
  await page.goto('/');
  await page.getByRole('button', { name: 'Hide sidebar' }).first().click();
  const ring = page.locator('.chat-songs .usage-ring');
  await expect(ring).toBeVisible();
  await expect(ring).toHaveAttribute('aria-label', 'Pro plan, 80% used');
  await expect(ring).toHaveAttribute('data-level', 'warn');
  await shot(page, 'sidebar-folded-ring-80', { x: 0, y: 0, width: 720, height: 160 });
});
