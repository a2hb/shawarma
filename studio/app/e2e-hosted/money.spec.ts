// The admin's Money tab end to end: the daily budgets with what each spent, a new daily amount, extra money
// for today and for several days (shown on the budget and in the list, then cancelled), and the charts by who
// the money was for. SHOTS_DIR=<dir> keeps a screenshot of the tab in both themes.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from './fixtures';
import { databaseUrl, firstSong, oidcPort } from './env';

const SHOTS = process.env.SHOTS_DIR;
type PgClient = { connect(): Promise<void>; query(sql: string, values?: unknown[]): Promise<{ rows: { id: string }[] }>; end(): Promise<void> };
const pg = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../server/package.json'))('pg') as {
  Client: new (o: { connectionString: string }) => PgClient;
};

/** A month of made-up AI spend for every audience (the screenshots need something to draw). */
async function seedSpend(email: string) {
  const c = new pg.Client({ connectionString: databaseUrl });
  await c.connect();
  try {
    const { rows } = await c.query('select id from users where email = $1', [email]);
    const now = Date.now();
    const per: Record<string, number> = { paid: 1.6, comp: 0.25, trial: 0.7, free: 0.35, visitor: 0.5 };
    for (let d = 0; d < 30; d++) {
      for (const [aud, base] of Object.entries(per)) {
        const cost = (base * (0.5 + ((d * 7 + aud.length * 3) % 10) / 10) * (d < 8 ? 1.6 : 1)).toFixed(4);
        const at = new Date(now - d * 864e5 - (d === 0 ? 60_000 : 3_600_000));
        if (aud === 'visitor') await c.query(`insert into usage_events (visitor_id, model, input_tokens, output_tokens, cost_usd, created_at, audience) values ('v-seed', 'claude-haiku-5-5', 1, 1, $1, $2, 'visitor')`, [cost, at]);
        else await c.query(`insert into usage_events (user_id, model, input_tokens, output_tokens, cost_usd, created_at, audience, free_taste) values ($1, 'claude-sonnet-5-5', 1, 1, $2, $3, $4, $5)`, [rows[0].id, cost, at, aud, aud === 'free']);
      }
    }
  } finally { await c.end(); }
}

async function signInAdmin(page: Page) {
  await page.goto('/');
  await page.getByRole('link', { name: /Continue with Google/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill('e2e-admin@example.com');
  await page.getByRole('textbox', { name: 'Name' }).fill('Admin Person');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
  await firstSong(page);
}

// other files raise the budgets and leave them: this one starts from the amounts it reads
test.beforeAll(async () => {
  const c = new pg.Client({ connectionString: databaseUrl });
  await c.connect();
  try { await c.query(`update daily_budgets set daily_usd = case pool when 'visitor' then 1 when 'free' then 3 when 'trial' then 2 else 5 end`); }
  finally { await c.end(); }
});

test('money: budgets, a new daily amount, extra money for today and for days, charts by who', async ({ page }) => {
  await signInAdmin(page);
  // the old Money tab is AI spending's Budgets tab now (the first one)
  await page.goto('/admin/money');
  await expect(page).toHaveURL(/\/admin\/ai-spending$/);
  await expect(page.getByRole('link', { name: 'AI spending' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('tab', { name: 'Budgets' })).toHaveAttribute('aria-selected', 'true');
  const visitors = page.getByRole('article', { name: 'Visitors, no account' });
  await expect(visitors).toContainText('of $1.00 today');
  for (const name of ['Free sign-ups', 'On the trial', 'Everyone not paying']) await expect(page.getByRole('article', { name })).toBeVisible();


  // a new amount every day
  await visitors.getByRole('textbox', { name: 'Visitors, no account: amount every day, in dollars' }).fill('2');
  await visitors.getByRole('button', { name: 'Save' }).click();
  await expect(visitors).toContainText('of $2.00 today');

  // extra for today, and for three days with a note
  await visitors.getByRole('button', { name: 'Add $5 to Visitors, no account for today' }).click();
  await expect(visitors).toContainText('of $7.00 today');
  await expect(page.getByRole('article', { name: 'Everyone not paying' })).toContainText('of $10.00 today');
  await visitors.getByText('Extra for more days').click();
  await visitors.getByRole('textbox', { name: 'Extra dollars a day' }).fill('10');
  await visitors.getByRole('textbox', { name: 'How many days' }).fill('3');
  await visitors.getByRole('textbox', { name: 'Note' }).fill('TikTok promo');
  await visitors.getByRole('button', { name: 'Add extra' }).click();
  await expect(visitors).toContainText('of $17.00 today');
  const list = page.getByRole('table').filter({ hasText: 'TikTok promo' }).filter({ hasText: 'Extra a day' });
  await expect(list).toBeVisible();

  // each grey note is a line or two high: a rule meant for another field once made every .admin-note 320 px tall
  for (const note of await page.locator('.admin-note').all()) expect((await note.boundingBox())!.height).toBeLessThan(60);

  await expect(page.getByRole('img', { name: "Today's AI money by who it was for" })).toBeVisible();
  await expect(page.getByRole('heading', { name: /this month, (well within|and the budgets could pass) the \$\d+\.\d\d Anthropic limit/ })).toBeVisible();
  if (SHOTS) {
    await seedSpend('e2e-admin@example.com');
    await page.reload();
    await expect(visitors).toContainText('of $17.00 today');
    await page.setViewportSize({ width: 1280, height: 2600 });
    for (const theme of ['light', 'dark'] as const) {
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await page.screenshot({ path: `${SHOTS}/money-${theme}.png` });
    }
    await page.setViewportSize({ width: 390, height: 2600 });
    await page.screenshot({ path: `${SHOTS}/money-phone.png` });
    await page.setViewportSize({ width: 1280, height: 800 });
  }

  // cancelling the three-day extra takes it off the budget
  await list.getByRole('row', { name: /TikTok promo/ }).getByRole('button', { name: 'Cancel' }).click();
  await expect(visitors).toContainText('of $7.00 today');
});
