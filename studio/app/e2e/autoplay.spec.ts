// The runtime's fallback when autoplay is refused inside the sandboxed iframe. Still headless and muted.
import { expect, test, type Page } from '@playwright/test';

// Stricter policy than the default: every start needs a gesture in the frame itself, so the click
// in the parent (delegated via allow="autoplay") is not enough and the in-runtime button takes over.
test.use({ launchOptions: { args: ['--mute-audio', '--disable-audio-output', '--site-per-process', '--autoplay-policy=user-gesture-required'] } });

async function open(page: Page) {
  await page.goto('/');
  // a fresh database has no songs yet: the start chooser comes first
  // (the first screen asks what to hear; the beat is behind "Start from a ready track")
  const ready = page.getByRole('link', { name: 'Start from a ready track' });
  await ready.or(page.locator('.cm-content')).first().waitFor();
  if (await ready.isVisible()) { await ready.click(); await page.getByRole('button', { name: 'Start with a beat' }).click(); }
  await expect(page.locator('.cm-content')).toBeVisible();
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  await page.evaluate(() => (window as any).__editor.current.setCode('note("c3 e3").s("sawtooth").gain(0.4)'));
}
const rms = async (page: Page) => Number(await page.getByTestId('level-meter').getAttribute('data-rms'));

test('the runtime asks for a click inside it (a see-through frame over the app\'s own button, explained by the app), then plays', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Play track' }).first().click();
  const frame = page.locator('iframe.runtime-frame');
  await expect(frame).toHaveClass(/unlock/, { timeout: 5000 });
  expect(await frame.getAttribute('sandbox')).toBe('allow-scripts');
  // the frame is exactly the runtime's button, laid see-through over the app's own (drawn) button; the words are the app's
  const box = (await frame.boundingBox())!;
  expect([box.width, box.height]).toEqual([220, 48]);
  const button = page.frameLocator('iframe.runtime-frame').getByRole('button', { name: 'Click to turn on sound' });
  expect(await button.boundingBox()).toEqual(box);
  expect(await page.locator('.unlock-button').boundingBox()).toEqual(box);
  await expect(page.locator('.unlock-button')).toHaveText('Click to turn on sound');
  await expect(frame).toHaveCSS('opacity', '0');
  await expect(page.locator('.unlock-note')).toBeVisible();
  await expect(page.locator('.unlock-note p')).toHaveText('Your browser plays sound only after a click.');
  await button.click();
  await expect(frame).not.toHaveClass(/unlock/);
  await expect(page.locator('.unlock-note')).toBeHidden();
  await expect.poll(() => rms(page), { timeout: 3000 }).toBeGreaterThan(0.001);
  await page.getByRole('button', { name: 'Stop track' }).first().click();
});

test('the unlock never shows over a modal; it waits until the modal closes and stays below modals', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: /Settings/ }).click();
  await expect(page.locator('.modal-backdrop')).toBeVisible();
  // a play started while Settings is open (e.g. Ctrl+Enter in the editor)
  void page.evaluate(() => (window as any).__editor.current.play().catch(() => {}));
  const frame = page.locator('iframe.runtime-frame');
  await page.waitForTimeout(2000);                  // the runtime has asked by now (it gives resume() 1 s)
  await expect(frame).not.toHaveClass(/unlock/);
  await expect(page.locator('.unlock-note')).toBeHidden();
  const z = await page.evaluate(() => {
    const zi = (sel: string) => Number(getComputedStyle(document.querySelector(sel)!).zIndex);
    document.querySelector('iframe.runtime-frame')!.classList.add('unlock');   // measure the unlock styles
    const unlock = zi('iframe.runtime-frame');
    document.querySelector('iframe.runtime-frame')!.classList.remove('unlock');
    return { modal: zi('.modal-backdrop'), unlock, note: Number(getComputedStyle(document.querySelector('.unlock-note')!).zIndex) };
  });
  expect(z.unlock).toBeLessThan(z.modal);
  expect(z.note).toBeLessThan(z.modal);
  await page.getByRole('button', { name: 'Close settings' }).click();
  await expect(page.locator('.modal-backdrop')).toBeHidden();
  await expect(frame).toHaveClass(/unlock/, { timeout: 2000 });
  await page.frameLocator('iframe.runtime-frame').getByRole('button', { name: 'Click to turn on sound' }).click();
  await expect.poll(() => rms(page), { timeout: 3000 }).toBeGreaterThan(0.001);
  await page.getByRole('button', { name: 'Stop track' }).first().click();
});
