// GEO Track 1 on the production build served by the hosted server: the files for AI readers (llms.txt,
// llms-full.txt, every public page's markdown copy), the API reference page, the MCP Registry's domain proof and
// IndexNow's key file, with the content types and robots.txt lines a crawler needs. Drafts stay 404.
import { expect, test } from './fixtures';
import { googleConnectedAppsToken, indexNowKey, prodUrl } from './env';

test.use({ baseURL: prodUrl });

test('llms.txt, llms-full.txt and the markdown copies: served, linked, in UTF-8, allowed in robots.txt', async ({ request }) => {
  const llms = await request.get('/llms.txt');
  expect(llms.status()).toBe(200);
  expect(llms.headers()['content-type']).toBe('text/plain; charset=utf-8');
  const txt = await llms.text();
  expect(txt.startsWith('# Shawarma\n\n> Shawarma makes instrumental music from a sentence')).toBe(true);
  expect(txt).toContain('https://shawarma.example/mcp');
  expect(txt).not.toMatch(/strudel/i);
  // every copy it links to answers, as markdown
  const copies = [...txt.matchAll(/\]\((http[^)]+\.md)\)/g)].map((m) => m[1]);
  expect(copies.length).toBeGreaterThan(30);
  for (const url of copies) {
    expect(url.startsWith(`${prodUrl}/`), url).toBe(true);
    const res = await request.get(url);
    expect(res.status(), url).toBe(200);
    expect(res.headers()['content-type'], url).toBe('text/markdown; charset=utf-8');
    // (the skill file starts with its name and description, as coding agents want it)
    expect((await res.text()).startsWith(url.endsWith('/skill.md') ? '---\nname: ' : '# '), url).toBe(true);
  }
  expect(copies).toContain(`${prodUrl}/index.md`);
  expect(copies).toContain(`${prodUrl}/docs/api.md`);
  const full = await request.get('/llms-full.txt');
  expect(full.status()).toBe(200);
  expect(await full.text()).toContain('## The tools');

  const robots = await (await request.get('/robots.txt')).text();
  for (const line of ['Allow: /llms.txt$', 'Allow: /llms-full.txt$', 'Allow: /index.md$', 'Allow: /developers.md$', 'Allow: /docs/api$', 'Allow: /docs/api.md$']) expect(robots).toContain(line);
  const sitemap = await (await request.get('/sitemap.xml')).text();
  expect(sitemap).toContain(`<loc>${prodUrl}/docs/api</loc>`);
  expect(sitemap).not.toContain('.md<');
});

test('each page links its copy in its head; /docs/api is a page in the developers\' world, linked from /developers', async ({ page }) => {
  await page.goto('/developers');
  await expect(page.locator('link[rel="alternate"][type="text/markdown"]')).toHaveAttribute('href', `${prodUrl}/developers.md`);
  await page.getByRole('link', { name: 'API reference' }).click();
  await expect(page).toHaveURL(`${prodUrl}/docs/api`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Shawarma API reference.');
  await expect(page.getByRole('heading', { name: 'make_song', level: 3 })).toBeVisible();
  await expect(page.locator('.landing')).toHaveClass(/ld-theme-agent/);
  await expect(page.locator('link[rel="alternate"][type="text/markdown"]')).toHaveAttribute('href', `${prodUrl}/docs/api.md`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test('IndexNow\'s key file answers 200 in plain text', async ({ request }) => {
  const key = await request.get(`/${indexNowKey}.txt`);
  expect(key.status()).toBe(200);
  expect(await key.text()).toBe(indexNowKey);
  expect(await (await request.get('/robots.txt')).text()).toContain(`Allow: /${indexNowKey}.txt$`);
});

test('the answer pages are public: served by the live server, each with its markdown copy', async ({ request }) => {
  for (const p of ['/make/video-background-music', '/guides/claude-music', '/make/arabic-music', '/suno-alternative']) {
    expect((await request.get(p)).status(), p).toBe(200);
    const md = await request.get(`${p}.md`);
    expect(md.status(), `${p}.md`).toBe(200);
    expect(md.headers()['content-type'], `${p}.md`).toContain('text/markdown');
  }
});

test('Google Connected Apps: the domain proof, the round logo, and OAuth discovery from the built server', async ({ request }) => {
  const proof = await request.get('/.well-known/google-connected-apps', { maxRedirects: 0 });
  expect(proof.status()).toBe(200);
  expect(await proof.json()).toEqual({ verification_tokens: [googleConnectedAppsToken] });
  const svg = await request.get('/brand/shawarma-logo.svg');
  expect(svg.status()).toBe(200);
  expect(svg.headers()['content-type']).toBe('image/svg+xml');
  const png = await request.get('/brand/shawarma-logo.png');
  expect(png.status()).toBe(200);
  expect(png.headers()['content-type']).toBe('image/png');
  const as = await request.get('/.well-known/oauth-authorization-server', { maxRedirects: 0 });
  expect(as.status()).toBe(200);
  expect(await as.json()).toMatchObject({ registration_endpoint: `${prodUrl}/oauth/register`, code_challenge_methods_supported: ['S256'], response_types_supported: ['code'] });
  const robots = await (await request.get('/robots.txt')).text();
  for (const line of ['Allow: /brand/', 'Allow: /.well-known/google-connected-apps$']) expect(robots).toContain(line);
});
