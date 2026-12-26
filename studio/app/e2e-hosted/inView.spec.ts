// What a person must reach is on the screen, whole, at every size: the message box and Send whatever stands over them
// (the install card, the "/" menu, the weekly limit card), and Allow and Cancel of a connector's question. Small and
// sideways phones, tablets and a small laptop, in English and Arabic. The list, the cards and the menus give way.
import { chromium, webkit, type Page } from '@playwright/test';
import { publicUrl } from './env';
import { expect, plainTest as test } from './fixtures';
import { home, LANGS, openTrack, signedIn, sql, type Lang, type Phone } from './phoneKit';
import { launch } from '../e2e/browsers';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
const touch = (width: number, height: number, userAgent: string): Phone => ({ name: `${width}x${height}`, type: webkit, args: [], device: { viewport: { width, height }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, userAgent } });
const SIZES: Phone[] = [
  touch(320, 568, IPHONE), touch(844, 390, IPHONE), touch(820, 1180, IPAD), touch(1180, 820, IPAD),
  { name: '1280x720', type: chromium, args: ['--mute-audio', '--disable-audio-output', '--site-per-process', '--autoplay-policy=document-user-activation-required'], device: { viewport: { width: 1280, height: 720 } } },
];
const CODE = 'setcpm(30)\nstack(s("bd sd"), note("c2 g1").s("sawtooth"))';
const KEPT = CODE.replace('bd sd', 'bd sd hh');

/** Each of these is whole on the screen: inside the window, and cut by none of the boxes around it. */
async function whole(page: Page, state: string, targets: string[]) {
  for (const sel of targets) {
    await expect(page.locator(sel).first(), `${state}: ${sel}`).toBeVisible();
    await expect.poll(() => page.locator(sel).first().evaluate((el) => {
      const r = el.getBoundingClientRect();
      const cut = (what: string, t: number, b: number, l: number, e: number) => (r.top < t - 1 || r.bottom > b + 1 || r.left < l - 1 || r.right > e + 1 ? `${Math.round(r.top)}..${Math.round(r.bottom)} cut by ${what} ${Math.round(t)}..${Math.round(b)}` : null);
      if (r.width < 8 || r.height < 8) return 'no size';
      const bad = cut('the window', 0, innerHeight, 0, innerWidth);
      if (bad) return bad;
      for (let p = el.parentElement; p; p = p.parentElement) {
        if (getComputedStyle(p).overflowY === 'visible') continue;
        const b = p.getBoundingClientRect();
        const c = cut(`.${p.className}`, b.top, b.bottom, b.left, b.right);
        if (c) return c;
      }
      const hit = document.elementFromPoint(r.left + r.width / 2, r.bottom - 4);
      return hit && (el.contains(hit) || hit.contains(el)) ? 'whole' : `covered by .${(hit as HTMLElement | null)?.className}`;
    }), `${state}: ${sel}`).toBe('whole');
  }
}
const BOX = ['.composer-box', '.composer .send-round, .composer .btn.send'];

async function keptTrack(page: Page, lang: Lang) {
  // the player, not the question how to work
  await page.evaluate(() => fetch('/api/view', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ showCode: false }) }));
  await openTrack(page, lang, 'Desert night drive', CODE, [
    { role: 'user', text: 'A steady beat with deep bass for a long drive' }, { role: 'assistant', text: 'Here is your track. Tell me what to change.' },
    { role: 'user', text: 'Make the drums busier' }, { role: 'assistant', text: 'Done. The drums have faster hats now.' },
    { role: 'proposal', id: 'in-view-1', baseCode: CODE, code: KEPT, summary: ['faster hats'] }, { role: 'decision', proposalId: 'in-view-1', status: 'accepted', accepted: 1, total: 1 },
  ]);
  await page.locator('.composer-box').waitFor();
}

