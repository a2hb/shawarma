// With a kept change's bar up while the account's status reported a limit, the two drew each other without end and
// the app showed the crash screen ("Maximum update depth exceeded"). That is the moment a Free person's last free
// change lands. Here: the 5th free change lands, the limit arrives, the app stays, and the limit card and the bar
// show.
import { chromium, expect } from '@playwright/test';
import { plainTest as test } from './fixtures';
import { LAPTOP, openTrack, signedIn, sql, type Phone } from './phoneKit';
import { launch } from '../e2e/browsers';

const CHROME_ARGS = ['--mute-audio', '--disable-audio-output', '--site-per-process', '--autoplay-policy=document-user-activation-required'];
const PHONE: Phone = { name: 'Phone 390x844 (Chromium)', type: chromium, device: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, args: CHROME_ARGS };
const WIDE: Phone = { ...LAPTOP, name: 'Laptop 1440x900 (Chromium)', device: { viewport: { width: 1440, height: 900 } } };
const CODE = 'setcpm(30)\ns("bd sd").gain(0.5)';

for (const size of [WIDE, PHONE]) {
  test(`${size.name}: the last free change lands as the limit arrives: the app stays, with the limit card and the kept change's bar`, async ({ baseURL }) => {
    const browser = await launch(size.type, { args: size.args });
    const phone = size === PHONE;
    const email = `last-free-${phone ? 'phone' : 'laptop'}-${Date.now()}@example.com`;
    const { context, page } = await signedIn(browser, size, baseURL, email);
    try {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => { if (m.type() === 'error' && /Maximum update depth/.test(m.text())) errors.push(m.text().slice(0, 200)); });
      // a new account on a laptop is asked once how it wants to work: "Listen and chat" (the player)
      await page.addLocatorHandler(page.locator('.view-choice-options'), async (d) => { await d.locator('.view-choice-option').first().click(); });
      await openTrack(page, 'en', `Last free ${phone ? 'phone' : 'laptop'}`, CODE);
      // four of the five free changes are used: the next one is the last
      await sql('update users set free_taste_replies = 4 where email = $1', [email]);
      await page.reload();
      await page.locator('.app').waitFor();
      const box = page.locator('.composer textarea');
      await expect(page.locator('.composer-note')).toHaveText('1 of 5 free changes left this week.');
      await box.fill('add a clap');
      await page.locator(phone ? '.composer .send-round' : '.composer .btn.send').click();

      // the change lands and is kept (its bar is up) at the moment the status reports the limit
      const crash = page.locator('main.crash');
      const card = page.locator('.chat-limit', { hasText: "You've used your 5 free changes for this week" });
      await expect(card.or(crash).first()).toBeVisible({ timeout: 60_000 });
      await page.waitForTimeout(2000);   // a moment for an endless redraw to show itself
      await expect(crash, 'no crash screen').toHaveCount(0);
      expect(errors.filter((e) => /Maximum update depth/.test(e)), 'no endless redraw').toEqual([]);
      await expect(card).toBeVisible();
      await expect(page.locator('.review-bar').first()).toBeVisible();
      await expect.poll(async () => Number((await sql('select free_taste_replies as n from users where email = $1', [email]))[0].n)).toBe(5);
    } finally { await context.close(); await browser.close(); }
  });
}
