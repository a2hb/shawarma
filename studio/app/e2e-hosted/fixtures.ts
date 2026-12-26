// The hosted specs' `test`: a new account is asked once how it wants to see songs (player/ViewChoice);
// these specs work in the code view, so the question is answered "Show the code" whenever it shows up,
// on every page they open (the default one, browser.newPage, browser.newContext().newPage).
// e2e-hosted/view.spec.ts covers the question itself with the plain Playwright test.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base, expect, type BrowserContext, type Page } from '@playwright/test';
import { databaseUrl, prodDbName } from './env';

// Every spec signs in from one address (127.0.0.1), and the server allows 30 sign-ins in 10 minutes per address (its
// own limit, 'signIn:<address>' in rate_limits): run late in the suite, any spec tripped it (money, view, iphoneNine
// were hit). ONE place for all specs: before every test the count is zero again, in both hosted servers' databases
// (the dev server's and the production build's). No spec clears it itself. The same for the track pages' own limit
// (300 in 10 minutes per address, 'songPage:<address>'): the share specs together load more than that from one
// address when no 10-minute window boundary falls between them. `plainTest` is the plain Playwright test with only
// this; `test` below adds the view question and the experiment's side.
type PgClient = { connect(): Promise<void>; query(sql: string, values?: unknown[]): Promise<{ rows: unknown[] }>; end(): Promise<void> };
const pg = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../server/package.json'))('pg') as { Client: new (o: { connectionString: string }) => PgClient };
const SIGN_IN_DBS = [databaseUrl, databaseUrl.replace(/\/[^/]+$/, `/${prodDbName}`)];
export async function clearSignIns() {
  for (const connectionString of SIGN_IN_DBS) {
    const c = new pg.Client({ connectionString });
    await c.connect();
    try { await c.query(`delete from rate_limits where key like 'signIn:%' or key like 'songPage:%'`); } finally { await c.end(); }
  }
}
// eslint-disable-next-line no-empty-pattern
const roomTest = base.extend<{ signInRoom: void }>({ signInRoom: [async ({}, use) => { await clearSignIns(); await use(); }, { auto: true }] });
/** The track list starts open on a laptop: what every spec but the panels' own expects. */
export const openTracks = (c: BrowserContext) => c.addInitScript(() => { try { if (!localStorage.getItem('shawarma.tracksOpen')) localStorage.setItem('shawarma.tracksOpen', '1'); } catch { /* no storage */ } });
// `tracksOpen: false`: a fresh browser, as a person's first visit (twoPanels.spec.ts, view.spec.ts)
// set before any context of a test is made (an auto fixture runs first): the browser's own newContext reads it
let tracksByDefault = true;
export const plainTest = roomTest.extend<{ tracksOpen: boolean; tracksMode: void }, object>({
  tracksOpen: [true, { option: true }],
  tracksMode: [async ({ tracksOpen }, use) => { tracksByDefault = tracksOpen; await use(); tracksByDefault = true; }, { auto: true }],
  context: async ({ context, tracksOpen }, use) => { if (tracksOpen) await openTracks(context); await use(context); },
  // the browsers a spec opens itself (browser.newContext / newPage) start with the list open too
  browser: [async ({ browser }, use) => {
    const newContext = browser.newContext.bind(browser);
    const newPage = browser.newPage.bind(browser);
    browser.newContext = async (o) => { const c = await newContext(o); if (tracksByDefault) await openTracks(c); return c; };
    browser.newPage = async (o) => { const p = await newPage(o); if (tracksByDefault) await openTracks(p.context()); return p; };
    await use(browser);
  }, { scope: 'worker' }],
});

// The running experiment (public/x.js) puts each visitor on side A or B at random: the specs see side A unless
// they choose a side themselves (their own init script, which runs after this one)
const experiment = fs.readFileSync(new URL('../public/x.js', import.meta.url), 'utf8').match(/var EXPERIMENT = \{ id: '([^']+)'/)?.[1];
async function pinSideA(c: BrowserContext) {
  // A laptop opens on two panels with the track list closed behind "Tracks". These specs reach tracks, the account's
  // foot and New track through the list, so it starts open, as for a person who opened it (twoPanels.spec.ts and
  // view.spec.ts use the plain test: a fresh browser)
  await openTracks(c);
  if (!experiment) return;
  await c.addInitScript((key) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, 'a'); } catch { /* no storage */ } }, `shawarma-x-${experiment}`);
}

const handled = new WeakSet<Page>();
export async function answerViewQuestion(page: Page) {
  if (handled.has(page)) return;
  handled.add(page);
  await page.addLocatorHandler(page.getByRole('dialog', { name: 'How do you want to work?' }), async (d) => {
    await d.getByRole('button', { name: /Show me the code/ }).click();
  });
}

export const test = plainTest.extend<object, object>({
  page: async ({ page }, use) => {
    await answerViewQuestion(page);
    await use(page);
  },
  context: async ({ context }, use) => {
    await pinSideA(context);
    context.on('page', (p) => void answerViewQuestion(p));
    await use(context);
  },
  browser: [async ({ browser }, use) => {
    const newContext = browser.newContext.bind(browser);
    const newPage = browser.newPage.bind(browser);
    browser.newContext = async (o) => {
      const c = await newContext(o);
      await pinSideA(c);
      c.on('page', (p) => void answerViewQuestion(p));
      return c;
    };
    browser.newPage = async (o) => {
      const p = await newPage(o);
      await pinSideA(p.context());
      await answerViewQuestion(p);
      return p;
    };
    await use(browser);
  }, { scope: 'worker' }],
});
export { expect };
export type { Page, APIRequestContext, Browser, BrowserContext, Locator } from '@playwright/test';
