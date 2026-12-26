// "The change lands". A finished change is kept by itself and plays; ONE review bar (Before / After, Undo, Try
// another) replaces the three earlier review designs: the phone chat, the laptop Player view and the laptop Code
// view. The wait shows words and a clock. A reply the page lost is finished on the server and picked up: on the same
// page (the connection dropped) and after a reload (the tab closed). Each test here fails on the code before this
// release (there was a Keep, and a lost reply was stopped).
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const SONG = `setcpm(30)
const drums = s("bd sd")
const bass = note("c2 g2").s("sawtooth").gain(.2)
arrange(
  [2, drums],                 // intro
  [2, stack(drums, bass)],    // groove
)
`;
const KEPT = SONG.replace('bd sd', 'bd sd cp');
const editorCode = (page: Page) => page.evaluate(() => (window as any).__editor.current.getCode() as string);
/** Screenshots for the build report, only when asked for (E2E_SHOTS=<dir>). */
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
};

type Stored = { role: string; status?: string; proposalId?: string; id?: string; partial?: boolean; lands?: boolean; at?: string }[];
const project = async (request: APIRequestContext, id: string) => (await (await request.get(`/api/projects/${id}`)).json()) as { code: string; versions: { id: string; source?: string }[]; chat: Stored; replying?: unknown };
const decisionsOf = (chat: Stored) => chat.filter((m) => m.role === 'decision').map((m) => m.status);

