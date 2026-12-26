import { expect, test } from '@playwright/test';
import { prodPort } from './env';

const base = `http://localhost:${prodPort}`;

test.beforeEach(async ({ request }) => {
  const list = (await (await request.get(`${base}/api/projects`)).json()) as unknown[];
  if (!list.length) await request.post(`${base}/api/projects`, { data: { name: 'prod-song' } });
});

test('the build serves the manifests and the push-only worker; the local app asks nothing and registers no worker', async ({ page, request }) => {
  const en = await request.get(`${base}/manifest.webmanifest`);
  expect(en.headers()['content-type']).toBe('application/manifest+json');
  expect(await en.json()).toMatchObject({ display: 'standalone', start_url: '/', lang: 'en' });
  expect(await (await request.get(`${base}/manifest.ar.webmanifest`)).json()).toMatchObject({ start_url: '/ar', lang: 'ar', dir: 'rtl' });
  const sw = await request.get(`${base}/sw.js`);
  expect(sw.status()).toBe(200);
  expect(sw.headers()['cache-control']).toBe('no-cache');
  expect(sw.headers()['content-security-policy']).toContain("default-src 'none'");
  const src = await sw.text();
  expect(src).toContain("addEventListener('push'");
  expect(src).not.toMatch(/addEventListener\(\s*['"]fetch/);

  await page.goto(`${base}/`);
  await expect(page.locator('.cm-content')).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(page.locator('[data-app-ask]')).toHaveCount(0);
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
});
