// Admin, Settings end to end: the admin opens Settings, sees a switch the server's environment turns on ("from env"),
// turns a machine on and changes a limit, saves, and after a reload the values hold and come from Settings; the
// machines room follows at once; the change is in the audit log; a bad value is refused with its reason. Then it is
// all put back, so no other spec meets a machine switched on.
import { expect, test, type Browser, type Page } from './fixtures';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { databaseUrl, firstSong, oidcPort } from './env';

async function signIn(page: Page, email: string, name: string) {
  await page.goto('/');
  await page.getByRole('link', { name: /Continue with Google/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('textbox', { name: 'Name' }).fill(name);
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
  await firstSong(page);
}
const fresh = async (browser: Browser) => (await browser.newContext()).newPage();

/** The server's own database (the audit log), through the server package's pg. */
async function audit(): Promise<{ admin_email: string; detail: { key: string; old: unknown; new: unknown } }[]> {
  const req = createRequire(path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../server/package.json'));
  const pg = req('pg') as { Client: new (o: { connectionString: string }) => { connect(): Promise<void>; query(sql: string): Promise<{ rows: never[] }>; end(): Promise<void> } };
  const c = new pg.Client({ connectionString: databaseUrl });
  await c.connect();
  try {
    return (await c.query(`select admin_email::text, detail from admin_audit where action = 'set_setting' order by id`)).rows;
  } finally { await c.end(); }
}

test('admin settings: from env, change, save, reload, the room follows, audit; refused for others; put back', async ({ browser }) => {
  const member = await fresh(browser);
  await signIn(member, `e2e-settings-member-${Date.now()}@example.com`, 'Member Person');
  await member.goto('/admin/settings');
  await expect(member.getByRole('heading', { name: 'Not allowed' })).toBeVisible();

  const page = await fresh(browser);
  await signIn(page, 'e2e-admin@example.com', 'Admin Person');
  await page.goto('/admin/settings');
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Features' })).toHaveAttribute('aria-selected', 'true');
  // the riyal prices are on by the server's environment here (playwright.hosted.config.ts): on, "from env"
  const sar = page.getByRole('switch', { name: 'Prices in riyals' });
  await expect(sar).toBeChecked();
  await expect(page.locator('.aset-row', { has: sar }).getByText('from env')).toBeVisible();
  const save = page.getByRole('button', { name: 'Save changes' });
  await expect(save).toBeDisabled();
  await expect(page.getByText('Keys and passwords (payments, email, AI) stay in the secrets vault and are never shown here.')).toBeVisible();

  // the daily track on, 3 a day; the monthly cap $40
  const daily = page.getByRole('switch', { name: 'Daily track' });
  await expect(daily).not.toBeChecked();
  await daily.check();
  await page.getByRole('spinbutton', { name: 'Daily tracks a day' }).fill('3');
  await page.getByRole('spinbutton', { name: 'Monthly cap, all automations' }).fill('40');
  await expect(page.getByRole('status')).toHaveText('3 unsaved changes');
  // a value the server refuses: its reason, nothing saved
  await page.getByRole('tab', { name: 'Budgets' }).click();
  await page.getByRole('spinbutton', { name: 'Daily track' }).fill('9');
  await save.click();
  await expect(page.getByRole('alert')).toContainText('between $0 and $2');
  await page.getByRole('spinbutton', { name: 'Daily track' }).fill('0.15');
  await save.click();
  await expect(page.getByRole('status')).toHaveText('Saved: 3 changes. It applies now.');

  await page.reload();
  await expect(page.getByRole('switch', { name: 'Daily track' })).toBeChecked();
  await expect(page.getByRole('spinbutton', { name: 'Daily tracks a day' })).toHaveValue('3');
  await expect(page.getByRole('spinbutton', { name: 'Monthly cap, all automations' })).toHaveValue('40');
  // Automations reads the same switch, at once (no deploy); its switch opens the switch's tab in Settings
  await page.goto('/admin/automations');
  const toSettings = page.getByRole('link', { name: 'Daily track: on. Change it in Settings' });
  await expect(toSettings).toHaveAttribute('title', /On \(Daily track in Settings\): up to 3 a day\./);
  await page.getByRole('link', { name: 'Push messages: on. Change it in Settings' }).or(page.getByRole('link', { name: 'Push messages: off. Change it in Settings' })).click();
  await expect(page).toHaveURL(/\/admin\/settings\?tab=messages$/);
  await expect(page.getByRole('tab', { name: 'Messages' })).toHaveAttribute('aria-selected', 'true');
  await page.goto('/admin/automations');
  await toSettings.click();
  await expect(page.getByRole('tab', { name: 'Features' })).toHaveAttribute('aria-selected', 'true');

  // Team: the admins from the environment, "from env"
  await page.goto('/admin/settings');
  await page.getByRole('tab', { name: 'Team' }).click();
  await expect(page.getByRole('list', { name: 'Admins' })).toContainText('e2e-admin@example.com');

  // a value from the environment, kept here as it is: one tap on "from env", then Save (its line can then leave the file)
  await page.getByRole('tab', { name: 'Features' }).click();
  const sarRow = page.locator('.aset-row', { has: page.getByRole('switch', { name: 'Prices in riyals' }) });
  await sarRow.getByRole('button', { name: 'from env' }).click();
  await expect(sarRow.getByText('kept here when you save')).toBeVisible();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved: 1 change. It applies now.');
  await expect(sarRow.getByText('from env')).toHaveCount(0);
  await expect(page.getByRole('switch', { name: 'Prices in riyals' })).toBeChecked();

  // every change in the audit log: who, which, old -> new
  const rows = await audit();
  expect(rows.map((r) => [r.admin_email, r.detail.key, r.detail.old, r.detail.new])).toEqual([
    ['e2e-admin@example.com', 'dailyTrack', false, true],
    ['e2e-admin@example.com', 'dailyTrackPerDay', 2, 3],
    ['e2e-admin@example.com', 'machinesMonthUsd', 50, 40],
    ['e2e-admin@example.com', 'priceSar', true, true],
  ]);

  // put back
  await page.getByRole('switch', { name: 'Daily track' }).uncheck();
  await page.getByRole('spinbutton', { name: 'Daily tracks a day' }).fill('2');
  await page.getByRole('spinbutton', { name: 'Monthly cap, all automations' }).fill('50');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved: 3 changes. It applies now.');
});