async function connectorQuestion(page: Page, lang: Lang) {
  const back = 'http://127.0.0.1:9/callback';
  const id = await page.evaluate(async (uri) => {
    const r = await fetch('/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude', redirect_uris: [uri], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }) });
    return ((await r.json()) as { client_id: string }).client_id;
  }, back);
  await page.goto(`/oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id: id, redirect_uri: back, code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM', code_challenge_method: 'S256', state: 'x', resource: `${publicUrl}/mcp` })}`);
  await page.locator('.consent-actions').waitFor();
  const u = new URL(page.url());
  if (lang === 'ar' && !u.pathname.startsWith('/ar')) { await page.goto(`/ar${u.pathname}${u.search}`); await page.locator('.consent-actions').waitFor(); }
}

for (const size of SIZES) {
  for (const lang of LANGS) {
    test(`${size.name} ${lang}: Allow and Cancel of a connector's question are in view`, async () => {
      const browser = await launch(size.type, { args: size.args });
      try {
        const { page } = await signedIn(browser, size, publicUrl, `in-view-consent-${Date.now()}@example.com`);
        await connectorQuestion(page, lang);
        await whole(page, 'consent', ['.consent-actions .btn-outline', '.consent-actions .btn-primary']);
        // and the last line above them can be read: the page scrolls to it
        await page.locator('.consent-fine').evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await whole(page, 'consent, scrolled', ['.consent-fine', '.consent-actions .btn-outline', '.consent-actions .btn-primary']);
      } finally { await browser.close(); }
    });

    test(`${size.name} ${lang}: the message box and Send are in view, with the install card, the "/" menu and the weekly limit`, async () => {
      const browser = await launch(size.type, { args: size.args });
      try {
        const email = `in-view-${Date.now()}@example.com`;
        const { page } = await signedIn(browser, size, publicUrl, email);
        await keptTrack(page, lang);
        const [w, h] = size.name.split('x').map(Number);
        // the install card: on Apple's devices, but not on a screen too short for it (it waits, unspent)
        if (size.type === webkit && h > 500) await page.locator('[data-app-ask="install"]').waitFor();
        else await expect(page.locator('[data-app-ask="install"]')).toHaveCount(0);
        await whole(page, 'chat', [...BOX, '[data-testid=free-counter]']);
        await page.locator('.composer textarea').fill('/');
        await page.locator('.slash-item').first().waitFor();
        await whole(page, 'the "/" menu', BOX);
        // the menu has room to show a choice, and scrolls to the rest
        expect(await page.locator('.slash-menu').evaluate((el) => el.clientHeight)).toBeGreaterThan(80);
        await page.locator('.composer textarea').fill('');
        if (h < 500) {   // the keyboard is up: the window a phone held sideways has left
          await page.setViewportSize({ width: w, height: 190 });
          await whole(page, 'sideways with the keyboard', BOX);
          await page.setViewportSize({ width: w, height: h });
        }
        await sql(`update users set free_taste_replies = 5, free_taste_week = date_trunc('week', now() at time zone 'utc')::date where email = $1`, [email]);
        await page.goto(home(lang));
        await page.locator('.chat-limit').waitFor();
        await whole(page, 'the weekly limit', BOX);
      } finally { await browser.close(); }
    });
  }
}

