// "Request box first". The first screen with no track open used to be 4 template cards and no place to type: 6 of 12
// first tracks stayed the untouched starter. Now it asks "What do you want to hear?": a request box and six ideas to
// tap. The words make a new track. The 4 cards are behind "Start from a ready track". "New track" opens the same
// screen. On a phone the question sits at the foot, by the thumb. Each test here fails on the code before (the first
// screen was "Start with a track").
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';

const IDEAS = ['Oud and hand drums', 'Gulf wedding beat', 'Slow tavern music', 'Rainy lo-fi to study', 'Night drive, deep bass', 'Surprise me'];
const IDEAS_AR = ['عود وطبول', 'إيقاع عرس خليجي', 'موسيقى قهوة هادية', 'لوفاي ومطر للمذاكرة', 'مشوار ليل، باص عميق', 'فاجئني'];
const question = (page: Page) => page.getByRole('heading', { level: 1, name: 'What do you want to hear?' });
// the six ideas (this week's idea is one more chip in the group, marked: weekTrack.spec.ts)
const ideas = (page: Page, name = 'Ideas') => page.getByRole('group', { name }).locator('button:not(.week)');
const ready = (page: Page) => page.getByRole('link', { name: 'Start from a ready track' });
const editorCode = (page: Page) => page.evaluate(() => (window as any).__editor.current.getCode() as string);
const lastPlayed = (page: Page) => page.evaluate(() => (window as any).__lastPlayed as string | undefined);
type Listed = { id: string; name: string };
const tracks = async (request: APIRequestContext) => (await (await request.get('/api/projects')).json()) as Listed[];
const stored = async (request: APIRequestContext, id: string) => (await (await request.get(`/api/projects/${id}`)).json()) as { code: string; versions: { source?: string }[]; chat: { role: string; text?: string; content?: string }[] };
/** Other specs' tracks go to the trash: an account with no track. */
const noTracks = async (request: APIRequestContext) => { for (const p of await tracks(request)) await request.delete(`/api/projects/${p.id}`); };
/** Screenshots for the build report, only when asked for (E2E_SHOTS=<dir>). */
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
};
const box = async (l: Locator) => (await l.boundingBox())!;

test.afterEach(async ({ request }) => { await request.put('/api/view', { data: { showCode: true } }); });

