// Hosted production build, served by the hosted server itself: its security headers (CSP for the app
// and for the song runtime, Permissions-Policy, Referrer-Policy) break nothing, and the sound packs come
// from the self-hosted packs URL only, never from Strudel's CDN or GitHub. Headless and muted.
import { expect, test } from './fixtures';
import { firstSong, oidcPort, packsPort, prodPort, prodUrl } from './env';
import { openPanel } from '../e2e/panels';

test.use({ baseURL: prodUrl });

/** Origins the hosted app may talk to here: itself (both loopback names), the packs, the fake Google. */
const allowed = new Set([`http://localhost:${prodPort}`, `http://127.0.0.1:${prodPort}`, `http://127.0.0.1:${packsPort}`, `http://127.0.0.1:${oidcPort}`]);

test('the production build plays samples and soundfonts under its CSP, from the self-hosted packs only', async ({ page }) => {
  const violations: string[] = [];
  const foreign = new Set<string>();
  // in every frame, the sandboxed song runtime included
  await page.addInitScript(() => {
    // the Trusted Types policy is report-only (server/src/http/cspReports.ts): it reports, it never blocks
    document.addEventListener('securitypolicyviolation', (e) => { if (e.disposition !== 'report') console.error(`CSP violation: ${e.violatedDirective} ${e.blockedURI} on ${location.href}`); });
  });
  // Chrome reports some blocks (worklet modules) only as a failed load, not as a violation event
  page.on('console', (m) => { if (!/report-only/i.test(m.text()) && /CSP violation|Content Security Policy|Refused to|Failed to load worklet|could not load AudioWorklet/.test(m.text())) violations.push(m.text().slice(0, 300)); });
  page.on('request', (r) => { const o = new URL(r.url()).origin; if (o.startsWith('http') && !allowed.has(o)) foreign.add(o); });

  const landing = await page.goto('/');
  const csp = landing!.headers()['content-security-policy'];
  expect(csp).toContain("script-src 'self'");
  expect(csp).not.toContain('unsafe-eval');
  expect(landing!.headers()['permissions-policy']).toContain('camera=()');
  expect(landing!.headers()['referrer-policy']).toBe('strict-origin-when-cross-origin');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Music from one sentence');

  await page.getByRole('link', { name: /Continue with Google/ }).first().click();
  await page.getByRole('textbox', { name: 'Email' }).fill(`csp-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Name' }).fill('CSP Tester');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
  await firstSong(page);
  await expect(page.getByRole('button', { name: /^Account: CSP Tester, Free plan$/ })).toBeVisible();
  await page.getByRole('button', { name: 'New track', exact: true }).click();
  await page.getByRole('link', { name: 'Start from a ready track' }).click();   // New track asks what to hear first; the box is behind its link
  const dialog = page.getByRole('dialog', { name: 'New track' });
  await dialog.getByLabel('Track name').fill('CSP song');
  await dialog.getByRole('button', { name: 'Create track' }).click();
  await expect(dialog).toBeHidden();

  // the runtime frame: sandboxed, told where the packs are, with its own policy
  const frame = page.locator('iframe.runtime-frame');
  await expect(frame).toHaveAttribute('src', new RegExp(`[?&]s=${encodeURIComponent(`http://127.0.0.1:${packsPort}/packs`)}(&|$)`));
  const runtime = await page.request.get(`${prodUrl}/runtime.html`);
  expect(runtime.headers()['content-security-policy']).toContain("'unsafe-eval'");
  expect(runtime.headers()['content-security-policy']).not.toMatch(/b-cdn|github/);

  // samples (uzu-drumkit, piano) and a GM soundfont, all through the packs URL
  const content = page.locator('.cm-content');
  await content.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('stack(s("bd*4"), note("c3 e3").s("piano"), note("g3").s("gm_epiano1"))');
  await expect(content).toContainText('gm_epiano1');
  const rms = async () => Number(await page.getByTestId('level-meter').getAttribute('data-rms'));
  // picking the starter played it (StartChooser) and a new track keeps the player going: stop it, so Play starts the code above.
  // Wait for it to start: on a busy machine it starts after a quick look, and a playing song redraws Play song
  // on every beat, so the click below never lands
  const playing = page.getByRole('button', { name: 'Stop track' }).first();
  if (await playing.waitFor({ state: 'visible', timeout: 15_000 }).then(() => true, () => false)) await playing.click();
  await expect(playing).toBeHidden();
  await page.getByRole('button', { name: 'Play track' }).first().click();
  await expect.poll(rms, { timeout: 60_000, intervals: [100] }).toBeGreaterThan(0.001);
  await page.getByRole('button', { name: 'Stop track' }).first().click();

  // the sound browser lists the hosted packs (maps from the packs URL)
  await openPanel(page, 'Sounds');
  await expect(page.getByText('Loading sounds…')).toHaveCount(0, { timeout: 60_000 });
  await expect(page.getByRole('button', { name: 'Play bd', exact: true }).first()).toBeVisible();

  expect(violations).toEqual([]);
  expect([...foreign]).toEqual([]);
});

// the prerendered /pricing runs only in a production build (the dev server draws it with React)
test('pricing: signed in, the header says My tracks and goes to the app; signed out, Sign in', async ({ page }) => {
  await page.goto('/pricing');
  const pill = page.locator('.ld-nav .ld-pill');
  await expect(page.locator('.ld-plan-pro').getByText('$120', { exact: true })).toBeVisible();
  await expect(pill).toHaveText('Sign in');
  await page.goto('/');
  await page.getByRole('link', { name: /Continue with Google/ }).first().click();
  await page.getByRole('textbox', { name: 'Email' }).fill(`pricing-${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Name' }).fill('Pricing Tester');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
  await firstSong(page);
  await page.goto('/pricing');
  await expect(pill).toHaveText('My tracks');
  await expect(pill).toHaveAttribute('href', '/');
  await page.goto('/ar/pricing');
  await expect(pill).toHaveText('ألحاني');
  await expect(pill).toHaveAttribute('href', '/ar');
  await pill.click();
  await expect(page).toHaveURL(/\/ar$/);
  await expect(page.locator('.cm-content')).toBeVisible();
});
