// Each part has its own spec (homeFirst, homeChange, ask, madeFor); this one checks the joins, on the production
// build, in English and Arabic: a. the footer's four jumps into the home page land on the right part of the short
// page b. the home page has the footer of 14 links, and a phone's "Now playing" pill never lies over it c. a
// visitor's changed track, kept, opens as the person's track and not as "What do you want to hear?"; an account with
// no track gets the question
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BrowserContext, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { plainTest as test } from './fixtures';
import { databaseUrl, oidcPort, prodDbName, prodUrl } from './env';
import { signInCode } from './mail';

type PgClient = { connect(): Promise<void>; query(sql: string, values?: unknown[]): Promise<{ rows: any[] }>; end(): Promise<void> };
const pg = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../server/package.json'))('pg') as {
  Client: new (o: { connectionString: string }) => PgClient;
};
async function prodSql(text: string, values: unknown[] = []) {
  const c = new pg.Client({ connectionString: databaseUrl.replace(/\/[^/]+$/, `/${prodDbName}`) });
  await c.connect();
  try { return (await c.query(text, values)).rows; } finally { await c.end(); }
}

const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36';
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: ANDROID, baseURL: prodUrl };
const LAPTOP = { viewport: { width: 1440, height: 900 }, baseURL: prodUrl };
const SIZES = [['phone', PHONE], ['laptop', LAPTOP]] as const;

/** The song box with no AI and no budget. */
async function stubTry(ctx: BrowserContext) {
  await ctx.route(/\/api\/try$/, (route) => route.fulfill({ json: { available: true } }));
  await ctx.route(/\/api\/try\/event$/, (route) => route.fulfill({ json: { ok: true } }));
}
async function open(page: Page, url: string) {
  await page.goto(url);
  await expect(page.locator('.ld-home[data-live]')).toBeAttached();
  await expect(page.locator('[data-try]')).toHaveAttribute('data-try-ready', '');
  await page.evaluate(() => document.fonts.ready);
}
/** Waits until the page has stopped scrolling. */
async function settled(page: Page) {
  let last = -1;
  for (let i = 0; i < 40; i++) {
    const y = await page.evaluate(() => Math.round(scrollY));
    if (y === last) return;
    last = y;
    await page.waitForTimeout(150);
  }
}

const FOOT = {
  en: {
    home: '/', groups: ['Make', 'Learn', 'Listen', 'Help'],
    links: ['Make a track', 'What you can make', 'Pricing', 'How it works', 'Learn the code', 'For developers', 'Hear examples', 'Today’s track', 'Track library', 'TikTok', 'Questions', 'Contact', 'Privacy', 'Terms'],
    jumps: [['Make a track', 'ld-title', 'Music from one sentence.'], ['Hear examples', 'hm-hear', 'Hear 12 ready tracks'], ['How it works', 'hm-how', 'It is code, and it is yours.'], ['Questions', 'faq', 'Questions.']],
  },
  ar: {
    home: '/ar', groups: null, links: null,
    jumps: [[null, 'ld-title', null], [null, 'hm-hear', null], [null, 'hm-how', null], [null, 'faq', null]],
  },
} as const;
/** What each jump must show: the part of the short page that the link names. */
const PART: Record<string, { inside: string; has: string; count: number }> = {
  'ld-title': { inside: '.ld-hero', has: '[data-try] textarea', count: 1 },          // the box that makes a track
  'hm-hear': { inside: '.hm-ready[open]', has: '.hm-rows [data-listen]', count: 12 },     // the twelve ready tracks
  'hm-how': { inside: '[data-code]', has: '.hm-lines > li', count: 4 },                // the code, a line for each part
  faq: { inside: '#faq', has: 'dl > div', count: 0 },                                // the questions (count: at least one)
};

