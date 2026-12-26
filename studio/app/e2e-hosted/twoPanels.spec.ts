// Share, Download, More and the account sit in the track panel's top bar; the first screen has about 18 controls and
// no text under 14 px. Someone who answers "Show me the code" opens in Code view, one click from the Player.
import { expect, type Page } from '@playwright/test';
import { plainTest as test } from './fixtures';

test.use({ tracksOpen: false });
import { firstSong, oidcPort } from './env';
import { seededBudgets, sql } from './phoneKit';
import { textSizes, visibleControls } from '../e2e/panels';

test.use({ viewport: { width: 1440, height: 900 } });
// the count is of the screen with the chat box open: late in the suite the specs before have spent the day's shared
// budget for Free, and the box gives way to the limit card ("Start 7-day free trial"): room for it here, then back
test.beforeAll(async () => { await sql(`update daily_budgets set daily_usd = 1000 where pool in ('free', 'global')`); });
test.afterAll(seededBudgets);

async function newAccount(page: Page, view: RegExp) {
  await page.goto('/');
  await page.getByRole('link', { name: /Continue with Google/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill(`panels-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Name' }).fill('Panels Tester');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
  await firstSong(page, 'House groove');
  const ask = page.getByRole('dialog', { name: 'How do you want to work?' });
  await expect(ask).toBeVisible({ timeout: 15_000 });
  await ask.getByRole('button', { name: view }).click();
}

test('a new account: two panels, Share, Download, More and the account at the top; about 18 controls', async ({ page }) => {
  await newAccount(page, /Listen and chat/);
  const player = page.getByRole('region', { name: 'Player', exact: true });
  await expect(player.getByRole('heading', { name: /House groove/ })).toBeVisible();
  await expect(player.getByRole('group', { name: 'Sections' }).getByRole('button').first()).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Your tracks' })).toBeHidden();
  const top = page.locator('.work-head');
  await expect(top.getByRole('button', { name: 'Share', exact: true })).toBeVisible();
  await expect(top.getByRole('button', { name: 'Download', exact: true })).toBeVisible();
  await expect(top.getByRole('button', { name: /^More/ })).toBeVisible();
  await expect(top.getByRole('button', { name: /^Account: Panels Tester/ })).toBeVisible();

  const controls = await visibleControls(page);
  const counted = controls.filter((c) => !c.content);
  console.log(`controls: ${counted.length} (with the parts' ruler: ${controls.length})\n${controls.map((c) => `  ${c.content ? '(content) ' : ''}${c.label}`).join('\n')}`);
  expect(counted.length).toBeGreaterThanOrEqual(14);
  expect(counted.length).toBeLessThanOrEqual(20);
  const sizes = await textSizes(page);
  console.log(`text pieces: ${sizes.length}, under 14 px: ${sizes.filter((s) => s.px < 14).length}`);
  expect(sizes.filter((s) => s.px < 14), 'text under 14 px').toEqual([]);

  // the account's menu opens under its picture, with Settings and the Trash
  await top.getByRole('button', { name: /^Account: Panels Tester/ }).click();
  const menu = page.getByRole('dialog', { name: 'Account' });
  await expect(menu.getByRole('button', { name: 'Settings' })).toBeInViewport();
  await expect(menu.getByRole('button', { name: 'Trash' })).toBeInViewport();
  await page.keyboard.press('Escape');
  // Share opens the Share box
  await top.getByRole('button', { name: 'Share', exact: true }).click();
  await expect(page.getByRole('dialog', { name: /Share/ })).toBeVisible();
});

test('"Show me the code": it opens in Code view, and one click goes back to the Player', async ({ page }) => {
  await newAccount(page, /Show me the code/);
  await expect(page.locator('.cm-content')).toBeVisible();
  await expect(page.locator('.panel-title')).toHaveText('Code');
  await page.reload();
  await expect(page.locator('.cm-content')).toBeVisible();
  await page.locator('.panel-back-button', { hasText: 'Player' }).click();
  await expect(page.getByRole('region', { name: 'Player', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('region', { name: 'Player', exact: true })).toBeVisible();
});

test('screenshots of the three states', async ({ page }) => {
  test.skip(!process.env.SHOTS_DIR, 'SHOTS_DIR not set');
  test.setTimeout(300_000);
  const dir = process.env.SHOTS_DIR!;
  await newAccount(page, /Listen and chat/);
  await expect(page.getByRole('region', { name: 'Player', exact: true })).toBeVisible();
  await page.getByPlaceholder('Type a change, like “more bass”').fill('add a clap');
  await page.getByRole('button', { name: /^Send/ }).click();
  await expect(page.locator('.msg.ai').last()).toContainText('Added a clap', { timeout: 30_000 });
  for (const lang of ['en', 'ar'] as const) {
    for (const width of [1024, 1280, 1440]) {
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 800 });
      await page.goto(lang === 'ar' ? '/ar' : '/');
      const player = page.getByRole('region', { name: lang === 'ar' ? 'المشغّل' : 'Player', exact: true });
      await expect(player).toBeVisible();
      await player.locator('.player-lane-pick').first().click();
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: `${dir}/${lang}-${width}-1-default.png` });
      const more = page.getByRole('button', { name: lang === 'ar' ? /^المزيد/ : /^More/ });
      await more.click();
      await page.screenshot({ path: `${dir}/${lang}-${width}-2-more.png` });
      await page.getByRole('menuitem').first().click();
      await expect(page.locator('.cm-content')).toBeVisible();
      await page.screenshot({ path: `${dir}/${lang}-${width}-3-code.png` });
      await page.locator('.panel-back-button').click();
      await expect(player).toBeVisible();
    }
  }
});
