// "Free changes that come back each week": on Free the counter is always in view under the chat box ("3 of 5 free
// changes left this week."), and at the limit the chat box STAYS in view, switched off, under a card that says the
// track is saved and gives the real day and date the next 5 come, in the person's language and their own time zone,
// with two ways on: "Share this track" and "Start 7-day free trial". The limit card and the upgrade box are still
// counted as account moments (the admin's Week 2 table). Then Monday comes (the stored week is moved back a week)
// and the 5 are back. A phone (390x844) and a laptop (1440x900), English and Arabic, four time zones on both sides
// of UTC. With WEEKLY_SHOTS=<folder> it saves a screenshot of each state.
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { LAPTOP, openTrack, seededBudgets, signedIn, sql, word, type Lang, type Phone } from './phoneKit';
import { launch } from '../e2e/browsers';

const CHROME_ARGS = ['--mute-audio', '--disable-audio-output', '--site-per-process', '--autoplay-policy=document-user-activation-required'];
const PHONE: Phone = { name: 'Phone 390x844 (Chromium)', type: chromium, device: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, args: CHROME_ARGS };
const WIDE: Phone = { ...LAPTOP, name: 'Laptop 1440x900 (Chromium)', device: { viewport: { width: 1440, height: 900 } } };
const CASES: { size: Phone; phone: boolean; lang: Lang; zone: string }[] = [
  { size: PHONE, phone: true, lang: 'en', zone: 'America/Los_Angeles' },   // Monday 00:00 UTC is still Sunday there
  { size: PHONE, phone: true, lang: 'ar', zone: 'Asia/Riyadh' },
  { size: WIDE, phone: false, lang: 'en', zone: 'Asia/Tokyo' },
  { size: WIDE, phone: false, lang: 'ar', zone: 'America/New_York' },
];
const CODE = 'setcpm(30)\ns("bd sd").gain(0.5)';

/** The next Monday 00:00 UTC, as the server counts the week (billing/plans.ts freeWeekOf). */
function nextMonday(now = new Date()): Date {
  const sinceMonday = (now.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - sinceMonday + 7));
}
/** The card's words for that language and time zone, worked out here, apart from the app's own code. */
function cardWords(lang: Lang, zone: string) {
  const at = nextMonday();
  const locale = lang === 'ar' ? 'ar' : 'en-US';
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: zone }).format(at);
  const date = new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric', timeZone: zone }).format(at);
  return lang === 'ar'
    ? { used: 'استخدمت تعديلاتك المجانية الـ 5 لهالأسبوع. لحنك محفوظ.', next: `تجيك 5 تعديلات مجانية جديدة يوم ${weekday} ${date}.`, counter: (n: number) => `باقي لك ${n} من 5 تعديلات مجانية هالأسبوع.`, share: 'شارك هاللحن', trial: 'ابدأ التجربة المجانية (7 أيام)', weekday }
    : { used: "You've used your 5 free changes for this week. Your track is saved.", next: `5 new free changes come on ${weekday}, ${date}.`, counter: (n: number) => `${n} of 5 free changes left this week.`, share: 'Share this track', trial: 'Start 7-day free trial', weekday };
}
const shot = async (page: Page, name: string) => {
  const dir = process.env.WEEKLY_SHOTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
};
const setUsed = (email: string, n: number) => sql('update users set free_taste_replies = $2 where email = $1', [email, n]);
const moments = async (email: string) => (await sql(`select m.kind from account_moments m join users u on u.id = m.user_id where u.email = $1 order by m.id`, [email])).map((r) => r.kind as string);

test.afterAll(seededBudgets);

test('the time zones of this spec really fall on both sides of the renewal: a Sunday and a Monday', () => {
  expect(cardWords('en', 'America/Los_Angeles').weekday).toBe('Sunday');
  expect(cardWords('en', 'Asia/Tokyo').weekday).toBe('Monday');
  expect(cardWords('ar', 'Asia/Riyadh').weekday).toBe('الاثنين');
  expect(cardWords('ar', 'America/New_York').weekday).toBe('الأحد');
});

