// The player's seek line: from silence or while playing, moving it plays the song from that bar; it follows the song
// while it plays; the keyboard moves it a bar at a time.
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const SONG = `setcpm(60)
const drums = s("bd sd hh*4")
const bass = note("c2 g2").s("sawtooth").gain(.2)
arrange(
  [4, drums],                 // intro
  [4, stack(drums, bass)],    // groove
)
`;
const editorCode = (page: Page) => page.evaluate(() => (window as any).__editor.current.getCode() as string);
const lastPlayed = (page: Page) => page.evaluate(() => (window as any).__lastPlayed as string | undefined);
const playing = (page: Page) => page.evaluate(() => Boolean((window as any).__runtime?.started));

test.afterEach(async ({ request }) => { await request.put('/api/view', { data: { showCode: true } }); });

async function openInPlayer(page: Page, request: APIRequestContext) {
  await request.put('/api/view', { data: { showCode: false } });
  const name = `seek-${Date.now()}`;
  await request.post('/api/projects', { data: { name, code: SONG } });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect.poll(() => editorCode(page)).toBe(SONG);
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  return page.getByRole('region', { name: 'Player', exact: true });
}

test('the seek line plays from the bar it is moved to, from silence and while playing', async ({ page, request }) => {
  const player = await openInPlayer(page, request);
  const seek = player.getByRole('slider', { name: 'Position in the track' });
  await expect(seek).toBeVisible();
  await expect(seek).toHaveAttribute('max', '8');

  // from silence: to bar 5 (the groove) plays from there
  await seek.fill('5');
  await expect.poll(() => playing(page)).toBe(true);
  await expect.poll(() => lastPlayed(page)).not.toBe(SONG);   // started part-way (fromProgram), not from the top
  await expect(player.locator('.player-clock')).toContainText(/^0:0[5-8] \//, { timeout: 5000 });
  await expect(player.getByRole('button', { name: 'Play from groove' })).toHaveAttribute('aria-current', 'true');
  // it follows the song while it plays
  const v1 = Number(await seek.inputValue());
  await page.waitForTimeout(1500);
  expect(Number(await seek.inputValue())).toBeGreaterThan(v1);

  // while playing: back to the start of the intro
  if (process.env.SHOTS_DIR) {
    const box = (await seek.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2);
    await page.screenshot({ path: `${process.env.SHOTS_DIR}/seek-${await page.evaluate(() => document.documentElement.dataset.theme)}.png` });
  }
  await seek.fill('0');
  await expect(player.getByRole('button', { name: 'Play from intro' })).toHaveAttribute('aria-current', 'true', { timeout: 5000 });

  // the keyboard: Home back to the start, the arrows a bar at a time
  await seek.focus();
  await page.keyboard.press('Home');
  await expect(player.getByRole('button', { name: 'Play from intro' })).toHaveAttribute('aria-current', 'true', { timeout: 5000 });
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
  await expect(player.getByRole('button', { name: 'Play from groove' })).toHaveAttribute('aria-current', 'true', { timeout: 5000 });
});