async function open(page: Page, request: APIRequestContext, o: { showCode: boolean; phone?: boolean }) {
  await page.setViewportSize(o.phone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await request.put('/api/view', { data: { showCode: o.showCode } });
  const name = `land-${Date.now()}-${Math.round(Math.random() * 1e4)}`;
  const { id } = await (await request.post('/api/projects', { data: { name, code: SONG } })).json() as { id: string };
  await page.goto('/');
  if (o.phone) {
    await page.locator('.phone-bar .phone-round').click();
    await page.getByRole('dialog', { name: 'My tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  } else {
    await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  }
  await expect.poll(() => editorCode(page)).toBe(SONG);
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  return { id, name };
}
async function ask(page: Page, text: string, phone = false) {
  await page.getByPlaceholder('Type a change, like “more bass”').fill(text);
  if (phone) await page.locator('.composer .send-round').click(); else await page.getByRole('button', { name: /Send/ }).click();
}
const bar = (page: Page) => page.getByRole('region', { name: 'New version' });
/** The bar: Before / After, Undo, Try another, and nothing that keeps or reviews. */
async function expectTheOneBar(page: Page) {
  const b = bar(page);
  await expect(b).toBeVisible({ timeout: 30_000 });
  await expect(b).toHaveCount(1);
  await expect(b.getByRole('group', { name: 'Compare' }).getByRole('button')).toHaveText(['Before', 'After']);
  await expect(b.getByRole('button', { name: 'After' })).toHaveAttribute('aria-pressed', 'true');
  await expect(b.getByRole('button', { name: 'Undo', exact: true })).toBeVisible();
  await expect(b.getByRole('button', { name: 'Try another' })).toBeVisible();
  await expect(b).toContainText('Add a clap');
  await expect(b).toContainText('Kept.');
  for (const gone of ['Keep', 'Keep all', 'Cancel review', 'Undo all', 'Undo this change', 'Review in editor', 'Cancel'])
    await expect(page.getByRole('button', { name: gone, exact: true })).toHaveCount(0);
  await expect(page.getByRole('toolbar', { name: "Review Shawarma's change" })).toHaveCount(0);
}

test.afterEach(async ({ request }) => { await request.put('/api/view', { data: { showCode: true } }); });

test('laptop, Player view: the wait has words and a clock; the change is kept by itself and plays; one bar; Undo', async ({ page, request }) => {
  const { id } = await open(page, request, { showCode: false });
  await ask(page, 'e2e:away add a clap');
  // the wait: a plain line until the server names an edit, then the part; a clock; what happens if the page closes
  const wait = page.locator('.wait');
  await expect(wait).toBeVisible();
  await expect(wait).toContainText(/Working on your change…|Changing the clap…/);
  await expect(wait).toContainText('Changing the clap…', { timeout: 15_000 });
  await expect(wait.locator('.wait-clock')).toHaveText(/^0:0\d · most changes take about 30 seconds$/);
  await expect(wait).toContainText('The change is finished for you even if this page closes.');
  await shot(page, 'laptop-1-wait');

  await expectTheOneBar(page);
  await expect(wait).toHaveCount(0);
  // kept by itself: saved as Shawarma's version, with the decision in the chat, and nobody pressed anything
  await expect.poll(async () => (await project(request, id)).code).toBe(KEPT);
  const kept = await project(request, id);
  expect(kept.versions).toHaveLength(2);
  expect(kept.versions.at(-1)!.source).toBe('ai');
  expect(decisionsOf(kept.chat)).toEqual(['accepted']);
  // and it plays
  await expect(bar(page)).toContainText('Playing the new version');
  await expect(page.getByRole('region', { name: 'Player', exact: true }).getByRole('button', { name: 'Stop', exact: true })).toBeVisible({ timeout: 15_000 });
  // the bar is under the track, in the player; the chat card says so and has no actions
  await expect(page.getByRole('region', { name: 'Player', exact: true }).locator('.player-change')).toHaveCount(1);
  const card = page.getByRole('region', { name: "Shawarma's change" });
  await expect(card).toContainText('New version');
  await expect(card.locator('.pill.ok')).toHaveText('Kept');
  await expect(card).toContainText('Kept and playing. Compare or undo in the bar under the track.');
  await expect(card.getByRole('button')).toHaveText(['Show changes']);
  // the player draws the change against the version before: the drums are marked
  const lanes = page.getByRole('region', { name: 'Player', exact: true }).locator('.player-lane');
  await expect(lanes.filter({ hasText: 'drums' })).toContainText('Changed', { timeout: 15_000 });
  await shot(page, 'laptop-2-landed');

  // Before: the earlier version sounds and is drawn (no marks); After: the kept one again
  await bar(page).getByRole('button', { name: 'Before' }).click();
  await expect(bar(page).getByRole('button', { name: 'Before' })).toHaveAttribute('aria-pressed', 'true');
  await expect(bar(page)).toContainText('Playing the version before');
  await expect(page.locator('.player-badge')).toHaveCount(0);
  await bar(page).getByRole('button', { name: 'After' }).click();
  await expect(bar(page)).toContainText('Playing the new version');
  await expect(lanes.filter({ hasText: 'drums' })).toContainText('Changed');

  // Undo: the bar goes, the card says which version plays again, the track is the earlier one
  await bar(page).getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(bar(page)).toHaveCount(0, { timeout: 15_000 });
  await expect(card.locator('.pill.dim')).toHaveText('Undone');
  await expect(card).toContainText('Undone. Playing version 1 again.');
  await expect.poll(() => editorCode(page)).toBe(SONG);
  const after = await project(request, id);
  expect(after.code).toBe(SONG);
  expect(decisionsOf(after.chat)).toEqual(['accepted', 'reverted']);
  await expect(page.locator('.player-badge')).toHaveCount(0);
  await shot(page, 'laptop-3-undone');
});

test('laptop, Code view: the same bar takes the place of the editor\'s review bar; changed lines are marked; Undo', async ({ page, request }) => {
  const { id } = await open(page, request, { showCode: true });
  await ask(page, 'add a clap');
  await expectTheOneBar(page);
  // over the code, in the Code tab (not a panel inside the editor)
  await expect(page.locator('.code-tab > .player-change.review-bar')).toHaveCount(1);
  await expect(page.locator('.cm-review-panel')).toHaveCount(0);
  await expect(page.locator('.cm-chunkButtons')).toHaveCount(0);
  // the editor holds the kept code, editable, its changed line marked like the player's lanes
  await expect.poll(() => editorCode(page)).toBe(KEPT);
  await expect.poll(async () => (await project(request, id)).code).toBe(KEPT);
  await expect(page.locator('.cm-line.cm-landed-line')).toHaveCount(1);
  await expect(page.locator('.cm-line.cm-landed-line')).toContainText('bd sd cp');
  await expect(page.locator('.cm-landed-badge')).toHaveText('Changed');
  await expect(page.locator('.cm-content')).toHaveAttribute('contenteditable', 'true');
  await expect(page.getByRole('region', { name: "Shawarma's change" })).toContainText('Compare or undo in the bar over the code.');
  await shot(page, 'laptop-code-landed');

  await bar(page).getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(bar(page)).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(() => editorCode(page)).toBe(SONG);
  await expect(page.locator('.cm-landed-line')).toHaveCount(0);
  expect(decisionsOf((await project(request, id)).chat)).toEqual(['accepted', 'reverted']);
});

test('phone: the bar is docked on the message box; "Version 2 · kept"; after Undo one quiet line and no bar', async ({ page, request }) => {
  const { id } = await open(page, request, { showCode: false, phone: true });
  await ask(page, 'e2e:away add a clap', true);
  const wait = page.locator('.wait');
  await expect(wait).toContainText('Changing the clap…', { timeout: 15_000 });
  await expect(wait.locator('.wait-clock')).toHaveText(/^0:0\d · most changes take about 30 seconds$/);
  await expect(wait).toContainText('You can lock your phone. The change is finished and waits here for you.');
  await shot(page, 'phone-1-wait');

  await expectTheOneBar(page);
  await expect(page.locator('.composer > .player-change-phone.review-bar')).toHaveCount(1);
  await expect(page.locator('.msg-kept .track-card')).toContainText('Version 2 · kept');
  await expect.poll(async () => (await project(request, id)).code).toBe(KEPT);
  expect(decisionsOf((await project(request, id)).chat)).toEqual(['accepted']);
  await expect(bar(page)).toContainText('Playing the new version');
  await shot(page, 'phone-2-landed');

  await bar(page).getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(bar(page)).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('.msg-note').filter({ hasText: 'Undone' })).toHaveText('Undone: add a clap. Playing version 1 again.');
  await expect(page.locator('.msg-kept')).toHaveCount(0);
  await expect.poll(async () => (await project(request, id)).code).toBe(SONG);
  await shot(page, 'phone-3-undone');
});

test('Try another: the change is undone and the same request goes out again', async ({ page, request }) => {
  const { id } = await open(page, request, { showCode: false });
  await ask(page, 'add a clap');
  await expectTheOneBar(page);
  await bar(page).getByRole('button', { name: 'Try another' }).click();
  // the first is undone, the request is in the chat a second time, and the new change lands with its own bar
  await expect(page.locator('.msg.user')).toHaveCount(2, { timeout: 15_000 });
  await expect(page.locator('.msg.user').last()).toContainText('add a clap');
  await expect.poll(async () => decisionsOf((await project(request, id)).chat), { timeout: 30_000 }).toEqual(['accepted', 'reverted', 'accepted']);
  await expectTheOneBar(page);
  expect((await project(request, id)).code).toBe(KEPT);
});

test('the connection drops mid-reply: the server finishes the reply, the page picks it up and the change lands', async ({ page, request }) => {
  // the chat's stream can be cut from the test, as a dropped connection cuts it
  await page.addInitScript(() => {
    const real = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (!/\/chat$/.test(url) || init?.method !== 'POST') return real(input, init);
      const ac = new AbortController();
      init.signal?.addEventListener('abort', () => ac.abort(init.signal!.reason));
      const res = await real(input, { ...init, signal: ac.signal });
      (window as any).__cutChat = () => ac.abort(new TypeError('network error'));
      return res;
    };
  });
  const { id } = await open(page, request, { showCode: false });
  await ask(page, 'e2e:away add a clap');
  await expect(page.locator('.wait')).toContainText('Changing the clap…', { timeout: 15_000 });
  await page.evaluate(() => (window as any).__cutChat());
  // no error, no half reply: the wait goes on with its clock while the server finishes
  await expect(page.locator('.wait')).toBeVisible();
  await expect(page.locator('.msg.err')).toHaveCount(0);
  await expect.poll(async () => Boolean((await project(request, id)).replying)).toBe(true);
  // finished on the server, picked up here, kept by itself and playing
  await expectTheOneBar(page);
  await expect(bar(page)).toContainText('Playing the new version');
  await expect(page.locator('.msg.ai').filter({ hasText: 'Added a clap after the snare.' })).toHaveCount(1);
  await expect(page.locator('.msg.err')).toHaveCount(0);
  const got = await project(request, id);
  expect(got.code).toBe(KEPT);
  expect(got.chat.find((m) => m.role === 'proposal')!.partial).toBeUndefined();   // the whole reply, not what was there at the cut
  expect(decisionsOf(got.chat)).toEqual(['accepted']);
  expect(got.replying).toBeUndefined();
});

test('the page is reloaded mid-reply: it comes back to the wait with the clock, then the finished change is there', async ({ page, request }) => {
  const { id, name } = await open(page, request, { showCode: false, phone: true });
  await ask(page, 'e2e:away add a clap', true);
  await expect(page.locator('.wait')).toContainText('Changing the clap…', { timeout: 15_000 });
  await page.reload();
  await page.locator('.phone-bar .phone-round').click();
  const mine = page.getByRole('dialog', { name: 'My tracks' }).getByRole('button', { name: new RegExp(`^${name}`) });
  if (await mine.isVisible().catch(() => false)) await mine.click(); else await page.keyboard.press('Escape');
  // the reply is still running on the server: the wait is back, its clock counting from when the reply began
  const wait = page.locator('.wait');
  await expect(wait).toBeVisible({ timeout: 15_000 });
  await expect(wait).toContainText('Working on your change…');
  await expect(wait.locator('.wait-clock')).toHaveText(/^0:0[1-9] · most changes take about 30 seconds$/);
  // then the change is there: kept, with the bar; found on return, so it waits for a tap to play
  await expectTheOneBar(page);
  await expect(bar(page)).toContainText('Tap to hear it');
  await expect(page.locator('.msg-kept .track-card')).toContainText('Version 2 · kept');
  const got = await project(request, id);
  expect(got.code).toBe(KEPT);
  expect(got.chat.find((m) => m.role === 'proposal')!.partial).toBeUndefined();
  expect(decisionsOf(got.chat)).toEqual(['accepted']);
});

test('a change found waiting in the stored chat (the reply finished while the page was closed) is kept on return', async ({ page, request }) => {
  // the reply runs with no page at all: the request is sent and its stream dropped at once
  await request.put('/api/view', { data: { showCode: false } });
  const name = `land-closed-${Date.now()}`;
  const { id } = await (await request.post('/api/projects', { data: { name, code: SONG } })).json() as { id: string };
  const res = await request.fetch(`/api/projects/${id}/chat`, { method: 'POST', data: { code: SONG, selection: null, message: 'add a clap', deep: false }, timeout: 500 }).catch(() => null);
  void res;
  await expect.poll(async () => (await project(request, id)).chat.some((m) => m.role === 'proposal'), { timeout: 30_000 }).toBe(true);
  expect(decisionsOf((await project(request, id)).chat)).toEqual([]);
  // the person comes back
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expectTheOneBar(page);
  await expect.poll(async () => (await project(request, id)).code).toBe(KEPT);
  expect(decisionsOf((await project(request, id)).chat)).toEqual(['accepted']);
  await expect(bar(page)).toContainText('Press After to hear it');
});


/** A reply made with no page at all (its stream is dropped at once): the track then has an undecided change in its stored chat. */
async function replyWithNoPage(request: APIRequestContext, name: string, message = 'add a clap') {
  const { id } = await (await request.post('/api/projects', { data: { name, code: SONG } })).json() as { id: string };
  await request.fetch(`/api/projects/${id}/chat`, { method: 'POST', data: { code: SONG, selection: null, message, deep: false }, timeout: 500 }).catch(() => null);
  await expect.poll(async () => (await project(request, id)).chat.some((m) => m.role === 'proposal') && !(await project(request, id)).replying, { timeout: 30_000 }).toBe(true);
  return id;
}
/** The track as the page gets it, with each stored proposal changed by `f` (as an older server stored it, say). */
const storedAs = (page: Page, id: string, f: (m: Record<string, unknown>) => Record<string, unknown>) =>
  page.route(`**/api/projects/${id}`, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const res = await route.fetch();
    const body = await res.json() as { chat: Record<string, unknown>[] };
    await route.fulfill({ response: res, json: { ...body, chat: body.chat.map((m) => (m.role === 'proposal' ? f(m) : m)) } });
  });
