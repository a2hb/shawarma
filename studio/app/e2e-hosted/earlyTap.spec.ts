// A tap on "Make my song" (also after "Change the words") while the home page is still loading, on a slow phone from
// TikTok, against the production build. Until the page's script has its answer from GET /api/try, the box is a plain
// form: sending it reloaded the page and lost what was typed. Now the tap is held and the song is made once the page
// is ready. /api/try is stubbed here, so these tests spend no visitor budget.
import { expect, test, type Page } from './fixtures';
import { prodUrl } from './env';

const TIKTOK_ANDROID = 'Mozilla/5.0 (Linux; Android 14; SM-A546B Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/129.0.6668.100 Mobile Safari/537.36 trill_370104 JsSdk/1.0 NetType/4G Channel/googleplay AppName/musical_ly app_version/37.1.4 ByteLocale/en ByteFullLocale/en Region/US BytedanceWebview/d8a21c6';
const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: TIKTOK_ANDROID };

/** The server's answers, GET slow (a slow network), POST a made song; returns the page loads seen. */
async function slowTry(page: Page, o: { getMs: number; scriptMs?: number }) {
  const loads: string[] = [];
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) loads.push(f.url()); });
  await page.route('**/api/try', async (route) => {
    if (route.request().method() === 'GET') {
      await new Promise((r) => setTimeout(r, o.getMs));
      return route.fulfill({ json: { available: true } });
    }
    const { request } = route.request().postDataJSON() as { request: string };
    return route.fulfill({ json: { song: { id: 'early-1', request, code: 'note("c3")' } } });
  });
  await page.route('**/api/try/event', (route) => route.fulfill({ json: {} }));
  if (o.scriptMs) {
    await page.route(/\/assets\/site-[^/]+\.js$/, async (route) => {
      await new Promise((r) => setTimeout(r, o.scriptMs));
      return route.continue();
    });
  }
  return loads;
}

test('Make my song tapped before the server answers: no reload, the song is made', async ({ browser }) => {
  const ctx = await browser.newContext({ ...phone, baseURL: prodUrl });
  const page = await ctx.newPage();
  const loads = await slowTry(page, { getMs: 3000 });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const box = page.locator('[data-try]');
  await box.getByRole('textbox', { name: 'What do you want to hear?' }).fill('Calm piano for studying');
  await box.getByRole('button', { name: 'Make my track' }).tap();
  const song = page.locator('[data-try-song]');
  await expect(song.getByText('Your track', { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(song).toContainText('Calm piano for studying');
  expect(loads).toHaveLength(1);
  await ctx.close();
});

test('Make my song tapped before the page script runs: no reload, the song is made', async ({ browser }) => {
  const ctx = await browser.newContext({ ...phone, baseURL: prodUrl });
  const page = await ctx.newPage();
  const loads = await slowTry(page, { getMs: 500, scriptMs: 2500 });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const box = page.locator('[data-try]');
  await box.getByRole('textbox', { name: 'What do you want to hear?' }).fill('Upbeat gym song');
  await box.getByRole('button', { name: 'Make my track' }).tap();
  const song = page.locator('[data-try-song]');
  await expect(song.getByText('Your track', { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(song).toContainText('Upbeat gym song');
  expect(loads).toHaveLength(1);
  await ctx.close();
});

