// /mcp without a token: a directory or an agent may look (initialize, tools/list) and try the three harmless tools;
// every private tool still answers 401 with the challenge, a bad token is never "no token", and no model runs.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { startTestOidc } from '../auth/testing';
import { useKit } from '../testkit';
import { mcpServer, TOOL_SCOPES } from './doors';
import { OPEN_TOOLS } from './openDoor';
import type { AgentService } from './service';
import { agentPerson, agentTestApp } from './testing';

const kit = useKit();
let oidc: DevOidc;
let stops: (() => Promise<void>)[] = [];
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });
afterEach(async () => { await Promise.all(stops.map((s) => s())); stops = []; });

type Opts = Parameters<typeof agentTestApp>[2];
const mk = (o: Opts = {}) => { const t = agentTestApp(kit(), oidc.url, o); stops.push(t.stop); return t.app; };
type App = ReturnType<typeof mk>;
const CHALLENGE = 'Bearer resource_metadata="http://localhost:5173/.well-known/oauth-protected-resource/mcp", scope="songs:read songs:write songs:compose audio:export"';
const rpc = (method: string, params?: object, id: number | null = 1) => ({ jsonrpc: '2.0', ...(id === null ? {} : { id }), method, ...(params ? { params } : {}) });
const tool = (name: string, args: object = {}, id = 1) => rpc('tools/call', { name, arguments: args }, id);
const hello = (name = 'a-directory') => rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name, version: '1' } });
const post = (app: App, body: unknown, headers: Record<string, string> = {}) => app.request('/mcp', {
  method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body),
});
const PRIVATE = Object.keys(TOOL_SCOPES).filter((n) => !OPEN_TOOLS.has(n));

test('no token: the named messages and the three harmless tools answer', async () => {
  const client = vi.fn(() => { throw new Error('a model was asked for'); });
  const app = mk({ app: { client: client as never } });
  const init = await post(app, hello());
  expect(init.status).toBe(200);
  expect((await init.json() as any).result.serverInfo.name).toBe('shawarma');
  expect((await post(app, rpc('notifications/initialized', undefined, null))).status).toBe(202);
  expect((await post(app, rpc('ping'))).status).toBe(200);
  const list = await (await post(app, rpc('tools/list'))).json() as any;
  expect(list.result.tools.map((t: { name: string }) => t.name).sort()).toEqual(Object.keys(TOOL_SCOPES).sort());
  const guide = await (await post(app, tool('guide'))).json() as any;
  expect(guide.result.content[0].text).toMatch(/setcpm/);
  const sounds = await (await post(app, tool('list_sounds', { query: 'oud' }))).json() as any;
  expect(JSON.parse(sounds.result.content[1].text).matches).toContain('oud');
  const good = await (await post(app, tool('check_code', { code: 's("bd sd")' }))).json() as any;
  expect(JSON.parse(good.result.content[1].text).ok).toBe(true);
  expect(client).not.toHaveBeenCalled();
  expect((await kit().db.query('select count(*)::int as n from projects')).rows[0].n).toBe(0);
});

test('no token: every private tool and every message not named is 401 with the challenge', async () => {
  const app = mk();
  expect(PRIVATE.length).toBeGreaterThanOrEqual(9);
  const bodies: unknown[] = [
    ...PRIVATE.map((n) => tool(n, { song_id: 'x', job_id: 'x', description: 'a calm one', code: 's("bd")' })),
    tool('no_such_tool'), rpc('tools/call'), rpc('tools/call', { name: ['guide'] }), rpc('tools/call', { name: 'Guide' }),
    rpc('resources/list'), rpc('prompts/list'), rpc('logging/setLevel', { level: 'debug' }), [rpc('server/discover')], [rpc('server/discover'), rpc('ping', undefined, 2)], rpc('notifications/cancelled', {}, null),
    {}, [], null, 'tools/list', { jsonrpc: '2.0', id: 1, result: {} }, [[rpc('ping')]], { method: { toString: 'ping' } }, '{not json',
  ];
  for (const b of bodies) {
    const r = await post(app, b);
    expect(r.status, JSON.stringify(b)).toBe(401);
    expect(r.headers.get('www-authenticate'), JSON.stringify(b)).toBe(CHALLENGE);
  }
});