/** Nothing was kept: the track is as it was, with its one version and no decision. */
async function expectNotKept(request: APIRequestContext, id: string) {
  const got = await project(request, id);
  expect(got.code).toBe(SONG);
  expect(got.versions).toHaveLength(1);
  expect(decisionsOf(got.chat)).toEqual([]);
}

test('an undecided change from before this release (no mark from the server) is never kept by itself: "Not kept."', async ({ page, request }) => {
  await request.put('/api/view', { data: { showCode: false } });
  const name = `land-old-${Date.now()}`;
  const id = await replyWithNoPage(request, name);
  expect((await project(request, id)).chat.find((m) => m.role === 'proposal')).toMatchObject({ lands: true });   // today's server marks it
  await storedAs(page, id, ({ lands: _, ...m }) => m);   // as stored before the release
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect.poll(() => editorCode(page)).toBe(SONG);
  const card = page.getByRole('region', { name: "Shawarma's change" });
  await expect(card).toContainText('add a clap');
  await expect(card).toContainText('Not kept.');
  await expect(card).not.toContainText('Keeping it');
  await expect(card.getByRole('button')).toHaveText(['Show changes']);
  await page.waitForTimeout(1500);   // a keep would have happened by now
  await expect(bar(page)).toHaveCount(0);
  expect(await editorCode(page)).toBe(SONG);
  await expectNotKept(request, id);
  await shot(page, 'laptop-old-not-kept');
  // the next request is answered as usual, and that change is kept
  await ask(page, 'add a clap');
  await expectTheOneBar(page);
  await expect.poll(async () => decisionsOf((await project(request, id)).chat)).toEqual(['accepted']);
});

