import { expect, test, type Locator, type Page } from '@playwright/test';

// Settings and Upgrade on a phone: they rise from the foot as the product's own sheet (the shape of the ⋯ list),
// Close at the top on the end side, the sheet scrolls inside itself, and every control is at least 44px high, in
// English and in Arabic (right to left). The account menu's three foot links are 44px too. On a laptop the two stay
// dialogs. Upgrade and the account menu exist only with an account: /api/me and the billing status are answered here
// as a signed-in person on Free (everything else is the local server).
const PHONE = { width: 390, height: 844 };
const TOUCH = 44;

const billing = {
  plan: 'free', status: 'none', ok: true, usedPercent: 0, resetsAt: '2026-12-01T00:00:00Z', trial: false, trialEndsAt: null, trialDays: 7, canUpgrade: true,
  cancelAtPeriodEnd: false, periodEnd: null, hasBillingAccount: false, freeReplies: { total: 5, left: 2 }, canStudio: true,
  prices: { month: 12, year: 120, currency: 'usd' }, planPrices: { pro: { month: 12, year: 120, currency: 'usd' }, studio: { month: 29, year: 290, currency: 'usd' } },
};
const me = {
  mode: 'hosted', user: { id: 'u-sheets', email: 'quietfox27@example.com', name: 'Quiet Fox 27', avatarUrl: null }, plan: 'free', billing, showCode: false,
  limits: { maxProjects: 3, thinkDeeper: false, storageBytes: 1e8, exportRetentionDays: 7, canExport: false },
};

async function signedIn(page: Page) {
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api/me', (r) => r.fulfill(json(me)));
  await page.route('**/api/billing/status', (r) => r.fulfill(json(billing)));
  await page.route('**/api/ai-model', (r) => r.fulfill(json({ alwaysBest: false, available: false })));
  await page.route('**/api/learning', (r) => r.fulfill(json({ available: true, enabled: true, remembered: 2 })));
  await page.route('**/api/learning/decisions', (r) => r.fulfill(json({ decisions: [{ id: 'd1', request: 'more bass', outcome: 'accepted', reason: '', song: 'Tavern night', at: '2026-11-01T00:00:00Z' }] })));
}

const WORDS = {
  en: { path: '/', settings: 'Settings', dir: 'ltr' },
  ar: { path: '/ar', settings: 'الإعدادات', dir: 'rtl' },
} as const;
type Lang = keyof typeof WORDS;

async function openApp(page: Page, lang: Lang) {
  await page.request.post('/api/projects', { data: { name: `sheets-${lang}-${Date.now()}`, code: 's("bd")' } });
  await page.goto(WORDS[lang].path);
  await expect(page.locator('.cm-content')).toBeAttached();
  await expect(page.locator('html')).toHaveAttribute('dir', WORDS[lang].dir);
  await page.evaluate(() => document.fonts.ready);
}
const settingsSheet = (page: Page) => page.locator('[role=dialog][aria-labelledby="settings-title"]');
const upgradeSheet = (page: Page) => page.locator('[role=dialog][aria-labelledby="upgrade-title"]');

/** My tracks, then Settings at its foot (in the account menu when signed in). */
async function openSettings(page: Page, lang: Lang, hosted: boolean) {
  await page.locator('.phone-bar .phone-round').first().tap();
  if (hosted) await page.locator('.phone-tracks-foot .account-button').tap();
  await page.locator('.phone-tracks-foot').getByRole('button', { name: WORDS[lang].settings, exact: true }).tap();
  await expect(settingsSheet(page)).toBeVisible();
  return settingsSheet(page);
}
async function openUpgrade(page: Page) {
  await page.locator('.phone-bar .phone-round').first().tap();
  await page.locator('.phone-tracks-foot .account-button').tap();
  await page.locator('.account-plan .btn-primary').tap();
  await expect(upgradeSheet(page)).toBeVisible();
  return upgradeSheet(page);
}