for (const lang of ['en', 'ar'] as const) {
  for (const [size, device] of SIZES) {
    test(`a. ${size} ${lang}: the footer's four jumps land on the track box, the ready tracks, the code and the questions`, async ({ browser }) => {
      const ctx = await browser.newContext({ ...device, reducedMotion: 'reduce' });
      await stubTry(ctx);
      const page = await ctx.newPage();
      const f = FOOT[lang];
      await open(page, f.home);
      const foot = page.locator('footer.ld-foot');
      for (const [name, id, heading] of f.jumps) {
        await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
        const link = foot.locator(`a[href$="#${id}"]`);
        await expect(link).toHaveCount(1);
        if (name) await expect(link).toHaveText(name);
        await expect(link).toHaveAttribute('href', `${f.home}#${id}`);
        await link.click();
        await settled(page);
        await expect(page).toHaveURL(new RegExp(`#${id}$`));
        // the part's heading is on the screen, whole, and not under the page's header
        const target = page.locator(`#${id}`);
        await expect(target).toHaveCount(1);
        const mark = id === 'faq' ? page.locator('#hm-faq') : target;
        if (heading) await expect(mark).toHaveText(heading);
        await expect(mark).toBeInViewport({ ratio: 1 });
        const clear = await mark.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const top = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 12));
          return Boolean(top && (el.contains(top) || top.contains(el)) && !top.closest('.ld-nav, header'));
        });
        expect(clear, `#${id} is not covered by the header`).toBe(true);
        // and it is the right part
        const part = PART[id];
        const inside = page.locator(part.inside);
        await expect(inside.locator(`#${id === 'faq' ? 'hm-faq' : id}`)).toHaveCount(1);
        const n = await inside.locator(part.has).count();
        if (part.count) expect(n, `${id}: ${part.has}`).toBe(part.count); else expect(n).toBeGreaterThan(3);
      }
      await ctx.close();
    });
  }

  test(`a. ${lang}: from another page, the footer's jumps open the home page at that part`, async ({ browser }) => {
    const ctx = await browser.newContext({ ...LAPTOP, reducedMotion: 'reduce' });
    await stubTry(ctx);
    const page = await ctx.newPage();
    const home = FOOT[lang].home;
    for (const id of ['hm-hear', 'hm-how', 'faq']) {
      await page.goto(`${lang === 'ar' ? '/ar' : ''}/pricing`);
      const link = page.locator(`footer.ld-foot a[href$="#${id}"]`);
      await expect(link).toHaveAttribute('href', `${home}#${id}`);
      await link.click();
      await expect(page).toHaveURL(new RegExp(`${home === '/' ? '/' : '/ar'}#${id}$`));
      await settled(page);
      await expect(page.locator(id === 'faq' ? '#hm-faq' : `#${id}`)).toBeInViewport({ ratio: 1 });
    }
    await ctx.close();
  });

  test(`b. ${lang}: the home page has the footer of 14 links in 4 groups; a phone's player pill never lies over it`, async ({ browser }) => {
    const ctx = await browser.newContext({ ...PHONE, deviceScaleFactor: 2 });
    await stubTry(ctx);
    const page = await ctx.newPage();
    const f = FOOT[lang];
    await open(page, f.home);
    const foot = page.locator('footer.ld-foot');
    await expect(foot).toHaveCount(1);
    await expect(foot.locator('.ld-foot-group')).toHaveCount(4);
    await expect(foot.locator('.ld-foot-group a')).toHaveCount(14);
    if (f.links) await expect(foot.locator('.ld-foot-group a')).toHaveText([...f.links]);
    if (f.groups) await expect(foot.locator('.ld-foot-group > :first-child')).toHaveText([...f.groups]);
    // the old footer's long list of "Made for" pages is not on the home page
    await expect(foot.locator('a[href*="/make/"]')).toHaveCount(0);
    await expect(foot.locator(`a[href="${lang === 'ar' ? '/ar' : ''}/make"]`)).toHaveCount(1);
    // the same footer as any other page
    const other = await ctx.newPage();
    await other.goto(`${lang === 'ar' ? '/ar' : ''}/pricing`);
    expect(await foot.locator('.ld-foot-group a').evaluateAll((as) => as.map((a) => a.getAttribute('href'))))
      .toEqual(await other.locator('footer.ld-foot .ld-foot-group a').evaluateAll((as) => as.map((a) => a.getAttribute('href'))));
    await other.close();

    // the orb plays: past the first view the pill is there
    const play = page.locator('[data-orb-go]');
    await play.click();
    await expect(play).toHaveAttribute('data-playing', 'true');
    const mini = page.locator('[data-mini]');
    await page.evaluate(() => window.scrollTo({ top: document.querySelector('.ld-hero')!.getBoundingClientRect().bottom + scrollY, behavior: 'instant' }));
    await expect(mini).toBeVisible();
    // at the end of the page the pill is still there, and covers none of the footer's links or words
    const covered = () => page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('[data-mini]')!;
      if (el.hidden) return ['(no pill)'];
      const m = el.getBoundingClientRect();
      if (!m.width || !m.height) return ['(no pill)'];
      return Array.from(document.querySelectorAll<HTMLElement>('.ld-foot a, .ld-foot b, .ld-foot h2, .ld-foot h3, .ld-foot p, .ld-foot-copy, .ld-foot-group > :first-child')).filter((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && !(r.right <= m.left || r.left >= m.right || r.bottom <= m.top || r.top >= m.bottom);
      }).map((e) => (e.textContent ?? '').trim().slice(0, 40));
    });
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
    await expect(mini).toBeVisible();
    await expect.poll(covered).toEqual([]);
    // the last line of the footer is on the screen, above the pill
    await expect(foot.locator('.ld-foot-copy')).toBeInViewport({ ratio: 1 });
    // at the very end every link of the footer can be tapped (nothing lies over its middle)
    const blocked = await foot.locator('a').evaluateAll((as) => as.filter((a) => {
      const r = a.getBoundingClientRect();
      if (r.bottom <= 0 || r.top >= innerHeight) return false;
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !(top && (a.contains(top) || top.contains(a)));
    }).map((a) => a.textContent));
    expect(blocked).toEqual([]);
    await ctx.close();
  });
}