test('phone: a stopped or cut change (partial) found in the stored chat is not kept by itself', async ({ page, request }) => {
  await request.put('/api/view', { data: { showCode: false } });
  const name = `land-partial-${Date.now()}`;
  const id = await replyWithNoPage(request, name);
  await storedAs(page, id, (m) => ({ ...m, partial: true }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.locator('.phone-bar .phone-round').click();
  await page.getByRole('dialog', { name: 'My tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect.poll(() => editorCode(page)).toBe(SONG);
  await expect(page.locator('.msg-note').filter({ hasText: 'Not kept' })).toHaveText('Not kept: add a clap');
  await page.waitForTimeout(1500);
  await expect(bar(page)).toHaveCount(0);
  await expect(page.locator('.msg-kept')).toHaveCount(0);
  await expectNotKept(request, id);
  await shot(page, 'phone-partial-not-kept');
});

test('a change found waiting is not kept when the track was saved after it was made', async ({ page, request }) => {
  await request.put('/api/view', { data: { showCode: false } });
  const name = `land-saved-since-${Date.now()}`;
  const id = await replyWithNoPage(request, name);
  // as if the person saved a version since: the change is older than the newest version
  await storedAs(page, id, (m) => ({ ...m, at: '2020-01-01T00:00:00.000Z' }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect(page.getByRole('region', { name: "Shawarma's change" })).toContainText('Not kept.');
  await page.waitForTimeout(1500);
  await expect(bar(page)).toHaveCount(0);
  await expectNotKept(request, id);
});

test('unsaved edits on offer: a change found waiting is not kept until Restore or Discard, and the edits are never lost', async ({ page, request }) => {
  const EDITED = SONG.replace('.gain(.2)', '.gain(.3)');
  const draftKeys = () => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('shawarma.draft.')).length);
  // the person edits the bass by hand and closes the tab without saving
  const { id, name } = await open(page, request, { showCode: true });
  await page.evaluate((c) => (window as any).__editor.current.setCode(c), EDITED);
  await expect.poll(draftKeys).toBe(1);
  await page.goto('about:blank');
  // a reply for the track finishes meanwhile (asked from another device, say)
  await request.fetch(`/api/projects/${id}/chat`, { method: 'POST', data: { code: SONG, selection: null, message: 'add a clap', deep: false }, timeout: 500 }).catch(() => null);
  await expect.poll(async () => (await project(request, id)).chat.some((m) => m.role === 'proposal') && !(await project(request, id)).replying, { timeout: 30_000 }).toBe(true);

  // back: the edits are offered, and nothing is kept behind the offer
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  const banner = page.getByRole('status').filter({ hasText: 'Restore your unsaved edits from' });
  await expect(banner).toBeVisible();
  await page.waitForTimeout(1500);   // a keep would have happened by now
  await expect(banner).toBeVisible();
  await expect(bar(page)).toHaveCount(0);
  await expectNotKept(request, id);
  expect(await draftKeys()).toBe(1);
  await shot(page, 'laptop-draft-offer-holds');

  // Restore: the edits come back, then the change is kept on top of them, each as its own version
  await banner.getByRole('button', { name: 'Restore' }).click();
  await expect(bar(page)).toBeVisible({ timeout: 30_000 });
  const both = EDITED.replace('bd sd', 'bd sd cp');
  await expect.poll(() => editorCode(page)).toBe(both);
  await expect.poll(async () => (await project(request, id)).code).toBe(both);
  const got = await project(request, id);
  expect(got.versions.map((v) => v.source)).toEqual(['manual', 'manual', 'ai']);
  expect(decisionsOf(got.chat)).toEqual(['accepted']);
});

test('unsaved edits on offer, Discard: the change is then kept on the saved track', async ({ page, request }) => {
  const { id, name } = await open(page, request, { showCode: true });
  await page.evaluate((c) => (window as any).__editor.current.setCode(c), SONG.replace('.gain(.2)', '.gain(.3)'));
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith('shawarma.draft.')))).toBe(true);
  await page.goto('about:blank');
  await request.fetch(`/api/projects/${id}/chat`, { method: 'POST', data: { code: SONG, selection: null, message: 'add a clap', deep: false }, timeout: 500 }).catch(() => null);
  await expect.poll(async () => (await project(request, id)).chat.some((m) => m.role === 'proposal') && !(await project(request, id)).replying, { timeout: 30_000 }).toBe(true);
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  const banner = page.getByRole('status').filter({ hasText: 'Restore your unsaved edits from' });
  await expect(banner).toBeVisible();
  await banner.getByRole('button', { name: 'Discard' }).click();
  await expectTheOneBar(page);
  await expect.poll(async () => (await project(request, id)).code).toBe(KEPT);
  expect(decisionsOf((await project(request, id)).chat)).toEqual(['accepted']);
});

test('a deploy mid-reply: the server says "not running" while the reply is still being written; the page reads the chat again and the change lands', async ({ page, request }) => {
  await page.addInitScript(() => {
    const real = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (!/\/chat$/.test(url) || init?.method !== 'POST') return real(input, init);
      const ac = new AbortController();
      init.signal?.addEventListener('abort', () => ac.abort(init.signal!.reason));
      const res = await real(input, { ...init, signal: ac.signal });
      (window as any).__cutChat = () => ac.abort(new TypeError('network error'));
      return res;
    };
  });
  const { id } = await open(page, request, { showCode: false });
  // 3 s into the wait the answers come from the new process, which knows nothing of the reply the old one is still finishing
  let cutAt = 0;
  let saidNotRunning = 0;
  await page.route('**/chat/status', (route) => {
    if (!cutAt || Date.now() - cutAt < 3000) return route.continue();
    saidNotRunning++;
    return route.fulfill({ json: { running: false } });
  });
  await ask(page, 'e2e:away add a clap');
  await expect(page.locator('.wait')).toContainText('Changing the clap…', { timeout: 15_000 });
  await page.evaluate(() => (window as any).__cutChat());
  cutAt = Date.now();
  await expect.poll(() => saidNotRunning).toBe(1);
  expect((await project(request, id)).replying).toBeTruthy();   // it really is still running
  expect((await project(request, id)).chat.some((m) => m.role === 'proposal')).toBe(false);
  // the wait stays, with no error and nothing put back in the box, until the reply is in the chat
  await expect(page.locator('.wait')).toBeVisible();
  await expect(page.locator('.msg.user')).toHaveCount(1);
  await expectTheOneBar(page);
  await expect(bar(page)).toContainText('Playing the new version');
  await expect(page.locator('.msg.err')).toHaveCount(0);
  await expect(page.getByPlaceholder('Type a change, like “more bass”')).toHaveValue('');
  expect(decisionsOf((await project(request, id)).chat)).toEqual(['accepted']);
  expect(saidNotRunning).toBe(1);   // bounded: the chat is read again, the status is not asked for in a loop
});

