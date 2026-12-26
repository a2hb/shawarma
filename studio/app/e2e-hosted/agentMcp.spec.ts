// Shawarma for agents, end to end: a key made on the Development page and used by an agent over MCP (make, change,
// export with the real render worker, download with the key, its use back on the page), a song with the person's own
// uploaded sample rendered, the "open in the app" link, a connector's OAuth sign-in through the real consent screen
// (signed in, and signed out with an email code), and /developers live. Fake AI; the render worker is the real one
// (studio/render-service, with empty sound-pack maps).
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from './fixtures';
import { databaseUrl, firstSong, oidcPort, prodUrl, publicUrl } from './env';
import { signInCode } from './mail';

// the MCP client and pg come from the server package (the app does not depend on them)
const serverRequire = createRequire(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../server/package.json'));
const { Client } = serverRequire('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = serverRequire('@modelcontextprotocol/sdk/client/streamableHttp.js');
const { UnauthorizedError } = serverRequire('@modelcontextprotocol/sdk/client/auth.js');
type PgClient = { connect(): Promise<void>; query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>; end(): Promise<void> };
const pg = serverRequire('pg') as { Client: new (o: { connectionString: string }) => PgClient };
async function sql(q: string, values: unknown[] = []) {
  const c = new pg.Client({ connectionString: databaseUrl });
  await c.connect();
  try { return (await c.query(q, values)).rows; } finally { await c.end(); }
}

async function signIn(page: Page, email: string) {
  await page.goto('/');
  await page.getByRole('link', { name: /Continue with Google/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:${oidcPort}/authorize`));
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('textbox', { name: 'Name' }).fill('Agent Person');
  await page.getByRole('button', { name: 'Sign in as this person' }).click();
  await page.waitForURL(`${publicUrl}/**`);
}
async function makePro(email: string) {
  await sql(`insert into subscriptions (user_id, plan, status, current_period_start, current_period_end)
             select id, 'pro', 'active', now() - interval '1 minute', now() + interval '30 days' from users where email = $1`, [email]);
}

type Result = { content: { text: string }[]; isError?: boolean };
const data = (r: Result) => JSON.parse(r.content.at(-1)!.text);

/** A short 16-bit mono WAV: a decaying 60 Hz thump, the person's own "kick". */
function kickWav(): Buffer {
  const sr = 22050, n = Math.round(sr * 0.25);
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(26000 * Math.exp(-i / (sr * 0.05)) * Math.sin((2 * Math.PI * 60 * i) / sr)), 44 + i * 2);
  return b;
}

test.beforeAll(async () => { await sql(`delete from rate_limits where key like 'emailCode%'`); });

test('a key from the Development page: an agent makes, changes and exports a song, downloads it, and its use shows', async ({ page }) => {
  test.setTimeout(240_000);
  const email = `agent-key-${Date.now()}@example.com`;
  await signIn(page, email);
  await makePro(email);
  await firstSong(page);

  // the account menu's Development item opens the page
  await page.locator('.account-button').click();
  await page.getByRole('button', { name: 'Development' }).click();
  await expect(page).toHaveURL(`${publicUrl}/development`);
  await expect(page.getByRole('heading', { name: 'Development' })).toBeVisible();
  await expect(page.getByText('No keys yet.')).toBeVisible();
  await page.getByRole('button', { name: 'New key' }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Claude Code');
  await page.getByRole('button', { name: 'Create key' }).click();
  await expect(page.getByText('Copy your new key now')).toBeVisible();
  const secret = await page.getByRole('textbox', { name: 'Your new API key' }).inputValue();
  expect(secret).toMatch(/^shk_[A-Za-z0-9_-]{43}$/);
  // the setup lines carry it, with this server's address
  await expect(page.getByLabel('Claude Code setup')).toContainText(`${publicUrl}/mcp`);
  await expect(page.getByLabel('Claude Code setup')).toContainText(secret);

  const client = new Client({ name: 'e2e-agent', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${publicUrl}/mcp`), { requestInit: { headers: { authorization: `Bearer ${secret}` } } }));
  try {
    const song = await client.callTool({ name: 'make_song', arguments: { description: 'background music for a boss fight', title: 'Boss Hall' } }) as Result;
    expect(song.isError, song.content[0].text).toBeFalsy();
    expect(data(song).song).toMatchObject({ id: 'boss-hall', app_url: `${publicUrl}/open?song=boss-hall` });

    const changed = await client.callTool({ name: 'change_song', arguments: { song_id: 'boss-hall', request: 'more room e2e:room' } }) as Result;
    expect(changed.isError, changed.content[0].text).toBeFalsy();
    expect(data(changed).version.n).toBe(2);

    const shared = await client.callTool({ name: 'share_song', arguments: { song_id: 'boss-hall', nickname: 'Boss Maker' } }) as Result;
    expect(data(shared).share.url).toMatch(new RegExp(`^${publicUrl}/s/[a-z2-9]{6}$`));

    // the real render worker makes the MP3; the agent downloads it with its key
    let audio = await client.callTool({ name: 'export_audio', arguments: { song_id: 'boss-hall', format: 'mp3', wait_seconds: 50 } }) as Result;
    expect(audio.isError, audio.content[0].text).toBeFalsy();
    for (let i = 0; !data(audio).audio && i < 6; i++) audio = await client.callTool({ name: 'get_job', arguments: { job_id: data(audio).job.id, wait_seconds: 30 } }) as Result;
    expect(audio.isError, audio.content[0].text).toBeFalsy();
    const url = data(audio).audio.url as string;
    expect(url).toMatch(new RegExp(`^${publicUrl}/v1/jobs/[0-9a-f-]{36}/audio$`));
    const file = await fetch(url, { headers: { authorization: `Bearer ${secret}` } });
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('audio/mpeg');
    const bytes = Buffer.from(await file.arrayBuffer());
    expect(bytes.length).toBeGreaterThan(20_000);
    expect(bytes.subarray(0, 3).toString() === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)).toBe(true);
    // the session alone cannot fetch it
    expect((await page.request.get(url)).status()).toBe(401);
  } finally {
    await client.close();
  }

  // back on the Development page: the key's use
  await page.reload();
  await expect(page.getByText(/calls \(2 composed, 1 downloaded\) · \$\d+\.\d\d of your chat use/)).toBeVisible();
  await expect(page.getByText(/Last used (just now|\d+ minutes? ago)/)).toBeVisible();

  // the agent's "open in the app" link opens that song
  await page.goto('/open?song=boss-hall');
  await expect(page).toHaveURL(`${publicUrl}/`);
  await expect(page.locator('.cm-content')).toContainText('room(.3)');

  // revoke: the key stops at once, with a notice on the page
  await page.goto('/development');
  await page.getByRole('button', { name: 'Revoke Claude Code' }).click();
  await page.getByRole('button', { name: 'Revoke key' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Revoked “Claude Code”' })).toBeVisible();
  expect((await fetch(`${publicUrl}/v1/songs`, { headers: { authorization: `Bearer ${secret}` } })).status).toBe(401);
});

test('a song with the person\'s own uploaded sample renders with it', async ({ page }) => {
  test.setTimeout(180_000);
  const email = `agent-sample-${Date.now()}@example.com`;
  await signIn(page, email);
  await makePro(email);
  const made = await page.request.post('/api/developer/keys', { data: { name: 'Sampler' }, headers: { origin: publicUrl } });
  const { secret } = await made.json();
  const v1 = (p: string, json?: unknown, method = json === undefined ? 'GET' : 'POST') => fetch(`${publicUrl}${p}`, {
    method, headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' }, ...(json === undefined ? {} : { body: JSON.stringify(json) }),
  });
  expect((await v1('/v1/songs', { title: 'My Kick', code: 'setcpm(30)\nnote("c3 g3").s("triangle").gain(.3)\n' })).status).toBe(201);
  const up = await page.request.put('/api/projects/my-kick/samples/thump/thump.wav', { data: kickWav(), headers: { origin: publicUrl, 'content-type': 'audio/wav' } });
  expect(up.status()).toBe(200);
  const put = await v1('/v1/songs/my-kick/code', { code: 'setcpm(30)\ns("thump*4").gain(.9)\nnote("c3 g3").s("triangle").gain(.3)\n' }, 'PUT');
  expect(put.status, await put.clone().text()).toBe(200);
  let r = await (await v1('/v1/songs/my-kick/exports', { format: 'wav', wait: 50 })).json();
  for (let i = 0; r.job?.status !== 'done' && r.job?.status !== 'failed' && i < 6; i++) r = await (await v1(`/v1/jobs/${r.job.id}?wait=30`)).json();
  expect(r.job.status, JSON.stringify(r.job.error ?? r.error)).toBe('done');
  const file = await fetch(r.job.result.audio.url, { headers: { authorization: `Bearer ${secret}` } });
  expect(file.headers.get('content-type')).toBe('audio/wav');
  expect((await file.arrayBuffer()).byteLength).toBeGreaterThan(100_000);
});

/** A connector's OAuth state in memory, like Claude.ai's; the browser part is the test's page. */
function connector() {
  const callback = 'http://localhost:6274/oauth/callback';
  const s: { authUrl: URL | null; info?: unknown; tokens?: unknown; verifier: string } = { authUrl: null, verifier: '' };
  const provider = {
    get redirectUrl() { return callback; },
    get clientMetadata() { return { client_name: 'E2E Connector', redirect_uris: [callback], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }; },
    clientInformation: () => s.info,
    saveClientInformation: (i: unknown) => { s.info = i; },
    tokens: () => s.tokens,
    saveTokens: (t: unknown) => { s.tokens = t; },
    redirectToAuthorization: (u: URL) => { s.authUrl = u; },
    saveCodeVerifier: (v: string) => { s.verifier = v; },
    codeVerifier: () => s.verifier,
  };
  return { s, provider, callback };
}

/** Allows on the consent screen and returns the redirect back to the connector. */
async function allow(page: Page, callback: string): Promise<URL> {
  await expect(page.getByRole('heading', { name: 'Allow E2E Connector to use your Shawarma?' })).toBeVisible();
  await expect(page.getByText(/This app runs on your own computer/)).toBeVisible();
  await expect(page.getByText('Verified connector')).toHaveCount(0);
  // nothing listens on the connector's callback (Playwright does not route a redirect): its request is read instead
  const toApp = page.waitForRequest((r) => r.url().startsWith(callback));
  await page.getByRole('button', { name: 'Allow' }).click();
  const back = new URL((await toApp).url());
  expect(back.searchParams.get('iss')).toBe(publicUrl);
  return back;
}

/** With no sign-in: the client connects and reads the tools' names; the first use of a tool is what starts the sign-in. */
async function askFirst(client: InstanceType<typeof Client>, transport: InstanceType<typeof StreamableHTTPClientTransport>) {
  await client.connect(transport);
  expect((await client.listTools()).tools.map((t: { name: string }) => t.name)).toContain('write_song');
  await expect(client.callTool({ name: 'write_song', arguments: { title: 'No sign-in', code: 's("bd")' } })).rejects.toBeInstanceOf(UnauthorizedError);
}

test('a connector signs in with OAuth through the consent screen, then calls a tool; it shows on the Development page', async ({ page }) => {
  const email = `agent-oauth-${Date.now()}@example.com`;
  await signIn(page, email);
  const { s, provider, callback } = connector();
  const t1 = new StreamableHTTPClientTransport(new URL(`${publicUrl}/mcp`), { authProvider: provider });
  const asking = new Client({ name: 'e2e-connector', version: '1.0.0' });
  await askFirst(asking, t1);
  await page.goto(s.authUrl!.href);
  await expect(page).toHaveURL(/\/consent\?request=/);
  await expect(page.getByText(email).first()).toBeVisible();
  const back = await allow(page, callback);
  await t1.finishAuth(back.searchParams.get('code'));

  const client = new Client({ name: 'e2e-connector', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${publicUrl}/mcp`), { authProvider: provider }));
  try {
    const written = await client.callTool({ name: 'write_song', arguments: { title: 'Connector Loop', code: 's("bd sd, hh*8")' } }) as Result;
    expect(written.isError, written.content[0].text).toBeFalsy();
    expect(data(written).song.id).toBe('connector-loop');
  } finally {
    await client.close();
  }
  await page.goto('/development');
  const apps = page.getByRole('list', { name: 'Connected apps' });
  await expect(apps).toContainText('E2E Connector');
  await expect(apps).toContainText('1 written');
  await page.getByRole('button', { name: 'Disconnect E2E Connector' }).click();
  await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect(page.getByText('No apps connected.')).toBeVisible();
});

test('signed out, the consent screen signs in with an email code and comes back to the question', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const { s, provider, callback } = connector();
  await askFirst(new Client({ name: 'e2e-connector', version: '1.0.0' }), new StreamableHTTPClientTransport(new URL(`${publicUrl}/mcp`), { authProvider: provider }));
  await page.goto(s.authUrl!.href);
  await expect(page.getByRole('heading', { name: 'Sign in to connect Shawarma' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Continue with Google' })).toHaveAttribute('href', /^\/auth\/google\?return=%2Fconsent%3Frequest%3D/);
  await page.getByRole('button', { name: 'Continue with email' }).click();
  const sheet = page.getByRole('dialog', { name: 'Sign in with your email' });
  const email = `consent-code-${Date.now()}@example.com`;
  await sheet.getByRole('textbox', { name: 'Email' }).fill(email);
  const since = new Date();
  await sheet.getByRole('textbox', { name: 'Email' }).press('Enter');
  await sheet.getByRole('textbox', { name: '6-digit code' }).fill(await signInCode(email, since));
  await expect(page).toHaveURL(/\/consent\?request=/);
  const back = await allow(page, callback);
  expect(back.searchParams.get('code')).toBeTruthy();
  await ctx.close();
});

test('/developers is a live public page: in the sitemap and robots.txt, with its canonical, linked from the home page', async ({ request }) => {
  const sitemap = await (await request.get(`${prodUrl}/sitemap.xml`)).text();
  expect(sitemap).toContain(`<loc>${prodUrl}/developers</loc>`);
  expect(await (await request.get(`${prodUrl}/robots.txt`)).text()).toContain('Allow: /developers$');
  const r = await request.get(`${prodUrl}/developers`);
  expect(r.status()).toBe(200);
  expect(r.headers()['x-robots-tag']).toBeUndefined();
  const html = await r.text();
  expect(html).toContain(`<link rel="canonical" href="${prodUrl}/developers" />`);
  expect(html).not.toContain('noindex');
  expect(html).toContain('claude mcp add --transport http shawarma https://shawarma.example/mcp');
  expect(await (await request.get(`${prodUrl}/`)).text()).toContain('href="/developers"');
});