/** Every control you can see in `box`: what a finger hits (the whole row of a switch or an option) is 44px high or more. */
async function allTouchSized(box: Locator, where: string) {
  const small = await box.evaluate((root, min) => {
    const out: string[] = [];
    let seen = 0;
    for (const el of Array.from(root.querySelectorAll<HTMLElement>('button, a[href], select, input, textarea, summary'))) {
      const target = el.closest('label') ?? el;
      const r = target.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || getComputedStyle(target).visibility === 'hidden') continue;
      seen++;
      if (r.height < min - 0.5) out.push(`${el.tagName.toLowerCase()} "${(target.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30)}" ${Math.round(r.height)}px`);
    }
    return { out, seen };
  }, TOUCH);
  expect(small.seen, `${where}: has controls`).toBeGreaterThan(0);
  expect(small.out, `${where}: controls under ${TOUCH}px`).toEqual([]);
}

/** A sheet at the foot: full width (a small margin), its lower edge at the foot, inside the screen; Close at the top, on the end side. */
async function isBottomSheet(page: Page, sheet: Locator, lang: Lang) {
  // the rise from the foot has ended
  await expect.poll(async () => (await sheet.boundingBox())!.y + (await sheet.boundingBox())!.height).toBeLessThanOrEqual(PHONE.height);
  const b = (await sheet.boundingBox())!;
  expect(b.y).toBeGreaterThanOrEqual(0);
  expect(PHONE.height - (b.y + b.height), 'the sheet sits at the foot').toBeLessThanOrEqual(24);
  expect(b.x).toBeLessThanOrEqual(16);
  expect(b.width).toBeGreaterThanOrEqual(PHONE.width - 32);
  const close = (await sheet.locator('.modal-head button').boundingBox())!;
  expect(close.y - b.y, 'Close is at the top').toBeLessThan(80);
  const mid = close.x + close.width / 2;
  if (lang === 'ar') expect(mid).toBeLessThan(PHONE.width / 2); else expect(mid).toBeGreaterThan(PHONE.width / 2);
  expect(close.width).toBeGreaterThanOrEqual(TOUCH);
  // the page behind never scrolls; nothing is wider than the screen
  const s = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, y: window.scrollY }));
  expect(s.sw).toBeLessThanOrEqual(s.cw);
  expect(s.y).toBe(0);
  const wide = await sheet.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return Array.from(el.querySelectorAll<HTMLElement>('*')).filter((x) => { const r = x.getBoundingClientRect(); return r.width > 1 && (r.left < box.left - 0.5 || r.right > box.right + 0.5); }).map((x) => `${x.tagName.toLowerCase()}.${x.className}`);
  });
  expect(wide, 'nothing in the sheet runs off its side').toEqual([]);
}

