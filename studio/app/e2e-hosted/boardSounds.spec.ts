// Where a board gets its recorded sounds. The player takes the address of the sound lists when it is made, so a page
// must know it first. A shared board used to make the player before its track had answered: it asked the public host
// for the lists, the page's own rules refused it, and every recorded sound was silent. Here, on the built app with
// the real rules, each page of the table plays a recorded sound, and no request leaves for that host.
import { expect, test, type Browser, type Page } from './fixtures';
import { oidcPort, packsPort, prodUrl } from './env';

const HOST = /b-cdn\.net|felixroos\.github\.io/;
const SET = `setcpm(60)
const a = note("c4 e4 g4 e4").s("piano")
const b = note("c3 g3").s("piano")
arrange(
  [4, a],   // scene: Tavern - warm
  [4, b],   // scene: Night - slow
)
`;
/** A person on the built app with this board, shared. */
async function sharedBoard(browser: Browser) {
  const page = await (await browser.newContext({ baseURL: prodUrl, viewport: { width: 1280, height: 800 } })).newPage();
  await page.goto('/');
  await page.getByRole('link', { name: /Continue with Google/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill(`boardsounds-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Name' }).fill('Game Master');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
  await page.waitForURL((u) => u.origin === prodUrl);
  return page.evaluate(async (code) => {
    const call = async (url: string, body: unknown) => (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
    const project = await call('/api/projects', { name: 'Friday game', code });
    return (await call(`/api/projects/${project.id}/share`, { update: false, noNickname: true })).share.id as string;
  }, SET);
}
/** A page that notes every request and refusal, in the page and in the player's frame. */
async function watched(browser: Browser) {
  const page = await (await browser.newContext({ viewport: { width: 1180, height: 820 } })).newPage();
  const asked: string[] = [], refused: string[] = [], got: string[] = [];
  page.on('request', (r) => asked.push(r.url()));
  page.on('console', (m) => { if (/Content Security Policy/.test(m.text()) && HOST.test(m.text())) refused.push(m.text()); });
  page.on('response', (r) => { if (r.ok()) got.push(r.url()); });
  return { page, asked, refused, got };
}
type Watched = Awaited<ReturnType<typeof watched>>;
async function soundsAreOurs(w: Watched, what: string) {
  await expect.poll(() => w.got.filter((u) => u.startsWith(`http://127.0.0.1:${packsPort}/packs/`) && /\.(wav|mp3|ogg|flac|js)(\?|$)/.test(u)).length, { message: `${what}: a recorded sound loads`, timeout: 40_000 }).toBeGreaterThan(0);
  expect(w.asked.filter((u) => HOST.test(u)), `${what}: no request leaves for the public host`).toEqual([]);
  expect(w.refused, `${what}: nothing was refused`).toEqual([]);
}
const playing = (page: Page) => expect(page.locator('.tb-scene.on')).toHaveCount(1, { timeout: 40_000 });

test('/table with no account', async ({ browser }) => {
  const w = await watched(browser);
  await w.page.goto(`${prodUrl}/table`);
  await w.page.locator('.tb-scene').first().click();
  await playing(w.page);
  await soundsAreOurs(w, 'the public table');
});

test('a shared board opened from its link, in English and Arabic', async ({ browser }) => {
  const id = await sharedBoard(browser);
  for (const path of [`/s/${id}?board=1`, `/ar/s/${id}?board=1`]) {
    const w = await watched(browser);
    await w.page.goto(prodUrl + path);
    await w.page.locator('.tb-scene').first().click();
    await playing(w.page);
    await soundsAreOurs(w, path);
  }
});

test('the player link', async ({ browser }) => {
  const host = await watched(browser);
  await host.page.goto(`${prodUrl}/table`);
  await host.page.locator('.tb-scene').first().click();
  await playing(host.page);
  await host.page.locator('.tb-invite').click();
  await host.page.locator('.tb-sheet .tb-go').first().click();
  const url = (await host.page.locator('.tb-address').first().textContent())!;
  const w = await watched(browser);
  await w.page.goto(url);
  await w.page.getByRole('button', { name: 'Join the table' }).click();
  await soundsAreOurs(w, 'a player at the table');
});
