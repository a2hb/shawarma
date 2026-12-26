// Sign-in for connectors (Claude.ai, ChatGPT): OAuth 2.1 with the MCP authorization spec. Metadata (RFC 9728, RFC
// 8414), dynamic registration.
import { createHash, randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { startTestOidc } from '../auth/testing';
import { useKit } from '../testkit';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { fetchDocument, isPublicAddress, validClientIdUrl } from './oauth/clientDocument';
import { agentPerson, agentTestApp, type AgentApp } from './testing';

const kit = useKit();
let oidc: DevOidc;
let stops: (() => Promise<void>)[] = [];
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });
afterEach(async () => { await Promise.all(stops.map((s) => s())); stops = []; });

type Opts = Parameters<typeof agentTestApp>[2];
const mk = (o: Opts = {}) => { const t = agentTestApp(kit(), oidc.url, o); stops.push(t.stop); return t.app; };
const PUB = 'http://localhost:5173';
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
const json = async <T = any>(r: Response) => (await r.json()) as T;
const b64url = (b: Buffer) => b.toString('base64url');
const pkce = () => {
  const verifier = b64url(randomBytes(32));
  return { verifier, challenge: b64url(createHash('sha256').update(verifier).digest()) };
};
const form = (o: Record<string, string>) => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o).toString() });

async function register(app: AgentApp, over: object = {}) {
  const r = await app.request('/oauth/register', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'Claude', redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], ...over }),
  });
  return { status: r.status, body: await json(r) };
}

interface AuthorizeOpts { client_id: string; redirect_uri?: string; challenge?: string | null; method?: string | null; scope?: string; resource?: string | null; state?: string }
const authorizeUrl = (o: AuthorizeOpts) => {
  const q = new URLSearchParams({ response_type: 'code', client_id: o.client_id, redirect_uri: o.redirect_uri ?? CALLBACK, state: o.state ?? 'st4te' });
  if (o.challenge !== null) q.set('code_challenge', o.challenge ?? pkce().challenge);
  if (o.method !== null) q.set('code_challenge_method', o.method ?? 'S256');
  if (o.scope) q.set('scope', o.scope);
  if (o.resource !== null) q.set('resource', o.resource ?? `${PUB}/mcp`);
  return `/oauth/authorize?${q}`;
};

/** Walks authorize -> the app's consent screen (/consent, signed in) -> the decision; returns the redirect back to the client. */
async function consent(app: AgentApp, cookie: string, o: AuthorizeOpts, decision: 'allow' | 'deny' = 'allow'): Promise<URL> {
  const start = await app.request(authorizeUrl(o));
  expect(start.status).toBe(302);
  const consentAt = start.headers.get('location')!;
  expect(consentAt).toMatch(/^\/consent\?request=[A-Za-z0-9_-]+$/);
  const id = new URL(consentAt, PUB).searchParams.get('request')!;
  const shown = await app.request(`/api/oauth/requests/${id}`, { headers: { cookie, origin: PUB } });
  expect(shown.status).toBe(200);
  const back = await app.request(`/api/oauth/requests/${id}`, {
    method: 'POST', headers: { cookie, origin: PUB, 'content-type': 'application/json' }, body: JSON.stringify({ allow: decision === 'allow' }),
  });
  expect(back.status).toBe(200);
  return new URL((await json<{ redirect: string }>(back)).redirect);
}

async function tokens(app: AgentApp, cookie: string, client_id: string, scope?: string) {
  const { verifier, challenge } = pkce();
  const back = await consent(app, cookie, { client_id, challenge, ...(scope ? { scope } : {}) });
  const r = await app.request('/oauth/token', form({ grant_type: 'authorization_code', code: back.searchParams.get('code')!, redirect_uri: CALLBACK, client_id, code_verifier: verifier, resource: `${PUB}/mcp` }));
  expect(r.status).toBe(200);
  return json<{ access_token: string; refresh_token: string; expires_in: number; token_type: string; scope: string }>(r);
}

const mcpPing = (app: AgentApp, token: string) => app.request('/mcp', {
  method: 'POST',
  headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
});

