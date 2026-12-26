// Shawarma's changes on a computer, Code view (fake AI: "add a clap" turns "sd" into "sd cp" and, when the song has
// one, "hh*8" into "hh*16", so these songs get two separate changes). The one review bar over the code compares and
// undoes it (land.spec.ts covers the bar on the phone and in the Player view, and a reply the page lost).
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const SONG = 'setcpm(30)\nstack(\n  s("bd sd"),\n  note("c3 e3").s("sawtooth").gain(0.2),\n  note("g3").s("sawtooth").gain(0.2),\n  s("hh*8")\n)\n';

const editorCode = (page: Page) => page.evaluate(() => (window as any).__editor.current.getCode() as string);
const setCode = (page: Page, code: string) => page.evaluate((c) => (window as any).__editor.current.setCode(c), code);

async function openProject(page: Page, request: APIRequestContext, prefix: string, code = SONG) {
  const name = `${prefix}-${Date.now()}`;
  const created = (await (await request.post('/api/projects', { data: { name, code } })).json()) as { id: string };
  await page.goto('/');
  await expect(page.locator('.cm-content')).toBeVisible();
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect.poll(() => editorCode(page)).toBe(code);
  return { id: created.id, name };
}

/** Asks; the change is written into the editor, kept by itself, and the one review bar comes up over the code. */
async function ask(page: Page, text = 'add a clap') {
  await page.getByPlaceholder('Type a change, like “more bass”').fill(text);
  await page.getByRole('button', { name: /Send/ }).click();
  const bar = page.getByRole('region', { name: 'New version' });
  await expect(bar).toBeVisible({ timeout: 30_000 });
  return { bar, card: page.locator('.diffcard').last() };
}

const project = async (request: APIRequestContext, id: string) =>
  (await (await request.get(`/api/projects/${id}`)).json()) as { code: string; versions: { source: string; message: string }[]; chat: any[] };
const BOTH = SONG.replace('s("bd sd")', 's("bd sd cp")').replace('hh*8', 'hh*16');

test('the change is kept by itself: both changes in, one version, the chat keeps one line', async ({ page, request }) => {
  const { id } = await openProject(page, request, 'chunks');
  const { card } = await ask(page);
  // the chat keeps one line; the changes are in the editor, marked
  await expect(card.locator('.hunk')).toHaveCount(0);
  await expect(card.getByRole('button')).toHaveText(['Show changes']);
  await expect(card.locator('.pill.ok')).toHaveText('Kept');
  await expect.poll(() => editorCode(page)).toBe(BOTH);
  await expect(page.locator('.cm-landed-badge')).toHaveText(['Changed', 'Changed']);
  // no review session in the editor: nothing to keep, cancel or step through
  await expect(page.getByRole('toolbar', { name: 'Review Shawarma\'s change' })).toHaveCount(0);
  await expect(page.locator('.cm-chunkButtons')).toHaveCount(0);
  for (const gone of ['Keep', 'Keep all', 'Keep this change', 'Undo this change', 'Undo all', 'Cancel review'])
    await expect(page.getByRole('button', { name: gone, exact: true })).toHaveCount(0);
  // its lines on request
  await card.getByRole('button', { name: 'Show changes' }).click();
  await expect(card.locator('.hunk')).toHaveCount(2);
  await expect(card.locator('input[type=checkbox]')).toHaveCount(0);

  const p = await project(request, id);
  expect(p.code).toBe(BOTH);
  expect(p.versions).toHaveLength(2);
  expect(p.versions.at(-1)).toMatchObject({ source: 'ai', message: 'add a clap; busier hats' });
  expect(p.chat.at(-1)).toMatchObject({ role: 'decision', status: 'accepted', accepted: 2, total: 2 });
});

