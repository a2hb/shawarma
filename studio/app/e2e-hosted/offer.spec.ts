// An offered version: the day-3 come-back mail's new version of a person's track (server email/comeback.ts stores it
// with `offer`, never `lands`). A machine-made change is NEVER saved into a person's track by itself. Here, on a
// phone and a laptop:
//  - the track opened any other way than by the mail's button (also on a new day): the chat shows the note and the
//    version's card, never the welcome-back block over it; nothing new plays and nothing is saved. "No thanks" takes
//    the card away and saves nothing;
//  - the mail's button (/open?song=<id>&version=<id>): the version plays as a preview, still not saved. "Keep this
//    version" saves it by the normal path, uses no free change, and the review bar has Undo but no "Try another"
//    (that would re-send an old message of the person and spend a free change).
import type { Browser, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { firstSong } from './env';
import { home, LAPTOP, seededBudgets, signedIn, sql, type Phone } from './phoneKit';
import { launch } from '../e2e/browsers';

test.afterAll(seededBudgets);

const CODE = 'setcpm(30)\n\ns("bd sd hh*8").gain(.8)\n';
const SLOWER = CODE.replace('setcpm(30)', 'setcpm(26)');
const NOTE = 'A new version of your track, made for you: slower, with softer drums. Play it here. Keeping it does not use a free change.';
const device = (width: number, height: number): Phone => ({ ...LAPTOP, name: `${width}x${height}`, device: { viewport: { width, height } } });
const card = (page: Page) => page.getByTestId('offer-card');
const block = (page: Page) => page.locator('.chat .welcome-back');

let browser: Browser;
test.beforeAll(async () => { browser = await launch(LAPTOP.type, { headless: true, args: LAPTOP.args }); });
test.afterAll(async () => { await browser?.close(); });

/** A Free account with one track that the person asked a change in, and the mail machine's offer waiting in its chat. */
async function withOffer(baseURL: string | undefined, size: [number, number], tag: string) {
  const email = `offer-${tag}-${Date.now()}@example.com`;
  const { context, page } = await signedIn(browser, device(...size), baseURL, email);
  await firstSong(page);
  await page.locator('.app').waitFor();
  if (size[0] > 700) await page.getByRole('dialog', { name: 'How do you want to work?' }).getByRole('button', { name: /Listen and chat/ }).click();
  const made = await page.evaluate(async (code) => (await (await fetch('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Tavern night', code }) })).json()), CODE) as { id: string };
  const [{ id }] = await sql(`select p.id from projects p join users u on u.id = p.owner_id where u.email = $1 and p.name = 'Tavern night'`, [email]);
  const offer = `offer-${Date.now()}`;
  const at = new Date().toISOString();
  // the person's own earlier request (what a "Try another" would wrongly ask again), then the machine's note and version
  await sql(`insert into chat_entries (project_id, role, body) values ($1, 'user', $2)`, [id, JSON.stringify({ at, text: 'add a clap' })]);
  await sql(`insert into chat_entries (project_id, role, body) values ($1, 'assistant', $2)`, [id, JSON.stringify({ at, text: NOTE, offer })]);
  await sql(`insert into chat_entries (project_id, role, body) values ($1, 'proposal', $2)`, [id, JSON.stringify({ at, id: offer, baseCode: CODE, code: SLOWER, summary: ['slower'], offer })]);
  const state = async () => ({
    code: (await sql('select code from projects where id = $1', [id]))[0].code as string,
    versions: Number((await sql('select count(*) as n from versions where project_id = $1', [id]))[0].n),
    used: Number((await sql('select free_taste_replies as n from users where email = $1', [email]))[0].n),
    requests: Number((await sql(`select count(*) as n from chat_entries where project_id = $1 and role = 'user'`, [id]))[0].n),
  });
  return { context, page, slug: made.id, offer, state };
}
/** This device last saw the account on an earlier day: a plain open would show the welcome-back block. */
const anEarlierDay = (page: Page) => page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('shawarma-seen-day:')) localStorage.setItem(k, '2026-01-01|1767225600000'); });