test('a batch is open only when all of it is: one private message refuses it whole, and nothing in it runs', async () => {
  const app = mk({ hosted: { rateRules: {} } });
  expect((await post(app, [rpc('ping', undefined, 1), tool('guide', {}, 2)])).status).toBe(200);
  const counted = async () => (await kit().db.query(`select coalesce(sum(count), 0)::int as n from rate_limits where key like 'mcpOpen%'`)).rows[0].n as number;
  const before = await counted();
  const r = await post(app, [tool('check_code', { code: 's("bd")' }, 1), tool('write_song', { title: 'Nope', code: 's("bd")' }, 2)]);
  expect(r.status).toBe(401);
  expect(r.headers.get('www-authenticate')).toBe(CHALLENGE);
  expect(await counted()).toBe(before);
  expect((await post(app, Array.from({ length: 11 }, (_, i) => rpc('ping', undefined, i)))).status).toBe(400);
});

test('a wrong, empty or malformed token is never "no token"', async () => {
  const app = mk();
  for (const authorization of ['Bearer shk_nope', `Bearer shk_${'a'.repeat(43)}`, `Bearer sha_${'a'.repeat(43)}`, 'Bearer ', 'Basic abc', '']) {
    for (const b of [rpc('tools/list'), hello(), tool('guide')]) {
      expect((await post(app, b, { authorization })).status, `"${authorization}"`).toBe(401);
    }
  }
  expect((await post(app, rpc('tools/list'), { authorization: `Bearer shk_${'a'.repeat(43)}` })).headers.get('www-authenticate')).toMatch(/error="invalid_token"/);
});

test('the session cookie gives nothing: private tools stay shut to it', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'open-cookie@example.com', 'pro');
  expect((await post(app, tool('list_songs'), { cookie: p.cookie, origin: 'http://localhost:5173' })).status).toBe(401);
});

test('GET without a token is 405, not 401: a 401 there would open the sign-in of an app that only looks', async () => {
  const app = mk();
  for (const method of ['GET', 'DELETE']) {
    const r = await app.request('/mcp', { method, headers: { accept: 'text/event-stream' } });
    expect(r.status, method).toBe(405);
    expect(r.headers.get('allow')).toBe('POST');
  }
  expect((await app.request('/mcp', { headers: { authorization: 'Bearer shk_nope' } })).status).toBe(401);
});

// Claude Code 2.1.346 asks this before initialize; a 401 to it made the app say "Needs authentication"
test('server/discover without a token: "method not found", never a 401 and never an answer; counted like the rest', async () => {
  const app = mk({ hosted: { rateRules: {} } });
  const who = (name: string) => ({ _meta: { 'io.modelcontextprotocol/clientInfo': { name, version: '1' } } });
  const r = await post(app, rpc('server/discover', who('claude-code')));
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({ jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'Method not found' } });
  expect((await kit().db.query(`select count(*)::int as n from rate_limits where key like 'mcpOpen:%'`)).rows[0].n).toBeGreaterThan(0);
  expect((await post(app, rpc('server/discover', who('cursor-vscode')))).status).toBe(401);
  expect((await post(app, rpc('server/discover'), { authorization: 'Bearer shk_nope' })).status).toBe(401);
});

test('Cursor and ChatGPT keep the first 401, because they start their sign-in from it', async () => {
  const app = mk();
  for (const name of ['cursor-vscode', 'Cursor', 'openai-mcp', 'ChatGPT']) {
    const r = await post(app, hello(name));
    expect(r.status, name).toBe(401);
    expect(r.headers.get('www-authenticate')).toBe(CHALLENGE);
  }
  for (const ua of ['Cursor/3.2.11 (darwin arm64)', 'openai-mcp/1.0.0']) {
    expect((await post(app, rpc('tools/list'), { 'user-agent': ua })).status, ua).toBe(401);
    expect((await app.request('/mcp', { headers: { 'user-agent': ua } })).status, ua).toBe(401);
  }
  for (const name of ['claude-ai', 'claude-code', 'codex-mcp-client', 'glama', 'precursor']) expect((await post(app, hello(name))).status, name).toBe(200);
});

