// Hosted Shawarma end to end, against the local fakes: landing -> Continue with Google (fake provider) ->
// app -> new project -> Free's free replies, then chat refused with "Start 7-day free trial" -> fake Polar "Start trial
// (test)" -> on the trial, chat works (fake AI) -> the trial's allowance used up -> Manage billing ->
// "End trial now" in the fake portal -> Pro's allowance and Think deeper -> sign out -> landing.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from './fixtures';
import { databaseUrl, firstSong, oidcPort, polarPort, prodUrl } from './env';
import { openPanel } from '../e2e/panels';

// pg lives in the server package
type PgClient = { connect(): Promise<void>; query(sql: string, values?: unknown[]): Promise<unknown>; end(): Promise<void> };
const pg = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../server/package.json'))('pg') as {
  Client: new (o: { connectionString: string }) => PgClient;
};

async function clearSeededUsage(email: string) {
  const c = new pg.Client({ connectionString: databaseUrl });
  await c.connect();
  try { await c.query(`delete from usage_events where cost_usd >= 1 and user_id = (select id from users where email = $1)`, [email]); } finally { await c.end(); }
}
async function seedUsage(email: string, usd: number) {
  const c = new pg.Client({ connectionString: databaseUrl });
  await c.connect();
  try {
    await c.query(
      `insert into usage_events (user_id, model, input_tokens, output_tokens, cost_usd, created_at)
       select id, 'claude-opus-5-5', 1000, 100, $2, now() from users where email = $1`,
      [email, usd],
    );
  } finally { await c.end(); }
}

/** Uses up someone's free replies (users.free_taste_replies). */
async function useFreeReplies(email: string) {
  const c = new pg.Client({ connectionString: databaseUrl });
  await c.connect();
  try { await c.query('update users set free_taste_replies = 5 where email = $1', [email]); } finally { await c.end(); }
}

const send = async (page: Page, text: string) => {
  await page.getByPlaceholder('Type a change, like “more bass”').fill(text);
  await page.getByRole('button', { name: /Send/ }).click();
};

