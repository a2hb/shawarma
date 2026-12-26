// The guides' Listen buttons and Open in Shawarma, on the production build served by the hosted server
// (its CSP, its byte ranges, the prerendered pages). Headless and muted.
import { expect, test } from './fixtures';
import { prodUrl } from './env';

test.use({ baseURL: prodUrl });

test('Listen plays one recording at a time, under the page CSP, and stops at its end', async ({ page }) => {
  const violations: string[] = [];
  page.on('console', (m) => { if (/Content Security Policy|Refused to/.test(m.text())) violations.push(m.text()); });
  const audio: { status: number; type: string }[] = [];
  page.on('response', (r) => { if (r.url().includes('/learn-audio/') && r.url().endsWith('.mp3')) audio.push({ status: r.status(), type: r.headers()['content-type'] ?? '' }); });

  await page.goto('/learn/tutorial');
  // nothing loads before a press
  await page.waitForTimeout(500);
  expect(audio).toEqual([]);
  const buttons = page.locator('button.ld-listen[data-listen]');
  expect(await buttons.count()).toBeGreaterThan(15);
  const playing = page.locator('button.ld-listen[data-playing="true"]');

  await buttons.nth(0).click();
  await expect(buttons.nth(0)).toHaveText('Stop');
  await expect.poll(() => audio.length).toBeGreaterThan(0);
  expect(audio[0].type).toBe('audio/mpeg');
  expect([200, 206]).toContain(audio[0].status);

  // the next one takes over
  await buttons.nth(1).click();
  await expect(buttons.nth(1)).toHaveText('Stop');
  await expect(buttons.nth(0)).toHaveText('Listen');
  await expect(playing).toHaveCount(1);
  // still playing a moment later (a failed load would have reset it), then stops by itself at the end
  await page.waitForTimeout(1500);
  await expect(buttons.nth(1)).toHaveText('Stop');
  await expect(buttons.nth(1)).toHaveText('Listen', { timeout: 15_000 });
  await expect(playing).toHaveCount(0);

  // from the keyboard: Enter plays, Enter again stops; Escape stops too
  await buttons.nth(2).focus();
  await page.keyboard.press('Enter');
  await expect(buttons.nth(2)).toHaveText('Stop');
  await page.keyboard.press('Enter');
  await expect(buttons.nth(2)).toHaveText('Listen');
  await page.keyboard.press('Enter');
  await expect(buttons.nth(2)).toHaveText('Stop');
  await page.keyboard.press('Escape');
  await expect(playing).toHaveCount(0);

  // the cheat sheet's icon buttons are named after their code
  await page.goto('/learn/cheat-sheet');
  const row = page.getByRole('button', { name: 'Listen: s("bd sd hh sd")' });
  await row.click();
  await expect(page.getByRole('button', { name: 'Stop: s("bd sd hh sd")' })).toBeVisible();
  expect(violations).toEqual([]);
});

test('Open in Shawarma: signed out, through sign-in, to a new project with that song; the Free limit says so', async ({ page }) => {
  await page.goto('/learn/examples');
  await page.locator('section', { has: page.locator('#house') }).getByRole('link', { name: 'Open in Shawarma' }).click();
  await page.getByRole('textbox', { name: 'Email' }).fill(`open-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Name' }).fill('Open Tester');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();

  const projects = page.getByRole('navigation', { name: 'Your tracks' });
  const code = page.locator('.cm-content');
  await expect(projects.getByRole('button', { name: /^House groove/ })).toBeVisible({ timeout: 60_000 });
  await expect(code).toContainText('const stabs = note(');
  await expect(page).toHaveURL(`${prodUrl}/`);
  // not played until asked
  await expect(page.getByRole('button', { name: 'Play track' }).first()).toBeVisible();

  // a snippet, by id
  await page.goto('/learn/tutorial');
  await page.getByRole('link', { name: 'Open in Shawarma' }).first().click();
  await expect(projects.getByRole('button', { name: /^Guide example/ })).toBeVisible({ timeout: 60_000 });
  await expect(code).toHaveText(/^s\("bd sd"\)\W*$/);   // the line's inline play button adds a glyph

  // a third, then the Free plan's limit: the server's message, no new project
  await page.goto('/open?example=breakbeat');
  await expect(projects.getByRole('button', { name: /^Breakbeat/ })).toBeVisible({ timeout: 60_000 });
  await page.goto('/open?example=ambient');
  await expect(page.getByText(/the most on the Free plan/)).toBeVisible({ timeout: 60_000 });
  await expect(projects.getByRole('button', { name: /^Ambient pad/ })).toHaveCount(0);

  // an id that is not ours opens nothing
  await page.goto('/open?snippet=__proto__');
  await expect(page).toHaveURL(`${prodUrl}/`);
  // the notice ("Created Breakbeat"), not History's first version, which is labelled just "Created"
  await expect(page.getByText(/Created \S/)).toHaveCount(0);
});

// While a guide's recording plays, the notes sounding are outlined in its code (from the notes saved with the
// recording), with a progress line under it; Stop clears both.
test('Listen outlines the notes as they sound, with a progress line; Stop clears them', async ({ page }) => {
  await page.goto('/learn/examples');
  const fig = page.locator('figure', { has: page.locator('pre[aria-label="Maqam groove: the code"]') });
  const lit = fig.locator('.ld-note.on');
  await expect(lit).toHaveCount(0);
  await fig.getByRole('button', { name: 'Play: Maqam groove' }).click();
  await expect(fig.getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect.poll(() => lit.count(), { timeout: 10_000 }).toBeGreaterThan(0);
  // the lit notes are the song's own words, and they move with the song
  const seen = new Set<string>();
  for (let i = 0; i < 20; i++) {
    seen.add((await lit.allTextContents()).sort().join('|'));
    await page.waitForTimeout(120);
  }
  expect(seen.size).toBeGreaterThan(3);
  expect([...seen].join('|')).toMatch(/darbuka|x/);
  const progress = fig.locator('[data-code-progress]');
  await expect(progress).toBeVisible();
  const p1 = Number(await progress.evaluate((el) => el.style.getPropertyValue('--p')));
  await page.waitForTimeout(800);
  expect(Number(await progress.evaluate((el) => el.style.getPropertyValue('--p')))).toBeGreaterThan(p1);
  if (process.env.SHOTS_DIR) await fig.screenshot({ path: `${process.env.SHOTS_DIR}/guide-playing.png` });
  await fig.getByRole('button', { name: 'Stop' }).click();
  await expect(lit).toHaveCount(0);
  await expect(progress).toBeHidden();
});
