// "Send to my laptop" and the simple phone app (https://claude.ai/artifact/VW8ERjPqo4NsAhVksbsyUt), against the
// production build: a phone makes a song on the home page and sends it to a laptop by email; the link, opened in a
// second browser, lands in the studio signed in with the song. The phone app is Song, My songs and Share, with no
// code; a change asked for is kept by itself, with the review bar (Before / After, Undo, Try another). A laptop's
// studio is as before. SHOTS_DIR=<dir> saves the screenshots for review.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from './fixtures';
import { databaseUrl, prodDbName, prodUrl } from './env';
import { newestMail, signInCode } from './mail';

const SAFARI_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: SAFARI_IPHONE };
const laptop = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 };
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
  await page.waitForTimeout(400);   // smooth scrolls and fades settle
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}
const umami = () => {
  const w = window as unknown as { umami: unknown; __sent: string[] };
  w.__sent = [];
  w.umami = { track: (event: string) => { w.__sent.push(event); }, identify: () => {} };
};
const sentEvents = (page: Page) => page.evaluate(() => (window as unknown as { __sent: string[] }).__sent.filter((e) => e !== 'seen'));
/** The newest project's code with this name, in the production server's database. */
const codeOf = async (email: string, name: string) => (await prodSql(
  'select p.code from projects p join users u on u.id = p.owner_id where u.email = $1 and p.name = $2 order by p.created_at desc limit 1', [email, name]))[0]?.code as string | undefined;

test.beforeEach(async () => {
  await prodSql(`delete from rate_limits where key like 'tryIp:%' or key like 'emailCode%'`);
  await prodSql(`update daily_budgets set daily_usd = 20 where pool in ('visitor', 'global')`);
});

