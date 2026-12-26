// "Game-master test by hand": free Pro by hand as a NAMED TEST with an end date. The member sees a quiet banner from
// day 1 (the test's name, the end date in their own local date, the price after it); on the end day ONE card asks:
// keep Pro for the price a month, or go back to Free; after the end the account is Free with the weekly counter.
// Keep Pro reaches a checkout with no trial and pays from that day. The owner makes the offer and reads its numbers
// in Free Pro (/admin/free-pro; /admin/tests comes there). The test's dates are moved in the database (the product
// has no way to move them: a test cannot extend itself). A phone (390x844) and a laptop (1440x900), English and
// Arabic, time zones on both sides of UTC. With NAMED_TEST_SHOTS=<folder> it saves a screenshot of each state.
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { polarPort } from './env';
import { expect, test } from './fixtures';
import { LAPTOP, openTrack, seededBudgets, signedIn, sql, type Lang, type Phone } from './phoneKit';
import { launch } from '../e2e/browsers';

const CHROME_ARGS = ['--mute-audio', '--disable-audio-output', '--site-per-process', '--autoplay-policy=document-user-activation-required'];
const PHONE: Phone = { name: 'Phone 390x844 (Chromium)', type: chromium, device: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, args: CHROME_ARGS };
const WIDE: Phone = { ...LAPTOP, name: 'Laptop 1440x900 (Chromium)', device: { viewport: { width: 1440, height: 900 } } };
const ADMIN = 'e2e-admin@example.com';
const NAME = 'Game night test';
const CODE = 'setcpm(30)\ns("bd sd").gain(0.5)';
const HOUR = 3600e3;
const DAY = 24 * HOUR;
/** `pays`: this member taps Keep Pro and pays in the checkout; the others go back to Free after the end. */
const CASES: { size: Phone; phone: boolean; lang: Lang; zone: string; pays?: boolean }[] = [
  { size: PHONE, phone: true, lang: 'en', zone: 'America/Los_Angeles' },
  { size: PHONE, phone: true, lang: 'ar', zone: 'Asia/Riyadh' },
  { size: WIDE, phone: false, lang: 'en', zone: 'Asia/Tokyo', pays: true },
  { size: WIDE, phone: false, lang: 'ar', zone: 'America/New_York' },
];

const shot = async (page: Page, name: string) => {
  const dir = process.env.NAMED_TEST_SHOTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
};
/** A call to the admin API from the owner's own page (its session and origin). */
const api = (page: Page, url: string, body?: unknown) => page.evaluate(async ([u, b]) => {
  const r = await fetch(u as string, b === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  return { status: r.status, body: await r.json() };
}, [url, body] as const);
/** The end's day and date in that language and time zone, worked out here, apart from the app's own code. */
function dayWords(lang: Lang, zone: string, at: Date) {
  const locale = lang === 'ar' ? 'ar' : 'en-US';
  return {
    weekday: new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: zone }).format(at),
    date: new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric', timeZone: zone }).format(at),
    sameDayAs: (now: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(now) === new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(at),
  };
}
const PAY = { en: 'Pay with a card, or with Apple Pay in Safari on an iPhone, iPad or Mac.', ar: 'ادفع بالبطاقة، أو بـ Apple Pay من Safari على iPhone أو iPad أو Mac.' };
function words(lang: Lang, zone: string, end: Date) {
  const d = dayWords(lang, zone, end);
  return lang === 'ar' ? {
    banner: `${NAME}. تجربة Pro المجانية تخلص يوم ${d.weekday} ${d.date}. بعدها باقة Pro بـ$12 بالشهر، وبس إذا اخترتها. وألحانك تبقى معك.`,
    lead: (now: Date) => (now >= end ? `تجربة Pro المجانية خلصت يوم ${d.weekday} ${d.date}.` : d.sameDayAs(now) ? `تجربة Pro المجانية تخلص اليوم، ${d.weekday} ${d.date}.` : `تجربة Pro المجانية تخلص يوم ${d.weekday} ${d.date}.`),
    body: (over: boolean) => `كمّل على Pro بـ$12 بالشهر. ${PAY.ar} وإذا ما سويت شي، ما راح تدفع شي: ${over ? 'حسابك الحين على المجاني' : 'يرجع حسابك للمجاني'}، ولك 5 تعديلات مجانية كل أسبوع. وألحانك تبقى معك.`,
    keep: 'كمّل على Pro بـ$12 بالشهر', back: 'ارجع للمجاني', counter: 'باقي لك 5 من 5 تعديلات مجانية هالأسبوع.',
  } : {
    banner: `${NAME}. Your free Pro test ends on ${d.weekday}, ${d.date}. After that, Pro is $12 a month, only if you choose it. Your tracks stay.`,
    lead: (now: Date) => (now >= end ? `Your free Pro test ended on ${d.weekday}, ${d.date}.` : d.sameDayAs(now) ? `Your free Pro test ends today, ${d.weekday}, ${d.date}.` : `Your free Pro test ends on ${d.weekday}, ${d.date}.`),
    body: (over: boolean) => `Keep Pro for $12 a month. ${PAY.en} If you do nothing, you pay nothing: your account ${over ? 'is on Free now' : 'goes back to Free'}, with 5 free changes a week. Your tracks stay.`,
    keep: 'Keep Pro, $12 a month', back: 'Go back to Free', counter: '5 of 5 free changes left this week.',
  };
}
/** Moves a test's end, and its members' grants with it, as time passing would. */
async function moveEnd(testId: string, end: Date) {
  await sql(`update tests set ends_at = $2, starts_at = $2::timestamptz - make_interval(days => days) where id = $1`, [testId, end]);
  await sql('update plan_overrides set until = $2 where test_id = $1', [testId, end]);
}
const memberRow = async (email: string) => (await sql(
  `select m.ask_seen_at, m.keep_pro_at, m.back_to_free_at from test_members m join users u on u.id = m.user_id where u.email = $1`, [email]))[0];