/** Fully on screen, and a tap at its centre lands on it (nothing lies over it). */
async function expectTappable(page: Page, name: string) {
  const b = bar(page).getByRole('button', { name, exact: true });
  await expect(b).toBeVisible();
  // (polled: the layout follows a resize a frame later)
  await expect.poll(() => b.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const inside = r.top >= 0 && r.left >= 0 && r.bottom <= window.innerHeight && r.right <= window.innerWidth;
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return inside && hit && (hit === el || el.contains(hit)) ? 'ok' : `inside ${inside}, at ${Math.round(r.top)}-${Math.round(r.bottom)} of ${window.innerHeight}, under ${hit?.tagName}.${(hit as HTMLElement | null)?.className}`;
  }), { message: `${name} can be tapped` }).toBe('ok');
}

test('phone: the whole bar stays in reach on a short screen (the keyboard up), next to the message box', async ({ page, request }) => {
  await open(page, request, { showCode: false, phone: true });
  await ask(page, 'add a clap', true);
  await expectTheOneBar(page);
  for (const height of [844, 508, 360]) {
    await page.setViewportSize({ width: 390, height });
    for (const name of ['Before', 'After', 'Undo', 'Try another']) await expectTappable(page, name);
    await expect(page.locator('.composer textarea')).toBeInViewport();
    // the page itself never scrolls sideways or down
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && document.documentElement.scrollHeight <= window.innerHeight)).toBe(true);
  }
});