test('sign in, free replies then chat refused on Free, start the trial, use up its AI, end the trial, Pro, sign out', async ({ page }) => {
  const email = `e2e-${Date.now()}@example.com`;

  // signed out: the landing page
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Music from one sentence');
  await page.getByRole('link', { name: /Continue with Google/ }).first().click();

  // the fake Google
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('textbox', { name: 'Name' }).fill('Hosted Tester');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
  await firstSong(page);

  // the app, with the account at the top of the track panel
  const account = page.getByRole('button', { name: /^Account: Hosted Tester, Free plan$/ });
  await expect(account).toBeVisible();
  await expect(page.locator('.cm-content')).toBeVisible();

  // a new project
  await page.getByRole('button', { name: 'New track', exact: true }).click();
  await page.getByRole('link', { name: 'Start from a ready track' }).click();   // New track asks what to hear first; the box is behind its link
  const dialog = page.getByRole('dialog', { name: 'New track' });
  await dialog.getByLabel('Track name').fill('Hosted song');
  await dialog.getByRole('button', { name: 'Create track' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { level: 2, name: /Hosted song/ })).toBeVisible();
  await page.evaluate(() => (window as any).__editor.current.setCode('s("bd sd hh*8")'));

  // only the cleanly licensed sample packs: the runtime is told so, the sound browser has no drum
  // machines, and the song check calls them unknown
  await expect(page.locator('iframe.runtime-frame')).toHaveAttribute('src', /[?&]p=hosted(&|$)/);
  await openPanel(page, 'Sounds');
  await expect(page.getByText('Loading sounds…')).toHaveCount(0, { timeout: 60_000 });
  await expect(page.getByRole('button', { name: 'Play bd', exact: true }).first()).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search sounds' }).fill('tr808');
  await expect(page.getByText('RolandTR808', { exact: true })).toHaveCount(0);
  await page.getByRole('searchbox', { name: 'Search sounds' }).fill('mridangam');
  await expect(page.getByRole('button', { name: /^Play ta \(mridangam\)$/i }).first()).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search sounds' }).fill('');
  const issues = await page.evaluate(async () => {
    const res = await fetch('/api/inspect', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: 'stack(s("bd sd").bank("RolandTR909"), s("casio"), s("hh"))' }) });
    return ((await res.json()) as { issues: { kind: string; message: string }[] }).issues;
  });
  expect(issues.map((i) => i.kind)).toEqual(['unknown_sound']);
  for (const n of ['RolandTR909_bd', 'RolandTR909_sd', 'casio']) expect(issues[0].message).toContain(n);
  await page.locator('.panel-back-button').click();   // back to the code

  // Free: a few free replies (said under the composer and in the account menu), no Think deeper (a tap says why)
  const lockedDeep = page.locator('button.toggle.locked', { hasText: 'Careful mode' });
  await lockedDeep.click();
  await expect(page.getByText('It comes with paid Pro, after the free trial.', { exact: false })).toBeVisible();
  await lockedDeep.click();
  await expect(page.locator('.composer-note')).toHaveText('5 of 5 free changes left this week.');
  await send(page, 'add a clap');
  await expect(page.getByText('Added a clap after the snare.')).toBeVisible();
  await expect(page.locator('.composer-note')).toHaveText('4 of 5 free changes left this week.');
  await account.click();
  await expect(page.getByRole('dialog', { name: 'Account' }).getByText('4 of 5 free changes left this week.')).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Account' }).getByRole('button', { name: 'Start 7-day free trial' })).toBeVisible();
  await page.keyboard.press('Escape');

  // the week's free changes used: the card over the chat box (the track is saved, the day the next 5 come, two
  // ways on); the box stays in view, switched off; the message goes back out of the chat (one card, not a bubble
  // and a refusal per try)
  await useFreeReplies(email);
  await send(page, 'add a clap');
  const refusal = page.locator('.chat-limit', { hasText: "You've used your 5 free changes for this week. Your track is saved. 5 new free changes come on" });
  await expect(refusal).toBeVisible();
  await expect(refusal.getByRole('button', { name: 'Share this track' })).toBeVisible();
  await expect(page.getByPlaceholder('Type a change, like “more bass”')).toBeDisabled();
  await expect(page.locator('.composer-note')).toHaveText('0 of 5 free changes left this week.');
  await expect(page.locator('.msg.user')).toHaveCount(1);
  await expect(page.locator('.msg.err')).toHaveCount(0);
  await account.click();
  await expect(page.getByRole('dialog', { name: 'Account' }).getByText('Free plan. 0 of 5 free changes left this week.')).toBeVisible();
  await page.keyboard.press('Escape');

  // Start 7-day free trial -> the fake Polar checkout (card kept, $0 today) -> back on Pro's trial
  await refusal.getByRole('button', { name: 'Start 7-day free trial' }).click();
  const upgrade = page.getByRole('dialog', { name: 'Start 7-day free trial' });
  await expect(upgrade.getByText(/charged when the trial ends/)).toBeVisible();
  await upgrade.getByRole('button', { name: 'Continue to checkout' }).click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${polarPort}/checkout/`));
  await expect(page.getByText('7-day free trial: $0.00 today')).toBeVisible();
  await page.getByRole('button', { name: 'Start trial (test)' }).click();
  await expect(page).toHaveURL(/\/billing\/success\?checkout_id=/);
  await expect(page.getByRole('heading', { name: 'Your free trial has started.' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Back to your tracks' }).click();

  // on the trial: chat works (no dollar amounts in hosted mode); Think deeper waits for paid Pro
  const proAccount = page.getByRole('button', { name: /^Account: Hosted Tester, Pro plan$/ });
  await expect(proAccount).toBeVisible();
  // (its menu says the plan)
  await proAccount.click();
  await expect(page.getByRole('dialog', { name: 'Account' }).locator('.account-plan-line')).toContainText('Pro trial');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Hosted song', exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: /Hosted song/ })).toBeVisible();
  await expect(page.locator('button.toggle.locked', { hasText: 'Careful mode' })).toBeVisible();
  await send(page, 'add a clap');
  // the second reply in this chat (the first was a free reply)
  await expect(page.getByText('Added a clap after the snare.')).toHaveCount(2);
  await expect(page.locator('.chat-cost')).toHaveCount(0);

  // the trial's AI runs out (its $2 allowance)
  await seedUsage(email, 2);
  await send(page, 'more');
  await expect(page.locator('.chat-limit', { hasText: "You've used up your trial's chat use. Pro's full chat use starts when the trial ends on" })).toBeVisible();
  await expect(page.locator('.msg.err')).toHaveCount(0);
  await proAccount.click();
  await expect(page.locator('.allowance-used', { hasText: /^\d+ of \d+ changes in the trial · ends / })).toBeVisible();

  // Manage billing -> the fake portal -> end the trial now (charged, active) -> back to Shawarma
  await page.getByRole('button', { name: 'Manage billing' }).click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${polarPort}/portal/`));
  await expect(page.getByText(/Shawarma Pro · trialing/)).toBeVisible();
  await page.getByRole('button', { name: 'End trial now (charge)' }).click();
  await expect(page.getByText(/Shawarma Pro · active, renews/)).toBeVisible();
  await page.getByRole('link', { name: 'Back to Shawarma' }).click();

  // paid Pro: a fresh monthly allowance and Think deeper
  await expect(proAccount).toBeVisible();
  await expect(proAccount).not.toContainText('trial');
  await page.getByRole('button', { name: 'Hosted song', exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: /Hosted song/ })).toBeVisible();
  await expect(page.locator('label.toggle', { hasText: 'Careful mode' }).locator('input')).toBeEnabled();
  await send(page, 'add a clap again');
  await expect(page.getByText('Added a clap after the snare.')).toHaveCount(3);
  await expect(page.locator('.msg.err')).toHaveCount(0);
  await proAccount.click();
  await expect(page.locator('.allowance-used', { hasText: /^\d+ of \d+ changes this month · resets / })).toBeVisible();
  await page.keyboard.press('Escape');

  // the month used up: a top-up on the spot (the fake Polar's one-time order), and the waiting message goes out by itself
  await seedUsage(email, 10);
  await send(page, 'add a shaker');
  const used = page.locator('.chat-limit', { hasText: 'chat use' });
  await expect(used).toBeVisible();
  await expect(used.getByRole('button')).toContainText(['$10about 40 more changes', '$20about 80 more changes']);
  await used.getByRole('button', { name: /\$10/ }).click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${polarPort}/checkout/`));
  await expect(page.getByText('$10.00 once')).toBeVisible();
  await page.getByRole('button', { name: 'Pay (test)' }).click();
  await expect(page.getByText('Added a clap after the snare.')).toHaveCount(4, { timeout: 30_000 });
  await expect(page.locator('.chat-limit')).toHaveCount(0);
  await expect(page).not.toHaveURL(/topup=done/);
  // the seeded spend would count toward everyone's daily cap in the specs after this one
  await clearSeededUsage(email);
  // top-ups any time: the account menu shows what is left and offers both packs
  await proAccount.click();
  const acct = page.getByRole('dialog', { name: 'Account' });
  await expect(acct.getByRole('group', { name: 'Top up' }).getByRole('button')).toHaveText(['$10', '$20']);
  await expect(acct).toContainText(/Top-up left: about \d+ changes/);
  await page.keyboard.press('Escape');

  // sign out: the landing page again, and the API refuses the old session
  await page.goto('/');
  await page.getByRole('button', { name: /^Account: Hosted Tester, Pro plan$/ }).click();
  // privacy and terms are one click away for signed-in people too; there is no public source link
  const about = page.getByRole('navigation', { name: 'About Shawarma' });
  await expect(about.getByRole('link', { name: 'Source code' })).toHaveCount(0);
  await expect(about.getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy');
  await expect(about.getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('link', { name: /Continue with Google/ }).first()).toBeVisible();
  expect((await page.request.get('/api/me')).status()).toBe(401);
});

test('a cancelled sign-in comes back to the landing page with a plain message', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: /Continue with Google/ }).first().click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page).toHaveURL(/\/\?error=access_denied$/);
  await expect(page.getByRole('alert')).toHaveText('Google sign-in was cancelled. Continue with Google to try again.');
});

test('the public pages render for everyone', async ({ page }) => {
  for (const [p, heading] of [['/privacy', /Privacy/], ['/terms', /Terms/]] as const) {
    await page.goto(p);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(heading);
  }
  // the sound credits the CC BY licences ask for
  await expect(page.getByRole('link', { name: 'Salamander Grand Piano V3' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'CC BY-SA 4.0' })).toBeVisible();
  await expect(page.getByText('tidal-drum-machines')).toHaveCount(0);
  // nothing public about source code any more
  await expect(page.getByText(/AGPL|free software|source code/i)).toHaveCount(0);
  // the production server: /source is just an unknown page now
  expect((await page.request.get(`${prodUrl}/source`)).status()).toBe(404);
});
