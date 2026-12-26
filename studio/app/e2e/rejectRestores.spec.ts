// (player view). After Undo the song is the one before the change: in the editor, in what plays, and after a reload.
// (Undo, in the review bar, takes it back out.)
import { expect, test, type Page } from '@playwright/test';

const SONG = 'setcpm(30)\nstack(\n  s("bd sd"),\n  note("c3 e3").s("sawtooth").gain(0.2)\n)\n';
const editorCode = (page: Page) => page.evaluate(() => (window as any).__editor.current.getCode() as string);
const lastPlayed = (page: Page) => page.evaluate(() => (window as any).__lastPlayed as string | undefined);
const playing = (page: Page) => page.evaluate(() => Boolean((window as any).__runtime?.started));
test.afterEach(async ({ request }) => { await request.put('/api/view', { data: { showCode: true } }); });

for (const listened of [false, true]) {
  test(`player view: Undo ${listened ? 'after listening to After' : 'straight away'} keeps the song as it was`, async ({ page, request }) => {
    await request.put('/api/view', { data: { showCode: false } });
    const name = `reject-${listened}-${Date.now()}`;
    await request.post('/api/projects', { data: { name, code: SONG } });
    await page.goto('/');
    await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
    await expect.poll(() => editorCode(page)).toBe(SONG);
    await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
    await page.getByPlaceholder('Type a change, like “more bass”').fill('add a clap');
    await page.getByRole('button', { name: /Send/ }).click();
    const strip = page.getByRole('region', { name: "New version" });
    await expect(strip).toBeVisible({ timeout: 30_000 });
    if (listened) {
      // it plays by itself as it lands; Before, then After again
      await expect.poll(() => lastPlayed(page), { timeout: 15_000 }).toContain('sd cp');
      await strip.getByRole('button', { name: 'Before' }).click();
      await expect.poll(() => lastPlayed(page), { timeout: 15_000 }).not.toContain('sd cp');
      await strip.getByRole('button', { name: 'After' }).click();
      await expect.poll(() => lastPlayed(page), { timeout: 15_000 }).toContain('sd cp');
    }
    await strip.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(strip).toHaveCount(0);
    expect(await editorCode(page)).toBe(SONG);
    // what plays now is the song without the change
    if (await playing(page)) await expect.poll(() => lastPlayed(page), { timeout: 10_000 }).not.toContain('sd cp');
    await page.getByRole('region', { name: 'Player', exact: true }).getByRole('button', { name: /^(Play|Stop)$/ }).first().click();
    if (!(await playing(page))) await page.getByRole('region', { name: 'Player', exact: true }).getByRole('button', { name: 'Play', exact: true }).click();
    await expect.poll(() => lastPlayed(page), { timeout: 10_000 }).not.toContain('sd cp');
    await page.reload();
    await page.waitForFunction(() => (window as any).__editor?.current, null, { timeout: 30_000 });
    await expect.poll(() => editorCode(page), { timeout: 20_000 }).toBe(SONG);
  });
}