test('limits per network: 60 messages a minute (each message of a batch counts), 10 code checks, one count for all checks', async () => {
  const app = mk({ hosted: { rateRules: {} }, agent: { limits: { open: { message: { limit: 60, windowSec: 86400 }, check: { limit: 10, windowSec: 86400 }, checkAll: { limit: 1000, windowSec: 86400 } } } } });
  for (let i = 0; i < 5; i++) expect((await post(app, Array.from({ length: 10 }, (_, k) => rpc('ping', undefined, k)))).status).toBe(200);
  for (let i = 0; i < 10; i++) expect((await post(app, rpc('ping'))).status).toBe(200);
  const over = await post(app, rpc('ping'));
  expect(over.status).toBe(429);
  expect(Number(over.headers.get('retry-after'))).toBeGreaterThan(0);
  await kit().db.query(`delete from rate_limits where key like 'mcpOpen%'`);
  for (let i = 0; i < 10; i++) expect((await post(app, tool('check_code', { code: 's("bd")' }))).status).toBe(200);
  expect((await post(app, tool('check_code', { code: 's("bd")' }))).status).toBe(429);
  expect((await post(app, tool('guide'))).status).toBe(200);
  const all = mk({ hosted: { rateRules: {} }, agent: { limits: { open: { checkAll: { limit: 0, windowSec: 86400 } } } } });
  await kit().db.query(`delete from rate_limits where key like 'mcpOpen%'`);
  expect((await post(all, tool('check_code', { code: 's("bd")' }))).status).toBe(429);
});

test('the numbers in use are 60 a minute and 10 checks a minute', async () => {
  const { AGENT_LIMITS } = await import('./options');
  expect(AGENT_LIMITS.open).toEqual({ message: { limit: 60, windowSec: 60 }, check: { limit: 10, windowSec: 60 }, checkAll: { limit: 60, windowSec: 60 } });
});

test('the body limit holds without a token', async () => {
  expect((await post(mk(), tool('check_code', { code: 'x'.repeat(1024 * 1024) }))).status).toBe(413);
});

test('the second lock: a private tool with no caller throws and never reaches the service, even past the gate', async () => {
  const touched: string[] = [];
  const service = new Proxy({}, { get: (_t, k) => () => { touched.push(String(k)); return { groups: [], text: 'guide' }; } }) as unknown as AgentService;
  const server = mcpServer(service, null);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: 't', version: '1' });
  await Promise.all([server.connect(a), c.connect(b)]);
  const args = { song_id: 'x', job_id: 'x', version_id: 'x', request: 'louder', description: 'a calm one', code: 's("bd")' };
  for (const name of PRIVATE) {
    const r = await c.callTool({ name, arguments: args }) as { isError?: boolean; content: { text: string }[] };
    expect(r.isError, name).toBe(true);
    expect(r.content[0].text, name).toMatch(/sign-in/i);
  }
  expect(touched).toEqual([]);
  expect((await c.callTool({ name: 'guide', arguments: {} }) as { isError?: boolean }).isError).toBeFalsy();
  await c.close();
});

test('each private tool says it needs sign-in, in words and in the field ChatGPT reads; the open ones say they do not', async () => {
  const { result } = await (await post(mk(), rpc('tools/list'))).json() as { result: { tools: { name: string; description: string; _meta?: any }[] } };
  for (const t of result.tools) {
    if (OPEN_TOOLS.has(t.name)) {
      expect(t.description, t.name).toMatch(/No sign-in needed\.$/);
      expect(t._meta.securitySchemes, t.name).toEqual([{ type: 'noauth' }, { type: 'oauth2', scopes: ['songs:read'] }]);
    } else {
      expect(t.description, t.name).toMatch(/Needs sign-in( \(a free account works\))?\.$/);
      const scope = TOOL_SCOPES[t.name];
      expect(t._meta.securitySchemes, t.name).toEqual([{ type: 'oauth2', scopes: scope ? [scope] : [] }]);
    }
  }
});

test('/v1 is as it was: nothing answers without a key', async () => {
  const app = mk();
  for (const p of ['/v1/guide', '/v1/sounds', '/v1/songs']) expect((await app.request(p)).status, p).toBe(401);
  expect((await app.request('/v1/check', { method: 'POST', body: '{"code":"s(\\"bd\\")"}' })).status).toBe(401);
});
