// The come-back mail end to end: a visitor makes a track on the home page, keeps it with the tick "Email me about my
// track" and an email code; a day later (the account's clock is moved back in the database, and the hourly scan is
// woken) the day-1 mail is in the test inbox; its button opens the link page, which says whose account it is, signs
// in and opens the track itself (never the welcome-back block, though it is a new day on a new device), and the
// track plays; the mail's unsubscribe link shows a page that changes nothing until its one button is pressed, signed
// out. Against the production build with the fake AI. No mail leaves the machine: both servers write their mail to
// files (SHAWARMA_DEV_MAIL_DIR). SHOTS_DIR saves the screens for review.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { databaseUrl, prodDbName, prodUrl } from './env';
import { newestMail, signInCode } from './mail';

type PgClient = { connect(): Promise<void>; query(sql: string, values?: unknown[]): Promise<{ rows: any[] }>; end(): Promise<void> };
const pg = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../server/package.json'))('pg') as {
  Client: new (o: { connectionString: string }) => PgClient;
};
async function prodSql(text: string, values: unknown[] = []) {
  const c = new pg.Client({ connectionString: databaseUrl.replace(/\/[^/]+$/, `/${prodDbName}`) });
  await c.connect();
  try { return (await c.query(text, values)).rows; } finally { await c.end(); }
}
const SHOTS = process.env.SHOTS_DIR;
async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}
type Mail = Awaited<ReturnType<typeof newestMail>> & { html: string; headers?: Record<string, string> };

const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36';
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: ANDROID, baseURL: prodUrl };
const LAPTOP = { viewport: { width: 1440, height: 900 }, baseURL: prodUrl };

test.beforeEach(async () => {
  await prodSql(`delete from rate_limits where key like 'tryIp:%' or key like 'tryChangeIp:%' or key like 'emailCode%'`);
  await prodSql(`update daily_budgets set daily_usd = 20 where pool in ('visitor', 'global')`);
});
test.afterAll(async () => { await prodSql(`update daily_budgets set daily_usd = case pool when 'visitor' then 1 else 5 end where pool in ('visitor', 'global')`); });

/** Moves everything the account did back by `hours`: its sign-up, its sessions, its track and its chat. */
async function clockBack(userId: string, hours: number) {
  const by = `interval '${hours} hours'`;
  await prodSql(`update users set created_at = created_at - ${by}, mail_consent_at = mail_consent_at - ${by} where id = $1`, [userId]);
  await prodSql(`update sessions set created_at = created_at - ${by}, last_seen_at = last_seen_at - ${by} where user_id = $1`, [userId]);
  await prodSql(`update projects set created_at = created_at - ${by}, updated_at = updated_at - ${by} where owner_id = $1`, [userId]);
  await prodSql(`update versions set created_at = created_at - ${by} where project_id in (select id from projects where owner_id = $1)`, [userId]);
  await prodSql(`update chat_entries set created_at = created_at - ${by} where project_id in (select id from projects where owner_id = $1)`, [userId]);
}
/** The hourly scan runs now (it is a waiting job; the worker polls every second). */
const wakeHourlyScan = () => prodSql(`update jobs set run_after = now(), attempts = 0, locked_at = null where kind = 'operator_hourly' and done_at is null`);
const ledger = (userId: string) => prodSql('select kind, status, variant, opened_at, unsubscribed_at, unsubscribed_via from comeback_mail where user_id = $1 order by id', [userId]);

