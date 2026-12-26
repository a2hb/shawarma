// Dragging the track panel's edge and typing in the change box stay fast with a long chat. Before the fixes, every frame of the drag recalculated the style of every
// element of the page (12,000 with 500 messages) because the panel width was an inherited custom property on the
// app's root, and laid out every message of the chat (23,600 layout objects), seen or not; letting go re-rendered
// the whole app in the pointer's own event. A click in the change box re-rendered the whole chat (a new selection
// object each time, even with nothing selected), and every key did too. These pin the fixes.
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { openPanel } from './panels';

test.use({ viewport: { width: 1440, height: 900 } });

const SONG = `setcpm(30)
const drums = s("bd ~ bd ~, ~ sd ~ sd, hh*8").gain(.3)
const bass = note("<[d2 f2]*2 [a1 c2]*2 [bb1 d2]*2 [g1 bb1]*2>").s("sawtooth").lpf(900).gain(.2)
const pad = note("<[d3,f3,a3] [a2,c3,e3]>").s("triangle").gain(.12)
arrange(
  [4, drums],                    // intro
  [8, stack(drums, bass)],       // groove
  [8, stack(drums, bass, pad)],  // full
)
`;
const MESSAGES = 120;
const editorCode = (page: Page) => page.evaluate(() => (window as any).__editor?.current?.getCode() as string | undefined);

/** A track whose stored chat holds MESSAGES asks, each with its reply, its kept change and the decision. */
async function openLongChat(page: Page, request: APIRequestContext) {
  await request.put('/api/view', { data: { showCode: false } });
  const name = `slow-taps-${Date.now()}`;
  const { id } = await (await request.post('/api/projects', { data: { name, code: SONG } })).json() as { id: string };
  await page.route(`**/api/projects/${id}`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const res = await route.fetch();
    const body = await res.json() as { chat: unknown[] };
    const chat: unknown[] = [];
    let prev = SONG;
    for (let k = 0; k < MESSAGES; k++) {
      const code = `${prev}// ${k}\n`;
      const at = new Date(Date.now() - (MESSAGES - k) * 60_000).toISOString();
      chat.push({ at, role: 'user', text: `make the drums hit harder in part ${k}`, selection: null });
      chat.push({ at, role: 'assistant', text: `I made the kick **louder** in part ${k}.\n\n- The kick is up\n- The snare has more room\n\nTell me if it is too much.` });
      chat.push({ at, role: 'proposal', id: `p-${k}`, code, baseCode: prev, summary: ['Louder kick'], selection: null });
      chat.push({ at, role: 'decision', total: 1, status: 'accepted', accepted: 1, proposalId: `p-${k}` });
      prev = code;
    }
    body.chat = [...chat, ...body.chat];
    await route.fulfill({ response: res, json: body });
  });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect.poll(() => editorCode(page), { timeout: 30_000 }).toBe(SONG);
  await expect(page.locator('.chat .msg.user')).toHaveCount(MESSAGES);
}

test.afterEach(async ({ request }) => { await request.put('/api/view', { data: { showCode: true } }); });

test('dragging the splitter restyles the grid, not every element under it; the toasts keep the panel width', async ({ page, request }) => {
  await openLongChat(page, request);
  const width = (sel: string) => page.locator(sel).first().evaluate((el) => getComputedStyle(el).getPropertyValue('--work-w').trim());
  const appWidth = await width('.app');
  expect(appWidth).toMatch(/^\d+px$/);
  // an inherited value would be restyled on every element of the page on every frame of a drag
  expect(await width('.chat .msg.user')).not.toBe(appWidth);
  expect(await width('section.work')).not.toBe(appWidth);
  // the one place that reads it under the grid still gets it (the toasts show over a tool's panel)
  await openPanel(page, 'Log');
  const toast = await page.locator('.toast-area').evaluate((el) => el.getBoundingClientRect().width);
  const work = (await page.locator('section.work').boundingBox())!.width;
  expect(Math.abs(toast - work)).toBeLessThan(2);
});

test('the chat lays out only the messages near the view: the old ones are skipped until scrolled to', async ({ page, request }) => {
  await openLongChat(page, request);
  const chat = page.locator('.chat-panel > .chat');
  await expect.poll(() => chat.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThan(4);
  const first = page.locator('.chat .msg.ai .msg-label').first();
  // its message is skipped by content-visibility: not drawn, not laid out while far out of view
  expect(await first.evaluate((el) => el.checkVisibility({ contentVisibilityAuto: true } as CheckVisibilityOptions))).toBe(false);
  // still there for the reader: scrolled to, it shows
  await first.scrollIntoViewIfNeeded();
  await expect(first).toBeVisible();
  await expect.poll(() => first.evaluate((el) => el.checkVisibility({ contentVisibilityAuto: true } as CheckVisibilityOptions))).toBe(true);
  // and the newest message is still followed when the chat opens at the bottom again
  await chat.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(page.locator('.chat .msg.user').last()).toBeInViewport();
});

test('a click in the change box with nothing selected in the code re-renders nothing', async ({ page, request }) => {
  // React reports each commit to the developer tools' hook: a stand-in counts them
  await page.addInitScript(() => {
    const w = window as any;
    w.__commits = 0;
    w.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      renderers: new Map(), supportsFiber: true, isDisabled: false, checkDCE() {},
      inject(r: unknown) { const id = this.renderers.size + 1; this.renderers.set(id, r); return id; },
      onCommitFiberRoot() { w.__commits++; }, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {}, onScheduleFiberRoot() {},
    };
  });
  await openLongChat(page, request);
  const box = page.getByPlaceholder('Type a change, like “more bass”');
  // a quiet page: no playback, nothing waiting
  await page.waitForTimeout(1500);
  const before = await page.evaluate(() => (window as any).__commits as number);
  await page.waitForTimeout(500);
  const idle = await page.evaluate(() => (window as any).__commits as number) - before;
  const start = await page.evaluate(() => (window as any).__commits as number);
  await box.click();
  await expect(box).toBeFocused();
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as any).__commits as number) - start).toBeLessThanOrEqual(idle);
});