test('a phone sends its song to a laptop: one email, the link signs the laptop in with the song open; the phone app has no code', async ({ browser }) => {
  const request = 'Calm piano for studying';
  const phoneCtx = await browser.newContext({ ...phone, baseURL: prodUrl });
  await phoneCtx.addInitScript(umami);
  const page = await phoneCtx.newPage();
  await page.goto('/');
  const box = page.locator('[data-try]');
  await expect(box).toHaveAttribute('data-try-ready', '');
  await box.getByRole('textbox', { name: 'What do you want to hear?' }).fill(request);
  await box.getByRole('button', { name: 'Make my track' }).click();
  const song = page.locator('[data-try-song]');
  await expect(song.getByText('Your track', { exact: true })).toBeVisible({ timeout: 30_000 });
  // a phone: Keep my track is the main button, Send to my laptop a small link under it
  const send = song.getByRole('button', { name: 'Send to my laptop' });
  await expect(send).toBeVisible();
  await expect(song.getByRole('button', { name: 'Keep my track' })).toBeVisible();
  await expect(song.getByRole('button', { name: 'Keep this track' })).toHaveCount(0);
  await song.scrollIntoViewIfNeeded();
  await shoot(page, '01-home-song-send-to-laptop');

  // the send box
  await send.click();
  const email = `laptop-${Date.now()}@example.com`;
  const field = song.getByRole('textbox', { name: 'Your email' });
  await expect(field).toBeFocused();
  await expect(song.getByText('No code, no password.')).toBeVisible();
  await field.fill(email);
  await shoot(page, '02-send-box');
  const since = new Date();
  await song.getByRole('button', { name: 'Send link' }).click();
  await expect(song.getByText('Sent. Open the email on your laptop.')).toBeVisible();
  await expect(song.getByRole('button', { name: 'Keep playing here' })).toBeVisible();
  await shoot(page, '03-sent');
  expect(await sentEvents(page)).toEqual(expect.arrayContaining(['make-song', 'song-made', 'send-laptop', 'link-sent']));

  // the email: the song's name in the subject, one button with the link
  const mail = await newestMail(email, since) as Awaited<ReturnType<typeof newestMail>> & { html: string };
  // a visitor's track is not named in the subject: only a track of the signed-in account, sent to its own address, is
  // (server/src/auth/laptopLink.ts)
  expect(mail.subject).toBe('Your track is waiting');
  const link = new RegExp(`${prodUrl.replace(/[.:/]/g, '\\$&')}/open\\?link=[A-Za-z0-9_-]{43}`).exec(mail.text)?.[0];
  expect(link).toBeTruthy();
  expect(mail.html).toContain('>Open my track</a>');
  // no account until the link is opened (a typo makes none)
  expect(await prodSql('select 1 from users where email = $1', [email])).toHaveLength(0);
  if (SHOTS) {
    const mailPage = await (await browser.newContext({ viewport: { width: 640, height: 520 }, deviceScaleFactor: 2 })).newPage();
    await mailPage.setContent(`<div style="padding:24px;font:13px system-ui;color:#555;border-bottom:1px solid #ddd">From: Shawarma &lt;shawarma@example.com&gt;<br>To: ${email}<br><b style="color:#111;font-size:16px">${mail.subject}</b></div><div style="padding:8px 24px">${mail.html}</div>`);
    await mailPage.screenshot({ path: `${SHOTS}/04-email.png` });
    await mailPage.context().close();
  }

  // the laptop: a second browser, signed out; the link signs in and opens the studio with the song
  const laptopCtx = await browser.newContext({ ...laptop, baseURL: prodUrl });
  await laptopCtx.addInitScript(umami);
  const lap = await laptopCtx.newPage();
  await lap.goto(link!);
  // the link needs a click, and says whose account it opens
  await expect(lap.getByRole('heading', { name: 'Open your track on this computer?' })).toBeVisible();
  await expect(lap.getByText(/^This link signs you in as l\*+@example\.com\.$/)).toBeVisible();
  await lap.getByRole('button', { name: 'Open my track' }).click();
  await expect(lap.locator('.chat-title-text')).toHaveText(request, { timeout: 30_000 });
  await expect(lap.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: request, exact: true })).toBeVisible();
  expect(await sentEvents(lap)).toContain('link-opened');
  await expect(lap.locator('.phone-bar')).toHaveCount(0);
  expect(await prodSql('select 1 from users where email = $1', [email])).toHaveLength(1);
  // the new account's welcome email goes out through the job queue (it polls once a second and runs one job at a
  // time), so it can land after the next email and hide it (the e2e inbox keeps an address's newest email only):
  // wait for it here, so "the newest email" below is the new link's
  await expect.poll(async () => (await newestMail(email, since, 0).catch(() => null))?.subject, { timeout: 30_000 }).toBe('Your first track is one sentence away');
  expect((await prodSql(`select kept_by is not null as kept from visitor_songs order by created_at desc limit 1`))[0].kept).toBe(true);
  await shoot(lap, '05-laptop-studio-with-song');
  // the link worked once: opened again, the friendly page offers a new one
  const again = await (await browser.newContext({ ...laptop, baseURL: prodUrl })).newPage();
  await again.goto(link!);
  await expect(again.getByRole('heading', { name: 'This link has run out' })).toBeVisible();
  const since2 = new Date();
  await again.getByRole('button', { name: 'Send a new link' }).click();
  await expect(again.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  expect((await newestMail(email, since2)).subject).toBe('Your track is waiting');   // asked for signed out: not named either
  await again.context().close();

  // a laptop's studio: Code and the panel's tools in More, no phone tabs
  await lap.locator('.more-button').click();
  await expect(lap.getByRole('menu').getByRole('menuitem')).toHaveText([/^Code/, /^Sounds/, /^History/, /^Downloads/, /^Log/]);
  await lap.keyboard.press('Escape');
  await expect(lap.getByRole('button', { name: 'Edit on my laptop' })).toHaveCount(0);
  await shoot(lap, '10-laptop-studio-unchanged');

  // ---- the phone app (mock v3): keep it on the phone too (today's sign-in), then the chat, ⋯ and My tracks ----
  await song.getByRole('button', { name: 'Keep playing here' }).click();
  await song.getByRole('button', { name: 'Keep my track' }).click();
  // the same address as the laptop: one song in the account, not a second copy ("… 2")
  const phoneEmail = email;
  const sheet = page.getByRole('dialog', { name: 'Keep your track' });
  await sheet.getByRole('textbox', { name: 'Email' }).fill(phoneEmail);
  // count the sheets opened from here: a second one replaces the first with an empty box
  await page.evaluate(() => { const w = window as unknown as { __sheets: number }; w.__sheets = 0; new MutationObserver((l) => { for (const r of l) for (const n of Array.from(r.addedNodes)) if ((n as Element).classList?.contains('signin-sheet')) w.__sheets++; }).observe(document.body, { childList: true, subtree: true }); });
  const typed = await sheet.getByRole('textbox', { name: 'Email' }).inputValue();
  const since3 = new Date();
  // what the tap met: the element under the button's centre, the form's submit, the request and its answer
  const starts: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/auth/email/start')) starts.push(`request ${r.method()}`); });
  page.on('response', (r) => { if (r.url().includes('/auth/email/start')) starts.push(`answer ${r.status()}`); });
  page.on('requestfailed', (r) => { if (r.url().includes('/auth/email/start')) starts.push(`failed ${r.failure()?.errorText}`); });
  await page.evaluate(() => {
    const w = window as unknown as { __tap: string[] };
    w.__tap = [];
    const name = (n: EventTarget | null) => { const el = n as Element | null; return el ? `${el.tagName.toLowerCase()}.${el.className}${el.textContent ? ` "${el.textContent.trim().slice(0, 30)}"` : ''}` : 'none'; };
    for (const type of ['pointerdown', 'click', 'submit']) document.addEventListener(type, (e) => { w.__tap.push(`${type} on ${name(e.target)}${e.defaultPrevented ? ' (prevented)' : ''}`); }, true);
  });
  const sendBox = await sheet.getByRole('button', { name: 'Send code' }).boundingBox();
  // every layer under the tap point, and where the engine's frame lies (it takes taps over Play on an iPhone)
  const layers = () => page.evaluate((b) => {
    if (!b) return 'no box';
    const at = document.elementsFromPoint(b.x + b.width / 2, b.y + b.height / 2).slice(0, 4).map((el) => `${el.tagName.toLowerCase()}.${el.className}`).join(' > ');
    const frames = Array.from(document.querySelectorAll('iframe')).map((f) => { const r = f.getBoundingClientRect(); const cs = getComputedStyle(f); return `${f.className} ${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)} z=${cs.zIndex} pe=${cs.pointerEvents}`; });
    return `${at} | frames: ${frames.join('; ')}`;
  }, sendBox);
  const under = await layers();
  await sheet.getByRole('button', { name: 'Send code' }).click();
  // failed twice under the full hosted run only, never alone: say what the server sent and what the page shows, so the
  // next failure names its cause
  const code = await signInCode(phoneEmail, since3).catch(async (e: Error) => {
    const log = await prodSql(`select kind, period_key, status, error, created_at from email_log where user_id = (select id from users where email = $1) order by id`, [phoneEmail]);
    const shown = await page.locator('[role=dialog], [role=alert]').allInnerTexts().catch(() => []);
    const box = await page.locator('#signin-email').evaluateAll((els) => els.map((el) => ({ value: (el as HTMLInputElement).value, valid: (el as HTMLInputElement).validity.valid })));
    const sheets = await page.evaluate(() => (window as unknown as { __sheets: number }).__sheets);
    throw new Error(`${e.message}\nemail_log: ${JSON.stringify(log)}\nurl: ${page.url()}\nshown: ${JSON.stringify(shown)}\ntyped before the tap: ${JSON.stringify(typed)}\nemail boxes now: ${JSON.stringify(box)}\nsheets opened after the typing: ${sheets}\nunder the button before the tap: ${under}\nunder it now: ${await layers().catch(() => '?')}\nevents: ${JSON.stringify(await page.evaluate(() => (window as unknown as { __tap: string[] }).__tap).catch(() => []))}\nemail/start: ${JSON.stringify(starts)}`);
  });
  await sheet.getByRole('textbox', { name: '6-digit code' }).fill(code);
  await expect(page.getByText('Saved. Now ask for a change')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.app.phone')).toBeVisible();
  // no tabs; no sounds, console, code or versions on the phone's screen: the chat, with the track's card
  await expect(page.getByRole('navigation', { name: 'Views' })).toHaveCount(0);
  await expect(page.locator('.composer .play-bar-text strong')).toHaveText(request);
  await expect(page.locator('.cm-editor')).toBeHidden();
  await expect(page.getByRole('group', { name: 'Track view' })).toHaveCount(0);
  await expect(page.getByRole('tab')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Tracks', exact: true })).toHaveCount(0);
  await expect(page.locator('.quick-chips')).toHaveCount(0);
  const ask = page.getByPlaceholder('Type a change, like “more bass”');
  await expect(ask).toBeVisible();
  // an iPhone's sound is locked again after the sign-in: the pill waits for a tap on Play
  await expect(page.locator('.composer').getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await page.locator('.toast-area').getByRole('button', { name: 'Dismiss' }).click();
  await shoot(page, '06-phone-chat');

  // asking in words; the change is kept by itself, with the review bar; Undo gives the track as it was
  const songName = request;
  expect(await codeOf(phoneEmail, songName)).toContain('setcpm(30)');
  await ask.fill('Make it faster');
  await page.locator('.composer .send-round').click();
  const strip = page.getByRole('region', { name: 'New version' });
  await expect(strip.getByRole('button', { name: 'Try another' })).toBeVisible({ timeout: 30_000 });
  await expect(strip.getByRole('button', { name: 'Undo', exact: true })).toBeVisible();
  await expect(strip.getByRole('button', { name: 'Keep' })).toHaveCount(0);
  await expect.poll(() => codeOf(phoneEmail, songName)).toContain('setcpm(40)');   // kept by itself
  // (this phone is an iPhone that has had no tap on Play yet: the sound is locked, so the bar asks for the tap)
  await expect(strip.getByText('Tap to hear it')).toBeVisible();
  await expect(page.locator('.msg.ai:not(.msg-hint)')).toHaveText('Made it faster.', { useInnerText: true });   // said once, not twice
  await shoot(page, '07-phone-after-change-review-bar');
  // the chat shows no code on the phone, and no second card for the change
  await expect(page.getByRole('region', { name: "Shawarma's change" })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Show changes' })).toHaveCount(0);
  await expect(page.locator('.hunk')).toHaveCount(0);
  await strip.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(strip).toHaveCount(0);
  await expect.poll(() => codeOf(phoneEmail, songName)).toContain('setcpm(30)');
  // again: saved as the track with no tap
  await ask.fill('Make it faster');
  await page.locator('.composer .send-round').click();
  await expect(strip.getByRole('button', { name: 'Try another' })).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => codeOf(phoneEmail, songName)).toContain('setcpm(40)');

  // ⋯: Share a link goes straight to the share sheet, no nickname first; Download MP3 is there
  await page.evaluate(() => {
    (window as unknown as { __shared: string[] }).__shared = [];
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (d: { url: string }) => { (window as unknown as { __shared: string[] }).__shared.push(d.url); } });
  });
  const more = page.locator('.composer').getByRole('button', { name: 'More', exact: true });
  await more.click();
  const list = page.locator('.action-sheet');
  await expect(list.getByRole('button')).toHaveText([/Share a link/, /Download MP3/, /Download WAV/, /Get the parts/, /For games/, /Video for TikTok/, /Music for my video/, /See the code/, /Rename/, /Delete/]);
  await shoot(page, '08-phone-more-list');
  await list.getByRole('button', { name: 'Share a link' }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __shared: string[] }).__shared)).toEqual([expect.stringMatching(/\/s\/[a-z0-9]+$/)]);
  await expect(page.getByRole('dialog', { name: `Share “${songName}”` })).toHaveCount(0);

  // My tracks: the list of tracks; a tap opens one in the chat
  await page.locator('.phone-bar .phone-round').click();
  const screen = page.getByRole('dialog', { name: 'My tracks' });
  await expect(screen.getByText(songName).first()).toBeVisible();
  // one track, the same one the laptop opened
  await expect(screen.locator('.phone-tracks-list .phone-track-row')).toHaveCount(1);
  expect(await prodSql('select count(*)::int as n from projects p join users u on u.id = p.owner_id where u.email = $1', [email])).toEqual([{ n: 1 }]);
  await shoot(page, '09-phone-my-tracks');
  await screen.getByText(songName).first().click();
  await expect(screen).toHaveCount(0);

  // See the code: read only; "Edit it on my laptop" sends the same link to the account's own address
  await more.click();
  await list.getByRole('button', { name: 'See the code' }).click();
  await expect(page.locator('.phone-code pre')).toContainText('setcpm(40)');
  const since5 = new Date();
  await page.locator('.phone-code').getByRole('button', { name: 'Edit on my laptop' }).click();
  await expect(page.locator('.toast-msg').last()).toHaveText(`We sent a link to ${phoneEmail}. Open it on your laptop.`);
  expect((await newestMail(phoneEmail, since5)).subject).toBe(`Your track is waiting: ${songName}`);
  await phoneCtx.close();
  await laptopCtx.close();
});
