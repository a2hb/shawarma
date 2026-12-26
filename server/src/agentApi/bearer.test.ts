// Who may call /v1 and /mcp: a Bearer API key or OAuth access token only (never the session cookie), from any
// origin (no browser CSRF without cookies), with the challenge that points clients at the resource metadata,
// scopes, and limits per key on top of the person's own.
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { startTestOidc } from '../auth/testing';
import { fakeClient } from '../ai/fake';
import { useKit } from '../testkit';
import { agentPerson, agentTestApp } from './testing';

const kit = useKit();
let oidc: DevOidc;
let stops: (() => Promise<void>)[] = [];
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });
afterEach(async () => { await Promise.all(stops.map((s) => s())); stops = []; });

type Opts = Parameters<typeof agentTestApp>[2];
const mk = (o: Opts = {}) => { const t = agentTestApp(kit(), oidc.url, o); stops.push(t.stop); return t.app; };
const ALL = 'songs:read songs:write songs:compose audio:export';

test('no token: 401 with the challenge naming the resource metadata and the scopes', async () => {
  const app = mk();
  for (const [path, meta] of [['/v1/songs', '/v1'], ['/mcp', '/mcp']] as const) {
    const r = await app.request(path, { method: path === '/mcp' ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, ...(path === '/mcp' ? { body: '{}' } : {}) });
    expect(r.status, path).toBe(401);
    expect(r.headers.get('www-authenticate')).toBe(`Bearer resource_metadata="http://localhost:5173/.well-known/oauth-protected-resource${meta}", scope="${ALL}"`);
    expect(((await r.json()) as { error: string }).error).toMatch(/API key/);
  }
});

test('the session cookie is never accepted on /v1 or /mcp', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'cookie-only@example.com', 'pro');
  const r = await app.request('/v1/songs', { headers: { cookie: p.cookie, origin: 'http://localhost:5173' } });
  expect(r.status).toBe(401);
  const m = await app.request('/mcp', { method: 'POST', headers: { cookie: p.cookie, origin: 'http://localhost:5173', 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_songs"}}' });
  expect(m.status).toBe(401);
});

test('a wrong, malformed or unknown token: 401 invalid_token', async () => {
  const app = mk();
  for (const auth of ['Bearer shk_nope', 'Bearer sha_nope', 'Bearer ', 'Basic abc', 'Bearer shk_' + 'a'.repeat(43)]) {
    const r = await app.request('/v1/songs', { headers: { authorization: auth } });
    expect(r.status, auth).toBe(401);
  }
  const r = await app.request('/v1/songs', { headers: { authorization: 'Bearer shk_' + 'a'.repeat(43) } });
  expect(r.headers.get('www-authenticate')).toMatch(/^Bearer error="invalid_token", error_description="[^"]+", resource_metadata="http:\/\/localhost:5173\/.well-known\/oauth-protected-resource\/v1"/);
});

test('the Origin check does not apply to /v1 and /mcp, and still applies to /api', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'origins@example.com', 'free');
  const key = await p.newKey();
  const write = { title: 'Any origin', code: 's("bd sd")' };
  // no Origin, and a foreign one: both fine with a key
  expect((await p.v1(key, '/v1/songs', { json: write })).status).toBe(201);
  expect((await p.v1(key, '/v1/songs', { json: { ...write, title: 'Foreign origin' }, headers: { origin: 'https://agent.example' } })).status).toBe(201);
  // the app's API keeps refusing a POST without the site's Origin (cookie or not)
  const r = await app.request('/api/projects', { method: 'POST', headers: { cookie: p.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'x' }) });
  expect(r.status).toBe(403);
  // CORS: a browser-based client may call /mcp (no cookies are involved)
  const pre = await app.request('/mcp', { method: 'OPTIONS', headers: { origin: 'https://inspector.example', 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization, content-type, mcp-protocol-version' } });
  expect(pre.status).toBe(204);
  expect(pre.headers.get('access-control-allow-origin')).toBe('*');
  expect(pre.headers.get('access-control-allow-headers')?.toLowerCase()).toContain('authorization');
  expect(pre.headers.get('access-control-allow-credentials')).toBeNull();
});

test('another host is refused on /v1 and /mcp', async () => {
  const app = mk();
  const r = await app.request('http://evil.example/v1/songs', { headers: { authorization: 'Bearer shk_x' } });
  expect(r.status).toBe(403);
});

test('a key of a deleted or suspended account stops working', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'gone@example.com', 'free');
  const key = await p.newKey();
  expect((await p.v1(key, '/v1/songs')).status).toBe(200);
  await kit().db.query('update users set suspended_at = now() where id = $1', [p.uid]);
  expect((await p.v1(key, '/v1/songs')).status).toBe(401);
  await kit().db.query('update users set suspended_at = null, deleted_at = now() where id = $1', [p.uid]);
  expect((await p.v1(key, '/v1/songs')).status).toBe(401);
});

test('scopes: a read-only key reads, and is refused writing with insufficient_scope', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'scoped@example.com', 'pro');
  const key = await p.newKey('Read only', ['songs:read']);
  expect((await p.v1(key, '/v1/songs')).status).toBe(200);
  const r = await p.v1(key, '/v1/songs', { json: { title: 'Nope', code: 's("bd")' } });
  expect(r.status).toBe(403);
  expect(r.headers.get('www-authenticate')).toBe('Bearer error="insufficient_scope", scope="songs:write", resource_metadata="http://localhost:5173/.well-known/oauth-protected-resource/v1", error_description="This key or connection may not do that."');
  const c = await p.v1(key, '/v1/songs', { json: { description: 'a calm intro' } });
  expect(c.status).toBe(403);
  expect(c.headers.get('www-authenticate')).toContain('scope="songs:compose"');
});

test('each key has its own request limit, besides the person\'s own limits', async () => {
  const app = mk({ hosted: { rateRules: {} }, agent: { limits: { rate: { credential: { limit: 3, windowSec: 600 } } } } });
  const p = await agentPerson(app, kit(), 'rate@example.com', 'free');
  const a = await p.newKey('A');
  const b = await p.newKey('B');
  for (let i = 0; i < 3; i++) expect((await p.v1(a, '/v1/songs')).status).toBe(200);
  const r = await p.v1(a, '/v1/songs');
  expect(r.status).toBe(429);
  expect(Number(r.headers.get('retry-after'))).toBeGreaterThan(0);
  expect(((await r.json()) as { code: string }).code).toBe('rate_limited');
  // the other key has its own count
  expect((await p.v1(b, '/v1/songs')).status).toBe(200);
});

test('the person\'s own chat limit counts API composing too, across keys', async () => {
  const app = mk({ hosted: { rateRules: { chat: { limit: 1, windowSec: 600 } } }, app: { client: () => fakeClient([{ text: 'Sure.' }]) } });
  const p = await agentPerson(app, kit(), 'person-rate@example.com', 'pro');
  await kit().db.query(`insert into rate_limits (key, window_start, count) values ($1, $2, 1)`, [`chat:user:${p.uid}`, new Date(Math.floor(Date.now() / 600_000) * 600_000)]);
  const key = await p.newKey();
  const r = await p.v1(key, '/v1/songs', { json: { description: 'one more song' } });
  expect(r.status).toBe(429);
});
