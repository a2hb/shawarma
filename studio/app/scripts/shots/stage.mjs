// One screen's stage: a fresh browser context at one size, in one language, and what the screens need to set themselves
// up (an account with tracks, the server's database, the app's own words). Every shot has its own account, so shots can
// run side by side and in any order.
import { watchShifts } from './measure.mjs';

export const CHROME_ARGS = ['--mute-audio', '--disable-audio-output', '--site-per-process', '--autoplay-policy=document-user-activation-required'];
const NAME = 'Sam Rivers';
/** This screen does not exist at this size or in this state; the reason goes in the index. */
export class NotHere extends Error {}

let serial = 0;
const unique = () => `${Date.now().toString(36)}${(serial++).toString(36)}`;

export async function openStage({ browser, look, lang, target, db }) {
  const base = target.env.prodUrl;
  const context = await browser.newContext({
    baseURL: base, viewport: { width: look.width, height: look.height }, deviceScaleFactor: look.scale, isMobile: look.isMobile, hasTouch: look.touch,
    ...(look.userAgent ? { userAgent: look.userAgent } : {}), colorScheme: look.theme, reducedMotion: 'reduce', timezoneId: 'Europe/London', locale: lang === 'ar' ? 'ar-SA' : 'en-US',
  });
  context.setDefaultTimeout(12_000);
  context.setDefaultNavigationTimeout(30_000);
  await context.addInitScript(watchShifts);
  if (look.engine === 'webkit') await context.addInitScript(target.silenceAudio);   // it ignores --mute-audio
  const page = await context.newPage();
  const errors = [];
  const note = (kind, text) => { if (errors.length < 60) errors.push({ kind, text: String(text).replace(/\s+/g, ' ').slice(0, 300) }); };
  page.on('pageerror', (e) => note('exception', e.message));
  page.on('console', (m) => { if (m.type() === 'error') note(m.text().startsWith('[Report Only]') ? 'report-only' : 'console', `${m.text()}${m.location().url ? ` (${m.location().url.replace(base, '')})` : ''}`); });
  page.on('response', (r) => { if (r.status() >= 400) note('response', `${r.status()} ${r.request().method()} ${r.url().replace(base, '')}`); });

  const { sql } = db;
  const t = (key, vars = {}) => {
    const m = target.words[lang][key] ?? target.words.en[key];
    if (typeof m !== 'string') throw new Error(`no words for ${key}`);
    return m.replace(/\{(\w+)\}/g, (_, n) => String(vars[n]));
  };
  const at = (path = '/') => (lang === 'ar' ? (path === '/' ? '/ar' : `/ar${path}`) : path);
  const api = async (method, url, data) => {
    const r = await context.request.fetch(url, { method, headers: { origin: base }, ...(data === undefined ? {} : { data }) });
    if (!r.ok()) throw new Error(`${method} ${url}: ${r.status()} ${(await r.text()).slice(0, 200)}`);
    return r.headers()['content-type']?.includes('json') ? r.json() : null;
  };
  /** Signs in through the fake Google, with no page. */
  const signIn = async (email, name = NAME) => {
    const form = await context.request.get('/auth/google');
    const action = /action="([^"]+)"/.exec(await form.text())?.[1];
    if (!action) throw new Error(`no sign-in form at ${form.url()} (${form.status()})`);
    const r = await context.request.post(new URL(action, form.url()).href, { form: { email, name, email_verified: '1', action: 'allow' } });
    if (!r.url().startsWith(base)) throw new Error(`sign-in ended at ${r.url()} (${r.status()})`);
  };
  const projectId = async (userId, name) => (await sql('select id from projects where owner_id = $1 and name = $2 order by created_at desc limit 1', [userId, name]))[0].id;
  /**
   * A new account. plan: free | pro | studio; subscription: columns to change on it; usedReplies: Free's changes used;
   * usedUsd: the plan's allowance used; view: 'player' | 'code' | null (never asked); tracks: [{ name, code, chat, daysAgo }], the last one opens.
   */
  const account = async ({ plan = 'free', subscription = {}, usedReplies, usedUsd, view = 'player', tracks = [], name = NAME } = {}) => {
    const email = `sam.${unique()}@example.com`;
    await signIn(email, name);
    const [{ id }] = await sql('select id from users where email = $1', [email]);
    if (plan !== 'free') {
      // a paid month is a calendar month, as Polar's: 30 days would show one renewal date here and another on the meter
      const start = ago(9);
      const monthAfter = (d) => { const e = new Date(d); e.setUTCMonth(e.getUTCMonth() + 1); return typeof d === 'string' ? e.toISOString() : e; };
      const sub = { plan, status: 'active', polar_customer_id: `cus_${unique()}`, polar_subscription_id: `sub_${unique()}`, billing_interval: 'month', current_period_start: start, current_period_end: monthAfter(start), ...subscription };
      const keys = Object.keys(sub);
      await sql(`insert into subscriptions (user_id, ${keys.join(', ')}) values ($1, ${keys.map((_, i) => `$${i + 2}`).join(', ')}) on conflict (user_id) do update set ${keys.map((k) => `${k} = excluded.${k}`).join(', ')}`, [id, ...Object.values(sub)]);
    }
    if (view) await api('PUT', '/api/view', { showCode: view === 'code' });
    const made = [];
    for (const [i, tr] of tracks.entries()) {
      const p = await api('POST', '/api/projects', { name: tr.name, code: tr.code });
      const pid = await projectId(id, tr.name);
      made.push({ slug: p.id, id: pid, name: tr.name });
      if (tr.chat?.length) {
        const start = Date.now() - (tr.chat.length - 1) * 60_000;
        for (const [k, e] of tr.chat.entries()) {
          const { role, ...rest } = e; const when = new Date(start + k * 60_000);
          await sql('insert into chat_entries (project_id, role, body, created_at) values ($1, $2, $3, $4)', [pid, role, JSON.stringify({ at: when.toISOString(), ...rest }), when]);
        }
      }
      if (i < tracks.length - 1) await sql('update projects set updated_at = $2 where id = $1', [pid, ago(tr.daysAgo ?? tracks.length - 1 - i)]);
    }
    if (usedReplies !== undefined) await sql('update users set free_taste_replies = $2, free_taste_week = date_trunc(\'week\', now() at time zone \'utc\')::date where id = $1', [id, usedReplies]);
    if (usedUsd !== undefined) await sql(`insert into usage_events (user_id, project_id, model, input_tokens, output_tokens, cost_usd, created_at) values ($1, $2, 'claude-e2e', 1000, 1000, $3, now() - interval '1 day')`, [id, made[0]?.id ?? null, usedUsd]);
    return { id, email, tracks: made, last: made.at(-1) };
  };
  /** Opens the studio and waits for it (the question screen, or the app with its track). */
  const studio = async (path = '/') => {
    await page.goto(at(path));
    await page.locator('.start-page, .app').first().waitFor();
    if (await page.locator('.app').count()) await page.locator('.composer, .welcome-back, .chat-limit').first().waitFor();
    await page.waitForFunction(() => !document.querySelector('.loading'), null, { timeout: 8000 }).catch(() => {});
  };
  const phone = look.width <= 700 || look.height <= 500;
  const tap = (sel, o = {}) => (typeof sel === 'string' ? page.locator(sel).first() : sel.first()).click(o);
  /** The laptop's More menu (Code, Sounds, History, Downloads, Log), by its words. */
  const more = async (key) => { await tap('.more-button'); await tap(page.locator('.more-list .more-item').filter({ has: page.locator('strong', { hasText: t(key) }) })); };
  /** The phone's ⋯ list, by its words. */
  const actions = async (key) => { await tap(page.locator('.composer .play-bar-more, .composer [aria-haspopup=dialog].phone-round')); await page.locator('.action-sheet').waitFor(); if (key) await tap(page.locator('.action-sheet-item', { hasText: t(key) })); };
  /** The account's menu: at the foot of My tracks on a phone, at the top of the track panel on a laptop. */
  const accountMenu = async (key) => {
    if (phone) { await tap('.phone-bar .phone-round'); await tap('.phone-tracks .account-button'); } else await tap('.work-head .account-button');
    await page.locator('.account-panel').waitFor();
    if (key) await tap(page.locator('.account-panel .account-item', { hasText: t(key) }));
  };
  return {
    page, context, look, lang, base, phone, narrow: !phone && look.width < 1100, errors, target,
    sql, t, at, api, signIn, account, studio, tap, more, actions, accountMenu,
    go: (path) => page.goto(at(path)),
    close: () => context.close(),
  };
}

export const ago = (days) => new Date(Date.now() - days * 864e5);

/** Everything still: fonts in, pictures in, no spinner of the page's own, the network quiet for a moment. */
export async function settle(page) {
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await page.waitForLoadState('networkidle', { timeout: 2500 }).catch(() => {});
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => { const d = a.effect?.getComputedTiming(); return a.playState === 'running' && d && Number.isFinite(d.endTime) && a.timeline === document.timeline; }).map((a) => Promise.race([a.finished.catch(() => {}), new Promise((r) => setTimeout(r, 1200))])))).catch(() => {});
  await page.waitForTimeout(150);
}
