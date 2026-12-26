// Whatever the player is playing (the song, from a section, with a part muted, Shawarma's change), switching to the
// code keeps the song playing and its sounding notes outlined in the code.
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { toCode } from './panels';

const SONG = `setcpm(60)
const drums = s("bd sd hh*4")
const bass = note("c2 g2").s("sawtooth").gain(.2)
arrange(
  [2, drums],                 // intro
  [2, stack(drums, bass)],    // groove
)
`;
const editorCode = (page: Page) => page.evaluate(() => (window as any).__editor.current.getCode() as string);
const playing = (page: Page) => page.evaluate(() => Boolean((window as any).__runtime?.started));
/** Spots in the code outlined right now (the notes sounding). */
const lit = (page: Page) => page.locator('.cm-content [style*="outline"]').count();

test.afterEach(async ({ request }) => { await request.put('/api/view', { data: { showCode: true } }); });

async function openInPlayer(page: Page, request: APIRequestContext, prefix: string) {
  await request.put('/api/view', { data: { showCode: false } });
  const name = `${prefix}-${Date.now()}`;
  await request.post('/api/projects', { data: { name, code: SONG } });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect.poll(() => editorCode(page)).toBe(SONG);
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  return page.getByRole('region', { name: 'Player', exact: true });
}
async function toCodeStillLit(page: Page) {
  await expect.poll(() => playing(page)).toBe(true);
  await toCode(page);
  await expect(page.locator('.cm-content')).toBeVisible();
  expect(await playing(page)).toBe(true);
  await expect.poll(() => lit(page), { timeout: 10_000 }).toBeGreaterThan(0);
  // and it keeps following the song (not one frozen frame)
  const seen = new Set<string>();
  for (let i = 0; i < 12; i++) {
    seen.add(await page.locator('.cm-content [style*="outline"]').evaluateAll((els) => els.map((e) => e.textContent).join('|')));
    await page.waitForTimeout(150);
  }
  expect(seen.size).toBeGreaterThan(1);
}

test('Play in the player, then Code: the notes stay outlined', async ({ page, request }) => {
  const player = await openInPlayer(page, request, 'p2c-play');
  await player.getByRole('button', { name: 'Play', exact: true }).click();
  await toCodeStillLit(page);
});

test('Play from a section, then Code', async ({ page, request }) => {
  const player = await openInPlayer(page, request, 'p2c-section');
  await player.getByRole('button', { name: 'Play from groove' }).click();
  await toCodeStillLit(page);
});

test('a part muted, then Code', async ({ page, request }) => {
  const player = await openInPlayer(page, request, 'p2c-mute');
  await player.getByRole('button', { name: 'Play', exact: true }).click();
  await player.getByRole('button', { name: 'Show Mute and Only this for bass' }).click();
  await player.getByRole('button', { name: 'Mute bass' }).click();
  await toCodeStillLit(page);
});

test("playing Shawarma's change, then Code", async ({ page, request }) => {
  await openInPlayer(page, request, 'p2c-change');
  await page.getByPlaceholder('Type a change, like “more bass”').fill('add a clap');
  await page.getByRole('button', { name: /Send/ }).click();
  const strip = page.getByRole('region', { name: "New version" });
  await expect(strip).toBeVisible({ timeout: 30_000 });
  // it plays by itself as it lands (After, pressed again, would stop it)
  await expect(strip).toContainText('Playing the new version');
  await toCodeStillLit(page);
});
