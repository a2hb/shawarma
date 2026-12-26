// Every way to hear Shawarma's change, in the code view and the player view, from silence and while the song plays,
// and after Shawarma has listened to the song: what reaches the runtime is the new code. (fake AI: "add a clap"
// turns "sd" into "sd cp"; "e2e:listen" renders and measures the first seconds.)
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const SONG = 'setcpm(30)\nstack(\n  s("bd sd"),\n  note("c3 e3").s("sawtooth").gain(0.2)\n)\n';
const editorCode = (page: Page) => page.evaluate(() => (window as any).__editor.current.getCode() as string);
const lastPlayed = (page: Page) => page.evaluate(() => (window as any).__lastPlayed as string | undefined);
const playing = (page: Page) => page.evaluate(() => Boolean((window as any).__runtime?.started));

test.afterEach(async ({ request }) => { await request.put('/api/view', { data: { showCode: true } }); });

async function openSong(page: Page, request: APIRequestContext, prefix: string, showCode: boolean) {
  await request.put('/api/view', { data: { showCode } });
  const name = `${prefix}-${Date.now()}`;
  await request.post('/api/projects', { data: { name, code: SONG } });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect.poll(() => editorCode(page)).toBe(SONG);
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
}
async function ask(page: Page, text: string) {
  await page.getByPlaceholder('Type a change, like “more bass”').fill(text);
  await page.getByRole('button', { name: /Send/ }).click();
  await expect(page.getByRole('button', { name: /Send/ })).toBeVisible({ timeout: 30_000 });   // the reply ended
}
const player = (page: Page) => page.getByRole('region', { name: 'Player', exact: true });
const strip = (page: Page) => page.getByRole('region', { name: "New version" });

for (const whilePlaying of [false, true]) {
  const when = whilePlaying ? 'while the song plays' : 'from silence';

  test(`player view, ${when}: After, and Play, play the change`, async ({ page, request }) => {
    await openSong(page, request, 'latest-player', false);
    if (whilePlaying) {
      await player(page).getByRole('button', { name: 'Play', exact: true }).click();
      await expect.poll(() => playing(page)).toBe(true);
    }
    await ask(page, 'add a clap');
    await expect(strip(page)).toBeVisible();
    // it plays by itself as it lands
    await expect.poll(() => lastPlayed(page), { timeout: 15_000 }).toContain('sd cp');
    await expect.poll(() => playing(page)).toBe(true);
    await expect(strip(page)).toContainText('Playing the new version');
    // After again stops it; Before plays the version before; and the player's own Play plays the change
    await strip(page).getByRole('button', { name: 'After' }).click();   // stop
    await expect.poll(() => playing(page)).toBe(false);
    await strip(page).getByRole('button', { name: 'Before' }).click();
    await expect.poll(() => lastPlayed(page), { timeout: 15_000 }).not.toContain('sd cp');
    await strip(page).getByRole('button', { name: 'Before' }).click();   // stop
    await expect.poll(() => playing(page)).toBe(false);
    await player(page).getByRole('button', { name: 'Play', exact: true }).click();
    await expect.poll(() => lastPlayed(page), { timeout: 15_000 }).toContain('sd cp');
  });

  test(`code view, ${when}: the change is in the editor and playing plays it`, async ({ page, request }) => {
    await openSong(page, request, 'latest-code', true);
    const play = page.getByRole('button', { name: /^Play/ }).first();
    if (whilePlaying) {
      await page.locator('.cm-content').click();
      await page.keyboard.press('ControlOrMeta+Enter');
      await expect.poll(() => playing(page)).toBe(true);
    }
    await ask(page, 'add a clap');
    await expect(strip(page)).toBeVisible();
    await expect(page.getByRole('toolbar', { name: "Review Shawarma's change" })).toHaveCount(0);
    await expect.poll(() => editorCode(page)).toContain('sd cp');
    await expect.poll(() => lastPlayed(page), { timeout: 15_000 }).toContain('sd cp');   // it plays as it lands
    await page.locator('.cm-content').click();
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect.poll(() => lastPlayed(page), { timeout: 15_000 }).toContain('sd cp');
    await expect.poll(() => playing(page)).toBe(true);
    void play;
  });
}

test('player view, after Shawarma listened to the song: After still plays the change', async ({ page, request }) => {
  await openSong(page, request, 'latest-listen', false);
  await ask(page, 'e2e:listen how does it sound?');
  await expect(page.getByText('Listened. Want me to change anything?')).toBeVisible();
  await ask(page, 'add a clap');
  await expect(strip(page)).toBeVisible();
  await expect.poll(() => lastPlayed(page), { timeout: 15_000 }).toContain('sd cp');
  await expect.poll(() => playing(page)).toBe(true);
  // Before, then After: the change again
  await strip(page).getByRole('button', { name: 'Before' }).click();
  await expect.poll(() => lastPlayed(page), { timeout: 15_000 }).not.toContain('sd cp');
  await strip(page).getByRole('button', { name: 'After' }).click();
  await expect.poll(() => lastPlayed(page), { timeout: 15_000 }).toContain('sd cp');
});