test.afterAll(seededBudgets);

for (const c of CASES) {
  const tag = `${c.phone ? 'phone-390x844' : 'laptop-1440x900'}-${c.lang}`;
  test(`${tag} (${c.zone}): the banner from day 1 with the local end date; the ask on the end day; ${c.pays ? 'Keep Pro pays from today with no trial' : 'Go back to Free; after the end the account is Free with the weekly counter'}`, async ({ baseURL }) => {
    test.setTimeout(240_000);
    const browser = await launch(c.size.type, { args: c.size.args });
    const email = `gm-${tag}-${Date.now()}@example.com`;
    const owner = await signedIn(browser, WIDE, baseURL, ADMIN);
    const { context, page } = await signedIn(browser, { ...c.size, device: { ...c.size.device, timezoneId: c.zone } }, baseURL, email);
    try {
      await page.addLocatorHandler(page.locator('.view-choice-options'), async (d) => { await d.locator('.view-choice-option').first().click(); });
      const banner = page.getByTestId('test-banner');
      const ask = page.getByTestId('test-ask');
      const box = page.locator('.composer textarea');
      await openTrack(page, c.lang, `Tavern night ${tag}`, CODE);
      // not in a test: no banner, no ask
      await expect(page.locator('.app')).toBeVisible();
      await expect(banner).toHaveCount(0);
      await expect(ask).toHaveCount(0);

      // ---- the owner makes the test (14 days) and adds this person by address
      const end = new Date(Date.now() + 14 * DAY);
      const made = await api(owner.page, '/api/admin/tests', { name: NAME, days: 14, endsAt: end.toISOString() });
      expect(made.status, JSON.stringify(made.body)).toBe(200);
      const testId = made.body.id as string;
      const added = await api(owner.page, `/api/admin/tests/${testId}/members`, { people: [email] });
      expect(added.body.results).toEqual([{ who: email, result: 'added' }]);

      // ---- day 1: the banner, with the end date as this person's own local date and the price after it
      await page.reload();
      await page.locator('.app').waitFor();
      const w = words(c.lang, c.zone, end);
      await expect(banner).toBeVisible();
      await expect(banner).toHaveText(w.banner);
      await expect(banner.locator('strong')).toHaveText(`${NAME}.`);
      await expect(banner).toBeInViewport();
      await expect(ask).toHaveCount(0);
      await expect(box).toBeEnabled();
      await expect(page.getByTestId('free-counter')).toHaveCount(0);   // on Pro: no weekly counter
      if (c.lang === 'ar') await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await shot(page, `${tag}-1-banner-day-1`);
      // the same on a later day of the test (all 14 days, not only the last 7): 9 days before the end
      await moveEnd(testId, new Date(Date.now() + 9 * DAY));
      await page.reload();
      await page.locator('.app').waitFor();
      await expect(banner).toHaveText(words(c.lang, c.zone, new Date(Date.now() + 9 * DAY)).banner);

      // ---- the end day: ONE card over the chat box, which stays usable; the banner makes room for it
      const lastDay = new Date(Date.now() + 6 * HOUR);
      await moveEnd(testId, lastDay);
      await page.reload();
      await page.locator('.app').waitFor();
      const wEnd = words(c.lang, c.zone, lastDay);
      await expect(ask).toBeVisible();
      await expect(ask).toHaveCount(1);
      await expect(banner).toHaveCount(0);
      await expect(ask.locator('p').first()).toHaveText(`${wEnd.lead(new Date())} ${wEnd.body(false)}`);
      await expect(ask.locator('strong')).toHaveText(wEnd.lead(new Date()));
      const keep = ask.getByRole('button', { name: wEnd.keep, exact: true });
      const back = ask.getByRole('button', { name: wEnd.back, exact: true });
      await expect(keep).toBeVisible();
      await expect(back).toBeVisible();
      await expect(box).toBeVisible();
      await expect(box).toBeEnabled();
      await expect(box).toBeInViewport();
      const [ab, bb] = [(await ask.boundingBox())!, (await page.locator('.composer-box').boundingBox())!];
      expect(ab.y + ab.height).toBeLessThanOrEqual(bb.y + 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      if (c.phone) {
        // a phone: two full-width buttons, Keep Pro first, each a thumb's height
        const [k, b] = [(await keep.boundingBox())!, (await back.boundingBox())!];
        expect(k.y + k.height).toBeLessThanOrEqual(b.y);
        expect(k.height).toBeGreaterThanOrEqual(44);
        expect(b.height).toBeGreaterThanOrEqual(44);
        expect(k.width).toBeGreaterThan(300);
      }
      await expect.poll(async () => (await memberRow(email)).ask_seen_at).not.toBeNull();
      await shot(page, `${tag}-2-ask-end-day`);

      // ---- Keep Pro: the normal checkout, paid from today (the test was the free time: no 7-day trial)
      await keep.click();
      await page.waitForURL(new RegExp(`^http://127\\.0\\.0\\.1:${polarPort}/checkout/`));
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Shawarma Pro');
      await expect(page.getByText(/free trial/i)).toHaveCount(0);
      await expect(page.getByText('$12.00 / month')).toBeVisible();
      const pay = page.getByRole('button', { name: 'Pay (test)' });
      await expect(pay).toBeVisible();
      await expect(page.getByRole('button', { name: /Start trial/ })).toHaveCount(0);
      await expect.poll(async () => (await memberRow(email)).keep_pro_at).not.toBeNull();
      // opening the checkout charged nothing and changed no plan
      expect(await sql(`select 1 from subscriptions s join users u on u.id = s.user_id where u.email = $1 and s.status <> 'none'`, [email])).toHaveLength(0);

      if (c.pays) {
        await pay.click();
        await page.waitForURL(/\/billing\/success/);
        // paid Pro from today: an active subscription, never a trial
        await expect.poll(async () => (await sql(`select s.status, s.trial_end from subscriptions s join users u on u.id = s.user_id where u.email = $1`, [email]))[0]?.status, { timeout: 30_000 }).toBe('active');
        expect((await sql(`select s.trial_end from subscriptions s join users u on u.id = s.user_id where u.email = $1`, [email]))[0].trial_end).toBeNull();
        await page.goto(c.lang === 'ar' ? '/ar' : '/');
        await page.locator('.app').waitFor();
        await expect(ask).toHaveCount(0);
        await expect(banner).toHaveCount(0);
        // the owner's numbers: saw the ask, tapped Keep Pro, paid
        const report = await api(owner.page, `/api/admin/tests/${testId}`);
        expect(report.body.members).toHaveLength(1);
        expect(report.body.members[0]).toMatchObject({ email, sawAsk: true, keepPro: true, paid: true, backToFree: null });
        expect(report.body.totals).toMatchObject({ members: 1, paid: 1, paidNeed: 1 });
        // the end passes: still Pro, by the person's own payment
        await moveEnd(testId, new Date(Date.now() - HOUR));
        await page.reload();
        await page.locator('.app').waitFor();
        await expect(ask).toHaveCount(0);
        await expect(page.getByTestId('free-counter')).toHaveCount(0);
        return;
      }

      // ---- this person does not pay. After the end: Free, with the weekly counter; the card stays for 3 days
      await page.goto(c.lang === 'ar' ? '/ar' : '/');
      await page.locator('.app').waitFor();
      const ended = new Date(Date.now() - HOUR);
      await moveEnd(testId, ended);
      await page.reload();
      await page.locator('.app').waitFor();
      const wAfter = words(c.lang, c.zone, ended);
      await expect(page.getByTestId('free-counter')).toHaveText(wAfter.counter);
      await expect(banner).toHaveCount(0);
      await expect(ask).toBeVisible();
      await expect(ask.locator('p').first()).toHaveText(`${wAfter.lead(new Date())} ${wAfter.body(true)}`);
      await expect(box).toBeEnabled();
      await shot(page, `${tag}-3-after-the-end-free`);
      // the account really is Free: its plan, and no grant that still counts
      const status = await api(page, '/api/billing/status');
      expect(status.body).toMatchObject({ plan: 'free', comp: false, freeReplies: { total: 5, left: 5 }, trialUsed: true });

      // ---- Go back to Free: the card goes, for good
      await ask.getByRole('button', { name: wAfter.back, exact: true }).click();
      await expect(ask).toHaveCount(0);
      await expect.poll(async () => (await memberRow(email)).back_to_free_at).not.toBeNull();
      await page.reload();
      await page.locator('.app').waitFor();
      await expect(ask).toHaveCount(0);
      await expect(banner).toHaveCount(0);
      await expect(box).toBeEnabled();
      await expect(page.getByTestId('free-counter')).toHaveText(wAfter.counter);
      await shot(page, `${tag}-4-back-to-free`);
      // nothing was ever charged
      expect(await sql(`select 1 from subscriptions s join users u on u.id = s.user_id where u.email = $1 and s.status <> 'none'`, [email])).toHaveLength(0);

      // ---- 3 days after the end the ask is quiet even for a member who never answered
      await sql(`update test_members set back_to_free_at = null where test_id = $1`, [testId]);
      await page.reload();
      await page.locator('.app').waitFor();
      await expect(ask).toBeVisible();
      await moveEnd(testId, new Date(Date.now() - 3 * DAY - HOUR));
      await page.reload();
      await page.locator('.app').waitFor();
      await expect(ask).toHaveCount(0);
    } finally {
      await context.close();
      await owner.context.close();
      await browser.close();
    }
  });
}

for (const size of [WIDE, PHONE]) {
  const tag = size === WIDE ? 'laptop-1440x900' : 'phone-390x844';
  test(`${tag}: the owner's Tests tab: make a test, add people, read the numbers against the pass lines, remove a person`, async ({ baseURL }) => {
    test.setTimeout(240_000);
    const browser = await launch(size.type, { args: size.args });
    const stamp = Date.now();
    const gm1 = `gm-one-${tag}-${stamp}@example.com`;
    const gm2 = `gm-two-${tag}-${stamp}@example.com`;
    const waiting = `gm-later-${tag}-${stamp}@example.com`;
    const name = `Game night ${stamp}`;
    const one = await signedIn(browser, WIDE, baseURL, gm1);
    const two = await signedIn(browser, WIDE, baseURL, gm2);
    const owner = await signedIn(browser, size, baseURL, ADMIN);
    const admin = owner.page;
    try {
      await openTrack(one.page, 'en', `Forest road ${stamp}`, CODE, [], { visit: false });
      // someone who is not the owner is refused, page and API
      expect((await api(one.page, '/api/admin/tests')).status).toBe(403);
      expect((await api(one.page, '/api/admin/tests', { name: 'Mine', days: 14 })).status).toBe(403);

      await admin.goto('/admin/tests');
      await expect(admin).toHaveURL(/\/admin\/free-pro$/);
      await expect(admin.getByRole('link', { name: 'Free Pro', exact: true })).toHaveAttribute('aria-current', 'page');
      const section = admin.getByRole('region', { name: 'Offers' });
      // a new test: a name people see and a length, 14 days unless changed; the form says the end date
      await expect(section.getByLabel('Name people see')).toHaveValue('Game night offer');
      await expect(section.getByLabel('Days')).toHaveValue('14');
      await section.getByLabel('Name people see').fill(name);
      const endDay = new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() + 14);
      await expect(section.getByText(`It ends on ${endDay.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}, at the end of your day.`, { exact: false })).toBeVisible();
      await section.getByRole('button', { name: 'Make the offer' }).click();
      await expect(section.getByRole('heading', { name, level: 2 })).toBeVisible();
      await expect(admin).toHaveURL(/\/admin\/free-pro\?id=[0-9a-f-]{36}$/);
      await expect(section.getByText('Nobody is in this offer yet.')).toBeVisible();
      const testId = new URL(admin.url()).searchParams.get('id')!;

      // add two accounts and one address with no account yet
      await section.getByLabel('People to add').fill(`${gm1}, ${gm2} ${waiting}`);
      await section.getByRole('button', { name: 'Add to the offer' }).click();
      const happened = section.getByRole('list', { name: 'What happened' });
      await expect(happened.getByRole('listitem')).toHaveCount(3);
      await expect(happened).toContainText(`${gm1}: added: Pro until the end date`);
      await expect(happened).toContainText(`${waiting}: no account yet: joins the offer at the first sign-in`);
      await expect(section.getByRole('row', { name: new RegExp(gm1) })).toBeVisible();
      await expect(section.getByRole('row', { name: new RegExp(gm2) })).toBeVisible();
      await expect(section.getByRole('heading', { name: 'Waiting for a first sign-in' })).toBeVisible();
      // both are on Pro now, until the test's end
      const status = await api(one.page, '/api/billing/status');
      expect(status.body).toMatchObject({ plan: 'pro', comp: true, test: { name, ask: false } });

      // numbers: the first member joined 8 days ago, worked in week 1 and week 2, saw the ask and tapped Keep Pro
      await sql(`update test_members set joined_at = now() - interval '8 days', ask_seen_at = now(), keep_pro_at = now() where test_id = $1 and user_id = (select id from users where email = $2)`, [testId, gm1]);
      await sql(`update projects set created_at = now() - interval '7 days' where owner_id = (select id from users where email = $1)`, [gm1]);
      await sql(`insert into chat_entries (project_id, role, body, created_at) select id, 'user', '{"text":"x"}', now() - interval '12 hours' from projects where owner_id = (select id from users where email = $1)`, [gm1]);
      await admin.reload();
      const row1 = section.getByRole('row', { name: new RegExp(gm1) });
      await expect(row1.getByRole('cell').nth(2)).toHaveText('yes');   // week 1
      await expect(row1.getByRole('cell').nth(3)).toHaveText('yes');   // week 2: the goal
      await expect(row1.getByRole('cell').nth(4)).toHaveText('yes');   // saw the ask
      await expect(row1.getByRole('cell').nth(5)).toHaveText('yes');   // tapped Keep Pro
      await expect(row1.getByRole('cell').nth(6)).toHaveText('no');    // paid
      const row2 = section.getByRole('row', { name: new RegExp(gm2) });
      await expect(row2.getByRole('cell').nth(3)).toHaveText('open');
      // the totals against the pass numbers: 4 of 10 is 1 of 2, 2 of 10 is 1 of 2
      const stats = section.locator('.adm-stats').first();
      const back = stats.locator('.adm-stat').filter({ hasText: 'Back days 7–13' });
      await expect(back).toContainText('1 of 2');
      await expect(back).toContainText('goal: 1 of 2');
      await expect(back).toContainText('reached');
      const paid = stats.locator('.adm-stat').filter({ hasText: 'Paid for Pro' });
      await expect(paid).toContainText('0 of 2');
      await expect(paid).toContainText('goal: 1 of 2');
      // no chat text anywhere on the page
      await expect(section).not.toContainText('"text"');
      expect(await admin.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await shot(admin, `admin-${tag}-tests`);

      // remove the second person: their grant ends at once
      admin.once('dialog', (d) => void d.accept());
      await row2.getByRole('button', { name: 'Remove' }).click();
      await expect(section.getByRole('row', { name: new RegExp(gm2) })).toHaveCount(0);
      expect((await api(two.page, '/api/billing/status')).body).toMatchObject({ plan: 'free', comp: false });
      expect((await api(two.page, '/api/billing/status')).body.test).toBeUndefined();
      await expect(section.getByText('1 person was taken out of this offer and is not counted.')).toBeVisible();

      // the Users tab's own grant form still needs a date
      await row1.getByRole('link', { name: gm1 }).click();
      await expect(admin).toHaveURL(/\/admin\/users\/[0-9a-f-]{36}/);
      await expect(admin.getByLabel('Comp Pro until')).toHaveAttribute('required', '');
      expect((await api(admin, `/api/admin/users/${new URL(admin.url()).pathname.split('/').pop()}/comp`, { notify: false })).status).toBe(400);
    } finally {
      await one.context.close();
      await two.context.close();
      await owner.context.close();
      await browser.close();
    }
  });
}
