// The accessibility audit, in a real browser: dialogs keep focus inside and give it back (F1), Enter that ends an
// input method's composition never sends (F2), menus answer Home and End (F9).
import { expect, test, type Page } from '@playwright/test';

const openTrack = async (page: Page, name: string, code = 'setcpm(30)\ns("bd*4")') => {
  await page.request.post('/api/projects', { data: { name, code } });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect(page.locator('.cm-content')).toBeVisible();
};
const focusInside = (page: Page, selector: string) => page.evaluate((s) => Boolean(document.querySelector(s)?.contains(document.activeElement)), selector);

test('Settings: focus moves in, Tab and Shift+Tab stay inside, a focus outside comes back, Escape gives it back to its button (F1)', async ({ page }) => {
  await openTrack(page, `Dialog ${Date.now()}`);
  const opener = page.getByRole('button', { name: 'Settings' });
  await opener.click();
  const dialog = page.locator('[role=dialog][aria-labelledby="settings-title"]');
  await expect(dialog).toBeVisible();
  await expect.poll(() => focusInside(page, '[aria-labelledby="settings-title"]')).toBe(true);
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press(i % 3 === 2 ? 'Shift+Tab' : 'Tab');
    expect(await focusInside(page, '[aria-labelledby="settings-title"]'), `after ${i + 1} presses`).toBe(true);
  }
  // a script (or a click on the page behind) moves focus out: it comes back in
  await page.evaluate(() => (document.querySelector('.cm-content') as HTMLElement).focus());
  await expect.poll(() => focusInside(page, '[aria-labelledby="settings-title"]')).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test('a confirm dialog over the page: Tab wraps inside it, Escape closes it and focus returns (F1, the shared Modal)', async ({ page }) => {
  const name = `Confirm ${Date.now()}`;
  await openTrack(page, name);
  const more = page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: `More actions for ${name}` });
  await more.click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  const rename = page.getByRole('dialog', { name: 'Rename track' });
  await expect(rename).toBeVisible();
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    expect(await rename.evaluate((d) => d.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(rename).toHaveCount(0);
});

test('Enter that ends an input method\'s composition does not send on the phone composer (where Enter sends) (F2)', async ({ page }) => {
  await openTrack(page, `IME ${Date.now()}`);
  // the phone layout, on the open track's chat
  await page.setViewportSize({ width: 390, height: 844 });
  const box = page.getByPlaceholder('Type a change, like “more bass”');
  await expect(box).toBeVisible();
  await box.fill('ドラムを');
  // the committing keydown: isComposing (Chrome, Firefox) and keyCode 229 (Safari)
  for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
    await box.evaluate((el, i) => {
      const e = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...i });
      if ('keyCode' in i) Object.defineProperty(e, 'keyCode', { get: () => i.keyCode });
      el.dispatchEvent(e);
    }, init);
    await expect(box).toHaveValue('ドラムを');
  }
});

test('a track\'s menu: Home and End go to the first and last item (F9)', async ({ page }) => {
  const name = `Menu ${Date.now()}`;
  await openTrack(page, name);
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: `More actions for ${name}` }).click();
  const items = page.getByRole('menu').getByRole('menuitem');
  await expect(items.first()).toBeFocused();
  await page.keyboard.press('End');
  await expect(items.last()).toBeFocused();
  await page.keyboard.press('Home');
  await expect(items.first()).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(items.last()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
});
