// A board for another game master, on the built app: made without an account, opened from its link by someone else,
// made theirs, changed and removed by its maker; and the report and take-down path to the end.
import { expect, test, type Browser, type Page } from './fixtures';
import { oidcPort, prodUrl } from './env';

const PLAN = '1. The Drunken Goat: Mira lies to them\n2. The harbour in heavy rain\n3. The crypt\n4. The boss';
const fresh = async (browser: Browser, width = 1280) => (await browser.newContext({ baseURL: prodUrl, viewport: { width, height: 860 } })).newPage();
async function board(page: Page, plan = PLAN) {
  await page.goto('/table');
  await expect(page.locator('[data-table-room][data-live]')).toHaveCount(1, { timeout: 30_000 });
  await page.getByRole('button', { name: 'Game nights' }).click();
  await page.getByRole('button', { name: 'Start from my notes' }).click();
  await page.getByRole('textbox', { name: 'Your notes' }).fill(plan);
  await page.getByRole('button', { name: 'Make the board' }).click();
  await expect(page.locator('.tb-scene')).toHaveCount(4);
}
async function link(page: Page, name = 'The Drunken Goat') {
  await page.locator('.tb-picker').getByRole('button', { name: 'Share board' }).click();
  await expect(page.getByRole('dialog', { name: 'Share with a game master' })).toContainText(name);
  await page.getByRole('button', { name: 'Make the link' }).click();
  await expect(page.locator('.tb-address')).toContainText('/table/b/');
  return (await page.locator('.tb-address').innerText()).trim();
}