for (const size of [[390, 844], [1440, 900]] as [number, number][]) {
  const name = `${size[0]}x${size[1]}`;
  test(`${name}: opened without the mail's button, the offered version waits on its card: nothing new plays, nothing is saved; "No thanks" takes it away`, async ({ baseURL }) => {
    const { context, page, state } = await withOffer(baseURL, size, `plain-${size[0]}`);
    try {
      const before = await state();
      expect(before).toMatchObject({ code: CODE, versions: 1, used: 0 });
      await anEarlierDay(page);
      await page.goto(home('en'));
      await page.locator('.app').waitFor();
      await expect(page.locator('.chat')).toContainText(NOTE);
      await expect(card(page)).toBeVisible();
      await expect(block(page)).toHaveCount(0);
      await expect(card(page)).toContainText('Slower');
      await expect(card(page)).toContainText('A new version. Not saved yet.');
      // one button keeps it, one quiet action says no, and its own Play: all thumb-high on a phone
      await expect(card(page).getByRole('button')).toHaveCount(3);
      const keep = card(page).getByRole('button', { name: 'Keep this version', exact: true });
      await expect(keep).toBeVisible();
      await expect(card(page).getByRole('button', { name: 'Play this version', exact: true })).toBeVisible();
      if (size[0] < 700) for (const b of await card(page).getByRole('button').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
      // no review bar: nothing was kept
      await expect(page.getByRole('region', { name: 'New version', exact: true })).toHaveCount(0);
      await page.waitForTimeout(1500);
      expect(await state()).toEqual(before);
      // a reload: the same, still not saved
      await page.reload();
      await page.locator('.app').waitFor();
      await expect(card(page)).toBeVisible();
      expect(await state()).toEqual(before);
      await card(page).getByRole('button', { name: 'No thanks', exact: true }).click();
      await expect(card(page)).toHaveCount(0);
      await expect(page.locator('.chat')).toContainText(/Not kept/);
      expect(await state()).toEqual(before);
      // and it stays gone
      await page.reload();
      await page.locator('.app').waitFor();
      await expect(page.locator('.chat')).toContainText(NOTE);
      await expect(card(page)).toHaveCount(0);
    } finally { await context.close(); }
  });

  test(`${name}: the mail's button opens the track with the version playing as a preview, not saved; "Keep this version" saves it with no free change, and there is no "Try another"`, async ({ baseURL }) => {
    const { context, page, slug, offer, state } = await withOffer(baseURL, size, `mail-${size[0]}`);
    try {
      const before = await state();
      await anEarlierDay(page);
      await page.goto(`/open?song=${encodeURIComponent(slug)}&version=${offer}`);
      await page.locator('.app').waitFor();
      await expect(card(page)).toBeVisible();
      await expect(block(page)).toHaveCount(0);
      // it plays as a preview: at once where the browser lets a page that was just opened sound, else with the card's Play
      const stop = card(page).getByRole('button', { name: 'Stop', exact: true });
      const play = card(page).getByRole('button', { name: 'Play this version', exact: true });
      await expect(stop.or(play).first()).toBeVisible();
      await page.waitForTimeout(1000);
      if (!(await stop.isVisible())) await play.click();
      await expect(stop).toBeVisible({ timeout: 30_000 });
      await expect(card(page)).toContainText('Playing. Not saved yet.');
      // the preview saved nothing
      await page.waitForTimeout(1500);
      expect(await state()).toEqual(before);
      // the person's own tap keeps it: one more version, the new code, no free change used, no message sent
      await card(page).getByRole('button', { name: 'Keep this version', exact: true }).click();
      await expect.poll(async () => (await state()).code, { timeout: 30_000 }).toBe(SLOWER);
      expect(await state()).toEqual({ code: SLOWER, versions: 2, used: 0, requests: before.requests });
      await expect(card(page)).toHaveCount(0);
      // the one review bar: Undo, and no "Try another" (it would ask "add a clap" again and spend a free change)
      const bar = page.getByRole('region', { name: 'New version', exact: true });
      await expect(bar).toBeVisible();
      await expect(bar.getByRole('button', { name: 'Undo', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Try another' })).toHaveCount(0);
      await expect(page.getByTestId('free-counter')).toHaveText('5 of 5 free changes left this week.');
      await bar.getByRole('button', { name: 'Undo', exact: true }).click();
      await expect.poll(async () => (await state()).code, { timeout: 30_000 }).toBe(CODE);
      expect((await state()).requests).toBe(before.requests);
      expect((await state()).used).toBe(0);
    } finally { await context.close(); }
  });
}
