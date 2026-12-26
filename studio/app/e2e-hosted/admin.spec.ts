// The admin view end to end: a non-admin is refused, the admin (SHAWARMA_ADMIN_EMAILS in
// playwright.hosted.config.ts) finds a user, comps Pro (the user's plan changes), suspends them (their
// next sign-in is refused with its own message) and sees the actions in the audit log.
import { expect, test, type Browser, type Page } from './fixtures';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { databaseUrl, firstSong, oidcPort } from './env';
import { newestMail } from './mail';

async function signIn(page: Page, email: string, name: string, opts: { suspended?: boolean } = {}) {
  await page.goto('/');
  await page.getByRole('link', { name: /Continue with Google/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('textbox', { name: 'Name' }).fill(name);
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
  if (!opts.suspended) await firstSong(page);
}
const fresh = async (browser: Browser) => (await browser.newContext()).newPage();

test('admin: refused for others; users, comp Pro, suspend, audit, spend and funnel', async ({ browser }) => {
  const member = `e2e-member-${Date.now()}@example.com`;
  const user = await fresh(browser);
  await signIn(user, member, 'Member Person');
  await expect(user.getByRole('button', { name: /^Account: Member Person, Free plan$/ })).toBeVisible();
  // no Admin link, and the page refuses
  await user.getByRole('button', { name: /^Account: Member Person/ }).click();
  await expect(user.getByRole('link', { name: 'Admin' })).toHaveCount(0);
  await user.goto('/admin');
  await expect(user.getByRole('heading', { name: 'Not allowed' })).toBeVisible();

  const admin = await fresh(browser);
  await signIn(admin, 'e2e-admin@example.com', 'Admin Person');
  await admin.getByRole('button', { name: /^Account: Admin Person/ }).click();
  await admin.getByRole('link', { name: 'Admin' }).click();
  await expect(admin.getByRole('heading', { name: 'Overview', level: 1 })).toBeVisible();
  // /admin opens the Overview
  await expect(admin).toHaveURL(/\/admin\/overview$/);
  await expect(admin.getByRole('navigation', { name: 'Admin sections' }).getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
  // English only, at one address: /ar/admin comes here, left to right
  // an old tab's address goes to its new page
  await admin.goto('/ar/admin/money');
  await expect(admin).toHaveURL(/\/admin\/ai-spending$/);
  await expect(admin.locator('html')).toHaveAttribute('dir', 'ltr');
  await admin.goto('/admin/inbox');
  await expect(admin).toHaveURL(/\/admin\/activity$/);
  await expect(admin.getByRole('heading', { name: 'Activity', level: 1 })).toBeVisible();
  // light / dark is one tap away here too
  const dark = admin.getByRole('button', { name: 'Dark mode' });
  await dark.click();
  await expect(admin.locator('html')).toHaveAttribute('data-theme', 'dark');
  await dark.click();
  await expect(admin.locator('html')).toHaveAttribute('data-theme', 'light');
  await admin.getByRole('link', { name: 'Users', exact: true }).click();
  await expect(admin).toHaveURL(/\/admin\/users$/);
  await admin.getByRole('searchbox', { name: 'Search by email or name' }).fill(member);
  await admin.getByRole('button', { name: 'Search' }).click();
  await expect(admin).toHaveURL(new RegExp(`/admin/users\\?q=${encodeURIComponent(member)}$`));
  await expect(admin.getByText('1 person')).toBeVisible();
  // the whole row opens the user's page (here: its Plan cell), which keeps the list's query
  await admin.getByRole('row', { name: new RegExp(member) }).getByRole('cell', { name: 'Free', exact: true }).click();
  await expect(admin).toHaveURL(new RegExp(`/admin/users/[0-9a-f-]{36}\\?q=${encodeURIComponent(member)}$`));
  const detail = admin.getByRole('region', { name: `User ${member}` });
  await expect(detail).toContainText('Free');
  // the person's page: the period's AI, the history, their projects (never the code), payments, shares
  await expect(detail.getByRole('heading', { name: /^AI this period: \$0\.00 of \$0\.00/ })).toBeVisible();
  await expect(detail.getByText('No AI use this period.').first()).toBeVisible();
  const history = detail.getByRole('list', { name: 'History, newest first' });
  await expect(history).toContainText('Signed up');
  await expect(history).toContainText('Made a first project');
  await expect(detail.getByRole('heading', { name: 'Projects (1)' })).toBeVisible();
  await expect(detail.getByRole('heading', { name: 'Payments' })).toBeVisible();
  await expect(detail.getByText('No subscription.')).toBeVisible();
  await expect(detail).not.toContainText('s("');

  // comp Pro: the member is on Pro after a reload
  await detail.getByLabel('Comp Pro until').fill('2099-12-31');
  await expect(detail.getByRole('switch', { name: 'Email them that Pro is on' })).toBeChecked();
  await detail.getByLabel('Note in the email').fill('Thanks for trying Shawarma early');
  const compAt = new Date();
  await detail.getByRole('button', { name: 'Comp Pro' }).click();
  // they get an email that Pro is on, with the note
  const mail = await newestMail(member, compAt);
  expect(mail.subject).toBe('Shawarma Pro is on us');
  expect(mail.text).toContain('Thanks for trying Shawarma early');
  await expect(detail).toContainText('Pro (comp)');
  await expect(detail.locator('.admin-audit')).toContainText('Comped Pro, by e2e-admin@example.com');
  await expect(history.getByText(/^Comped Pro until 2099-12-31, by e2e-admin@example.com$/)).toBeVisible();
  await user.goto('/');
  await expect(user.getByRole('button', { name: /^Account: Member Person, Pro plan$/ })).toBeVisible();
  // the emails' Manage billing link: a comped account has no Polar customer, so it says so
  await user.goto('/billing/manage');
  await expect(user.getByRole('heading', { name: "Billing didn't open" })).toBeVisible();
  // comped Pro has no Polar subscription: nothing to manage (server/src/billing/routes.ts)
  await expect(user.getByRole('status')).toContainText('Your Pro is complimentary, so there is no billing to manage.');

  // suspend: signed out, and sign-in is refused
  admin.once('dialog', (d) => void d.accept());
  await detail.getByLabel('Reason').fill('e2e');
  await detail.getByRole('button', { name: 'Suspend' }).click();
  await expect(detail).toContainText('Suspended');
  await expect(detail.locator('.admin-audit')).toContainText('Suspended, by e2e-admin@example.com');
  await user.reload();
  await expect(user.getByRole('heading', { level: 1 })).toContainText('Music from one sentence');
  await signIn(user, member, 'Member Person', { suspended: true });
  await expect(user.getByRole('alert')).toContainText('This account is suspended');

  // back to the list as it was filtered; the chips filter (in the address) and count
  await admin.getByRole('link', { name: '← Users' }).click();
  await expect(admin).toHaveURL(new RegExp(`/admin/users\\?q=${encodeURIComponent(member)}$`));
  await admin.getByRole('searchbox', { name: 'Search by email or name' }).fill('');
  await admin.getByRole('button', { name: 'Search' }).click();
  const plan = admin.getByRole('group', { name: 'Plan' });
  await expect(plan.getByRole('link', { name: /^Comp 1$/ })).toBeVisible();
  await admin.getByRole('group', { name: 'Activity' }).getByRole('link', { name: /^Suspended 1$/ }).click();
  await expect(admin).toHaveURL(/\/admin\/users\?activity=suspended$/);
  await expect(admin.getByRole('row', { name: new RegExp(member) })).toBeVisible();
  await expect(admin.getByText('1 person')).toBeVisible();
  await plan.getByRole('link', { name: /^Free \d+$/ }).click();
  await expect(admin.getByText('No users match.')).toBeVisible();
  // the back button undoes a chip; a sortable column puts its order in the address
  await admin.goBack();
  await expect(admin).toHaveURL(/\/admin\/users\?activity=suspended$/);
  await expect(admin.getByText('1 person')).toBeVisible();
  await admin.getByRole('link', { name: /^AI total/ }).click();
  await expect(admin).toHaveURL(/activity=suspended&sort=ai_all&dir=desc$/);
  await expect(admin.getByRole('columnheader', { name: /AI total/ })).toHaveAttribute('aria-sort', 'descending');

  // AI spending and Funnel: each page has its own address, a reload stays on it
  const nav = admin.getByRole('navigation', { name: 'Admin sections' });
  await nav.getByRole('link', { name: 'AI spending' }).click();
  await expect(admin).toHaveURL(/\/admin\/ai-spending$/);
  await expect(admin.getByRole('heading', { name: 'AI spending', level: 1 })).toBeVisible();
  await expect(admin.getByLabel('Breadcrumb')).toHaveText('Reports /AI spending');
  // the month against the Anthropic limit (SHAWARMA_ANTHROPIC_LIMIT_USD unset: $200), the cost per day by model
  await expect(admin.locator('.adm-stat').filter({ hasText: 'This month' })).toContainText('of $200 limit');
  await expect(admin.getByRole('heading', { name: 'Cost per day', level: 2 })).toBeVisible();
  await admin.getByRole('tab', { name: 'Top users' }).click();
  await expect(admin.getByRole('heading', { name: 'Top users' })).toBeVisible();
  await nav.getByRole('link', { name: 'Funnel' }).click();
  await expect(admin).toHaveURL(/\/admin\/funnel$/);
  await admin.reload();
  await expect(admin.getByRole('heading', { name: 'Funnel', level: 1 })).toBeVisible();
  await expect(admin.locator('.adm-stat').filter({ hasText: /^Sign-ups/ })).toContainText('last 30 days');
  await expect(admin.getByRole('img', { name: 'Funnel, people who signed up in the last 30 days' })).toBeVisible();
  await admin.getByRole('tab', { name: 'Per day' }).click();
  await expect(admin.getByRole('img', { name: 'Sign-ups, trials and payments per day, last 30 days' })).toBeVisible();
  await admin.getByRole('tab', { name: 'By source' }).click();
  await expect(admin.getByRole('cell', { name: 'Direct' })).toBeVisible();
  await admin.getByLabel('Window').selectOption('7');
  await expect(admin).toHaveURL(/\/admin\/funnel\?days=7$/);
  await expect(admin.locator('.adm-stat').filter({ hasText: /^Sign-ups/ })).toContainText('last 7 days');
  await admin.goBack();
  await expect(admin).toHaveURL(/\/admin\/funnel$/);
  await admin.goBack();
  await expect(admin).toHaveURL(/\/admin\/ai-spending$/);
  await expect(admin.getByRole('heading', { name: 'AI spending', level: 1 })).toBeVisible();
});

type PgClient = { connect(): Promise<void>; query(sql: string, values?: unknown[]): Promise<{ rows: any[] }>; end(): Promise<void> };
const pg = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../server/package.json'))('pg') as {
  Client: new (o: { connectionString: string }) => PgClient;
};
async function sql(text: string, values: unknown[] = []) {
  const c = new pg.Client({ connectionString: databaseUrl });
  await c.connect();
  try { return (await c.query(text, values)).rows; } finally { await c.end(); }
}

test('admin Unmet requests and Issues: sounds people asked for that we lack (in words), and the problem reports', async ({ browser }) => {
  // a theremin is still missing; the oud is in the library now, so its gap leaves the list
  await sql(`insert into sound_gaps (sound, kind, used_instead) values ('theremin', 'sound', 'sine'), ('theremin', 'sound', 'gm_violin'), ('oud', 'sound', 'gm_sitar')`);
  await sql(`insert into user_reports (page, text) values ('/contact', 'What I saw: The reply was cut off')`);
  const admin = await fresh(browser);
  await signIn(admin, 'e2e-admin@example.com', 'Admin Person');
  await admin.goto('/admin/unmet');
  await admin.getByRole('tab', { name: /^Sounds/ }).click();
  const theremin = admin.getByRole('row').filter({ hasText: /^Theremin/ });
  await expect(theremin).toContainText('Violin, a pure tone');
  await expect(theremin).not.toContainText('gm_');
  await expect(admin.getByRole('row').filter({ hasText: /^Oud/ })).toHaveCount(0);
  await admin.goto('/admin/issues');
  await expect(admin.getByText('What I saw: The reply was cut off')).toBeVisible();
  await expect(admin.getByRole('link', { name: 'Issues' })).toHaveAttribute('aria-current', 'page');
});

