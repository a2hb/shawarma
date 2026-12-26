// On the production server (the built app, /sw.js served by the server itself, push messages on with an e2e-only key
// pair): a. iPhone: after a kept change (not at its first moment: the share line has that), the install card with
// the two steps; "Show me where"; "Not now" closes it for good on this device; Arabic right to left; b. in-app
// browsers (TikTok) never see it; c. a laptop (Chromium): the one ask for messages; "Yes" opens the browser's
// permission (granted here), installs the worker and stores the subscription; a push delivered to the worker shows
// the message, and its tap opens the track; d. with the worker installed, the pages still come from the server: a
// new build loads at once. With INSTALL_SHOTS=<folder> it saves screenshots of each state.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from '@playwright/test';
import { prodDbName, prodDist, prodUrl } from './env';
import { expect, test } from './fixtures';
import { signedIn, word, type Lang, type Phone } from './phoneKit';

type PgClient = { connect(): Promise<void>; query(sql: string, values?: unknown[]): Promise<{ rows: any[] }>; end(): Promise<void> };
const pg = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../server/package.json'))('pg') as { Client: new (o: { connectionString: string }) => PgClient };
/** The production server's own database. */
async function prodSql(text: string, values: unknown[] = []) {
  const c = new pg.Client({ connectionString: `postgres://shawarma:shawarma@127.0.0.1:54329/${prodDbName}` });
  await c.connect();
  try { return (await c.query(text, values)).rows; } finally { await c.end(); }
}

const CHROME_ARGS = ['--mute-audio', '--disable-audio-output', '--site-per-process', '--autoplay-policy=document-user-activation-required'];
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const TIKTOK_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_34.1.0 JsSdk/2.0 NetType/WIFI Channel/App Store ByteLocale/en Region/SA';
const phone = (ua: string, height = 844): Phone => ({
  name: `Phone 390x${height}`, type: chromium, args: CHROME_ARGS,
  device: { viewport: { width: 390, height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: ua },
});
const LAPTOP: Phone = { name: 'Laptop 1440x900', type: chromium, args: CHROME_ARGS, device: { viewport: { width: 1440, height: 900 } } };
const CODE = 'setcpm(30)\ns("bd sd").gain(0.5)';
const CHANGED = 'setcpm(30)\ns("bd sd").gain(0.7)';

const shot = async (page: Page, name: string) => {
  const dir = process.env.INSTALL_SHOTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
};

let n = 0;
/** A track whose chat holds a finished change: the first open keeps it (the share line's moment); returns its slug. */
async function trackWithChange(page: Page, lang: Lang, name: string): Promise<string> {
  const made = await page.evaluate(async ([nm, c]) => {
    const r = await fetch('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: nm, code: c }) });
    return { ok: r.ok, body: await r.json() };
  }, [name, CODE] as const);
  expect(made.ok, JSON.stringify(made.body)).toBe(true);
  const row = (await prodSql('select id from projects where name = $1 order by created_at desc limit 1', [name]))[0].id as string;
  const now = Date.now();
  const entries = [
    { role: 'user', at: new Date(now - 60_000), body: { text: 'add a low oud' } },
    { role: 'proposal', at: new Date(now), body: { id: `e2e-install-${now}-${n++}`, lands: true, baseCode: CODE, code: CHANGED, summary: ['a low oud under the bass'] } },
  ];
  for (const e of entries) await prodSql('insert into chat_entries (project_id, role, body, created_at) values ($1, $2, $3, $4)', [row, e.role, JSON.stringify({ at: e.at.toISOString(), ...e.body }), e.at]);
  await page.goto(lang === 'ar' ? '/ar' : '/');
  await page.locator('.app').waitFor();
  return made.body.id as string;
}

/** The first open kept the change (its review bar); the next visit is the install card's moment. */
async function nextVisit(page: Page) {
  await expect(page.locator('.review-bar').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-app-ask]')).toHaveCount(0);
  await page.reload();
  await page.locator('.app').waitFor();
}

async function signIn(browser: Browser, p: Phone, email: string) {
  return signedIn(browser, p, prodUrl, email);
}

test('iPhone: the install card after a kept change, with the two steps; "Show me where"; "Not now" closes it for good', async ({ browser }) => {
  const { context, page } = await signIn(browser, phone(IPHONE_UA), `install-iphone-${Date.now()}@example.com`);
  try {
    await trackWithChange(page, 'en', 'Desert night drive');
    await nextVisit(page);
    const card = page.locator('[data-app-ask="install"]');
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect(card).toHaveAttribute('data-way', 'ios');
    await expect(card.getByText(word('en', 'chat.install.title'))).toBeVisible();
    // messages are on at this server, and an installed iPhone app can take them: the card says so
    await expect(card.locator('p').first()).toHaveText(`${word('en', 'chat.install.line')} ${word('en', 'chat.install.news')}`);
    await expect(card.locator('.app-ask-steps li')).toHaveCount(2);
    await expect(card.locator('.app-ask-steps li').first()).toContainText('in your browser');
    await expect(card.locator('.app-ask-steps li').first().locator('svg')).toHaveCount(1);
    await expect(card.locator('.app-ask-steps li').nth(1)).toHaveText(word('en', 'chat.install.step2'));
    // over the text box, the box still in view; the phone's ideas make room for it
    const box = await page.locator('.composer-box').boundingBox();
    const c = await card.boundingBox();
    expect(c!.y + c!.height).toBeLessThanOrEqual(box!.y + 1);
    expect(box!.y + box!.height).toBeLessThanOrEqual(844);
    await expect(page.locator('.ideas')).toHaveCount(0);
    await shot(page, 'install-card-iphone-390');
    await card.getByRole('button', { name: word('en', 'chat.install.showWhere') }).click();
    await expect(card.locator('[data-where]')).toBeVisible();
    await shot(page, 'install-card-iphone-where-390');
    await card.getByRole('button', { name: word('en', 'chat.install.notNow') }).click();
    await expect(page.locator('[data-app-ask]')).toHaveCount(0);
    await expect(page.locator('.ideas')).toBeVisible();
    // shown once on this device: never again, and no ask for messages in Safari (it cannot take them)
    await page.reload();
    await page.locator('.app').waitFor();
    await page.waitForTimeout(1500);
    await expect(page.locator('[data-app-ask]')).toHaveCount(0);
  } finally { await context.close(); }
});

test('iPhone in Arabic: the card right to left', async ({ browser }) => {
  const { context, page } = await signIn(browser, phone(IPHONE_UA), `install-ar-${Date.now()}@example.com`);
  try {
    await trackWithChange(page, 'ar', 'ليل الصحراء');
    await nextVisit(page);
    const card = page.locator('[data-app-ask="install"]');
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect(card.getByText(word('ar', 'chat.install.title'))).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.dir)).toBe('rtl');
    // the Arabic page names its own manifest
    expect(await page.evaluate(() => document.querySelector('link[rel="manifest"]')?.getAttribute('href'))).toBe('/manifest.ar.webmanifest');
    const icon = await card.locator('.app-ask-top img').boundingBox();
    const title = await card.locator('.app-ask-top strong').boundingBox();
    expect(icon!.x).toBeGreaterThan(title!.x);   // the icon at the start, on the right
    await shot(page, 'install-card-iphone-ar-390');
  } finally { await context.close(); }
});

