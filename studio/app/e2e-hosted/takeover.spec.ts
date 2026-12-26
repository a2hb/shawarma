// It is added to the reply still working, which reads it at its next step; and when that reply is stuck, Stop ends
// it and the message goes out by itself. The server's own takeover (a POST for a song whose reply is held stops that
// reply) is in server/src/http/chat.hosted.test.ts.
import { expect, test, type Page } from './fixtures';
import { firstSong, oidcPort } from './env';
import { seededBudgets, sql } from './phoneKit';

// The replies here are free ones, and each one in flight holds its first round's worst case against the day's small
// pool of free replies: with replies of earlier specs still held, the pool looks full and the chat box gives way to
// the upgrade card. Room for these, and the seeded budgets back for the specs after
test.beforeAll(async () => { await sql(`update daily_budgets set daily_usd = 1000 where pool in ('free', 'global')`); });
test.afterAll(seededBudgets);

async function signIn(page: Page, email: string) {
  await page.goto('/');
  await page.getByRole('link', { name: /Continue with Google/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('textbox', { name: 'Name' }).fill('Takeover Person');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
  await firstSong(page);
}
const send = async (page: Page, text: string) => {
  await page.getByPlaceholder('Type a change, like “more bass”').fill(text);
  await page.getByRole('button', { name: /Send/ }).click();
};
/** A reply that streams a few words, then waits until it is stopped (the e2e fake AI, server/src/index.ts). */
async function startLongReply(page: Page) {
  await send(page, 'e2e:hang write a longer groove');
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await page.waitForTimeout(800);   // the model is mid-reply
}
/**
 * The page finds the reply still working and waits for it. A message sent now is not refused: it waits to be read.
 * The reply here never takes a next step (it hangs), so the person stops it: it stops, and the message is answered.
 */
async function expectAnswered(page: Page) {
  await expect(page.locator('.wait')).toBeVisible({ timeout: 15_000 });
  await send(page, 'add a clap');
  const waiting = page.locator('.msg.user.queued').filter({ hasText: 'add a clap' });
  await expect(waiting).toBeVisible();
  await expect(page.getByText(/already running|still stopping|still answering/)).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: /free changes/ })).toHaveCount(0);   // no limit card in the box's place
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(page.getByText('Added a clap after the snare.')).toBeVisible({ timeout: 20_000 });
  await expect(waiting).toHaveCount(0);
  await expect(page.getByText(/already running|still stopping|still answering/)).toHaveCount(0);
  await expect(page.getByPlaceholder('Type a change, like “more bass”')).toBeEditable();
}

test('leave for Admin mid-reply, come back: the next message is answered', async ({ page }) => {
  await signIn(page, `takeover-${Date.now()}@example.com`);
  await startLongReply(page);
  await page.goto('/admin');
  await page.goto('/');
  await expectAnswered(page);
  // one request, one reply: the stopped reply kept its words, and the new one changed the track
  await expect(page.locator('.msg.user').filter({ hasText: 'e2e:hang write a longer groove' })).toHaveCount(1);
  await expect(page.locator('.msg.user').filter({ hasText: 'add a clap' })).toHaveCount(1);
});

test('the reply still held on the server (a second tab): the new message is answered there, and the first tab sees its reply stopped', async ({ page, context }) => {
  await signIn(page, `takeover-tab-${Date.now()}@example.com`);
  await startLongReply(page);
  // the first tab keeps its stream open, so its reply really is still running when the second tab sends
  const second = await context.newPage();
  await second.goto('/');
  await expectAnswered(second);
  // the first tab's reply was stopped, with what it had
  await expect(page.getByText('Stopped.', { exact: true })).toBeVisible();
});

// Now it waits its turn: the first reply is never cut off, the second shows it is waiting, and goes after.
test('a message in another song waits for the reply still working, then goes', async ({ page, request }) => {
  await signIn(page, `queue-${Date.now()}@example.com`);
  const firstName = (await page.locator('.chat-title-text').innerText()).trim();
  const origin = new URL(page.url()).origin;
  // a second song, made before the long reply so the sidebar lists it without a reload (a reload stops a reply:
  // nobody is left to read it)
  await page.request.post('/api/projects', { data: { name: 'Second song', code: 's("bd sd")' }, headers: { origin } });
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: /^Second song/ })).toBeVisible();
  const projects = await (await page.request.get('/api/projects')).json() as { id: string; name: string }[];
  const first = projects.find((p) => p.name === firstName)!.id;
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${firstName}`) }).click();
  await startLongReply(page);
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: /^Second song/ }).click();
  await expect(page.locator('.chat-title-text')).toHaveText('Second song');
  await send(page, 'add a clap');
  await expect(page.getByRole('status').filter({ hasText: `Waiting for ${firstName} to finish` })).toBeVisible({ timeout: 10_000 });
  // the first reply ends (here: stopped from its own song), and the waiting message goes
  await page.request.post(`/api/projects/${first}/chat/stop`, { data: {}, headers: { origin } });
  await expect(page.getByText('Added a clap after the snare.')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Waiting for/)).toHaveCount(0);
  void request;
});