test('while Shawarma writes, the editor shows the reply read-only; stopping it keeps what was written, and Undo takes it out', async ({ page, request }) => {
  const { id } = await openProject(page, request, 'writing');
  await page.getByPlaceholder('Type a change, like “more bass”').fill('add a clap e2e:write');
  await page.getByRole('button', { name: /Send/ }).click();
  const panel = page.locator('.cm-writing-panel');
  await expect(panel).toContainText('Shawarma is writing', { timeout: 30_000 });
  await expect(panel).toContainText('1 change so far');
  await expect.poll(() => editorCode(page)).toContain('sd cp');
  await expect(page.locator('.diffcard.status-live')).toContainText('Writing it into the editor.');
  // read-only while it writes: typing does nothing
  await page.locator('.cm-content').click();
  await page.keyboard.type('zz');
  expect(await editorCode(page)).not.toContain('zz');
  // stopped: what it wrote is kept like any finished change (marked Partial), with the bar to undo it
  await page.locator('button.send.stop').click();
  const bar = page.getByRole('region', { name: 'New version' });
  await expect(bar).toBeVisible({ timeout: 30_000 });
  await expect(panel).toHaveCount(0);
  const card = page.locator('.diffcard').last();
  await expect(card.locator('.pill.warn')).toHaveText('Partial');
  await expect(card.locator('.pill.ok')).toHaveText('Kept');
  await expect.poll(async () => (await project(request, id)).code).toContain('sd cp');
  await bar.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(bar).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(() => editorCode(page)).toBe(SONG);
});

test('Before plays the version before without touching the editor or saving anything; After plays the kept one', async ({ page, request }) => {
  const { id } = await openProject(page, request, 'compare');
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  const { bar } = await ask(page);
  await expect.poll(async () => (await project(request, id)).versions.length).toBe(2);
  await bar.getByRole('button', { name: 'Before' }).click();
  await expect(bar.getByRole('button', { name: 'Before' })).toHaveAttribute('aria-pressed', 'true');
  await expect(bar).toContainText('Playing the version before');
  await expect.poll(() => page.evaluate(() => (window as any).__editor.current.isPlaying() as boolean), { timeout: 15_000 }).toBe(true);
  // nothing was saved and the editor still holds the kept code
  const after = await project(request, id);
  expect(after.versions).toHaveLength(2);
  expect(after.code).toBe(BOTH);
  expect(await editorCode(page)).toBe(BOTH);
  // the pressed one again stops; After plays the kept version
  await bar.getByRole('button', { name: 'Before' }).click();
  await expect(bar.getByRole('button', { name: 'After' })).toHaveAttribute('aria-pressed', 'true');
  await expect(bar).toContainText('Press After to hear it');
  await bar.getByRole('button', { name: 'After' }).click();
  await expect(bar).toContainText('Playing the new version');
});

test('an undone change stays undone after a reload, and is not kept again', async ({ page, request }) => {
  const { id, name } = await openProject(page, request, 'undone');
  const { bar, card } = await ask(page);
  await bar.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(card).toContainText('Undone. Playing version 1 again.', { timeout: 15_000 });

  await page.reload();
  await expect(page.locator('.cm-content')).toBeVisible();
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  const reloaded = page.locator('.diffcard').last();
  await expect(reloaded).toContainText('Undone.', { timeout: 15_000 });
  await expect(reloaded.locator('.pill.dim')).toHaveText('Undone');
  await expect(page.getByRole('region', { name: 'New version' })).toHaveCount(0);
  expect(await editorCode(page)).toBe(SONG);
  const p = await project(request, id);
  expect(p.code).toBe(SONG);
  expect(p.chat.at(-1)).toMatchObject({ role: 'decision', status: 'reverted' });
  expect(p.versions).toHaveLength(3);   // the start, Shawarma's change, the undo; nothing kept again on the reload
});

