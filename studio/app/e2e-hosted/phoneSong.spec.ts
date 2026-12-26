// A hosted account on a phone (390px; iPhone 15 on WebKit, Pixel 7 on Chromium), mock v3: the chat with no tabs,
// See the code's "Edit it on my laptop" mails the account's own address, and a Free account out of free replies gets
// the limit in place of the composer. WebKit is silenced (e2e/silence.ts).
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices, webkit, type Browser, type BrowserType, type Page } from '@playwright/test';
import { answerViewQuestion, expect, test } from './fixtures';
import { databaseUrl, firstSong, oidcPort } from './env';
import { newestMail } from './mail';
import { assertSilent, silenceContext } from '../e2e/silence';
import { launch } from '../e2e/browsers';

type PgClient = { connect(): Promise<void>; query(sql: string, values?: unknown[]): Promise<{ rows: any[] }>; end(): Promise<void> };
const pg = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../server/package.json'))('pg') as { Client: new (o: { connectionString: string }) => PgClient };
async function sql(text: string, values: unknown[] = []) {
  const c = new pg.Client({ connectionString: databaseUrl });
  await c.connect();
  try { return (await c.query(text, values)).rows; } finally { await c.end(); }
}

const strip = <T extends { defaultBrowserType?: unknown }>(d: T) => { const { defaultBrowserType: _bt, ...rest } = d; return rest; };
const PHONES: { name: string; type: BrowserType; device: object; args: string[] }[] = [
  { name: 'iPhone 15 (WebKit)', type: webkit, device: strip(devices['iPhone 15']), args: [] },
  { name: 'Pixel 7 (Chromium)', type: chromium, device: strip(devices['Pixel 7']), args: ['--mute-audio', '--disable-audio-output', '--site-per-process', '--autoplay-policy=document-user-activation-required'] },
];

async function signIn(page: Page, email: string) {
  await page.goto('/');
  await page.getByRole('link', { name: /Continue with Google/ }).first().tap();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('textbox', { name: 'Name' }).fill('Phone Tester');
  await page.getByRole('button', { name: 'Sign in as this person' }).tap();
  await firstSong(page);
  await expect(page.locator('.app.phone')).toBeVisible();
}

for (const phone of PHONES) {
  test.describe(phone.name, () => {
    let browser: Browser;
    test.beforeAll(async () => { browser = await launch(phone.type, { headless: true, args: phone.args }); });
    test.afterAll(async () => { await browser?.close(); });

    test(`${phone.name}: Edit it on my laptop goes to the account's own address; the composer gives way to Free's limit`, async ({ baseURL }) => {
      const context = await browser.newContext({ ...phone.device, baseURL });
      if (phone.type === webkit) await silenceContext(context);
      const page = await context.newPage();
      await answerViewQuestion(page);
      const email = `phone-song-${phone.type.name()}-${Date.now()}@example.com`;
      try {
        const signedUp = new Date();
        await signIn(page, email);
        // the welcome email goes out on its own; it is in before the link's (one inbox file per address)
        await expect.poll(async () => (await newestMail(email, signedUp, 500).catch(() => null))?.subject, { timeout: 30_000 }).toMatch(/first track/);
        // the phone app: the chat, no tabs
        await expect(page.getByRole('navigation', { name: 'Views' })).toHaveCount(0);
        await expect(page.getByText('Easier on a computer')).toHaveCount(0);
        // See the code: Edit it on my laptop emails the account's own address a link that opens this track
        await page.locator('.composer').getByRole('button', { name: 'More', exact: true }).tap();
        await page.locator('.action-sheet').getByRole('button', { name: 'See the code' }).tap();
        const since = new Date();
        await page.locator('.phone-code').getByRole('button', { name: 'Edit on my laptop' }).tap();
        await expect(page.locator('.toast-msg')).toHaveText(`We sent a link to ${email}. Open it on your laptop.`);
        expect((await newestMail(email, since, 30_000)).subject).toMatch(/^Your track is waiting: /);
        await page.locator('.phone-code').getByRole('button', { name: 'Close', exact: true }).tap();

        // Free with the week's free changes used: the limit card comes back over the composer, which stays, switched off
        await sql('update users set free_taste_replies = 5 where email = $1', [email]);
        await page.getByPlaceholder('Type a change, like “more bass”').fill('add a clap');
        await page.locator('.composer .send-round').tap();
        const said = page.locator('.chat-limit p');
        await expect(said).toContainText("You've used your 5 free changes for this week. Your track is saved.");
        await expect(page.locator('.chat-limit').getByRole('button', { name: 'Start 7-day free trial' })).toBeVisible();
        await expect(page.locator('.chat-limit').getByRole('button', { name: 'Share this track' })).toBeVisible();
        await expect(page.getByPlaceholder('Type a change, like “more bass”')).toBeDisabled();
        if (phone.type === webkit) await assertSilent(page);
      } finally { await context.close(); }
    });
  });
}