// ---------- c. the kept track and the question ----------
const question = (page: Page) => page.getByRole('heading', { level: 1, name: 'What do you want to hear?' });
const projectsOf = async (email: string) => prodSql('select p.name, p.code from projects p join users u on u.id = p.owner_id where u.email = $1 and p.trashed_at is null order by p.created_at', [email]);

test.describe('c. Keep my track, then the app', () => {
  // room for these tracks and changes, and the seeded budgets again after (as homeChange.spec.ts)
  let budgets: { pool: string; daily_usd: string }[] = [];
  test.beforeAll(async () => {
    budgets = await prodSql(`select pool, daily_usd from daily_budgets where pool in ('visitor', 'global')`);
    await prodSql(`update daily_budgets set daily_usd = 50 where pool in ('visitor', 'global')`);
  });
  test.afterAll(async () => { for (const b of budgets) await prodSql('update daily_budgets set daily_usd = $2 where pool = $1', [b.pool, b.daily_usd]); });
  test.beforeEach(async () => { await prodSql(`delete from rate_limits where key like 'tryIp:%' or key like 'tryChangeIp:%'`); });

  /** A visitor makes a track with one tap, then uses the free change (Faster: the fake AI goes from 30 to 40 cycles a minute). */
  async function changedTrack(page: Page) {
    await page.goto('/');
    const box = page.locator('.ld-hero [data-try]');
    await expect(box).toHaveAttribute('data-try-ready', '');
    // (a track is made by its words and the button)
    await box.locator('textarea').fill('Lofi to study');
    await box.locator('.ld-make').click();
    const card = page.locator('[data-try-song]');
    await expect(card.getByText('Your track', { exact: true })).toBeVisible({ timeout: 30_000 });
    await card.getByRole('button', { name: 'Faster' }).click();
    await expect(card.locator('[data-change]')).toHaveAttribute('data-change-state', 'used', { timeout: 30_000 });
    const id = (await card.getAttribute('data-try-song'))!;
    await expect.poll(async () => (await prodSql('select changed_code from visitor_songs where id = $1', [id]))[0]?.changed_code ?? '', { timeout: 30_000 }).toContain('setcpm(40)');
    return { card, id };
  }
  /** The open track's code, as the code pane shows it (a laptop; the production build has no test hooks). */
  const editorCode = (page: Page) => expect.poll(async () => (await page.locator('.cm-content').first().textContent().catch(() => '')) ?? '', { timeout: 45_000 });

  test('a laptop, Google: the changed track opens as the person\'s track, with no question; New track asks it', async ({ browser }) => {
    const ctx = await browser.newContext({ ...LAPTOP, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    const { card, id } = await changedTrack(page);
    await card.getByRole('button', { name: 'Keep my track' }).click();
    const sheet = page.getByRole('dialog', { name: 'Keep your track' });
    await sheet.getByRole('link', { name: 'Continue with Google' }).click();
    await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
    const email = `r2-join-google-${Date.now()}@example.com`;
    await page.getByRole('textbox', { name: 'Email' }).fill(email);
    await page.getByRole('button', { name: 'Sign in as this person' }).click();
    // the app, with the changed track in the editor; the question never shows on the way
    let asked = false;
    const watch = setInterval(() => { void question(page).isVisible().then((v) => { asked ||= v; }, () => {}); }, 100);
    await editorCode(page).toContain('setcpm(40)');
    await expect(page.locator('.app')).toBeVisible();
    await page.waitForTimeout(1500);
    clearInterval(watch);
    expect(asked, 'the question showed over the kept track').toBe(false);
    await expect(question(page)).toHaveCount(0);
    await expect(page.locator('.start-page')).toHaveCount(0);
    const mine = await projectsOf(email);
    expect(mine).toHaveLength(1);
    expect(mine[0].code).toContain('setcpm(40)');
    expect(mine[0].name).toBe('Lofi to study');
    await expect.poll(async () => (await prodSql('select kept_by is not null as kept from visitor_songs where id = $1', [id]))[0].kept, { timeout: 30_000 }).toBe(true);
    // a reload: still the track, still one project
    await page.reload();
    await editorCode(page).toContain('setcpm(40)');
    await expect(question(page)).toHaveCount(0);
    expect(await projectsOf(email)).toHaveLength(1);
    // "New track" is where the question is asked, over the kept track; Cancel goes back to it
    const view = page.getByRole('dialog', { name: 'How do you want to work?' });
    if (await view.isVisible()) await view.getByRole('button').first().click();
    await page.getByRole('button', { name: 'New track', exact: true }).click();
    await expect(question(page)).toBeVisible();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(question(page)).toHaveCount(0);
    await editorCode(page).toContain('setcpm(40)');
    await ctx.close();
  });

  test('a phone, email code: the changed track opens in the chat screen, with no question', async ({ browser }) => {
    const ctx = await browser.newContext({ ...PHONE, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    const { card } = await changedTrack(page);
    await card.getByRole('button', { name: 'Keep my track' }).click();
    const sheet = page.getByRole('dialog', { name: 'Keep your track' });
    const email = `r2-join-code-${Date.now()}@example.com`;
    await sheet.getByRole('textbox', { name: 'Email' }).fill(email);
    const since = new Date();
    await sheet.getByRole('button', { name: 'Send code' }).click();
    await sheet.getByRole('textbox', { name: '6-digit code' }).fill(await signInCode(email, since));
    let asked = false;
    const watch = setInterval(() => { void question(page).isVisible().then((v) => { asked ||= v; }, () => {}); }, 100);
    await expect(page.locator('.phone-bar')).toBeVisible({ timeout: 45_000 });
    await expect(page.locator('.chat-title, .phone-bar')).toContainText(['Lofi to study']);
    await page.waitForTimeout(1500);
    clearInterval(watch);
    expect(asked, 'the question showed over the kept track').toBe(false);
    await expect(question(page)).toHaveCount(0);
    const mine = await projectsOf(email);
    expect(mine).toHaveLength(1);
    expect(mine[0].code).toContain('setcpm(40)');
    await ctx.close();
  });

  test('a new account with no kept track (the header\'s Sign in, after only looking at the home page) sees the question', async ({ browser }) => {
    for (const device of [LAPTOP, PHONE]) {
      const ctx = await browser.newContext({ ...device, reducedMotion: 'reduce' });
      const page = await ctx.newPage();
      await page.goto('/');
      await expect(page.locator('.ld-hero [data-try]')).toHaveAttribute('data-try-ready', '');
      await page.getByRole('link', { name: /Continue with Google/ }).first().click();
      await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
      const email = `r2-join-none-${device.viewport.width}-${Date.now()}@example.com`;
      await page.getByRole('textbox', { name: 'Email' }).fill(email);
      await page.getByRole('button', { name: 'Sign in as this person' }).click();
      await expect(question(page)).toBeVisible({ timeout: 30_000 });
      expect(await projectsOf(email)).toHaveLength(0);
      await ctx.close();
    }
  });
});