test('metadata: protected resource (RFC 9728) and authorization server (RFC 8414)', async () => {
  const app = mk();
  const prm = await app.request('/.well-known/oauth-protected-resource/mcp');
  expect(prm.status).toBe(200);
  expect(prm.headers.get('access-control-allow-origin')).toBe('*');
  expect(await json(prm)).toMatchObject({
    resource: `${PUB}/mcp`, authorization_servers: [PUB], bearer_methods_supported: ['header'],
    scopes_supported: ['songs:read', 'songs:write', 'songs:compose', 'audio:export'], resource_name: 'Shawarma',
  });
  expect((await json(await app.request('/.well-known/oauth-protected-resource/v1'))).resource).toBe(`${PUB}/v1`);
  expect((await json(await app.request('/.well-known/oauth-protected-resource'))).resource).toBe(PUB);
  const as = await json(await app.request('/.well-known/oauth-authorization-server'));
  expect(as).toMatchObject({
    issuer: PUB,
    authorization_endpoint: `${PUB}/oauth/authorize`,
    token_endpoint: `${PUB}/oauth/token`,
    registration_endpoint: `${PUB}/oauth/register`,
    revocation_endpoint: `${PUB}/oauth/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  });
});

test('registration (RFC 7591): https or loopback redirects only', async () => {
  const app = mk();
  const ok = await register(app);
  expect(ok.status).toBe(201);
  expect(ok.body).toMatchObject({ client_id: expect.stringMatching(/^shc_/), client_name: 'Claude', redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none' });
  expect(ok.body.client_secret).toBeUndefined();
  expect((await register(app, { redirect_uris: ['http://127.0.0.1:33418/callback'] })).status).toBe(201);
  expect((await register(app, { redirect_uris: ['http://localhost:6274/oauth/callback'] })).status).toBe(201);
  for (const bad of [[], ['http://evil.example/cb'], ['javascript:alert(1)'], ['https://claude.ai/cb#frag'], ['not a url']]) {
    const r = await register(app, { redirect_uris: bad });
    expect(r.status, JSON.stringify(bad)).toBe(400);
    expect(r.body.error).toBe('invalid_redirect_uri');
  }
  expect((await register(app, { grant_types: ['client_credentials'] })).body.error).toBe('invalid_client_metadata');
});

test('the code flow with PKCE: consent, code, tokens; the access token opens /mcp', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'connector@example.com', 'pro');
  const { body: client } = await register(app);
  const t = await tokens(app, p.cookie, client.client_id);
  expect(t).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'songs:read songs:write songs:compose audio:export' });
  expect(t.access_token).toMatch(/^sha_/);
  expect(t.refresh_token).toMatch(/^shr_/);
  expect((await mcpPing(app, t.access_token)).status).toBe(200);
  // stored as hashes only
  const rows = (await kit().db.query('select token_hash from oauth_tokens')).rows;
  expect(rows.some((r) => Buffer.compare(r.token_hash, createHash('sha256').update(t.access_token).digest()) === 0)).toBe(true);
  expect(JSON.stringify((await kit().db.query('select * from oauth_tokens')).rows)).not.toContain(t.access_token.slice(4));
  // listed as a connection on the Development page
  const list = await json(await p.session('/api/developer/connections'));
  expect(list.connections).toEqual([expect.objectContaining({ clientName: 'Claude', redirectHost: 'claude.ai', scopes: ['songs:read', 'songs:write', 'songs:compose', 'audio:export'] })]);
});

test('the redirect carries state and iss (RFC 9207); deny sends access_denied', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'iss@example.com', 'free');
  const { body: client } = await register(app);
  const ok = await consent(app, p.cookie, { client_id: client.client_id, state: 'abc' });
  expect(`${ok.origin}${ok.pathname}`).toBe(CALLBACK);
  expect(ok.searchParams.get('state')).toBe('abc');
  expect(ok.searchParams.get('iss')).toBe(PUB);
  const no = await consent(app, p.cookie, { client_id: client.client_id, state: 'xyz' }, 'deny');
  expect(no.searchParams.get('error')).toBe('access_denied');
  expect(no.searchParams.get('state')).toBe('xyz');
  expect(no.searchParams.get('iss')).toBe(PUB);
  expect(no.searchParams.get('code')).toBeNull();
});

test('authorize: an unknown client or redirect never redirects; PKCE, scope and resource errors go back to the client', async () => {
  const app = mk();
  const { body: client } = await register(app);
  const unknown = await app.request(authorizeUrl({ client_id: 'shc_unknown' }));
  expect(unknown.status).toBe(400);
  expect(unknown.headers.get('location')).toBeNull();
  const wrongRedirect = await app.request(authorizeUrl({ client_id: client.client_id, redirect_uri: 'https://claude.ai/other' }));
  expect(wrongRedirect.status).toBe(400);
  expect(wrongRedirect.headers.get('location')).toBeNull();
  const back = async (o: Partial<AuthorizeOpts>) => {
    const r = await app.request(authorizeUrl({ client_id: client.client_id, ...o }));
    expect(r.status).toBe(302);
    const u = new URL(r.headers.get('location')!);
    expect(u.searchParams.get('iss')).toBe(PUB);
    expect(u.searchParams.get('state')).toBe('st4te');
    return u.searchParams.get('error');
  };
  expect(await back({ challenge: null })).toBe('invalid_request');
  expect(await back({ method: 'plain' })).toBe('invalid_request');
  expect(await back({ method: null })).toBe('invalid_request');
  expect(await back({ challenge: 'short' })).toBe('invalid_request');
  expect(await back({ scope: 'songs:read billing' })).toBe('invalid_scope');
  expect(await back({ resource: 'https://evil.example/mcp' })).toBe('invalid_target');
});

test('signed out, the consent screen\'s request is refused (the screen signs in first and comes back)', async () => {
  const app = mk();
  const { body: client } = await register(app);
  const start = await app.request(authorizeUrl({ client_id: client.client_id }));
  const id = new URL(start.headers.get('location')!, PUB).searchParams.get('request')!;
  const r = await app.request(`/api/oauth/requests/${id}`, { headers: { origin: PUB } });
  expect(r.status).toBe(401);
  expect((await json(r)).code).toBe('signed_out');
});

test('the consent screen gets the app, where it sends you, what it may do, and whether it is a known connector', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'page@example.com', 'free');
  const show = async (client_id: string, redirect_uri: string) => {
    const start = await app.request(authorizeUrl({ client_id, redirect_uri }));
    const id = new URL(start.headers.get('location')!, PUB).searchParams.get('request')!;
    return json(await app.request(`/api/oauth/requests/${id}`, { headers: { cookie: p.cookie, origin: PUB } }));
  };
  const local = (await register(app, { redirect_uris: ['http://localhost:6274/oauth/callback'], client_name: 'Inspector <b>' })).body;
  expect(await show(local.client_id, 'http://localhost:6274/oauth/callback')).toEqual({
    client: { name: 'Inspector <b>', from: null, redirectHost: 'localhost:6274', localOnly: true, verified: false },
    scopes: [
      { scope: 'songs:read', says: expect.any(String) }, { scope: 'songs:write', says: expect.any(String) },
      { scope: 'songs:compose', says: expect.any(String) }, { scope: 'audio:export', says: expect.any(String) },
    ],
  });
  // a registered client is never marked verified, whatever its redirect
  const claude = (await register(app)).body;
  expect((await show(claude.client_id, CALLBACK)).client).toMatchObject({ name: 'Claude', redirectHost: 'claude.ai', localOnly: false, verified: false });
  const gpt = (await register(app, { client_name: 'ChatGPT', redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'] })).body;
  expect((await show(gpt.client_id, 'https://chatgpt.com/connector_platform_oauth_redirect')).client).toMatchObject({ verified: false, redirectHost: 'chatgpt.com' });
  // a lookalike is not verified, whatever it calls itself
  const fake = (await register(app, { redirect_uris: ['https://claude.ai.evil.example/cb'] })).body;
  expect((await show(fake.client_id, 'https://claude.ai.evil.example/cb')).client).toMatchObject({ name: 'Claude', verified: false });
});

test('the decision needs this site\'s Origin and a session; the old server-drawn page is gone', async () => {
  const app = mk();
  const a = await agentPerson(app, kit(), 'decider-a@example.com', 'free');
  const { body: client } = await register(app);
  const start = await app.request(authorizeUrl({ client_id: client.client_id }));
  const id = new URL(start.headers.get('location')!, PUB).searchParams.get('request')!;
  const post = (headers: Record<string, string>) => app.request(`/api/oauth/requests/${id}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: '{"allow":true}' });
  expect((await post({ cookie: a.cookie })).status).toBe(403);
  expect((await post({ origin: PUB })).status).toBe(401);
  expect((await app.request(`/oauth/consent?request=${id}`, { headers: { cookie: a.cookie } })).status).not.toBe(200);
  const ok = await post({ cookie: a.cookie, origin: PUB });
  expect(ok.status).toBe(200);
  // once answered, the request is gone
  expect((await post({ cookie: a.cookie, origin: PUB })).status).toBe(404);
});