for (const lang of ['en', 'ar'] as const) {
  test.describe(`phone sheets (${lang})`, () => {
    test.use({ viewport: PHONE, isMobile: true, hasTouch: true });

    test('Settings is a bottom sheet with 44px controls in each of its four sections', async ({ page }) => {
      await signedIn(page);
      await openApp(page, lang);
      const sheet = await openSettings(page, lang, true);
      await isBottomSheet(page, sheet, lang);
      const tabs = sheet.getByRole('tab');
      await expect(tabs).toHaveCount(4);
      for (let i = 0; i < 4; i++) {
        await tabs.nth(i).tap();
        await expect(tabs.nth(i)).toHaveAttribute('aria-selected', 'true');
        if (i === 0) {
          // the remembered choices open too: their Forget buttons count
          await sheet.locator('.learning-row button').tap();
          await expect(sheet.locator('.learning-list li')).toHaveCount(1);
        }
        await allTouchSized(sheet, `Settings, section ${i + 1}`);
        await isBottomSheet(page, sheet, lang);
      }
      // the sheet scrolls inside itself: the title and Close stay while the body moves
      const body = sheet.locator('.settings-body');
      expect(await body.evaluate((el) => getComputedStyle(el).overflowY)).toBe('auto');
      // Close closes it
      await sheet.locator('.modal-head button').tap();
      await expect(sheet).toHaveCount(0);
    });

    test('Settings without an account (the key and the daily cap): the same sheet, 44px controls', async ({ page }) => {
      await openApp(page, lang);
      const sheet = await openSettings(page, lang, false);
      await isBottomSheet(page, sheet, lang);
      await allTouchSized(sheet, 'Settings, local');
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
    });

    test('Upgrade is a bottom sheet with 44px controls; today\'s prices; the buttons are full width', async ({ page }) => {
      await signedIn(page);
      await openApp(page, lang);
      const sheet = await openUpgrade(page);
      await isBottomSheet(page, sheet, lang);
      await allTouchSized(sheet, 'Upgrade');
      await expect(sheet.locator('.upgrade-option').first()).toContainText('$12');
      const b = (await sheet.boundingBox())!;
      const actions = sheet.locator('.upgrade-actions button');
      await expect(actions).toHaveCount(2);
      const [first, second] = [(await actions.nth(0).boundingBox())!, (await actions.nth(1).boundingBox())!];
      for (const a of [first, second]) expect(a.width).toBeGreaterThan(b.width - 60);
      // Continue to checkout (the form's submit) is above Not now
      const submit = (await sheet.locator('.upgrade-actions button[type=submit]').boundingBox())!;
      const notNow = (await sheet.locator('.upgrade-actions button[type=button]').boundingBox())!;
      expect(submit.y).toBeLessThan(notNow.y);
      // Pricing and Terms: two links, each a 44px target
      const links = sheet.locator('a[href]');
      await expect(links).toHaveCount(2);
      await expect(links.first()).toHaveAttribute('href', /\/pricing$/);
      // Studio and back: still a sheet with 44px controls
      await sheet.locator('.upgrade-switch').tap();
      await expect(sheet.locator('.upgrade-option').first()).toContainText('$29');
      await allTouchSized(sheet, 'Upgrade, Studio');
      await isBottomSheet(page, sheet, lang);
      // Not now closes it
      await sheet.locator('.upgrade-actions button[type=button]').tap();
      await expect(sheet).toHaveCount(0);
    });

    test('the account menu: Pricing, Privacy and Terms are 44px targets', async ({ page }) => {
      await signedIn(page);
      await openApp(page, lang);
      await page.locator('.phone-bar .phone-round').first().tap();
      await page.locator('.phone-tracks-foot .account-button').tap();
      const panel = page.locator('.account-panel');
      await expect(panel.locator('.account-links a')).toHaveCount(3);
      await allTouchSized(panel, 'account menu');
      const boxes = await panel.locator('.account-links a').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
      for (const w of boxes) expect(w).toBeGreaterThanOrEqual(TOUCH);
    });
  });
}

test.describe('laptop', () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test('Settings and Upgrade stay dialogs near the top, as before', async ({ page }) => {
    await signedIn(page);
    await openApp(page, 'en');
    await page.locator('.account-button').click();
    await page.locator('.account-panel').getByRole('button', { name: 'Settings', exact: true }).click();
    const settings = settingsSheet(page);
    await expect(settings).toBeVisible();
    let b = (await settings.boundingBox())!;
    expect(Math.round(b.y)).toBe(96);   // 12vh
    expect(b.width).toBe(520);
    await expect(settings.locator('.action-sheet-grab')).toHaveCount(0);
    expect(await settings.getByRole('tab').first().evaluate((el) => el.getBoundingClientRect().height)).toBe(30);
    await page.keyboard.press('Escape');
    await page.locator('.account-button').click();
    await page.locator('.account-plan .btn-primary').click();
    const upgrade = upgradeSheet(page);
    await expect(upgrade).toBeVisible();
    b = (await upgrade.boundingBox())!;
    expect(Math.round(b.y)).toBe(96);
    expect(b.width).toBe(520);
    // the small print keeps its two links in the sentence
    await expect(upgrade.locator('p.upgrade-fine a')).toHaveCount(2);
    const [notNow, go] = [(await upgrade.locator('.upgrade-actions button[type=button]').boundingBox())!, (await upgrade.locator('.upgrade-actions button[type=submit]').boundingBox())!];
    expect(Math.round(notNow.y)).toBe(Math.round(go.y));
  });
});