test('made with no account, opened and made theirs by another game master, updated and removed by its maker', async ({ browser }) => {
  const maker = await fresh(browser);
  await board(maker);
  const url = await link(maker);
  // the page as a chat app reads it: a name, never indexed, nothing private
  const html = await (await maker.request.get(url)).text();
  expect(html).toMatch(/<title>[^<]+ · Game table · Shawarma<\/title>/);
  expect(html).toContain('noindex');
  const api = await (await maker.request.get(url.replace('/table/b/', '/api/table/boards/'))).text();
  expect(html + api).not.toContain('Mira lies');

  const other = await fresh(browser, 390);
  await other.goto(url);
  await expect(other.locator('.tb-strip')).toContainText('A game master shared this board.');
  await expect(other.locator('.tb.rr-block')).toHaveCount(1);
  await other.locator('.tb-scene').first().click();
  await expect(other.locator('.tb-scene.on')).toHaveCount(1, { timeout: 40_000 });
  await other.getByRole('button', { name: 'Make it yours' }).click();
  await expect(other).toHaveURL(/\/table#night-/);
  await expect(other.locator('.tb-scene.on'), 'the music goes on').toHaveCount(1);
  await other.reload();
  await expect(other.locator('.tb-scene')).toHaveCount(4);
  await expect(other.locator('.tb-scene').first()).toContainText('The Drunken Goat');

  // the maker sees the copy, changes the board, and the link follows only when asked
  await maker.keyboard.press('Escape');
  await maker.locator('.tb-picker [data-pick="night"]').click();
  await maker.getByRole('textbox', { name: 'Name', exact: true }).fill('The Drowned King');
  await maker.getByRole('button', { name: 'Done' }).click();
  await maker.locator('.tb-picker').getByRole('button', { name: 'Shared board' }).click();
  await expect(maker.getByRole('dialog')).toContainText('1 copy made. You changed the board after you shared it.');
  await maker.getByRole('button', { name: 'Update the link' }).click();
  await expect(maker.getByRole('button', { name: 'Update the link' })).toHaveCount(0);
  const third = await fresh(browser);
  await third.goto(url);
  await expect(third.getByRole('heading', { level: 1 })).toHaveText('The Drowned King');
  await maker.getByRole('button', { name: 'Remove the link' }).click();
  await maker.getByRole('button', { name: 'Remove it for good' }).click();
  await expect(maker.getByRole('button', { name: 'Make the link' })).toBeVisible();
  const gone = await third.goto(url);
  expect(gone!.status()).toBe(404);
  await expect(third.getByRole('heading', { level: 1 })).toHaveText('This board is not shared any more');
  // the copy is the other's own: it stays
  await other.reload();
  await expect(other.locator('.tb-scene')).toHaveCount(4);
});

test('reported by a visitor, taken down in Admin: the link stops, its maker is told, and it cannot be shared again', async ({ browser }) => {
  const maker = await fresh(browser);
  await board(maker, '1. A real name in a tavern\n2. The harbour\n3. The crypt\n4. The boss');
  const url = await link(maker, 'A real name in a tavern');
  const visitor = await fresh(browser);
  await visitor.goto(url);
  await visitor.getByRole('button', { name: 'Report this board' }).click();
  await visitor.getByRole('textbox', { name: 'What is wrong with it?' }).fill('It names a real person, twice, and it says where they live and what they do on a Friday night');
  await visitor.getByRole('button', { name: 'Send report' }).click();
  await expect(visitor.getByRole('dialog')).toContainText('Thanks.');

  const admin = await fresh(browser);
  await admin.goto('/');
  await admin.getByRole('link', { name: /Continue with Google/ }).first().click();
  await expect(admin).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await admin.getByRole('textbox', { name: 'Email' }).fill('e2e-admin@example.com');
  await admin.getByRole('textbox', { name: 'Name' }).fill('Admin');
  await admin.getByRole('button', { name: 'Sign in as this person' }).click();
  await admin.waitForURL((u) => u.origin === prodUrl);
  await admin.goto('/admin/shared-tracks');
  const row = admin.locator('tr', { hasText: 'It names a real person' });
  await expect(row).toContainText('No account');
  for (const width of [390, 820, 1024, 1180, 1280, 1440, 1920]) {
    await admin.setViewportSize({ width, height: 900 });
    await row.evaluate((tr) => { tr.querySelector('td a')!.textContent = 'The long night at the lighthouse at the end of the world, part two'; tr.children[1].textContent = 'a.very.long.address.of.a.game.master@example.com'; });
    const [card, button] = [await row.locator('xpath=ancestor::*[contains(@class,"adm-scroll")]').boundingBox(), await row.getByRole('button', { name: 'Take down' }).boundingBox()];
    expect(button!.x + button!.width, `Take down in view at ${width}`).toBeLessThanOrEqual(card!.x + card!.width);
  }
  if (process.env.SHOTS_DIR) for (const width of [390, 820, 1024]) { await admin.setViewportSize({ width, height: 900 }); await row.scrollIntoViewIfNeeded(); await admin.screenshot({ path: `${process.env.SHOTS_DIR}/admin-${width}.png` }); }
  admin.on('dialog', (d) => void d.accept());
  await row.getByRole('button', { name: 'Take down' }).click();
  await expect(row).toContainText('Taken down');

  expect((await visitor.goto(url))!.status()).toBe(404);
  await maker.keyboard.press('Escape');
  await maker.locator('.tb-picker').getByRole('button', { name: 'Shared board' }).click();
  await expect(maker.getByRole('alert')).toContainText('taken down after a report');
  await maker.getByRole('button', { name: 'Remove the link' }).click();
  await maker.getByRole('button', { name: 'Remove it for good' }).click();
  await maker.getByRole('button', { name: 'Make the link' }).click();
  await expect(maker.getByRole('alert')).toContainText("can't be shared again");
});

// pixel check: a mistyped link showed the home page; the title and a two-line note were cut on phones; a long report
// pushed Take down out of the card
test('a mistyped link says so; on a big phone the title and a note are whole', async ({ browser }) => {
  const page = await fresh(browser, 430);
  await page.goto('/table/b/oops');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('This board is not shared any more');
  await board(page, '1. The tavern: Mira lies to them about the map she sold to the baron\n2. The harbour in heavy rain\n3. The crypt\n4. The boss');
  const whole = (sel: string) => page.locator(sel).first().evaluate((e) => [e.scrollWidth - e.clientWidth, e.scrollHeight - e.clientHeight]);
  for (const width of [430, 673, 744]) {
    await page.setViewportSize({ width, height: 860 });
    for (const over of await whole('.tb-title')) expect(over, `title at ${width}`).toBeLessThanOrEqual(2);
  }
  await page.setViewportSize({ width: 390, height: 860 });
  await page.locator('.tb-picker [data-pick="night"]').click();
  await expect(page.locator('.tb-order textarea').first()).toBeVisible();
  for (const over of await whole('.tb-order textarea')) expect(over, 'note').toBeLessThanOrEqual(2);
});