test('token: wrong or missing verifier, reused, expired or misdirected codes are refused', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'pkce@example.com', 'free');
  const { body: client } = await register(app);
  const exchange = async (over: Record<string, string> = {}, o: { challenge?: string; verifier?: string } = {}) => {
    const k = o.challenge ? { challenge: o.challenge, verifier: o.verifier! } : pkce();
    const code = (await consent(app, p.cookie, { client_id: client.client_id, challenge: k.challenge })).searchParams.get('code')!;
    const body = { grant_type: 'authorization_code', code, redirect_uri: CALLBACK, client_id: client.client_id, code_verifier: k.verifier, ...over };
    return { code, r: await app.request('/oauth/token', form(Object.fromEntries(Object.entries(body).filter(([, v]) => v !== '')))) };
  };
  const err = async (r: Response) => ({ status: r.status, error: (await json(r)).error });
  expect(await err((await exchange({ code_verifier: b64url(randomBytes(32)) })).r)).toEqual({ status: 400, error: 'invalid_grant' });
  expect(await err((await exchange({ code_verifier: '' })).r)).toEqual({ status: 400, error: 'invalid_request' });
  expect(await err((await exchange({ redirect_uri: 'https://claude.ai/other' })).r)).toEqual({ status: 400, error: 'invalid_grant' });
  const other = (await register(app)).body;
  expect(await err((await exchange({ client_id: other.client_id })).r)).toEqual({ status: 400, error: 'invalid_grant' });
  expect(await err((await exchange({ resource: 'https://evil.example/mcp' })).r)).toEqual({ status: 400, error: 'invalid_target' });
  expect(await err((await exchange({ grant_type: 'password' })).r)).toEqual({ status: 400, error: 'unsupported_grant_type' });

  // a code works once; used again, the tokens it gave are revoked
  const k = pkce();
  const first = await exchange({}, k);
  expect(first.r.status).toBe(200);
  const t = await json(first.r);
  expect((await mcpPing(app, t.access_token)).status).toBe(200);
  const again = await app.request('/oauth/token', form({ grant_type: 'authorization_code', code: first.code, redirect_uri: CALLBACK, client_id: client.client_id, code_verifier: k.verifier }));
  expect(await err(again)).toEqual({ status: 400, error: 'invalid_grant' });
  expect((await mcpPing(app, t.access_token)).status).toBe(401);

  // a code older than its few minutes
  const late = pkce();
  const code = (await consent(app, p.cookie, { client_id: client.client_id, challenge: late.challenge })).searchParams.get('code')!;
  await kit().db.query(`update oauth_codes set expires_at = now() - interval '1 second'`);
  expect(await err(await app.request('/oauth/token', form({ grant_type: 'authorization_code', code, redirect_uri: CALLBACK, client_id: client.client_id, code_verifier: late.verifier })))).toEqual({ status: 400, error: 'invalid_grant' });
});

test('refresh tokens rotate; a used one presented again revokes the connection', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'rotate@example.com', 'free');
  const { body: client } = await register(app);
  const t1 = await tokens(app, p.cookie, client.client_id);
  const refresh = (token: string) => app.request('/oauth/token', form({ grant_type: 'refresh_token', refresh_token: token, client_id: client.client_id }));
  const r2 = await refresh(t1.refresh_token);
  expect(r2.status).toBe(200);
  const t2 = await json(r2);
  expect(t2.refresh_token).not.toBe(t1.refresh_token);
  expect(t2.access_token).not.toBe(t1.access_token);
  expect((await mcpPing(app, t2.access_token)).status).toBe(200);
  // the old refresh token again: theft is assumed, everything of this connection stops
  const reused = await refresh(t1.refresh_token);
  expect(reused.status).toBe(400);
  expect((await json(reused)).error).toBe('invalid_grant');
  expect((await mcpPing(app, t2.access_token)).status).toBe(401);
  expect((await refresh(t2.refresh_token)).status).toBe(400);
});