test('laptop: no track opens the question; an idea tap makes a track from its words, waits with words and a clock, and it plays', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await request.put('/api/view', { data: { showCode: false } });
  await noTracks(request);
  await page.goto('/');
  await expect(question(page)).toBeVisible();
  const field = page.getByRole('textbox', { name: 'What do you want to hear?' });
  await expect(field).toHaveAttribute('placeholder', 'Describe it, like “slow tavern music for a game night”');
  await expect(field).toBeFocused();
  await expect(page.getByRole('button', { name: 'Make my track' })).toBeVisible();
  await expect(ideas(page)).toHaveText(IDEAS);
  await expect(ready(page)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Start with a track' })).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Tracks to start from' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Start with a beat' })).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'How do you want to work?' })).toHaveCount(0);
  // the order on the page: question, the four cards in one row, then the chosen card's panel (Describe it: the box,
  // then the ideas)
  const ys = [await box(question(page)), await box(ready(page)), await box(field), await box(ideas(page).first())].map((b) => b.y);
  expect([...ys].sort((a, b) => a - b)).toEqual(ys);
  const cards = page.getByRole('group', { name: 'Ways to start' }).locator('.ask-card');
  await expect(cards).toHaveCount(4);
  const cardBoxes = await Promise.all((await cards.all()).map(box));
  for (const b of cardBoxes) { expect(Math.abs(b.y - cardBoxes[0].y)).toBeLessThan(1); expect(Math.abs(b.width - cardBoxes[0].width)).toBeLessThan(1); }
  await expect(page.getByRole('button', { name: /^Describe it/ })).toHaveAttribute('aria-pressed', 'true');
  await shot(page, 'laptop-1-question');

  await ideas(page).first().click();
  // the track is there under the idea's words, with the words as the first message; the wait has words and a clock
  await expect(question(page)).toBeHidden();
  await expect(page.locator('.chat-title')).toContainText('Oud and hand drums');
  await expect(page.locator('.msg.user')).toContainText('Oud and hand drums');
  const wait = page.locator('.wait');
  await expect(wait).toBeVisible();
  await expect(wait).toContainText(/Working on your change…|Changing the |A starter is playing/);
  await expect(wait.locator('.wait-clock')).toHaveText(/^0:0\d · /);
  await shot(page, 'laptop-2-wait');
  // the first reply makes the track: kept by itself, and it plays
  const made = (await tracks(request)).find((p) => p.name === 'Oud and hand drums')!;
  expect(made).toBeTruthy();
  await expect.poll(async () => (await stored(request, made.id)).code, { timeout: 30_000 }).toContain('[~ hh]*8');
  await expect.poll(() => lastPlayed(page), { timeout: 30_000 }).toContain('[~ hh]*8');
  await expect(page.getByRole('region', { name: 'New version' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Player', exact: true }).getByRole('button', { name: 'Stop', exact: true })).toBeVisible({ timeout: 15_000 });
  expect((await stored(request, made.id)).versions.filter((v) => v.source === 'ai')).toHaveLength(1);
  // one request, sent once
  await expect(page.locator('.msg.user')).toHaveCount(1);
  await shot(page, 'laptop-3-made');
});

test('laptop: New track opens the same screen over the open track; a typed request makes a track and it plays; Cancel goes back', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await request.put('/api/view', { data: { showCode: false } });
  const name = `ask-open-${Date.now()}`;
  await request.post('/api/projects', { data: { name, code: 'setcpm(30)\ns("bd sd")\n' } });
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Your tracks' });
  await nav.getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect(page.locator('.chat-title')).toContainText(name);

  // Cancel (and Escape) go back to the open track; nothing is made
  const before = (await tracks(request)).length;
  await page.getByRole('button', { name: 'New track', exact: true }).click();
  await expect(question(page)).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(question(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'New track', exact: true }).click();
  await expect(question(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(question(page)).toHaveCount(0);
  await expect(page.locator('.chat-title')).toContainText(name);
  expect((await tracks(request)).length).toBe(before);

  // "Start from a ready track" here is the New track box (a name, a template or a file), as before
  await page.getByRole('button', { name: 'New track', exact: true }).click();
  await ready(page).click();
  await expect(question(page)).toHaveCount(0);
  const dialog = page.getByRole('dialog', { name: 'New track' });
  await expect(dialog.getByRole('radiogroup', { name: 'Template' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // typed: an empty box sends nothing; Enter sends the words
  await page.getByRole('button', { name: 'New track', exact: true }).click();
  const make = page.getByRole('button', { name: 'Make my track' });
  await expect(make).toBeDisabled();
  const words = `e2e:beat calm night ${Date.now()}`;
  await page.getByRole('textbox', { name: 'What do you want to hear?' }).fill(words);
  await expect(make).toBeEnabled();
  await make.click();
  await expect(question(page)).toBeHidden();
  await expect(page.locator('.chat-title')).toContainText(words);
  await expect(page.locator('.msg.user')).toContainText(words);
  const made = (await tracks(request)).find((p) => p.name === words)!;
  expect(made).toBeTruthy();
  expect((await tracks(request)).length).toBe(before + 1);
  await expect.poll(async () => (await stored(request, made.id)).code, { timeout: 30_000 }).toContain('[~ hh]*8');
  await expect.poll(() => editorCode(page)).toContain('[~ hh]*8');
  await expect.poll(() => lastPlayed(page), { timeout: 30_000 }).toContain('[~ hh]*8');
  await expect(page.locator('.msg.user')).toHaveCount(1);
  // the track that was open before did not get the request
  const other = (await tracks(request)).find((p) => p.name === name)!;
  expect((await stored(request, other.id)).chat.filter((m) => m.role === 'user')).toHaveLength(0);
});

// (e2e/stylesWall.spec.ts covers the wall itself)
test('"Start from a ready track" shows the wall of ready tracks and the beat; the way back returns to the question; a card\'s copy opens and plays', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await noTracks(request);
  await page.goto('/');
  await ready(page).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Tap to hear. Then make it yours.' })).toBeVisible();
  await expect(question(page)).toHaveCount(0);
  const cards = page.getByRole('list', { name: 'Tracks to start from' }).getByRole('button');
  await expect(cards).toHaveCount(65);
  await expect(cards.filter({ hasText: 'House groove' })).toContainText('A steady dance beat with a bouncing bass and piano chords.');
  await expect(page.getByRole('button', { name: 'Start with a beat' })).toBeVisible();
  await shot(page, 'laptop-4-ready-tracks');
  await page.getByRole('link', { name: 'Back to the request box' }).click();
  await expect(question(page)).toBeVisible();
  await expect(cards).toHaveCount(0);

  await ready(page).click();
  await page.getByRole('button', { name: 'Play: Ambient pad', exact: true }).click();
  await page.getByRole('button', { name: 'Make it mine', exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: /Ambient pad/ })).toBeVisible();
  await expect(page.locator('.cm-content')).toContainText('attack(1.5)');
  await expect.poll(() => lastPlayed(page), { timeout: 30_000 }).toContain('attack(1.5)');
  // a ready track sends nothing to the chat
  await expect(page.locator('.msg.user')).toHaveCount(0);
});

test('Arabic: the question, its ideas (Arabic sounds first) and the box read right to left', async ({ page, request }) => {
  await noTracks(request);
  for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size);
    await page.goto('/ar');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    // Arabic mode is on by itself on the Arabic pages (e2e/arabicMode.spec.ts) and its pickers take the ideas' place:
    // turned off here, the ideas are back
    const arabicMode = page.getByRole('switch', { name: 'الوضع العربي' });
    if (await arabicMode.isChecked()) await arabicMode.uncheck();
    const h = page.getByRole('heading', { level: 1, name: 'وش تبغى تسمع؟' });
    await expect(h).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const chips = ideas(page, 'أفكار');
    await expect(chips).toHaveText(IDEAS_AR);
    await expect(page.getByRole('link', { name: 'ابدأ من لحن جاهز' })).toBeVisible();
    const field = page.getByRole('textbox', { name: 'وش تبغى تسمع؟' });
    await expect(field).toHaveAttribute('placeholder', size.width < 700 ? 'اوصفه، مثل «موسيقى قهوة هادية»' : 'اوصفه، مثل «موسيقى قهوة هادية لسهرة ألعاب»');
    expect(await field.evaluate((el) => getComputedStyle(el).direction)).toBe('rtl');
    // the first idea starts at the right; the second is to its left on the same row
    const [a, b] = [await box(chips.nth(0)), await box(chips.nth(1))];
    expect(a.y).toBe(b.y);
    expect(a.x).toBeGreaterThan(b.x);
    // the heading and the first card share the right edge (the cards run right to left)
    const hb = await box(h);
    const first = await box(page.getByRole('button', { name: /^اوصفه/ }));
    expect(Math.abs((hb.x + hb.width) - (first.x + first.width))).toBeLessThan(2);
    // nothing is wider than the screen
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
    // a laptop shows every idea; a phone's row scrolls sideways inside the panel
    if (size.width >= 700) for (const c of await chips.all()) { const r = await box(c); expect(r.x).toBeGreaterThanOrEqual(0); expect(r.x + r.width).toBeLessThanOrEqual(size.width); }
    await shot(page, size.width < 700 ? 'phone-ar-1-question' : 'laptop-ar-1-question');
  }
});

for (const size of [{ width: 390, height: 844 }, { width: 390, height: 664 }]) {
  test(`phone ${size.width}x${size.height}: the four cards two by two, the Describe it panel with Make my track on the first screen, 44 px targets, no play bar`, async ({ page, request }) => {
    await page.setViewportSize(size);
    await noTracks(request);
    await page.goto('/');
    await expect(question(page)).toBeVisible();
    const field = page.getByRole('textbox', { name: 'What do you want to hear?' });
    await expect(field).toHaveAttribute('placeholder', 'Describe it, like “slow tavern music”');
    // the keyboard stays down until the box is tapped
    await expect(field).not.toBeFocused();
    const make = page.getByRole('button', { name: 'Make my track' });
    await expect(ideas(page)).toHaveText(IDEAS);
    // no track is open: no play bar
    await expect(page.locator('.play-bar')).toHaveCount(0);
    // the cards two by two
    const cards = await Promise.all((await page.getByRole('group', { name: 'Ways to start' }).locator('.ask-card').all()).map(box));
    expect(cards).toHaveLength(4);
    expect(Math.abs(cards[0].y - cards[1].y)).toBeLessThan(1);
    expect(cards[2].y).toBeGreaterThan(cards[0].y + cards[0].height - 1);
    // the box and Make my track are on the first screen, under the cards
    const [f, m] = [await box(field), await box(make)];
    expect(f.y).toBeGreaterThan(cards[3].y);
    expect(m.y + m.height).toBeLessThanOrEqual(size.height);
    // every target is 44 px or more, whole and on the screen, and no two overlap (the ideas scroll sideways in one row)
    const shown = [];
    for (const c of await page.getByRole('group', { name: 'Ideas' }).getByRole('button').all()) { const r = await box(c); if (r.x >= 0 && r.x + r.width <= size.width) shown.push(c); }
    expect(shown.length).toBeGreaterThan(0);
    const targets = [...(await page.getByRole('group', { name: 'Ways to start' }).locator('.ask-card').all()), ...shown, make];
    const rects = await Promise.all(targets.map(box));
    for (const r of rects) {
      expect(r.height).toBeGreaterThanOrEqual(44);
      expect(r.width).toBeGreaterThanOrEqual(44);
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.x + r.width).toBeLessThanOrEqual(size.width);
      expect(r.y + r.height).toBeLessThanOrEqual(size.height);
    }
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
      const [a, b] = [rects[i], rects[j]];
      expect(a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height, `targets ${i} and ${j} overlap`).toBe(false);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
    await shot(page, `phone-${size.height}-1-question`);

    // the ready tracks: the wall and the beat, and the way back (a phone's round close button)
    await ready(page).click();
    await expect(page.getByRole('list', { name: 'Tracks to start from' }).getByRole('button')).toHaveCount(65);
    const back = page.locator('.start-phone-bar').getByRole('button', { name: 'Close', exact: true });
    expect((await box(back)).height).toBeGreaterThanOrEqual(44);
    await shot(page, `phone-${size.height}-2-ready-tracks`);
    await back.click();

    // an idea tap: the track opens in the chat with the play bar above the text box, and the reply makes it
    await ideas(page).first().click();
    await expect(question(page)).toBeHidden();
    await expect(page.locator('.composer .play-bar')).toBeVisible();
    await expect(page.locator('.composer .play-bar-text strong')).toHaveText('Oud and hand drums');
    const made = (await tracks(request)).find((p) => p.name === 'Oud and hand drums')!;
    await expect.poll(async () => (await stored(request, made.id)).code, { timeout: 30_000 }).toContain('[~ hh]*8');
    await expect(page.getByRole('region', { name: 'New version' })).toBeVisible({ timeout: 30_000 });
    await shot(page, `phone-${size.height}-3-made`);

    // My tracks' +: the question again, over the open track; My tracks leads back without making anything
    const count = (await tracks(request)).length;
    await page.locator('.app > .phone-bar .phone-round').click();
    await page.getByRole('dialog', { name: 'My tracks' }).getByRole('button', { name: 'New track' }).click();
    await expect(question(page)).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'My tracks' })).toHaveCount(0);
    await page.locator('.start-page .phone-round').click();
    await expect(question(page)).toHaveCount(0);
    await expect(page.getByRole('dialog', { name: 'My tracks' })).toBeVisible();
    expect((await tracks(request)).length).toBe(count);
  });
}