test('in an in-app browser (TikTok) neither card ever shows', async ({ browser }) => {
  // signed in in a real browser first (TikTok's browser gets the email code, not Google), then the same session in TikTok's
  const first = await signIn(browser, phone(IPHONE_UA), `install-tiktok-${Date.now()}@example.com`);
  const state = await first.context.storageState();
  await first.context.close();
  const context = await browser.newContext({ ...phone(TIKTOK_UA).device, baseURL: prodUrl, storageState: { cookies: state.cookies, origins: [] } });
  const page = await context.newPage();
  await page.goto('/');
  try {
    await trackWithChange(page, 'en', 'TikTok track');
    await expect(page.getByText('add a low oud').first()).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(3000);
    await page.reload();
    await expect(page.locator('.composer-box')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('add a low oud').first()).toBeVisible();
    await page.waitForTimeout(3000);
    await expect(page.locator('[data-app-ask]')).toHaveCount(0);
  } finally { await context.close(); }
});

test('laptop: the one ask for messages; yes stores the subscription; a push shows the message and its tap opens the track; a new build still loads', async ({ browser }) => {
  const email = `install-push-${Date.now()}@example.com`;
  const { context, page } = await signIn(browser, LAPTOP, email);
  try {
    await context.grantPermissions(['notifications']);
    // headless Chromium always reads Notification.permission as "denied" (a granted browser reads "granted" only in its
    // Permissions API): the page sees what a real browser shows, "default" until the browser's own prompt is answered yes
    await context.addInitScript(() => {
      const w = window as unknown as { __asked: number };
      w.__asked = 0;
      // (the answer stays for the tab, as a browser keeps it)
      Object.defineProperty(Notification, 'permission', { configurable: true, get: () => (sessionStorage.getItem('e2e-permission') ?? 'default') as NotificationPermission });
      Notification.requestPermission = async () => { w.__asked += 1; sessionStorage.setItem('e2e-permission', 'granted'); return 'granted'; };
    });
    // headless Chromium has no push service to subscribe at: the browser's subscribe answers with a stand-in subscription
    // at Google's address (the server stores it like any other, and never sends to it here)
    await context.addInitScript(() => {
      const p256dh = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
      const auth = 'BTBZMqHH6r4Tts7J_aSIgg';
      const endpoint = 'https://fcm.googleapis.com/fcm/send/e2e-install-app';
      const KEY = 'e2e-stand-in-subscription';
      // the stand-in lives as long as the tab, like a real subscription across page loads
      const standIn = () => ({
        endpoint, expirationTime: null, toJSON: () => ({ endpoint, expirationTime: null, keys: { p256dh, auth } }),
        unsubscribe: async () => { sessionStorage.removeItem(KEY); return true; },
      }) as unknown as PushSubscription;
      const real = PushManager.prototype.subscribe;
      PushManager.prototype.subscribe = async function (this: PushManager, o?: PushSubscriptionOptionsInit) {
        try { return await real.call(this, o); } catch { sessionStorage.setItem(KEY, '1'); return standIn(); }
      };
      const getReal = PushManager.prototype.getSubscription;
      PushManager.prototype.getSubscription = async function (this: PushManager) {
        return sessionStorage.getItem(KEY) ? standIn() : getReal.call(this);
      };
    });
    const slug = await trackWithChange(page, 'en', 'Laptop push track');
    await nextVisit(page);
    const ask = page.locator('[data-app-ask="push"]');
    await expect(ask).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-app-ask="install"]')).toHaveCount(0);
    await expect(ask.getByText(word('en', 'chat.pushAsk.title'))).toBeVisible();
    await expect(ask.getByText(word('en', 'chat.pushAsk.friend'))).toBeVisible();
    await expect(ask.getByText(word('en', 'chat.pushAsk.free'))).toBeVisible();
    // nothing was asked of the browser yet: no permission prompt and no worker before the yes
    expect(await page.evaluate(() => (window as unknown as { __asked: number }).__asked)).toBe(0);
    expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
    await shot(page, 'push-ask-laptop-1440');
    await ask.getByRole('button', { name: word('en', 'chat.pushAsk.yes') }).click();
    await expect(ask).toHaveCount(0, { timeout: 30_000 });
    expect(await page.evaluate(() => (window as unknown as { __asked: number }).__asked)).toBe(1);
    // the worker is installed at /sw.js, and the server has this device
    const reg = await page.evaluate(async () => { const r = await navigator.serviceWorker.ready; return { scope: r.scope, script: r.active?.scriptURL ?? '' }; });
    expect(reg).toEqual({ scope: `${prodUrl}/`, script: `${prodUrl}/sw.js` });
    const rows = await prodSql(`select s.endpoint, s.ua_family, s.time_zone from push_subscriptions s join users u on u.id = s.user_id where u.email = $1`, [email]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ endpoint: 'https://fcm.googleapis.com/fcm/send/e2e-install-app', ua_family: 'chrome' });
    // the worker's script carries its own policy
    const sw = await page.request.get('/sw.js');
    expect(sw.headers()['content-security-policy']).toContain("connect-src 'self'");
    expect(await sw.text()).not.toMatch(/addEventListener\(\s*['"]fetch/);

    // a push to the worker (as the push service delivers one): the message shows. Headless Chromium has no notification
    // centre (showNotification refuses there), so the worker's showNotification is recorded instead of drawn
    const worker = context.serviceWorkers().find((w) => w.url() === `${prodUrl}/sw.js`) ?? await context.waitForEvent('serviceworker');
    await worker.evaluate(() => {
      const g = self as unknown as { __shown: { title: string; options: NotificationOptions }[] };
      g.__shown = [];
      ServiceWorkerRegistration.prototype.showNotification = async function (title: string, options: NotificationOptions = {}) { g.__shown.push({ title, options }); };
    });
    const cdp = await context.newCDPSession(page);
    const regs = new Promise<string>((resolve) => cdp.on('ServiceWorker.workerRegistrationUpdated', (e: { registrations: { registrationId: string; scopeURL: string; isDeleted: boolean }[] }) => {
      const r = e.registrations.find((x) => x.scopeURL === `${prodUrl}/` && !x.isDeleted);
      if (r) resolve(r.registrationId);
    }));
    await cdp.send('ServiceWorker.enable');
    const registrationId = await regs;
    const message = { title: 'Your track was changed', body: 'A friend changed “Laptop push track” and sent it back. Hear before and after.', url: `/open?song=${slug}`, tag: 'friend', lang: 'en', id: 1 };
    await cdp.send('ServiceWorker.deliverPushMessage', { origin: prodUrl, registrationId, data: JSON.stringify(message) });
    await expect.poll(() => worker.evaluate(() => (self as unknown as { __shown: { title: string; options: NotificationOptions }[] }).__shown.map((x) => ({ title: x.title, body: x.options.body, data: x.options.data }))), { timeout: 15_000 })
      .toEqual([{ title: message.title, body: message.body, data: { url: message.url, id: 1 } }]);
    // its tap (the notification's click in the worker, with the message's data): this open page opens the track
    await page.goto('/');
    await page.locator('.app').waitFor();
    await worker.evaluate((data) => {
      const e = new Event('notificationclick') as Event & { notification: unknown };
      e.notification = { data, close: () => {} };
      self.dispatchEvent(e);
    }, { url: message.url, id: 1 });
    await expect(page).toHaveURL(`${prodUrl}/open?song=${slug}`, { timeout: 15_000 });

    // d. a new build, with the worker installed: the next load gets it straight from the server (no worker cache)
    const index = path.join(prodDist, 'index.html');
    const before = fs.readFileSync(index, 'utf8');
    try {
      fs.writeFileSync(index, before.replace('<title>', '<meta name="e2e-build" content="next" /><title>'));
      const res = await page.goto('/');
      expect(res!.fromServiceWorker()).toBe(false);
      expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
      expect(await page.locator('meta[name="e2e-build"]').getAttribute('content')).toBe('next');
      await page.locator('.app').waitFor();
    } finally {
      fs.writeFileSync(index, before);
    }

    // Settings: the two switches and "Turn off here"; turning off removes the device here and at the server
    await page.locator('.account-button').click();
    await page.locator('.account-panel').getByRole('button', { name: 'Settings', exact: true }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' }).locator('[data-push-settings]');
    await settings.scrollIntoViewIfNeeded();
    await expect(settings.getByRole('switch', { name: word('en', 'studio.push.friend') })).toBeChecked();
    await expect(settings.getByRole('switch', { name: word('en', 'studio.push.free') })).toBeChecked();
    await expect(settings.getByText(word('en', 'studio.push.onHere'))).toBeVisible();
    await shot(page, 'push-settings-laptop-1440');
    await settings.getByRole('switch', { name: word('en', 'studio.push.free') }).click();
    await expect.poll(async () => (await prodSql('select push_free from users where email = $1', [email]))[0].push_free).toBe(false);
    await settings.getByRole('button', { name: word('en', 'studio.push.offHere') }).click();
    await expect(settings.getByRole('button', { name: word('en', 'studio.push.onHereButton') })).toBeVisible();
    await expect.poll(async () => (await prodSql(`select 1 from push_subscriptions s join users u on u.id = s.user_id where u.email = $1`, [email])).length).toBe(0);
  } finally { await context.close(); }
});

test('Android phone without the install offer: the ask for messages over the text box, right to left in Arabic too', async ({ browser }) => {
  for (const lang of ['en', 'ar'] as const) {
    const { context, page } = await signIn(browser, phone(ANDROID_UA), `install-android-${lang}-${Date.now()}@example.com`);
    try {
      await context.addInitScript(() => {
        Object.defineProperty(Notification, 'permission', { configurable: true, get: () => 'default' });
      });
      await trackWithChange(page, lang, lang === 'ar' ? 'ليل الصحراء' : 'Desert night drive');
      await nextVisit(page);
      const ask = page.locator('[data-app-ask="push"]');
      await expect(ask).toBeVisible({ timeout: 30_000 });
      await expect(ask.getByText(word(lang, 'chat.pushAsk.title'))).toBeVisible();
      const box = await page.locator('.composer-box').boundingBox();
      const c = await ask.boundingBox();
      expect(c!.y + c!.height).toBeLessThanOrEqual(box!.y + 1);
      await shot(page, `push-ask-android-${lang}-390`);
      await ask.getByRole('button', { name: word(lang, 'chat.pushAsk.notNow') }).click();
      await expect(ask).toHaveCount(0);
    } finally { await context.close(); }
  }
});