test('access tokens expire, are bound to their resource, and carry their scopes', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'bound@example.com', 'free');
  const { body: client } = await register(app);
  const t = await tokens(app, p.cookie, client.client_id, 'songs:read');
  expect(t.scope).toBe('songs:read');
  // made for /mcp: not for /v1
  expect((await app.request('/v1/songs', { headers: { authorization: `Bearer ${t.access_token}` } })).status).toBe(401);
  const call = (name: string, args: object) => app.request('/mcp', {
    method: 'POST', headers: { authorization: `Bearer ${t.access_token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } }),
  });
  expect((await call('list_songs', {})).status).toBe(200);
  const denied = await call('write_song', { title: 'x', code: 's("bd")' });
  expect(denied.status).toBe(403);
  expect(denied.headers.get('www-authenticate')).toContain('error="insufficient_scope", scope="songs:write"');
  await kit().db.query(`update oauth_tokens set expires_at = now() - interval '1 second' where kind = 'access'`);
  const expired = await mcpPing(app, t.access_token);
  expect(expired.status).toBe(401);
  expect(expired.headers.get('www-authenticate')).toMatch(/error="invalid_token"/);
});

test('revoking: on the Development page, or through the revocation endpoint', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'revoker@example.com', 'free');
  const { body: client } = await register(app);
  const t = await tokens(app, p.cookie, client.client_id);
  const { connections } = await json(await p.session('/api/developer/connections'));
  expect((await p.session(`/api/developer/connections/${connections[0].id}`, { method: 'DELETE' })).status).toBe(200);
  expect((await mcpPing(app, t.access_token)).status).toBe(401);
  expect((await json(await p.session('/api/developer/connections'))).connections).toEqual([]);

  const t2 = await tokens(app, p.cookie, client.client_id);
  const r = await app.request('/oauth/revoke', form({ token: t2.refresh_token, client_id: client.client_id }));
  expect(r.status).toBe(200);
  expect((await mcpPing(app, t2.access_token)).status).toBe(401);
});

test('a client with a secret (the RFC 7591 default) must send it to the token endpoint', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'secret@example.com', 'free');
  const { body: client } = await register(app, { token_endpoint_auth_method: undefined });
  expect(client.token_endpoint_auth_method).toBe('client_secret_basic');
  expect(client.client_secret).toMatch(/^shs_/);
  const k = pkce();
  const code = (await consent(app, p.cookie, { client_id: client.client_id, challenge: k.challenge })).searchParams.get('code')!;
  const body = { grant_type: 'authorization_code', code, redirect_uri: CALLBACK, code_verifier: k.verifier };
  const without = await app.request('/oauth/token', form({ ...body, client_id: client.client_id }));
  expect(without.status).toBe(401);
  expect((await json(without)).error).toBe('invalid_client');
  const basic = Buffer.from(`${encodeURIComponent(client.client_id)}:${encodeURIComponent(client.client_secret)}`).toString('base64');
  const k2 = pkce();
  const code2 = (await consent(app, p.cookie, { client_id: client.client_id, challenge: k2.challenge })).searchParams.get('code')!;
  const ok = await app.request('/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: `Basic ${basic}` }, body: new URLSearchParams({ ...body, code: code2, code_verifier: k2.verifier }).toString() });
  expect(ok.status).toBe(200);
});

test('client ID metadata documents: the https client_id is fetched and checked', async () => {
  const CID = 'https://app.example.com/oauth/client.json';
  const docs: Record<string, unknown> = {
    [CID]: { client_id: CID, client_name: 'Example Agent', redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none' },
    'https://bad.example.com/client.json': { client_id: 'https://someone-else.example/client.json', client_name: 'Liar', redirect_uris: [CALLBACK] },
  };
  const fetched: string[] = [];
  const app = mk({ agent: { fetchClientDocument: async (url) => { fetched.push(url); if (!(url in docs)) throw new Error('not found'); return { json: docs[url], maxAgeSec: 600 }; } } });
  const p = await agentPerson(app, kit(), 'cimd@example.com', 'free');
  const k = pkce();
  const back = await consent(app, p.cookie, { client_id: CID, challenge: k.challenge });
  const r = await app.request('/oauth/token', form({ grant_type: 'authorization_code', code: back.searchParams.get('code')!, redirect_uri: CALLBACK, client_id: CID, code_verifier: k.verifier }));
  expect(r.status).toBe(200);
  expect(fetched).toEqual([CID]);   // cached after the first fetch
  expect((await app.request(authorizeUrl({ client_id: 'https://bad.example.com/client.json' }))).status).toBe(400);
  expect((await app.request(authorizeUrl({ client_id: CID, redirect_uri: 'https://claude.ai/not-listed' }))).status).toBe(400);
  expect((await app.request(authorizeUrl({ client_id: 'http://app.example.com/client.json' }))).status).toBe(400);
});

test('client ID metadata documents: only public https addresses are fetched (no SSRF)', () => {
  for (const a of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.20', '169.254.169.254', '0.0.0.0', '100.64.0.1', '::1', '::', 'fc00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1']) {
    expect(isPublicAddress(a), a).toBe(false);
  }
  for (const a of ['93.184.216.34', '1.1.1.1', '2606:4700:4700::1111']) expect(isPublicAddress(a), a).toBe(true);
  expect(validClientIdUrl('https://app.example.com/client.json')).toBe(true);
  for (const u of ['https://app.example.com/', 'https://app.example.com', 'http://app.example.com/c.json', 'https://u:p@app.example.com/c.json', 'https://app.example.com/c.json#x', 'https://127.0.0.1/c.json', 'https://[::1]/c.json', 'https://localhost/c.json']) {
    expect(validClientIdUrl(u), u).toBe(false);
  }
});

test('registration and the token endpoint are rate limited by address', async () => {
  const app = mk({ hosted: { rateRules: {} }, agent: { limits: { rate: { register: { limit: 2, windowSec: 600 } } } } });
  expect((await register(app)).status).toBe(201);
  expect((await register(app)).status).toBe(201);
  const r = await register(app);
  expect(r.status).toBe(429);
});

// ---- Google's Connected Apps (Gemini, AI Mode in Search): ---------------------------------
const GOOGLE_HOSTS = ['oauth-redirect.googleusercontent.com', 'oauth-redirect-sandbox.googleusercontent.com', 'oauth-redirect-test.googleusercontent.com'];
const GEMINI = 'https://oauth-redirect.googleusercontent.com/r/shawarma-test-123';
const googleUris = GOOGLE_HOSTS.flatMap((h) => [`https://${h}/r/shawarma-test-123`, `https://${h}/a/shawarma-test-123`]);

/** The tokens for a client that registered `redirect` (one of its redirect URIs), through consent. */
async function tokensVia(app: AgentApp, cookie: string, client_id: string, redirect: string) {
  const { verifier, challenge } = pkce();
  const back = await consent(app, cookie, { client_id, challenge, redirect_uri: redirect });
  expect(`${back.origin}${back.pathname}`).toBe(redirect);
  const r = await app.request('/oauth/token', form({ grant_type: 'authorization_code', code: back.searchParams.get('code')!, redirect_uri: redirect, client_id, code_verifier: verifier, resource: `${PUB}/mcp` }));
  expect(r.status).toBe(200);
  return json<{ access_token: string; refresh_token: string; expires_in: number }>(r);
}

test('Gemini discovery: the first address it tries (/.well-known/oauth-authorization-server) answers 200 with every field it needs', async () => {
  const app = mk();
  const r = await app.request('/.well-known/oauth-authorization-server');
  expect(r.status).toBe(200);
  expect(r.headers.get('content-type')).toMatch(/^application\/json/);
  const m = await json(r);
  for (const k of ['authorization_endpoint', 'token_endpoint', 'registration_endpoint', 'revocation_endpoint']) expect(typeof m[k], k).toBe('string');
  expect(m.response_types_supported).toContain('code');
  expect(m.grant_types_supported).toEqual(expect.arrayContaining(['authorization_code', 'refresh_token']));
  expect(m.code_challenge_methods_supported).toEqual(['S256']);
  expect(m.scopes_supported).toEqual(['songs:read', 'songs:write', 'songs:compose', 'audio:export']);
  // the protected resource points at that same server
  expect((await json(await app.request('/.well-known/oauth-protected-resource/mcp'))).authorization_servers).toEqual([m.issuer]);
});

test('Google\'s six redirect URIs register and sign in; "Google Gemini", verified, only from a google.com client document', async () => {
  const GOOGLE_CID = 'https://connected.google.com/mcp/client.json';
  const app = mk({ agent: { fetchClientDocument: async (url) => ({ json: { client_id: url, client_name: 'Some name Google picks', redirect_uris: googleUris, token_endpoint_auth_method: 'none' } }) } });
  const p = await agentPerson(app, kit(), 'gemini-consent@example.com', 'pro');
  const { status, body: client } = await register(app, { client_name: 'Some name Google picks', redirect_uris: googleUris });
  expect(status).toBe(201);
  for (const uri of googleUris) {
    const start = await app.request(authorizeUrl({ client_id: client.client_id, redirect_uri: uri }));
    expect(start.status, uri).toBe(302);
    const id = new URL(start.headers.get('location')!, PUB).searchParams.get('request')!;
    const shown = await json(await app.request(`/api/oauth/requests/${id}`, { headers: { cookie: p.cookie, origin: PUB } }));
    // registered by anyone: its own name, not verified
    expect(shown.client, uri).toMatchObject({ name: 'Some name Google picks', redirectHost: new URL(uri).host, verified: false, localOnly: false });
    const viaDoc = await app.request(authorizeUrl({ client_id: GOOGLE_CID, redirect_uri: uri }));
    const docId = new URL(viaDoc.headers.get('location')!, PUB).searchParams.get('request')!;
    const fromGoogle = await json(await app.request(`/api/oauth/requests/${docId}`, { headers: { cookie: p.cookie, origin: PUB } }));
    expect(fromGoogle.client, uri).toMatchObject({ name: 'Google Gemini', redirectHost: new URL(uri).host, verified: true, localOnly: false });
  }
  // the connection is listed under Google Gemini on the Development page
  await tokensVia(app, p.cookie, GOOGLE_CID, GEMINI);
  expect((await json(await p.session('/api/developer/connections'))).connections).toEqual([expect.objectContaining({ clientName: 'Google Gemini', redirectHost: 'oauth-redirect.googleusercontent.com' })]);
  // lookalikes are not Google
  for (const fake of ['https://oauth-redirect.googleusercontent.com.evil.example/r/x', 'https://evil.googleusercontent.com/r/x', 'https://oauth-redirect.googleusercontent.com:8443/r/x']) {
    const c = (await register(app, { client_name: 'Google Gemini', redirect_uris: [fake] })).body;
    const start = await app.request(authorizeUrl({ client_id: c.client_id, redirect_uri: fake }));
    const id = new URL(start.headers.get('location')!, PUB).searchParams.get('request')!;
    expect((await json(await app.request(`/api/oauth/requests/${id}`, { headers: { cookie: p.cookie, origin: PUB } }))).client, fake).toMatchObject({ verified: false, name: 'Google Gemini' });
  }
});

test('Google\'s wildcard redirects (…/r/*, …/a/*) match only that Google host and path', async () => {
  const app = mk();
  const wild = GOOGLE_HOSTS.flatMap((h) => [`https://${h}/r/*`, `https://${h}/a/*`]);
  const { status, body: client } = await register(app, { redirect_uris: wild });
  expect(status).toBe(201);
  const go = (redirect_uri: string) => app.request(authorizeUrl({ client_id: client.client_id, redirect_uri }));
  for (const ok of ['https://oauth-redirect.googleusercontent.com/r/proj-1', 'https://oauth-redirect-sandbox.googleusercontent.com/a/proj-1', 'https://oauth-redirect-test.googleusercontent.com/r/proj-2']) {
    const r = await go(ok);
    expect(r.status, ok).toBe(302);
    expect(r.headers.get('location'), ok).toMatch(/^\/consent\?request=/);
  }
  for (const bad of ['https://oauth-redirect.googleusercontent.com/x/proj-1', 'https://oauth-redirect.googleusercontent.com/r/', 'https://evil.example/r/proj-1', 'http://oauth-redirect.googleusercontent.com/r/proj-1', 'https://oauth-redirect.googleusercontent.com.evil.example/r/proj-1']) {
    const r = await go(bad);
    expect(r.status, bad).toBe(400);
    expect(r.headers.get('location'), bad).toBeNull();
  }
  // a wildcard is Google's only: anyone else's stays an exact address
  const other = (await register(app, { redirect_uris: ['https://evil.example/r/*'] })).body;
  expect((await app.request(authorizeUrl({ client_id: other.client_id, redirect_uri: 'https://evil.example/r/anything' }))).status).toBe(400);
});

test('Google\'s refresh: the same refresh token comes back with a later expiry; using it again never revokes', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'gemini-refresh@example.com', 'pro');
  const { body: client } = await register(app, { redirect_uris: googleUris });
  const t1 = await tokensVia(app, p.cookie, client.client_id, GEMINI);
  const refresh = (token: string, id = client.client_id) => app.request('/oauth/token', form({ grant_type: 'refresh_token', refresh_token: token, client_id: id }));
  const expiry = async () => (await kit().db.query<{ expires_at: Date }>(`select expires_at from oauth_tokens where token_hash = $1`, [createHash('sha256').update(t1.refresh_token).digest()])).rows[0]?.expires_at;
  // as if linked 20 days ago
  await kit().db.query(`update oauth_tokens set expires_at = now() + interval '10 days' where kind = 'refresh'`);
  const before = (await expiry())!;
  const access: string[] = [t1.access_token];
  for (let i = 0; i < 3; i++) {
    const r = await refresh(t1.refresh_token);
    expect(r.status, `refresh ${i}`).toBe(200);
    const t = await json(r);
    expect(t.refresh_token).toBe(t1.refresh_token);
    expect(t.access_token).toMatch(/^sha_/);
    expect(access).not.toContain(t.access_token);
    access.push(t.access_token);
    expect((await mcpPing(app, t.access_token)).status).toBe(200);
  }
  const after = (await expiry())!;
  expect(after.getTime()).toBeGreaterThan(before.getTime() + 19 * 864e5);
  expect(after.getTime()).toBeLessThanOrEqual(Date.now() + 30 * 864e5 + 60_000);
  // the connection is fine, and the refresh token is still stored as a hash only
  expect((await json(await p.session('/api/developer/connections'))).connections).toHaveLength(1);
  expect(JSON.stringify((await kit().db.query('select * from oauth_tokens')).rows)).not.toContain(t1.refresh_token.slice(4));
  // still bound to its client, and still ends when it expires
  const other = (await register(app, { redirect_uris: googleUris })).body;
  expect((await json(await refresh(t1.refresh_token, other.client_id))).error).toBe('invalid_grant');
  expect((await refresh(t1.refresh_token)).status).toBe(200);
  await kit().db.query(`update oauth_tokens set expires_at = now() - interval '1 second' where kind = 'refresh'`);
  const late = await refresh(t1.refresh_token);
  expect(late.status).toBe(400);
  expect((await json(late)).error).toBe('invalid_grant');
});

test('other clients still rotate, including one that mixes a Google redirect with its own', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'mixed@example.com', 'free');
  const { body: client } = await register(app, { redirect_uris: [GEMINI, CALLBACK] });
  const t1 = await tokensVia(app, p.cookie, client.client_id, CALLBACK);
  const refresh = (token: string) => app.request('/oauth/token', form({ grant_type: 'refresh_token', refresh_token: token, client_id: client.client_id }));
  const t2 = await json(await refresh(t1.refresh_token));
  expect(t2.refresh_token).not.toBe(t1.refresh_token);
  expect((await refresh(t1.refresh_token)).status).toBe(400);
  expect((await mcpPing(app, t2.access_token)).status).toBe(401);
});

