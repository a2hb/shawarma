// Continue with email in a normal browser, on the prerendered site: the code arrives by email (the e2e's mail
// files), a wrong code says how many tries are left, the right one signs in. The same address later signs into
// the same account through Google.
import { expect, test } from './fixtures';
import { firstSong, oidcPort, prodUrl } from './env';
import { newestMail, signInCode } from './mail';

test('sign in with an emailed code: wrong code, tries left, then in; Google finds the same account', async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: prodUrl });
  const page = await ctx.newPage();
  await page.goto('/');
  const hero = page.locator('.hm-price');
  // a real browser: Google first, email next to it, no way-out block
  await expect(hero.getByRole('link', { name: /Continue with Google/ })).toBeVisible();
  await expect(page.locator('.inapp-way')).toHaveCount(0);
  await hero.getByRole('button', { name: 'Continue with email' }).click();
  const sheet = page.getByRole('dialog', { name: 'Sign in with your email' });
  await expect(sheet).toContainText('By continuing you agree to the Terms and the Privacy policy.');

  await sheet.getByRole('button', { name: 'Send code' }).click();
  await expect(sheet.getByRole('alert')).toHaveText('Enter your email address.');
  const email = `code-${Date.now()}@example.com`;
  await sheet.getByRole('textbox', { name: 'Email' }).fill(email);
  const since = new Date();
  await sheet.getByRole('textbox', { name: 'Email' }).press('Enter');
  const code = await signInCode(email, since);
  const mail = await newestMail(email, since);
  expect(mail.text).toContain('It works for 10 minutes.');

  const box = sheet.getByRole('textbox', { name: '6-digit code' });
  await box.fill(code === '123456' ? '654321' : '123456');
  await expect(sheet.getByRole('alert')).toHaveText('That code is wrong. 4 tries left.');
  await box.fill(code);
  await firstSong(page);
  await expect(page.locator('.app')).toBeVisible();
  await expect(page.getByRole('button', { name: new RegExp(`^Account: `) })).toBeVisible();
  await ctx.close();

  // the same address through Google: the same account (its first song is there, no chooser)
  const g = await (await browser.newContext({ baseURL: prodUrl })).newPage();
  await g.goto('/');
  await g.getByRole('link', { name: /Continue with Google/ }).first().click();
  await expect(g).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await g.getByRole('textbox', { name: 'Email' }).fill(email);
  await g.getByRole('textbox', { name: 'Name' }).fill('Code Person');
  await g.getByRole('button', { name: 'Sign in as this person' }).click();
  await expect(g.getByRole('heading', { name: 'What do you want to hear?', level: 1 })).toHaveCount(0);
  await expect(g.locator('.app')).toBeVisible();
});

test('an expired or used-up code offers a new one at once; resend waits a minute', async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: prodUrl });
  const page = await ctx.newPage();
  await page.goto('/');
  await page.locator('.hm-price').getByRole('button', { name: 'Continue with email' }).click();
  const sheet = page.getByRole('dialog', { name: 'Sign in with your email' });
  const email = `tries-${Date.now()}@example.com`;
  await sheet.getByRole('textbox', { name: 'Email' }).fill(email);
  const since = new Date();
  await sheet.getByRole('button', { name: 'Send code' }).click();
  const code = await signInCode(email, since);
  const wrong = code === '000000' ? '111111' : '000000';
  const box = sheet.getByRole('textbox', { name: '6-digit code' });
  const resend = sheet.getByRole('button', { name: /^Send a new code/ });
  await expect(resend).toBeDisabled();
  for (const left of ['4 tries left.', '3 tries left.', '2 tries left.', '1 try left.']) {
    await box.fill(wrong);
    await expect(sheet.getByRole('alert')).toHaveText(`That code is wrong. ${left}`);
  }
  // the minute counts down
  await expect(resend).toHaveText(/^Send a new code in [1-5]\d s$/);
  await box.fill(wrong);
  await expect(sheet.getByRole('alert')).toHaveText('That code is wrong, and that was the last try. Send a new code.');
  await expect(resend).toBeEnabled();
  await expect(resend).toBeFocused();
  // the right code is no use now
  await box.fill(code);
  await expect(sheet.getByRole('alert')).toHaveText('That code had too many wrong tries. Send a new one.');
  const again = new Date();
  await resend.click();
  await expect(resend).toBeDisabled();
  await box.fill(await signInCode(email, again));
  await firstSong(page);
  await expect(page.locator('.app')).toBeVisible();
  await ctx.close();
});
