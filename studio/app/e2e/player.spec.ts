// Player view: an audio player whose sections play from where they start and whose parts are track lanes
// with Mute (an edit of the track, trackTaps.spec.ts) and Solo (only heard, never the code); the code view brings the editor back.
import { expect, test, type Page } from '@playwright/test';
import { toCode, toPlayer } from './panels';

const SONG = `setcpm(30)
const drums = s("bd sd")
const bass = note("c2 g2").s("sawtooth").gain(.2)
arrange(
  [2, drums],                 // intro
  [2, stack(drums, bass)],    // groove
)
`;
const editorCode = (page: Page) => page.evaluate(() => (window as any).__editor.current.getCode() as string);
const lastPlayed = (page: Page) => page.evaluate(() => (window as any).__lastPlayed as string | undefined);

test.afterEach(async ({ request }) => { await request.put('/api/view', { data: { showCode: true } }); });

test('the player: play, play from a section, mute a part, then the code again', async ({ page, request }) => {
  const name = `player-${Date.now()}`;
  await request.post('/api/projects', { data: { name, code: SONG } });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect.poll(() => editorCode(page)).toBe(SONG);
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });

  await toPlayer(page);
  const player = page.getByRole('region', { name: 'Player', exact: true });
  await expect(player.getByRole('heading', { name })).toBeVisible();
  await expect(page.locator('.cm-content')).toBeHidden();
  await expect(player).toContainText('120 BPM');
  await expect(player.getByRole('group', { name: 'Sections' }).getByRole('button')).toHaveText([/intro/, /groove/]);
  // each part is a track lane with Mute and Solo; drums play in both sections, bass only in the groove
  // (a laptop shows Mute and Only this on the part picked with a click)
  await expect(player.getByRole('group', { name: 'Parts' }).getByRole('button', { name: /^Show Mute and Only this for / })).toHaveCount(2);
  await expect(player.locator('.player-lane').nth(0).locator('.player-block')).toHaveCount(2);
  await expect(player.locator('.player-lane').nth(1).locator('.player-block')).toHaveCount(1);

  await player.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(player.getByRole('button', { name: 'Stop', exact: true })).toBeVisible({ timeout: 15_000 });
  await player.getByRole('button', { name: 'Play from groove' }).click();
  await expect(player.locator('.player-playhead')).toBeVisible();
  // while playing, the program is shifted from the runtime's running clock (PlayerView start), so it lands on the
  // groove whatever that clock reads
  await expect.poll(() => lastPlayed(page)).toMatch(/\.early\(-?[\d.]+\)/);
  await expect(player.getByRole('button', { name: 'Play from groove' })).toHaveAttribute('aria-current', 'true', { timeout: 5000 });
  await player.getByRole('button', { name: 'Show Mute and Only this for bass' }).click();
  await player.getByRole('button', { name: 'Mute bass' }).click();
  await expect(player.getByRole('button', { name: 'Mute bass' })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => lastPlayed(page)).toContain('.gain(.2).hush()');
  // Solo drums (Only this): every other part goes quiet
  await player.getByRole('button', { name: 'Show Mute and Only this for drums' }).click();
  await player.getByRole('button', { name: 'Solo drums' }).click();
  await expect(player).toContainText('The track keeps every part');
  await expect.poll(() => lastPlayed(page)).toContain('const bass = silence');
  await expect.poll(() => lastPlayed(page)).toContain('const drums = s("bd sd")');
  await player.getByRole('button', { name: 'Solo drums' }).click();
  await expect(player).not.toContainText('The track keeps every part');
  await player.getByRole('button', { name: 'Stop', exact: true }).click();

  // Mute is in the code and Solo is not; Undo takes the mute back. The view is kept on the account
  expect(await editorCode(page)).toBe(SONG.replace('.gain(.2)', '.gain(.2).hush()'));
  await player.getByRole('button', { name: /^Undo/ }).click();
  expect(await editorCode(page)).toBe(SONG);
  expect((await (await request.get('/api/me')).json()).showCode).toBe(false);
  await page.reload();
  await expect(page.getByRole('region', { name: 'Player', exact: true })).toBeVisible();
  await toCode(page);
  await expect(page.locator('.cm-content')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Player', exact: true })).toHaveCount(0);
});