test('Arabic, phone and laptop: the bar and the wait are in Arabic, right to left, nothing wider than the screen', async ({ page, request }) => {
  await request.put('/api/view', { data: { showCode: false } });
  for (const size of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    const phone = size.width < 700;
    await page.setViewportSize(size);
    const name = `land-ar-${size.width}-${Date.now()}`;
    await request.post('/api/projects', { data: { name, code: SONG } });
    await page.goto('/ar');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    if (phone) {
      await page.locator('.phone-bar .phone-round').click();
      await page.locator('.phone-tracks').getByRole('button', { name: new RegExp(`^${name}`) }).click();
    } else {
      await page.locator('nav').getByRole('button', { name: new RegExp(`^${name}`) }).click();
    }
    await expect.poll(() => editorCode(page)).toBe(SONG);
    await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
    await page.locator('.composer textarea').fill('e2e:away add a clap');
    if (phone) await page.locator('.composer .send-round').click(); else await page.locator('.composer .btn.send').click();
    const wait = page.locator('.wait');
    await expect(wait).toContainText('أعدّل', { timeout: 15_000 });
    await expect(wait.locator('.wait-clock')).toHaveText(/^0:0\d · أغلب التعديلات تاخذ حوالي 30 ثانية$/);
    await shot(page, `${phone ? 'phone' : 'laptop'}-ar-1-wait`);
    const b = page.locator('.player-change.review-bar');
    await expect(b).toBeVisible({ timeout: 30_000 });
    await expect(b.getByRole('button')).toContainText(['قبل', 'بعد', 'تراجع', 'جرّب غيره']);
    await expect(b.locator('.review-kept')).toHaveText('انحفظ.');
    await expect(b).not.toContainText(/Kept|Undo|Try another|Before|After/);
    const box = (await b.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(size.width + 0.5);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await shot(page, `${phone ? 'phone' : 'laptop'}-ar-2-landed`);
    await b.getByRole('button', { name: 'تراجع', exact: true }).click();
    await expect(b).toHaveCount(0, { timeout: 15_000 });
    await expect(page.locator(phone ? '.msg-note' : '.diffcard').last()).toContainText('رجعت نسخة 1 تشتغل');
  }
  await page.goto('/');   // the next spec starts in English
});