// The cards that ask on the message box: each thing a person can press is whole on the screen, its words too, with
// no scroll. They used to be squeezed on short screens until their buttons (the free trial, the top-ups, Keep Pro,
// Show me where) were cut off.
const ago = (days: number) => new Date(Date.now() - days * 864e5);
const LIMIT = '.chat-limit .ask-foot .btn';
const INSTALL = '.app-ask .ask-foot .btn';
async function pro(id: string, over: Record<string, unknown> = {}) {
  const row = { plan: 'pro', status: 'active', polar_customer_id: `cus_${id}`, polar_subscription_id: `sub_${id}`, billing_interval: 'month', current_period_start: ago(9), current_period_end: ago(-21), ...over };
  const keys = Object.keys(row);
  await sql(`insert into subscriptions (user_id, ${keys.join(', ')}) values ($1, ${keys.map((_, i) => `$${i + 2}`).join(', ')})
    on conflict (user_id) do update set ${keys.map((k) => `${k} = excluded.${k}`).join(', ')}`, [id, ...Object.values(row)]);
}
const CARDS: { name: string; seed(id: string): Promise<unknown>; wait: string; card: string; count: number; banner?: boolean }[] = [
  { name: 'the weekly limit', card: LIMIT, wait: '.chat-limit', count: 4,
    seed: (id) => sql(`update users set free_taste_replies = 5, free_taste_week = date_trunc('week', now() at time zone 'utc')::date where id = $1`, [id]) },
  { name: 'the month used up on Pro', card: LIMIT, wait: '.chat-limit', count: 2,
    seed: async (id) => { await pro(id); await sql(`insert into usage_events (user_id, model, input_tokens, output_tokens, cost_usd, created_at) values ($1, 'claude-e2e', 1000, 1000, 6.5, now() - interval '1 day')`, [id]); } },
  { name: 'payment paused, with the install card', card: INSTALL, wait: '.app-banner', count: 2, banner: true,
    seed: (id) => pro(id, { status: 'past_due', past_due_since: ago(40), current_period_end: ago(33) }) },
  { name: 'new terms, with the install card', card: INSTALL, wait: '.app-banner', count: 2, banner: true,
    seed: (id) => sql(`update users set terms_version = '2000-01-01' where id = $1`, [id]) },
  { name: "a test's last day", card: '.test-ask .ask-foot button', wait: '.test-ask', count: 3,
    seed: async (id) => {
      const [t] = await sql(`insert into tests (name, days, starts_at, ends_at, created_by) values ('In view', 14, $1, $2, 'e2e-admin@example.com') returning id`, [ago(13.98), ago(-0.02)]);
      await sql(`insert into test_members (test_id, user_id, added_by) values ($1, $2, 'e2e-admin@example.com')`, [t.id, id]);
      await sql(`insert into plan_overrides (user_id, plan, until, created_by, test_id) values ($1, 'pro', $2, 'e2e-admin@example.com', $3)`, [id, ago(-0.02), t.id]);
    } },
];

for (const size of SIZES.slice(0, 3)) {
  for (const lang of LANGS) {
    test(`${size.name} ${lang}: every action of the cards on the message box is whole and in view`, async () => {
      test.setTimeout(180_000);
      const browser = await launch(size.type, { args: size.args });
      try {
        for (const c of CARDS) {
          const email = `in-view-card-${Date.now()}@example.com`;
          const { page } = await signedIn(browser, size, publicUrl, email);
          const [{ id }] = await sql('select id from users where email = $1', [email]);
          // the install card asks once, on the first visit with a track: the banner is there before it
          if (c.banner) { await c.seed(id as string); await keptTrack(page, lang); }
          else { await keptTrack(page, lang); await c.seed(id as string); await page.goto(home(lang)); }
          await page.locator(c.wait).first().waitFor();
          // a phone held sideways is too short for the install card: it waits, unspent
          if (c.card === INSTALL && size.name === '844x390') await expect(page.locator('.app-ask'), c.name).toHaveCount(0);
          else {
            await expect(page.locator(c.card), `${c.name}: its actions`).toHaveCount(c.count);
            await whole(page, c.name, Array.from({ length: c.count }, (_, i) => `:nth-match(${c.card}, ${i + 1})`));
            // and the words fit their button
            expect(await page.locator(c.card).evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1).map((e) => e.textContent)), `${c.name}: words cut`).toEqual([]);
          }
          if (c.banner) await whole(page, c.name, ['.app-banner .btn']);
          await page.context().close();
        }
      } finally { await browser.close(); }
    });
  }
}