test.describe('edits made while Shawarma works (Player view: the code is not on screen, but it can still change)', () => {
  test.beforeEach(async ({ request }) => { await request.put('/api/view', { data: { showCode: false } }); });
  test.afterEach(async ({ request }) => { await request.put('/api/view', { data: { showCode: true } }); });
  const openInPlayer = async (page: Page, request: APIRequestContext, prefix: string, code = SONG) => {
    const name = `${prefix}-${Date.now()}`;
    const created = (await (await request.post('/api/projects', { data: { name, code } })).json()) as { id: string };
    await page.goto('/');
    await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
    await expect.poll(() => editorCode(page)).toBe(code);
    return created.id;
  };

  test('an edit to the same line is a conflict for that change only; your unsaved edits get their own version', async ({ page, request }) => {
    const id = await openInPlayer(page, request, 'conflict');
    await page.getByPlaceholder('Type a change, like “more bass”').fill('e2e:away add a clap');
    await page.getByRole('button', { name: /Send/ }).click();
    await expect(page.locator('.wait')).toContainText('Changing the', { timeout: 15_000 });
    // you change the snare line after asking
    await setCode(page, SONG.replace('s("bd sd")', 's("bd bd sd")'));
    // the conflict keeps your line; the other change is kept by itself
    const card = page.locator('.diffcard').last();
    await expect(card).toContainText('Kept 1 of 2 changes.', { timeout: 30_000 });
    const code = await editorCode(page);
    expect(code).toContain('s("bd bd sd")');
    expect(code).toContain('s("hh*16")');
    expect(code).not.toContain('sd cp');

    const p = await project(request, id);
    expect(p.versions.slice(-2)).toEqual([
      expect.objectContaining({ source: 'manual', message: 'Your edits before Shawarma\'s change' }),
      expect.objectContaining({ source: 'ai', message: expect.stringContaining('(1 of 2 changes)') }),
    ]);
    expect(p.chat.at(-1)).toMatchObject({ role: 'decision', status: 'accepted', accepted: 1, total: 2 });
  });

  test('when every line it changed was edited meanwhile, nothing is kept and the chat says why', async ({ page, request }) => {
    const ONE = 'setcpm(30)\nstack(\n  s("bd sd"),\n  note("c3 e3").s("sawtooth").gain(0.2)\n)\n';
    const id = await openInPlayer(page, request, 'allconflict', ONE);
    await page.getByPlaceholder('Type a change, like “more bass”').fill('e2e:away add a clap');
    await page.getByRole('button', { name: /Send/ }).click();
    await expect(page.locator('.wait')).toContainText('Changing the', { timeout: 15_000 });
    const mine = ONE.replace('s("bd sd")', 's("bd bd sd")');
    await setCode(page, mine);
    const card = page.locator('.diffcard').last();
    await expect(card.locator('.pill.dim')).toHaveText('Not kept', { timeout: 30_000 });
    await expect(card).toContainText('Not kept: you edited the same lines while Shawarma was working.');
    await expect(page.getByRole('region', { name: 'New version' })).toHaveCount(0);
    expect(await editorCode(page)).toBe(mine);
    const p = await project(request, id);
    expect(p.code).toBe(ONE);   // nothing saved: your edit is still yours to save
    expect(p.chat.at(-1)).toMatchObject({ role: 'decision', status: 'rejected' });
  });
});

test('Undo takes the change back out and keeps later edits', async ({ page, request }) => {
  const { id } = await openProject(page, request, 'revert');
  const { bar, card } = await ask(page);
  await expect(card).toContainText('Kept');
  await expect.poll(() => editorCode(page)).toBe(BOTH);
  await setCode(page, (await editorCode(page)).replace('note("g3")', 'note("g3 b3")'));
  await bar.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(card).toContainText('Undone.', { timeout: 15_000 });
  const code = await editorCode(page);
  expect(code).toContain('s("bd sd")');
  expect(code).toContain('s("hh*8")');
  expect(code).toContain('note("g3 b3")');
  expect((await project(request, id)).versions.at(-1)).toMatchObject({ source: 'manual', message: expect.stringMatching(/^Undid: /) });
});

test('a save based on an outdated version is refused with a clear message', async ({ page, request }) => {
  const { id } = await openProject(page, request, 'stale');
  // another tab saves first
  await request.put(`/api/projects/${id}`, { data: { code: 's("cp")' } });
  await setCode(page, SONG.replace('hh*8', 'hh*4'));
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'another tab' })).toBeVisible();
  expect((await project(request, id)).code).toBe('s("cp")');
});