for (const c of CASES) {
  const tag = `${c.phone ? 'phone-390x844' : 'laptop-1440x900'}-${c.lang}`;
  test(`${tag} (${c.zone}): the counter is always in view; at the limit the box stays under the card with the real local date and two ways on; Monday brings 5 again`, async ({ baseURL }) => {
    test.setTimeout(180_000);
    const browser = await launch(c.size.type, { args: c.size.args });
    const email = `weekly-${tag}-${Date.now()}@example.com`;
    const { context, page } = await signedIn(browser, { ...c.size, device: { ...c.size.device, timezoneId: c.zone } }, baseURL, email);
    try {
      // a new account on a laptop is asked once how it wants to work: "Listen and chat"
      await page.addLocatorHandler(page.locator('.view-choice-options'), async (d) => { await d.locator('.view-choice-option').first().click(); });
      const w = cardWords(c.lang, c.zone);
      const box = page.locator('.composer textarea');
      const counter = page.locator('.composer-note');
      const card = page.locator('.chat-limit.free-limit');
      const sendButton = c.phone ? page.locator('.composer .send-round') : page.locator('.composer .btn.send');

      // ---- all 5 left: the counter is there from the start (a phone showed it only at 2 or fewer before)
      await openTrack(page, c.lang, `Weekly ${tag}`, CODE);
      await expect(counter).toHaveText(w.counter(5));
      await expect(box).toBeEnabled();
      await expect(card).toHaveCount(0);

      // ---- one change through the real chat (the fake AI): 4 left
      await box.fill('add a clap');
      await sendButton.click();
      await expect(counter).toHaveText(w.counter(4), { timeout: 60_000 });

      await setUsed(email, 2);
      await page.reload();
      await page.locator('.app').waitFor();
      await expect(counter).toHaveText(w.counter(3));
      await expect(counter).toBeInViewport();
      // under the text box
      const [b, n] = [(await page.locator('.composer-box').boundingBox())!, (await counter.boundingBox())!];
      expect(n.y).toBeGreaterThanOrEqual(b.y + b.height - 1);
      await shot(page, `${tag}-1-counter-3-of-5`);

      // ---- the last free change, sent through the real chat: it lands (its review bar shows), and at that same
      // moment the limit card comes over the box. The app must not stop (the bar and the limit together once made
      // it draw itself without end)
      await setUsed(email, 4);
      await page.reload();
      await page.locator('.app').waitFor();
      await expect(counter).toHaveText(w.counter(1));
      await box.fill('add a clap');
      await sendButton.click();
      await expect(card).toBeVisible({ timeout: 60_000 });
      await expect(counter).toHaveText(w.counter(0));
      await expect(page.getByRole('alert').filter({ has: page.getByRole('heading', { level: 1 }) })).toHaveCount(0);   // no crash screen
      await expect(page.locator('.app')).toBeVisible();
      await expect(box).toBeDisabled();
      await expect.poll(async () => Number((await sql('select free_taste_replies as n from users where email = $1', [email]))[0].n)).toBe(5);
      await shot(page, `${tag}-2a-limit-as-the-last-change-lands`);

      // ---- the limit after a reload: the card, the box still in view and switched off, 0 of 5
      await page.reload();
      await page.locator('.app').waitFor();
      await expect(card).toBeVisible();
      await expect(card.locator('p')).toHaveText(`${w.used} ${w.next}`);
      await expect(card.locator('p strong')).toHaveText(w.next);
      await expect(box).toBeVisible();
      await expect(box).toBeInViewport();
      await expect(box).toBeDisabled();
      await expect(sendButton).toBeDisabled();
      await expect(counter).toHaveText(w.counter(0));
      await expect(counter).toBeInViewport();
      // the card sits over the box, the counter under it; nothing is wider than the screen
      const [cb, bb, nb] = [(await card.boundingBox())!, (await page.locator('.composer-box').boundingBox())!, (await counter.boundingBox())!];
      expect(cb.y + cb.height).toBeLessThanOrEqual(bb.y + 1);
      expect(nb.y).toBeGreaterThanOrEqual(bb.y + bb.height - 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      if (c.lang === 'ar') await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
      const share = card.getByRole('button', { name: w.share, exact: true });
      const trial = card.getByRole('button', { name: w.trial, exact: true });
      await expect(share).toBeVisible();
      await expect(trial).toBeVisible();
      // the third way on: a top-up, on Free too
      await expect(card.locator('.topup-pack')).toHaveCount(2);
      if (c.phone) {
        // a phone: two full-width buttons, Share first, each a thumb's height
        const [s, t] = [(await share.boundingBox())!, (await trial.boundingBox())!];
        expect(s.y + s.height).toBeLessThanOrEqual(t.y);
        expect(s.height).toBeGreaterThanOrEqual(44);
        expect(Math.abs(s.width - t.width)).toBeLessThanOrEqual(1);
      }
      // the server refuses too (the switched-off box is not the rule)
      const refused = await page.evaluate(async () => {
        const list = await (await fetch('/api/projects')).json() as { projects?: { id: string }[] } | { id: string }[];
        const id = (Array.isArray(list) ? list : list.projects ?? [])[0].id;
        const r = await fetch(`/api/projects/${id}/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: 's("bd")', message: 'more' }) });
        return { status: r.status, body: await r.json() as { code?: string } };
      });
      expect(refused).toMatchObject({ status: 402, body: { code: 'pro_required' } });
      await shot(page, `${tag}-2-limit`);
      // "limit shown" is recorded for the Week 2 table
      await expect.poll(() => moments(email), { timeout: 15_000 }).toContain('limit_shown');

      // ---- the first way on: Share this track
      await share.click();
      if (c.phone) {
        await expect.poll(async () => (await sql('select count(*)::int as n from shares s join projects p on p.id = s.project_id join users u on u.id = p.owner_id where u.email = $1', [email]))[0].n, { timeout: 15_000 }).toBe(1);
      } else {
        const dialog = page.getByRole('dialog', { name: word(c.lang, 'chat.share.title', { name: `Weekly ${tag}` }) });
        await expect(dialog).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
      }

      // ---- the second way on: today's Pro button, which opens the upgrade box; "upgrade tapped" is recorded
      await trial.click();
      const upgrade = page.getByRole('dialog', { name: w.trial });
      await expect(upgrade).toBeVisible();
      await expect.poll(() => moments(email), { timeout: 15_000 }).toContain('upgrade_tapped');
      await shot(page, `${tag}-3-upgrade`);
      await upgrade.getByRole('button', { name: word(c.lang, 'account.upgrade.close') }).click();
      await expect(upgrade).toHaveCount(0);
      // the card and the box are still there
      await expect(card).toBeVisible();
      await expect(box).toBeDisabled();

      // ---- Monday 00:00 UTC has passed (the count now belongs to last week): 5 again, the box is back on
      await sql(`update users set free_taste_week = free_taste_week - 7 where email = $1`, [email]);
      await sql(`update email_history set taste_week = taste_week - 7 where email_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')`, [email]);
      // the page was left open over it: no reload. It asks again when it comes back on screen after the renewal time
      // (the page's own clock is put a minute past it; the timer does the same for a page that stayed in view)
      await page.clock.setFixedTime(new Date(nextMonday().getTime() + 60_000));
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await expect(card).toHaveCount(0, { timeout: 15_000 });
      await expect(counter).toHaveText(w.counter(5));
      await expect(box).toBeEnabled();
      // and from a fresh load. It is the first open of a new day (the page's clock is on Monday): the welcome-back
      // block is in the chat's place, and its one line says the new week's 5; the chat is one tap away
      await page.reload();
      await page.locator('.app').waitFor();
      await expect(card).toHaveCount(0);
      await expect(page.locator('.chat .welcome-back')).toBeVisible();
      await expect(page.getByTestId('welcome-free')).toHaveText(c.lang === 'ar' ? 'عندك 5 تعديلات مجانية هالأسبوع.' : 'You have 5 free changes this week.');
      await page.locator('.welcome-earlier').click();
      await expect(page.locator('.chat .welcome-back')).toHaveCount(0);
      await expect(counter).toHaveText(w.counter(5));
      await box.fill('add a clap');
      await sendButton.click();
      await expect(counter).toHaveText(w.counter(4), { timeout: 60_000 });
      await shot(page, `${tag}-4-monday`);
    } finally { await context.close(); await browser.close(); }
  });
}
