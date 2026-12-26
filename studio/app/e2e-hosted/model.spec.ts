// "Always use the best model" (server/src/ai/router.ts): shown in Settings, closed on Free and during the
// trial, open on paid Pro and kept across a reload; the admin's Spend tab counts and lists who has it on.
// Screenshots for the feature's report go to test-results/model-*.png.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from './fixtures';
import { databaseUrl, firstSong, oidcPort } from './env';

type PgClient = { connect(): Promise<void>; query(sql: string, values?: unknown[]): Promise<{ rows: any[] }>; end(): Promise<void> };
const pg = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../server/package.json'))('pg') as {
  Client: new (o: { connectionString: string }) => PgClient;
};
async function sql(text: string, values: unknown[] = []) {
  const c = new pg.Client({ connectionString: databaseUrl });
  await c.connect();
  try { return (await c.query(text, values)).rows; } finally { await c.end(); }
}

async function signIn(page: Page, email: string, name: string) {
  await page.goto('/');
  await page.getByRole('link', { name: /Continue with Google/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('textbox', { name: 'Name' }).fill(name);
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
  await firstSong(page);
}
const openSettings = async (page: Page) => {
  await page.getByRole('button', { name: /^Account: / }).click();
  await page.getByRole('dialog', { name: 'Account' }).getByRole('button', { name: 'Settings' }).click();
  return page.getByRole('dialog', { name: 'Settings' });
};

test('Always use the best model: closed on Free and the trial, on for paid Pro, listed for the admin', async ({ browser }) => {
  const email = `e2e-best-${Date.now()}@example.com`;
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
  await signIn(page, email, 'Best Model');
  const [{ id }] = await sql('select id from users where email = $1', [email]);

  // Free: shown, but closed
  let dialog = await openSettings(page);
  const box = dialog.getByRole('switch', { name: 'Always use the best model' });
  await expect(box).toBeDisabled();
  await expect(dialog).toContainText('Paid Pro only');
  await page.keyboard.press('Escape');

  // the trial: still closed
  await sql(`insert into subscriptions (user_id, plan, status, current_period_start, current_period_end, trial_end) values ($1, 'pro', 'trialing', now(), now() + interval '7 days', now() + interval '7 days')`, [id]);
  await page.reload();
  dialog = await openSettings(page);
  await expect(dialog.getByRole('switch', { name: 'Always use the best model' })).toBeDisabled();
  await dialog.screenshot({ path: 'test-results/model-settings-trial.png' });
  await page.keyboard.press('Escape');

  // paid Pro: open; turned on, it stays on after a reload
  await sql(`update subscriptions set status = 'active', trial_end = null, current_period_end = now() + interval '30 days' where user_id = $1`, [id]);
  await page.reload();
  dialog = await openSettings(page);
  const on = dialog.getByRole('switch', { name: 'Always use the best model' });
  await expect(on).toBeEnabled();
  await on.check();
  await expect(on).toBeChecked();
  await page.reload();
  dialog = await openSettings(page);
  await expect(dialog.getByRole('switch', { name: 'Always use the best model' })).toBeChecked();
  await expect(dialog).not.toContainText('Paid Pro only');
  await dialog.screenshot({ path: 'test-results/model-settings-pro.png' });

  // the admin sees the count and the person, and where requests went (sample rows: the e2e server has no real AI)
  for (const [model, reason, n, cost] of [['claude-haiku-5-5', 'tier:small', 6, 0.0007], ['claude-sonnet-5-5', 'tier:normal', 4, 0.009], ['claude-opus-5-5', 'tier:big', 2, 0.04], ['claude-opus-5-5', 'escalate:unhappy', 1, 0.03]] as const) {
    for (let i = 0; i < n; i++) {
      await sql(`insert into route_events (user_id, tier, model, effort, reason) values ($1, $2, $3, 'low', $4)`, [id, reason.startsWith('tier:') ? reason.slice(5) : 'small', model, reason]);
      await sql(`insert into usage_events (user_id, model, input_tokens, output_tokens, cost_usd) values ($1, $2, 0, 0, $3)`, [id, model, cost]);
    }
  }
  const admin = await (await browser.newContext({ viewport: { width: 1280, height: 1400 } })).newPage();
  await signIn(admin, 'e2e-admin@example.com', 'Admin Person');
  await admin.goto('/admin/ai-spending');
  await admin.getByRole('tab', { name: 'Models' }).click();
  const best = admin.getByRole('table', { name: 'Always use the best model' });
  await expect(best.getByRole('columnheader', { name: /^Always the best model: \d+ (person|people), \d+ on paid Pro$/ })).toBeVisible();
  // the person's row in that table (they are also among the top users, from the sample rows)
  await expect(best.getByRole('row', { name: new RegExp(`^${email} Yes `) })).toBeVisible();
  await expect(admin.getByRole('columnheader', { name: 'Why a request went where' })).toBeVisible();
  await expect(admin.getByRole('cell', { name: 'Small request: Haiku' })).toBeVisible();
  await admin.locator('.admin-section').screenshot({ path: 'test-results/model-admin.png' });
});
