// API keys (the Development page, from the avatar menu): made, listed and revoked with the session only; shown once; only a hash is
// stored; a key (or an OAuth token) can never reach the session routes: key management, billing, the account.
import { createHash } from 'node:crypto';
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { startTestOidc } from '../auth/testing';
import { useKit } from '../testkit';
import { AGENT_LIMITS } from './options';
import { agentPerson, agentTestApp } from './testing';

const kit = useKit();
let oidc: DevOidc;
let stops: (() => Promise<void>)[] = [];
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });
afterEach(async () => { await Promise.all(stops.map((s) => s())); stops = []; });

const mk = () => { const t = agentTestApp(kit(), oidc.url); stops.push(t.stop); return t.app; };

test('a new key is shown once, starts with shk_, and only its SHA-256 is stored', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'keys@example.com', 'free');
  const r = await p.session('/api/developer/keys', { json: { name: 'Claude Code' } });
  expect(r.status).toBe(201);
  const body = await r.json() as { secret: string; key: { id: string; name: string; last4: string; createdAt: string; lastUsedAt: null; scopes: string[] } };
  expect(body.secret).toMatch(/^shk_[A-Za-z0-9_-]{43}$/);
  expect(body.key).toMatchObject({ name: 'Claude Code', last4: body.secret.slice(-4), lastUsedAt: null });
  expect(body.key.scopes).toEqual(['songs:read', 'songs:write', 'songs:compose', 'audio:export']);
  const row = (await kit().db.query('select * from api_keys where id = $1', [body.key.id])).rows[0];
  expect(Buffer.compare(row.key_hash, createHash('sha256').update(body.secret).digest())).toBe(0);
  expect(JSON.stringify(row)).not.toContain(body.secret.slice(4));
  // the list never shows it again
  const list = await (await p.session('/api/developer/keys')).text();
  expect(list).toContain('Claude Code');
  expect(list).not.toContain(body.secret.slice(4));
});

test('a key needs a name; a person has at most the limit of keys; scopes can be narrowed', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'names@example.com', 'free');
  expect((await p.session('/api/developer/keys', { json: { name: '  ' } })).status).toBe(400);
  expect((await p.session('/api/developer/keys', { json: { name: 'x', scopes: ['billing'] } })).status).toBe(400);
  const narrow = await p.session('/api/developer/keys', { json: { name: 'Read only', scopes: ['songs:read'] } });
  expect(((await narrow.json()) as { key: { scopes: string[] } }).key.scopes).toEqual(['songs:read']);
  for (let i = 1; i < AGENT_LIMITS.keysPerUser; i++) await p.newKey(`k${i}`);
  const over = await p.session('/api/developer/keys', { json: { name: 'one too many' } });
  expect(over.status).toBe(409);
  expect(((await over.json()) as { error: string }).error).toMatch(/at most \d+ keys/);
});

test('a revoked key stops working at once; another person cannot revoke it', async () => {
  const app = mk();
  const a = await agentPerson(app, kit(), 'owner-a@example.com', 'free');
  const b = await agentPerson(app, kit(), 'owner-b@example.com', 'free');
  const key = await a.newKey();
  expect((await a.v1(key, '/v1/songs')).status).toBe(200);
  const id = ((await (await a.session('/api/developer/keys')).json()) as { keys: { id: string }[] }).keys[0].id;
  expect((await b.session(`/api/developer/keys/${id}`, { method: 'DELETE' })).status).toBe(404);
  expect((await a.v1(key, '/v1/songs')).status).toBe(200);
  expect((await a.session(`/api/developer/keys/${id}`, { method: 'DELETE' })).status).toBe(200);
  const r = await a.v1(key, '/v1/songs');
  expect(r.status).toBe(401);
  expect(r.headers.get('www-authenticate')).toMatch(/error="invalid_token"/);
  // revoked keys leave the list
  expect(((await (await a.session('/api/developer/keys')).json()) as { keys: unknown[] }).keys).toEqual([]);
});

test('a key is refused on every session route: keys, connections, billing, the account', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'no-reach@example.com', 'pro');
  const key = await p.newKey();
  const bearer = { authorization: `Bearer ${key}`, origin: 'http://localhost:5173', 'content-type': 'application/json' };
  for (const [method, path] of [
    ['GET', '/api/developer/keys'], ['POST', '/api/developer/keys'], ['GET', '/api/developer/connections'], ['GET', '/api/developer'],
    ['POST', '/api/billing/checkout'], ['POST', '/api/billing/portal'], ['POST', '/api/account/delete'], ['GET', '/api/me'], ['GET', '/api/projects'],
  ] as const) {
    const r = await app.request(path, { method, headers: bearer, ...(method === 'POST' ? { body: '{}' } : {}) });
    expect(r.status, `${method} ${path}`).toBe(401);
  }
  // and nothing was made or deleted
  expect((await kit().db.query('select count(*)::int as n from api_keys where user_id = $1', [p.uid])).rows[0].n).toBe(1);
  expect((await kit().db.query('select deleted_at from users where id = $1', [p.uid])).rows[0].deleted_at).toBeNull();
});

test('the Development page summary lists keys, connections, the addresses and the plan\'s limits', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'summary@example.com', 'free');
  await p.newKey('Cursor');
  const r = await p.session('/api/developer');
  expect(r.status).toBe(200);
  const s = await r.json() as { keys: { name: string }[]; connections: unknown[]; mcpUrl: string; apiUrl: string; plan: string; limits: { songsPerDay: number; writesPerDay: number; maxProjects: number; canCompose: boolean; canExport: boolean } };
  expect(s.keys.map((k) => k.name)).toEqual(['Cursor']);
  expect(s.connections).toEqual([]);
  expect(s.mcpUrl).toBe('http://localhost:5173/mcp');
  expect(s.apiUrl).toBe('http://localhost:5173/v1');
  expect(s.plan).toBe('free');
  expect(s.limits).toMatchObject({ songsPerDay: 30, writesPerDay: AGENT_LIMITS.daily.free.writes, maxProjects: 3, canExport: false });
});

test('a key\'s use shows on the list: requests and when it was last used', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'usage@example.com', 'free');
  const key = await p.newKey('Usage');
  await p.v1(key, '/v1/songs');
  await p.v1(key, '/v1/guide');
  const k = ((await (await p.session('/api/developer/keys')).json()) as { keys: { lastUsedAt: string | null; usage: { requests: number; costUsd: number } }[] }).keys[0];
  expect(k.lastUsedAt).not.toBeNull();
  expect(k.usage.requests).toBe(2);
  expect(k.usage.costUsd).toBe(0);
});
