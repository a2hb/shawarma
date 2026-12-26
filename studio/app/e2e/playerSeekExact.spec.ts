// It plays from exactly where it is let go (not the bar before), from silence and while playing, and the clock and
// the line then show that place.
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const SONG = `setcpm(60)\nconst drums = s("bd sd hh*4")\narrange(\n  [4, drums],\n  [4, drums],\n  [4, drums],\n)\n`;
const editorCode = (page: Page) => page.evaluate(() => (window as any).__editor.current.getCode() as string);
const seconds = async (page: Page) => {
  const t = (await page.locator('.player-clock').innerText()).split(' / ')[0];
  const [m, s] = t.split(':').map(Number);
  return m * 60 + s;
};
test.afterEach(async ({ request }) => { await request.put('/api/view', { data: { showCode: true } }); });

async function open(page: Page, request: APIRequestContext) {
  await request.put('/api/view', { data: { showCode: false } });
  const name = `seekx-${Date.now()}`;
  await request.post('/api/projects', { data: { name, code: SONG } });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect.poll(() => editorCode(page)).toBe(SONG);
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  return page.getByRole('slider', { name: 'Position in the track' });
}

test('from silence: plays from the exact place, not the bar before', async ({ page, request }) => {
  const seek = await open(page, request);
  await seek.fill('6.6');                       // 6.6 s into a 12 s song (1 cycle = 1 s here)
  await expect.poll(() => seconds(page), { timeout: 5000 }).toBeGreaterThanOrEqual(6);
  const v = Number(await seek.inputValue());
  expect(v).toBeGreaterThanOrEqual(6.4);        // not snapped back to 6
});

test('while playing: a skip forward and a skip back land where they were let go', async ({ page, request }) => {
  const seek = await open(page, request);
  await page.getByRole('region', { name: 'Player', exact: true }).getByRole('button', { name: 'Play', exact: true }).click();
  await page.waitForTimeout(3000);              // the song has played ~3 s
  await seek.fill('9');
  await page.waitForTimeout(1000);
  let s = await seconds(page);
  expect(s, 'after skipping to 9 s and playing 1 s').toBeGreaterThanOrEqual(9);
  expect(s).toBeLessThanOrEqual(11);
  await seek.fill('2');
  await page.waitForTimeout(1000);
  s = await seconds(page);
  expect(s, 'after skipping back to 2 s and playing 1 s').toBeGreaterThanOrEqual(2);
  expect(s).toBeLessThanOrEqual(4);
});