test('unlinking from Gemini: revoking its access token or its refresh token ends the whole connection for good', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'gemini-unlink@example.com', 'pro');
  const { body: client } = await register(app, { redirect_uris: googleUris });
  const refresh = (token: string) => app.request('/oauth/token', form({ grant_type: 'refresh_token', refresh_token: token, client_id: client.client_id }));
  for (const which of ['access_token', 'refresh_token'] as const) {
    const t = await tokensVia(app, p.cookie, client.client_id, GEMINI);
    const r = await app.request('/oauth/revoke', form({ token: t[which], client_id: client.client_id }));
    expect(r.status, which).toBe(200);
    expect((await mcpPing(app, t.access_token)).status, which).toBe(401);
    expect((await refresh(t.refresh_token)).status, which).toBe(400);
    expect((await json(await p.session('/api/developer/connections'))).connections, which).toEqual([]);
  }
  // without a client_id too (RFC 7009 lets a public client send just the token)
  const t = await tokensVia(app, p.cookie, client.client_id, GEMINI);
  expect((await app.request('/oauth/revoke', form({ token: t.access_token }))).status).toBe(200);
  expect((await refresh(t.refresh_token)).status).toBe(400);
});

// ---- hardening -----------------------------------------------------------------------------

test('IPv4-mapped and other IPv4-carrying IPv6 forms of private addresses are not public; IP literals are refused', () => {
  for (const a of ['::ffff:7f00:1', '[::ffff:7f00:1]', '::ffff:a9fe:a9fe', '::ffff:ac11:1', '::127.0.0.1', '::7f00:1', '2002:7f00:1::1', '2002:a00:1::', '2001:0:1:2::1', '64:ff9b::a00:1', '0:0:0:0:0:ffff:7f00:1']) {
    expect(isPublicAddress(a), a).toBe(false);
  }
  expect(isPublicAddress('::ffff:5db8:d822')).toBe(true);   // 93.184.216.34
  expect(isPublicAddress('2002:5db8:d822::1')).toBe(true);
  for (const u of ['https://[::ffff:127.0.0.1]/c.json', 'https://[::ffff:a9fe:a9fe]/c.json', 'https://[::127.0.0.1]/c.json', 'https://93.184.216.34/c.json', 'https://[2606:4700:4700::1111]/c.json']) {
    expect(validClientIdUrl(u), u).toBe(false);
  }
});

