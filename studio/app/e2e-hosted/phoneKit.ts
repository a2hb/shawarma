// What the phone specs share (mock v3): the phones, signing in, a track with a chat, and "can I really tap this?".
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices, webkit, type Browser, type BrowserContext, type BrowserType, type Locator, type Page } from '@playwright/test';
import { expect, openTracks } from './fixtures';
import { databaseUrl, oidcPort } from './env';
import { silenceContext } from '../e2e/silence';
import { en } from '../src/i18n/en';
import { ar } from '../src/i18n/ar';

type PgClient = { connect(): Promise<void>; query(sql: string, values?: unknown[]): Promise<{ rows: any[] }>; end(): Promise<void> };
const pg = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../server/package.json'))('pg') as { Client: new (o: { connectionString: string }) => PgClient };
export async function sql(text: string, values: unknown[] = []) {
  const c = new pg.Client({ connectionString: databaseUrl });
  await c.connect();
  try { return (await c.query(text, values)).rows; } finally { await c.end(); }
}

const strip = <T extends { defaultBrowserType?: unknown }>(d: T) => { const { defaultBrowserType: _bt, ...rest } = d; return rest; };
export interface Phone { name: string; type: BrowserType; device: object; args: string[] }
const CHROME_ARGS = ['--mute-audio', '--disable-audio-output', '--site-per-process', '--autoplay-policy=document-user-activation-required'];
export const PHONES: Phone[] = [
  { name: 'iPhone 13 (WebKit)', type: webkit, device: strip(devices['iPhone 13']), args: [] },
  { name: 'Android 360x640 (Chromium)', type: chromium, device: { viewport: { width: 360, height: 640 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: devices['Galaxy S8'].userAgent }, args: CHROME_ARGS },
];
export const LAPTOP: Phone = { name: 'Laptop 1280x800 (Chromium)', type: chromium, device: { viewport: { width: 1280, height: 800 } }, args: CHROME_ARGS };
export const LANGS = ['en', 'ar'] as const;
export type Lang = (typeof LANGS)[number];

/** A word of the catalogue in that language (plain strings only). */
export const word = (lang: Lang, key: keyof typeof en, vars: Record<string, string | number> = {}): string => {
  const m = (lang === 'ar' ? ar : en)[key] as string;
  return m.replace(/\{(\w+)\}/g, (_, n: string) => String(vars[n]));
};
export const home = (lang: Lang) => (lang === 'ar' ? '/ar' : '/');

/** A new context on this device (WebKit silenced: it ignores --mute-audio), signed in through the fake Google. */
export async function signedIn(browser: Browser, phone: Phone, baseURL: string | undefined, email: string) {
  const context = await browser.newContext({ ...phone.device, baseURL });
  await openTracks(context);   // a laptop's track list starts open, as for a person who opened it
  if (phone.type === webkit) await silenceContext(context);
  await context.addInitScript(() => {
    const w = window as unknown as { __cls: number; __long: number[]; __shifts: string[] };
    w.__cls = 0; w.__long = []; w.__shifts = [];
    // each shift with what moved (class and top before -> after), for the failure message
    const name = (n: Node | null) => (n instanceof Element ? `${n.tagName.toLowerCase()}.${Array.from(n.classList).join('.')}` : String(n?.nodeName));
    type Shift = PerformanceEntry & { hadRecentInput?: boolean; value?: number; sources?: { node: Node | null; previousRect: DOMRectReadOnly; currentRect: DOMRectReadOnly }[] };
    try {
      new PerformanceObserver((l) => {
        for (const e of l.getEntries() as Shift[]) {
          if (e.hadRecentInput) continue;
          w.__cls += e.value ?? 0;
          w.__shifts.push(`${Math.round(e.startTime)} ms ${(e.value ?? 0).toFixed(3)}: ${(e.sources ?? []).map((s) => `${name(s.node)} ${Math.round(s.previousRect.top)}->${Math.round(s.currentRect.top)} h${Math.round(s.previousRect.height)}->${Math.round(s.currentRect.height)}`).join(', ')}`);
        }
      }).observe({ type: 'layout-shift', buffered: true });
      new PerformanceObserver((l) => { for (const e of l.getEntries()) w.__long.push(Math.round(e.duration)); }).observe({ type: 'longtask', buffered: true });
    } catch { /* not in this browser */ }
  });
  // Free's free replies share one small daily budget, and these specs send many
  await sql(`update daily_budgets set daily_usd = 1000 where pool in ('free', 'global')`);
  const page = await context.newPage();
  await page.goto('/');
  await page.getByRole('link', { name: /Continue with Google/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('textbox', { name: 'Name' }).fill('Phone Tester');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
  await page.getByRole('heading', { name: 'What do you want to hear?', level: 1 }).or(page.locator('.app')).first().waitFor();
  return { context, page };
}

/** Back to the seeded budgets (migration 024), for the specs that test them. */
export const seededBudgets = () => sql(`update daily_budgets set daily_usd = case pool when 'free' then 1 else 5 end where pool in ('free', 'global')`);

/**
 * A new track of this account with this code (a chat seeded when given), opened fresh in the language. `visit: false`
 * only makes it: for a spec that opens it itself and looks at the FIRST open (a change found waiting in the seeded
 * chat is kept by itself on the first open; its review bar is not there on a second one).
 */
export async function openTrack(page: Page, lang: Lang, name: string, code: string, entries: ({ role: string } & Record<string, unknown>)[] = [], o: { visit?: boolean } = {}) {
  const made = await page.evaluate(async ([n, c]) => {
    const r = await fetch('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: n, code: c }) });
    return { ok: r.ok, body: await r.json() };
  }, [name, code] as const);
  expect(made.ok, JSON.stringify(made.body)).toBe(true);
  if (entries.length) {
    const row = (await sql('select id from projects where name = $1 order by created_at desc limit 1', [name]))[0];
    // a minute apart, the newest one now: after the track's first version (a change found waiting is kept by
    // itself only when nothing was saved since it was made; chat/land.ts)
    const base = Date.now() - (entries.length - 1) * 60_000;
    for (const [i, e] of entries.entries()) {
      const { role, ...rest } = e;
      const at = new Date(base + i * 60_000);
      await sql('insert into chat_entries (project_id, role, body, created_at) values ($1, $2, $3, $4)', [row.id, role, JSON.stringify({ at: at.toISOString(), ...rest }), at]);
    }
  }
  if (o.visit === false) return;
  await page.goto(home(lang));
  await page.locator('.app').waitFor();
}

/** Sends a message from the composer. */
export async function send(page: Page, text: string) {
  await page.locator('.composer textarea').fill(text);
  await page.locator('.composer .send-round').click();
}

/** Fully on screen, and a tap at its centre lands on it (nothing lies over it: not the runtime, not the keyboard's edge). */
export async function expectTappable(page: Page, target: Locator, what: string) {
  await expect(target, what).toBeVisible();
  await expect.poll(() => target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const vv = window.visualViewport;
    const [w, h] = [vv?.width ?? innerWidth, vv?.height ?? innerHeight];
    if (r.top < 0 || r.left < 0 || r.bottom > h + 0.5 || r.right > w + 0.5 || r.width === 0 || r.height === 0) return `off screen: ${Math.round(r.top)}..${Math.round(r.bottom)} of ${h}`;
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit === el || el.contains(hit) ? 'ok' : `covered by ${hit?.tagName}.${(hit as HTMLElement | null)?.className}`;
  }), what).toBe('ok');
}

/** Every element on screen that really scrolls, and those inside another one. */
export const scrollAreas = (page: Page) => page.evaluate(() => {
  const scrolls = (el: Element) => {
    const c = getComputedStyle(el);
    return (/(auto|scroll)/.test(c.overflowY) && el.scrollHeight > el.clientHeight + 2) || (/(auto|scroll)/.test(c.overflowX) && el.scrollWidth > el.clientWidth + 2);
  };
  const seen = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth && getComputedStyle(el).visibility !== 'hidden'; };
  const label = (el: Element) => (typeof (el as HTMLElement).className === 'string' && (el as HTMLElement).className) || el.tagName;
  const all = Array.from(document.querySelectorAll('body *')).filter((el) => scrolls(el) && seen(el));
  const nested = all.filter((el) => { for (let p = el.parentElement; p; p = p.parentElement) if (scrolls(p)) return true; return false; });
  return { areas: all.map(label), nested: nested.map(label) };
});

export const noSoundLayer = async (page: Page) => {
  await expect(page.locator('iframe.runtime-frame.unlock')).toHaveCount(0);
  await expect(page.locator('.unlock-note')).toBeHidden();
};

/** The kept change, played once more: the share row (chat/ShareLine.tsx) waits for it. */
export async function hearAgain(page: Page) {
  const play = page.locator('.review-bar .player-play:visible, .play-bar .player-play:visible, .player .player-play:visible').first();
  // a laptop in Code view has none of these; there the kept change plays by itself, and the row comes without a second play
  await expect(play.or(page.locator('.share-ask:not(.waiting)')).first()).toBeVisible({ timeout: 60_000 });
  if (!(await play.isVisible())) return;
  const on = () => play.evaluate((el) => el.classList.contains('on'));
  if (await on()) { await play.click(); await expect.poll(on).toBe(false); }
  await play.click();
}

/**
 * The day the owner has set every riyal price (billing/localPrice.ts SAR_PRICES has only Pro monthly and one track
 * today): the server's answers name the missing ones too. Without this a screen that shows a price with no riyal
 * amount is in dollars as a whole (landing/proPrices.ts localForAll). Only answers that already offer riyals change.
 */
export async function everyRiyalPrice(context: BrowserContext) {
  const all = { 'pro-month': 49, 'pro-year': 490, 'studio-month': 119, 'studio-year': 1190, 'topup-10': 39, 'topup-20': 79, track: 19 };
  const fill = (v: any): any => {
    if (v?.local?.currency === 'SAR') v.local.amounts = { ...all, ...v.local.amounts };
    if (v?.billing) fill(v.billing);
    return v;
  };
  await context.route(/\/api\/(pricing|me|billing\/status)(\?|$)/, async (route) => {
    try {
      const res = await route.fetch();
      if (!res.ok()) return await route.fulfill({ response: res });
      await route.fulfill({ response: res, json: fill(await res.json()) });
    } catch { /* the page went on to the checkout with this answer on its way: nobody waits for it */ }
  });
}