// Now that track is removed for good, and the person is back on the question with their words in the box. A reply in
// words is a reply: it stays, with its track.
test('a request whose first reply fails: its track is removed, and the words are back in the box with why', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await noTracks(request);
  const trash = async () => ((await (await request.get('/api/trash')).json()) as { projects: { name: string }[] }).projects.map((p) => p.name);
  const trashBefore = await trash();
  await page.goto('/');
  await expect(question(page)).toBeVisible();
  // "e2e:fail": the fake AI breaks before a word is written
  const words = `e2e:fail broken ${Date.now()}`;
  const field = page.getByRole('textbox', { name: 'What do you want to hear?' });
  await field.fill(words);
  await page.getByRole('button', { name: 'Make my track' }).click();
  // the reply fails: the question again, the words in its box, one line of why; the screen takes taps
  await expect(page.getByRole('alert')).toBeVisible({ timeout: 60_000 });
  await expect(question(page)).toBeVisible();
  await expect(field).toHaveValue(words);
  expect(((await page.getByRole('alert').textContent()) ?? '').trim().length).toBeGreaterThan(10);
  await expect(page.getByRole('button', { name: 'Make my track' })).toBeEnabled();
  await expect(ideas(page).first()).toBeEnabled();
  // no track of it anywhere: not in the list (it would count as a project), not in the trash
  expect(await tracks(request)).toEqual([]);
  expect(await trash()).toEqual(trashBefore);

  // said another way, it makes the track
  const again = `e2e:beat a calm night ${Date.now()}`;
  await field.fill(again);
  await page.getByRole('button', { name: 'Make my track' }).click();
  await expect(question(page)).toBeHidden();
  await expect.poll(() => editorCode(page), { timeout: 30_000 }).toContain('[~ hh]*8');
  await expect(page.getByRole('region', { name: 'New version' })).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  await expect(question(page)).toHaveCount(0);
  expect((await tracks(request)).map((p) => p.name)).toEqual([again]);
});

