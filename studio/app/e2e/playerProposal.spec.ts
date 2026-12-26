// Now After (the default while the review bar is up) draws the new version, with its new, changed and removed parts
// marked, and Before draws the version before.
import { expect, test, type Page } from '@playwright/test';

const SONG = `setcpm(30)
const drums = s("bd sd")
const bass = note("c2 g2").s("sawtooth").gain(.2)
arrange(
  [2, drums],                 // intro
  [2, stack(drums, bass)],    // groove
)
`;
const editorCode = (page: Page) => page.evaluate(() => (window as any).__editor.current.getCode() as string);

test.afterEach(async ({ request }) => { await request.put('/api/view', { data: { showCode: true } }); });

test('the player draws the new version on After, the version before on Before', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await request.put('/api/view', { data: { showCode: false } });
  const name = `proposal-${Date.now()}`;
  await request.post('/api/projects', { data: { name, code: SONG } });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect.poll(() => editorCode(page)).toBe(SONG);
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  const player = page.getByRole('region', { name: 'Player', exact: true });
  const lanes = player.locator('.player-lane');
  await expect(lanes).toHaveCount(2);
  await expect(player.getByRole('group', { name: 'Sections' }).getByRole('button')).toHaveText([/intro/, /groove/]);

  await page.getByPlaceholder('Type a change, like “more bass”').fill('e2e:parts swap the bass for a lead');
  await page.getByRole('button', { name: /Send/ }).click();
  const strip = page.getByRole('region', { name: "New version" });
  await expect(strip).toBeVisible({ timeout: 30_000 });

  // offered: the proposed song, marked (drums changed, lead new, bass removed), and its new outro section
  await expect(player.getByRole('group', { name: 'Sections' }).getByRole('button')).toHaveText([/intro/, /groove/, /outro/], { timeout: 15_000 });
  await expect(player.locator('.player-section.is-new')).toHaveText(/outro/);
  await expect(lanes.filter({ hasText: 'drums' })).toContainText('Changed');
  await expect(lanes.filter({ hasText: 'lead' })).toContainText('New');
  await expect(lanes.filter({ hasText: 'bass' })).toContainText('Removed');
  await expect(lanes.filter({ hasText: 'lead' }).locator('.player-block')).toHaveCount(2);   // groove and outro

  // Before: the song as it is, nothing marked
  await strip.getByRole('button', { name: 'Before' }).click();
  await expect(player.getByRole('group', { name: 'Sections' }).getByRole('button')).toHaveText([/intro/, /groove/]);
  await expect(lanes).toHaveCount(2);
  await expect(lanes.filter({ hasText: 'lead' })).toHaveCount(0);
  await expect(player.locator('.player-badge')).toHaveCount(0);

  // After: the proposal again
  await strip.getByRole('button', { name: 'After' }).click();
  await expect(lanes.filter({ hasText: 'lead' })).toContainText('New');
  await expect(player.getByRole('group', { name: 'Sections' }).getByRole('button')).toHaveCount(3);
  await page.screenshot({ path: '/tmp/shawarma-dfgi-shots/player-proposal-desktop-light.png' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  await page.screenshot({ path: '/tmp/shawarma-dfgi-shots/player-proposal-desktop-dark.png' });

  // there is no Keep (it is kept already). Undo: the version before again, and nothing is marked any more
  await expect(strip.getByRole('button', { name: 'Keep' })).toHaveCount(0);
  await strip.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(strip).toBeHidden({ timeout: 15_000 });
  await expect(player.locator('.player-badge')).toHaveCount(0);
  await expect(lanes.filter({ hasText: 'lead' })).toHaveCount(0);
  await expect(lanes).toHaveCount(2);
  await expect.poll(() => editorCode(page)).toBe(SONG);
});

// Phone: the marks sit in the lanes, so the parts' names are not cut ("dru…" next to "Changed")
test('phone: a marked part keeps its whole name', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await request.put('/api/view', { data: { showCode: false } });
  const name = `proposal-phone-${Date.now()}`;
  await request.post('/api/projects', { data: { name, code: SONG } });
  await page.goto('/');
  await page.locator('.phone-bar .phone-round').click();
  await page.getByRole('dialog', { name: 'My tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  await page.locator('.composer textarea').fill('e2e:parts swap the bass for a lead');
  await page.locator('.composer .send-round').click();
  await expect(page.locator('.player-change-phone')).toBeVisible({ timeout: 30_000 });
  // the track's sheet lists the new version's parts, by sound, none of them cut
  await page.locator('.composer .play-bar-text, .chat .track-card').first().click();
  const player = page.getByRole('region', { name: 'Player', exact: true });
  await expect(player.locator('.player-lane').filter({ hasText: 'Lead' })).toHaveCount(1);
  await expect(player.locator('.player-lane').filter({ hasText: 'Bass' })).toHaveCount(0);
  const drums = player.locator('.player-lane').filter({ hasText: 'Drums' });
  await expect(drums).toHaveCount(1);
  expect(await drums.locator('.player-lane-name').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: '/tmp/combined/proposal-phone.png' });
});