test('tick at sign-up, a day passes, the day-1 mail arrives; its button signs in and the track plays; unsubscribe works signed out', async ({ browser }) => {
  // ---- a phone: a first track on the home page, kept with the tick and an email code
  const ctx = await browser.newContext({ ...PHONE, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.goto('/');
  const box = page.locator('.ld-hero [data-try]');
  await expect(box).toHaveAttribute('data-try-ready', '');
  // (a track is made by its words and the button)
  await box.locator('textarea').fill('Lofi to study');
  await box.locator('.ld-make').click();
  const card = page.locator('[data-try-song]');
  await expect(card.getByRole('button', { name: 'Keep my track' })).toBeVisible({ timeout: 30_000 });
  await card.getByRole('button', { name: 'Keep my track' }).click();
  const sheet = page.getByRole('dialog', { name: 'Keep your track' });
  await sheet.getByRole('checkbox', { name: /Email me about my track/ }).check();
  const email = `r3-mail-${Date.now()}@example.com`;
  await sheet.getByRole('textbox', { name: 'Email' }).fill(email);
  const signUp = new Date();
  await sheet.getByRole('button', { name: 'Send code' }).click();
  await sheet.getByRole('textbox', { name: '6-digit code' }).fill(await signInCode(email, signUp));
  // the account has the yes and the kept track
  const track = async () => (await prodSql(
    `select u.id as user_id, u.mail_consent, p.slug, p.name from users u join projects p on p.owner_id = u.id where u.email = $1 order by p.created_at desc limit 1`, [email]))[0];
  await expect.poll(async () => (await track())?.name ?? '', { timeout: 30_000 }).not.toBe('');
  await expect.poll(async () => (await prodSql('select 1 from visitor_songs where kept_by = $1 and kept_project is not null', [(await track()).user_id])).length, { timeout: 30_000 }).toBe(1);
  const { user_id: userId, name, slug, mail_consent: consent } = await track();
  expect(consent).toBe(true);
  // the welcome email goes through the job queue: wait for it, so "the newest email" below is the come-back mail
  await expect.poll(async () => (await newestMail(email, signUp, 0).catch(() => null))?.subject, { timeout: 30_000 }).toBe('Your first track is one sentence away');
  await ctx.close();

  // ---- the same day: the scan runs and sends nothing
  await wakeHourlyScan();
  await new Promise((r) => setTimeout(r, 3000));
  expect(await ledger(userId)).toEqual([]);

  // ---- a day later: the clock is moved, the scan runs, the day-1 mail is in the inbox
  await clockBack(userId, 25);
  const since = new Date();
  await wakeHourlyScan();
  await expect.poll(async () => (await newestMail(email, since, 0).catch(() => null))?.subject, { timeout: 30_000 }).toBe(`Your track is waiting: ${name}`);
  const mail = await newestMail(email, since) as Mail;
  expect(mail.to).toBe(email);
  const link = new RegExp(`${prodUrl.replace(/[.:/]/g, '\\$&')}/open\\?link=[A-Za-z0-9_-]{43}`).exec(mail.text)?.[0];
  expect(link).toBeTruthy();
  expect(mail.html).toContain('>Play my track</a>');
  expect(mail.text).toContain('Change it with one sentence');
  expect(mail.text).toContain('You have 5 of 5 free changes left this week.');
  expect(mail.text).toContain('You get this mail because you ticked “Email me about my track” when you signed up.');
  const unsubscribe = new RegExp(`${prodUrl.replace(/[.:/]/g, '\\$&')}/auth/mail/unsubscribe\\?t=\\S+`).exec(mail.text)?.[0];
  expect(unsubscribe).toBeTruthy();
  expect(mail.headers).toEqual({ 'List-Unsubscribe': `<${unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
  expect(mail.html).not.toMatch(/<img/i);
  expect(await ledger(userId)).toMatchObject([{ kind: 'day1', status: 'sent', variant: 'plain', opened_at: null }]);
  // once: the scan again sends nothing more
  await wakeHourlyScan();
  await new Promise((r) => setTimeout(r, 3000));
  expect(await ledger(userId)).toHaveLength(1);
  if (SHOTS) {
    for (const width of [390, 600]) {
      const mailPage = await (await browser.newContext({ viewport: { width, height: 700 }, deviceScaleFactor: 2 })).newPage();
      await mailPage.setContent(mail.html);
      await mailPage.screenshot({ path: `${SHOTS}/e2e-day1-mail-${width}.png`, fullPage: true });
      await mailPage.context().close();
    }
  }

  // ---- the button, on a laptop that is signed out: whose account, then signed in with the track open; it plays
  const lapCtx = await browser.newContext({ ...LAPTOP });
  const lap = await lapCtx.newPage();
  await lap.goto(link!);
  await expect(lap.getByRole('heading', { name: 'Open your track on this computer?' })).toBeVisible();
  await expect(lap.getByText(/^This link signs you in as r\*+@example\.com\.$/)).toBeVisible();
  await shoot(lap, 'e2e-link-page');
  await lap.getByRole('button', { name: 'Open my track' }).click();
  await expect(lap.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name, exact: true })).toBeVisible({ timeout: 30_000 });
  expect((await lap.evaluate(async () => (await (await fetch('/api/me')).json()).user.email))).toBe(email);
  await expect.poll(async () => (await ledger(userId))[0].opened_at).not.toBeNull();
  // the mail asked for this track: it opens as it is, with no welcome-back block in the chat's place (a plain open
  // of the app on this new day, on this new computer, would show it)
  await expect(lap.locator('.welcome-back')).toHaveCount(0);
  // a browser new to the account may be asked once how it wants to see tracks: the code view here
  const ask = lap.getByRole('dialog', { name: 'How do you want to work?' });
  const stop = lap.getByRole('button', { name: 'Stop track' }).first();
  const play = lap.getByRole('button', { name: 'Play track' }).first();
  await expect(ask.or(stop).or(play).first()).toBeVisible({ timeout: 30_000 });
  if (await ask.isVisible()) await ask.getByRole('button', { name: /Show me the code/ }).click();
  // the track plays: at once where the browser lets a page that was just opened sound, else with one tap on Play.
  // The proof is sound on the level meter, not a button's name
  await expect(stop.or(play).first()).toBeVisible({ timeout: 30_000 });
  if (!(await stop.isVisible())) await play.click({ timeout: 15_000 });
  await expect(stop).toBeVisible({ timeout: 30_000 });
  const rms = async () => Number(await lap.getByTestId('level-meter').getAttribute('data-rms'));
  await expect.poll(rms, { timeout: 60_000, intervals: [100] }).toBeGreaterThan(0.001);
  await expect(lap.locator('.welcome-back')).toHaveCount(0);
  await shoot(lap, 'e2e-track-open-playing');
  expect(slug).toBeTruthy();
  // the link worked once
  const again = await (await browser.newContext({ ...LAPTOP })).newPage();
  await again.goto(link!);
  await expect(again.getByRole('heading', { name: 'This link has run out' })).toBeVisible();
  await again.context().close();
  await lapCtx.close();

  // ---- unsubscribe, signed out: a changed link does nothing; opening the real one does nothing either (a mail
  // scanner opens every link); its one button turns the mails off and says so
  const out = await (await browser.newContext({ ...PHONE })).newPage();
  const bad = await out.goto(`${unsubscribe!.slice(0, -3)}abc`);
  expect(bad!.status()).toBe(400);
  await expect(out.getByRole('heading', { name: 'This link does not work' })).toBeVisible();
  expect((await prodSql('select mail_consent from users where id = $1', [userId]))[0].mail_consent).toBe(true);
  const ok = await out.goto(unsubscribe!);
  expect(ok!.status()).toBe(200);
  await expect(out.getByRole('heading', { name: 'Emails about your track' })).toBeVisible();
  await expect(out.getByRole('button')).toHaveCount(1);
  await expect(out.getByRole('button', { name: 'Unsubscribe', exact: true })).toBeVisible();
  expect((await out.getByRole('button', { name: 'Unsubscribe', exact: true }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await out.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shoot(out, 'e2e-unsubscribe-ask-390');
  // a scanner fetched the link too: still on
  expect((await out.request.get(unsubscribe!)).status()).toBe(200);
  expect((await prodSql('select mail_consent from users where id = $1', [userId]))[0].mail_consent).toBe(true);
  expect(await ledger(userId)).toMatchObject([{ kind: 'day1', unsubscribed_at: null }]);
  await out.getByRole('button', { name: 'Unsubscribe', exact: true }).click();
  await expect(out.getByRole('heading', { name: 'No more emails about your track' })).toBeVisible();
  await expect(out.getByText('We stopped them. If you change your mind, turn them on again in Settings, under Emails.')).toBeVisible();
  expect(await out.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shoot(out, 'e2e-unsubscribed-390');
  const after = (await prodSql('select mail_consent, mail_consent_at from users where id = $1', [userId]))[0];
  expect(after.mail_consent).toBe(false);
  expect(new Date(after.mail_consent_at).getTime()).toBeGreaterThan(since.getTime() - 1000);
  expect(await ledger(userId)).toMatchObject([{ kind: 'day1', unsubscribed_via: 'link' }]);
  await out.context().close();

  // ---- day 3 comes: nothing more goes to this account
  await clockBack(userId, 60);
  await prodSql(`update comeback_mail set sent_at = sent_at - interval '60 hours' where user_id = $1`, [userId]);
  await wakeHourlyScan();
  await new Promise((r) => setTimeout(r, 3000));
  expect(await ledger(userId)).toHaveLength(1);
});