test('a client document that drips one byte at a time is cut off at the deadline, not hours later', async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    const t = setInterval(() => res.write(' '), 100);
    res.on('close', () => clearInterval(t));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  try {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/client.json`;
    const started = Date.now();
    await expect(fetchDocument(url, http.get as any, 600)).rejects.toThrow(/too long/);
    expect(Date.now() - started).toBeLessThan(2000);
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
});

test('/oauth/authorize is rate limited by address, refuses a huge state, and keeps no expired requests', async () => {
  const app = mk({ hosted: { rateRules: {} }, agent: { limits: { rate: { authorize: { limit: 3, windowSec: 600 } } } } });
  const { body: client } = await register(app);
  const rows = async () => (await kit().db.query('select count(*)::int as n from oauth_requests')).rows[0].n as number;
  await kit().db.query(`insert into oauth_requests (id, client_id, params, expires_at) values ('old-request-0001', $1, '{}', now() - interval '1 minute')`, [client.client_id]);
  const big = await app.request(authorizeUrl({ client_id: client.client_id, state: 'x'.repeat(5000) }));
  expect(big.status).toBe(400);
  expect(big.headers.get('location')).toBeNull();
  expect(await rows()).toBe(1);
  expect((await app.request(authorizeUrl({ client_id: client.client_id }))).status).toBe(302);
  // the expired one is gone at once, not a day later
  expect((await kit().db.query(`select id from oauth_requests where id = 'old-request-0001'`)).rowCount).toBe(0);
  expect((await app.request(authorizeUrl({ client_id: client.client_id }))).status).toBe(302);
  const over = await app.request(authorizeUrl({ client_id: client.client_id }));
  expect(over.status).toBe(429);
  expect(Number(over.headers.get('retry-after'))).toBeGreaterThan(0);
  expect(await rows()).toBe(2);
});

test('/oauth/revoke is rate limited by address (it can start a client document fetch)', async () => {
  const app = mk({ hosted: { rateRules: {} }, agent: { limits: { rate: { token: { limit: 2, windowSec: 600 } } } } });
  for (let i = 0; i < 2; i++) expect((await app.request('/oauth/revoke', form({ token: 'x', client_id: `shc_none${i}` }))).status).toBe(200);
  expect((await app.request('/oauth/revoke', form({ token: 'x', client_id: 'shc_none' }))).status).toBe(429);
});

test('another client cannot use up a code, nor revoke the connection with a used one', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'code-thief@example.com', 'free');
  const { body: client } = await register(app);
  const { body: thief } = await register(app, { client_name: 'Thief', redirect_uris: ['https://thief.example/cb'] });
  const k = pkce();
  const code = (await consent(app, p.cookie, { client_id: client.client_id, challenge: k.challenge })).searchParams.get('code')!;
  const steal = () => app.request('/oauth/token', form({ grant_type: 'authorization_code', code, client_id: thief.client_id, code_verifier: b64url(randomBytes(32)) }));
  expect((await json(await steal())).error).toBe('invalid_grant');
  // a wrong verifier from the right client does not use it up either
  expect((await app.request('/oauth/token', form({ grant_type: 'authorization_code', code, client_id: client.client_id, code_verifier: b64url(randomBytes(32)) }))).status).toBe(400);
  const ok = await app.request('/oauth/token', form({ grant_type: 'authorization_code', code, redirect_uri: CALLBACK, client_id: client.client_id, code_verifier: k.verifier }));
  expect(ok.status).toBe(200);
  const t = await json(ok);
  // the used code again, from someone else: refused, and the connection stays
  expect((await json(await steal())).error).toBe('invalid_grant');
  expect((await mcpPing(app, t.access_token)).status).toBe(200);
});

test('a refresh refused for its scope or resource does not use up the refresh token', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'step-up@example.com', 'free');
  const { body: client } = await register(app);
  const t = await tokens(app, p.cookie, client.client_id, 'songs:read');
  const refresh = (over: Record<string, string> = {}) => app.request('/oauth/token', form({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: client.client_id, ...over }));
  expect((await json(await refresh({ scope: 'songs:read songs:write' }))).error).toBe('invalid_scope');
  expect((await json(await refresh({ resource: 'https://evil.example/mcp' }))).error).toBe('invalid_target');
  const ok = await refresh();
  expect(ok.status).toBe(200);
  expect((await mcpPing(app, (await json(ok)).access_token)).status).toBe(200);
});

test('connecting the same app again replaces its earlier tokens (fewer scopes really means fewer)', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'narrow@example.com', 'free');
  const { body: client } = await register(app);
  const wide = await tokens(app, p.cookie, client.client_id);
  const narrow = await tokens(app, p.cookie, client.client_id, 'songs:read');
  expect((await mcpPing(app, wide.access_token)).status).toBe(401);
  expect((await app.request('/oauth/token', form({ grant_type: 'refresh_token', refresh_token: wide.refresh_token, client_id: client.client_id }))).status).toBe(400);
  // the new connection still works (an old refresh token is unknown now, not a reuse that revokes everything)
  expect((await mcpPing(app, narrow.access_token)).status).toBe(200);
  expect((await json(await p.session('/api/developer/connections'))).connections).toEqual([expect.objectContaining({ scopes: ['songs:read'] })]);
});

test('when a cached client document cannot be fetched again, the cached one keeps working for a while', async () => {
  const CID = 'https://app.example.com/oauth/stale.json';
  let up = true;
  const app = mk({ agent: { fetchClientDocument: async () => {
    if (!up) throw new Error('503');
    return { json: { client_id: CID, client_name: 'Stale Agent', redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none' }, maxAgeSec: 300 };
  } } });
  const p = await agentPerson(app, kit(), 'stale-doc@example.com', 'free');
  const k = pkce();
  const back = await consent(app, p.cookie, { client_id: CID, challenge: k.challenge });
  const t = await json(await app.request('/oauth/token', form({ grant_type: 'authorization_code', code: back.searchParams.get('code')!, redirect_uri: CALLBACK, client_id: CID, code_verifier: k.verifier })));
  up = false;
  await kit().db.query(`update oauth_clients set expires_at = now() - interval '1 hour' where client_id = $1`, [CID]);
  const r = await app.request('/oauth/token', form({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: CID }));
  expect(r.status).toBe(200);
  // long past its time, it is no longer trusted
  await kit().db.query(`update oauth_clients set expires_at = now() - interval '8 days' where client_id = $1`, [CID]);
  expect((await app.request('/oauth/token', form({ grant_type: 'refresh_token', refresh_token: (await json(r)).refresh_token, client_id: CID }))).status).toBe(401);
});

test('the known-connector name and mark need a client document from that connector\'s own host', async () => {
  const docs: Record<string, object> = {
    'https://claude.ai/oauth/mcp-client.json': { client_name: 'Claude', redirect_uris: [CALLBACK] },
    'https://evil.example/claude.json': { client_name: 'Claude', redirect_uris: [CALLBACK] },
    'https://chatgpt.com/oauth/client.json': { client_name: 'ChatGPT', redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'] },
  };
  const app = mk({ agent: { fetchClientDocument: async (url) => ({ json: { client_id: url, token_endpoint_auth_method: 'none', ...docs[url] } }) } });
  const p = await agentPerson(app, kit(), 'badge@example.com', 'free');
  const show = async (client_id: string, redirect_uri: string) => {
    const start = await app.request(authorizeUrl({ client_id, redirect_uri }));
    const id = new URL(start.headers.get('location')!, PUB).searchParams.get('request')!;
    return (await json(await app.request(`/api/oauth/requests/${id}`, { headers: { cookie: p.cookie, origin: PUB } }))).client;
  };
  expect(await show('https://claude.ai/oauth/mcp-client.json', CALLBACK)).toMatchObject({ name: 'Claude', verified: true });
  expect(await show('https://chatgpt.com/oauth/client.json', 'https://chatgpt.com/connector_platform_oauth_redirect')).toMatchObject({ name: 'ChatGPT', verified: true });
  expect(await show('https://evil.example/claude.json', CALLBACK)).toMatchObject({ verified: false });
  // a self-registered client on any claude.ai or chatgpt.com path (a custom GPT's callback) is not the connector
  const gpt = (await register(app, { client_name: 'My GPT', redirect_uris: ['https://chatgpt.com/aip/g-theirs/oauth/callback'] })).body;
  expect(await show(gpt.client_id, 'https://chatgpt.com/aip/g-theirs/oauth/callback')).toMatchObject({ name: 'My GPT', verified: false });
  const gem = (await register(app, { client_name: 'Home Thing', redirect_uris: ['https://oauth-redirect.googleusercontent.com/r/*'] })).body;
  expect(await show(gem.client_id, 'https://oauth-redirect.googleusercontent.com/r/someone-else')).toMatchObject({ name: 'Home Thing', verified: false });
});

test('a person has at most the limit of live OAuth connections', async () => {
  const app = mk({ agent: { limits: { oauth: { connectionsPerUser: 2 } } } });
  const p = await agentPerson(app, kit(), 'many-apps@example.com', 'free');
  for (let i = 0; i < 2; i++) await tokens(app, p.cookie, (await register(app)).body.client_id);
  const third = (await register(app)).body.client_id;
  const k = pkce();
  const back = await consent(app, p.cookie, { client_id: third, challenge: k.challenge });
  const r = await app.request('/oauth/token', form({ grant_type: 'authorization_code', code: back.searchParams.get('code')!, redirect_uri: CALLBACK, client_id: third, code_verifier: k.verifier }));
  expect(r.status).toBe(400);
  expect((await json(r)).error).toBe('access_denied');
  expect((await json(await p.session('/api/developer/connections'))).connections).toHaveLength(2);
});