test('over an open track: a request that fails goes back to the question over that track; Cancel shows the track untouched', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const name = `ask-keep-${Date.now()}`;
  await request.post('/api/projects', { data: { name, code: 'setcpm(30)\ns("bd sd")\n' } });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect(page.locator('.chat-title')).toContainText(name);
  const before = (await tracks(request)).map((p) => p.name).sort();
  await page.getByRole('button', { name: 'New track', exact: true }).click();
  const words = `e2e:fail broken here ${Date.now()}`;
  await page.getByRole('textbox', { name: 'What do you want to hear?' }).fill(words);
  await page.getByRole('button', { name: 'Make my track' }).click();
  await expect(page.getByRole('main', { name: 'What do you want to hear?' }).getByRole('alert')).toBeVisible({ timeout: 60_000 });
  await expect(question(page)).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'What do you want to hear?' })).toHaveValue(words);
  expect((await tracks(request)).map((p) => p.name).sort()).toEqual(before);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(question(page)).toHaveCount(0);
  await expect(page.locator('.chat-title')).toContainText(name);
  expect(await editorCode(page)).toContain('s("bd sd")');
});

// Coordinator: the first version of the fix above also removed the track when the reply was words only.
test('a first reply in words only (a question back, an explanation) stays: the track and its chat are kept, as on any track', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await noTracks(request);
  await page.goto('/');
  await expect(question(page)).toBeVisible();
  // "e2e:slow": the fake AI checks the code, then only answers in words
  const words = `e2e:slow tell me more ${Date.now()}`;
  await page.getByRole('textbox', { name: 'What do you want to hear?' }).fill(words);
  await page.getByRole('button', { name: 'Make my track' }).click();
  await expect(question(page)).toBeHidden();
  await expect(page.locator('.msg.ai').last()).toContainText('Done, and I read what you added.', { timeout: 30_000 });
  await page.waitForTimeout(2000);
  await expect(question(page)).toHaveCount(0);
  await expect(page.locator('.chat-title')).toContainText(words);
  await expect(page.locator('.msg.user')).toContainText(words);
  expect((await tracks(request)).map((p) => p.name)).toEqual([words]);
  // still there after a reload, with the reply
  await page.reload();
  await expect(page.locator('.chat-title')).toContainText(words);
  await expect(page.locator('.msg.ai').last()).toContainText('Done, and I read what you added.');
});
