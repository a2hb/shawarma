// The MCP server at /mcp, called with the official SDK client over Streamable HTTP against a real listening
// server: an API key in the header (Claude Code, Codex, Cursor), and the OAuth sign-in a connector does
// (Claude.ai, ChatGPT: discovery, registration, PKCE, consent, tokens, refresh). Tools mirror /v1.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { UnauthorizedError, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, startTestOidc } from '../auth/testing';
import { fakeClient, type ScriptedTurn } from '../ai/fake';
import { createApp } from '../http/routes';
import { startWorker } from '../jobs/queue';
import { useKit } from '../testkit';
import { agentPerson, fakeRenderer, listen, type FakeRender } from './testing';

const kit = useKit();
let oidc: DevOidc;
let cleanup: (() => Promise<void>)[] = [];
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });
afterEach(async () => { for (const f of cleanup.reverse()) await f(); cleanup = []; });

const SONG = 'setcpm(30)\ns("bd*4, [~ hh]*4").gain(.8)\nnote("c3 eb3 g3 bb3").s("triangle").gain(.4)\n';
const TOOLS = ['change_song', 'check_code', 'export_audio', 'get_job', 'get_loop', 'get_parts', 'get_song', 'guide', 'list_songs', 'list_sounds', 'make_set', 'make_song', 'restore_version', 'share_song', 'write_song'];

/** The fake composer: a first song for a new one, a clap for a change. */
const composer = () => {
  let c: ReturnType<typeof fakeClient> | null = null;
  return {
    stream: (params: any, opts?: any) => {
      // this turn's request: the newest user message with "REQUEST:" (earlier turns stay in the history)
      const turn = JSON.stringify([...(params.messages ?? [])].reverse().find((m: any) => m.role === 'user' && JSON.stringify(m.content).includes('REQUEST:')) ?? '');
      const script: ScriptedTurn[] = turn.includes('CURRENT CODE:\\n\\n')
        ? [{ tools: [{ name: 'propose_edit', input: { from: 0, to: 0, replace: SONG, reason: 'a first song' } }, { name: 'check_code', input: {} }] }, { text: 'Made a calm groove.' }]
        : [{ tools: [{ name: 'propose_edit', input: { find: 'bd*4, [~ hh]*4', replace: 'bd*4, [~ hh]*4, ~ cp', reason: 'a clap' } }, { name: 'check_code', input: {} }] }, { text: 'Added a clap.' }];
      c ??= fakeClient(script);
      return c.stream(params, opts);
    },
  };
};

async function server(render: FakeRender = fakeRenderer()) {
  const s = await listen((publicUrl) => createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, publicUrl }, { client: () => composer(), agentApi: { render } })));
  const stop = startWorker(kit().db, s.app.agentApi!.jobHandlers, { pollMs: 20 });
  cleanup.push(s.close, stop);
  return s;
}

async function keyClient(url: string, key: string) {
  const client = new Client({ name: 'test-agent', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers: { authorization: `Bearer ${key}` } } });
  await client.connect(transport);
  cleanup.push(() => client.close());
  return client;
}

type CallResult = { content: { type: string; text: string }[]; isError?: boolean; structuredContent?: any };
const call = async (c: Client, name: string, args: Record<string, unknown> = {}) => (await c.callTool({ name, arguments: args })) as CallResult;
const data = (r: CallResult) => r.structuredContent ?? JSON.parse(r.content.at(-1)!.text);

test('the tools, their descriptions and schemas speak of Shawarma music code, never the engine', async () => {
  const s = await server();
  const p = await agentPerson(s.app, kit(), 'tools@example.com', 'free', s.url);
  const c = await keyClient(s.url, await p.newKey());
  const { tools } = await c.listTools();
  expect(tools.map((t) => t.name).sort()).toEqual(TOOLS);
  for (const t of tools) {
    expect(t.description?.length, t.name).toBeGreaterThan(40);
    expect(t.inputSchema.type).toBe('object');
  }
  const text = JSON.stringify(tools) + JSON.stringify(c.getInstructions() ?? '') + JSON.stringify(c.getServerVersion());
  expect(text).not.toMatch(/strudel|tidal/i);
  expect(text).not.toMatch(/licen[cs]e|open[- ]source|agpl/i);
  expect(c.getServerVersion()?.name).toBe('shawarma');
  const guide = await call(c, 'guide');
  expect(guide.content[0].text).toMatch(/setcpm/);
  expect(guide.content[0].text).not.toMatch(/strudel/i);
});

// the public API reference (/docs/api and its markdown copy) is studio/app/src/developer/apiReference.ts: the same
// tools as the server, with the same arguments, required where the server requires them Google's Connected Apps
//: every tool declares what it does to the person's things, and the server tells the model
// what Shawarma is when it starts. Changes are saved as new versions, but a track keeps only its newest 500, so the
// tools that save a version of an existing track may delete its oldest; share_song is the one that reaches the open
// web (a public page).
const ANNOTATIONS: Record<string, { readOnlyHint: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint: boolean }> = {
  get_song: { readOnlyHint: true, openWorldHint: false },
  list_songs: { readOnlyHint: true, openWorldHint: false },
  list_sounds: { readOnlyHint: true, openWorldHint: false },
  check_code: { readOnlyHint: true, openWorldHint: false },
  guide: { readOnlyHint: true, openWorldHint: false },
  get_job: { readOnlyHint: true, openWorldHint: false },
  make_song: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  change_song: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  write_song: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  restore_version: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  share_song: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  export_audio: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  get_loop: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  get_parts: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  make_set: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
};

test('every tool declares its annotations; the server describes its domain; the Pro tools say they need Pro', async () => {
  const s = await server();
  const p = await agentPerson(s.app, kit(), 'annotations@example.com', 'free', s.url);
  const c = await keyClient(s.url, await p.newKey());
  const { tools } = await c.listTools();
  expect(Object.keys(ANNOTATIONS).sort()).toEqual(TOOLS);
  for (const t of tools) {
    expect(t.annotations, t.name).toEqual({ title: t.title, ...ANNOTATIONS[t.name] });
    expect(t.title, t.name).toBeTruthy();
  }
  // the download: Free has 3 MP3s a month (billing/entitlements.ts), and the tool says so
  expect(tools.find((t) => t.name === 'export_audio')!.description).toMatch(/Free has 3 MP3s a month.*WAV and more downloads need Shawarma Pro/);
  for (const name of ['make_song', 'change_song', 'get_loop', 'get_parts', 'make_set']) {
    expect(tools.find((t) => t.name === name)!.description, name).toMatch(/Needs Shawarma Pro/);
  }
  for (const name of ['get_song', 'list_songs', 'list_sounds', 'check_code', 'guide', 'get_job', 'write_song', 'restore_version', 'share_song']) {
    expect(tools.find((t) => t.name === name)!.description, name).not.toMatch(/Needs Shawarma Pro/);
  }
  const instructions = c.getInstructions() ?? '';
  expect(instructions).toMatch(/^Shawarma \(shawarma\.example\) is a music app/);
  for (const name of TOOLS) expect(instructions, name).toContain(name);
  expect(instructions).toMatch(/public/i);
  expect(instructions).not.toMatch(/nothing is lost/);
  expect(instructions).toMatch(/newest 500/);
  expect(tools.find((t) => t.name === 'restore_version')!.description).not.toMatch(/nothing is lost/);
  expect(instructions).toMatch(/Free/);
  expect(instructions).toMatch(/Pro/);
});

test('the public API reference names every tool the server has, with its real arguments', async () => {
  const { API_TOOLS } = await import('../../../studio/app/src/developer/apiReference');
  const s = await server();
  const p = await agentPerson(s.app, kit(), 'reference@example.com', 'free', s.url);
  const { tools } = await (await keyClient(s.url, await p.newKey())).listTools();
  expect(API_TOOLS.map((t) => t.name).sort()).toEqual(tools.map((t) => t.name).sort());
  for (const t of tools) {
    const ref = API_TOOLS.find((x) => x.name === t.name)!;
    const props = Object.keys((t.inputSchema.properties ?? {}) as object).sort();
    expect(ref.args.map((a) => a.name).sort(), t.name).toEqual(props);
    expect(ref.args.filter((a) => a.required).map((a) => a.name).sort(), t.name).toEqual([...(t.inputSchema.required ?? [])].sort());
  }
});

test('the agent composes on Free: guide, check_code, write_song, get_song, list_songs, restore_version', async () => {
  const s = await server();
  const p = await agentPerson(s.app, kit(), 'agent-writes@example.com', 'free', s.url);
  const c = await keyClient(s.url, await p.newKey());
  const bad = await call(c, 'check_code', { code: 's("bd").nonsense(' });
  expect(data(bad).ok).toBe(false);
  const ok = await call(c, 'check_code', { code: 's("bd sd")' });
  expect(data(ok).ok).toBe(true);
  const w = await call(c, 'write_song', { title: 'Agent Loop', code: 's("bd sd")' });
  expect(w.isError).toBeFalsy();
  expect(data(w).song).toMatchObject({ id: 'agent-loop' });
  const v1 = data(w).version.id;
  await call(c, 'write_song', { song_id: 'agent-loop', code: 's("bd sd hh")', message: 'hats' });
  expect(data(await call(c, 'get_song', { song_id: 'agent-loop' })).song.code).toBe('s("bd sd hh")');
  expect(data(await call(c, 'list_songs')).songs.map((x: { id: string }) => x.id)).toEqual(['agent-loop']);
  const back = await call(c, 'restore_version', { song_id: 'agent-loop', version_id: v1 });
  expect(data(back).song.code).toBe('s("bd sd")');
  const broken = await call(c, 'write_song', { song_id: 'agent-loop', code: 's("bd").nonsense(' });
  expect(broken.isError).toBe(true);
  expect(broken.content[0].text).toMatch(/does not play/);
  // Free: Shawarma's AI composing is refused with a plain message once the free replies are used
  await kit().db.query('update users set free_taste_replies = 5 where id = $1', [p.uid]);
  const make = await call(c, 'make_song', { description: 'a boss fight' });
  expect(make.isError).toBe(true);
  expect(make.content[0].text).toMatch(/write_song/);
});

test('Pro over MCP: make_song, change_song, share_song, export_audio', async () => {
  const render = fakeRenderer();
  const s = await server(render);
  const p = await agentPerson(s.app, kit(), 'agent-pro@example.com', 'pro', s.url);
  const key = await p.newKey('Claude Code');
  const c = await keyClient(s.url, key);
  const made = await call(c, 'make_song', { description: 'background music for a boss fight', title: 'Boss Hall' });
  expect(made.isError).toBeFalsy();
  expect(made.content[0].text).toMatch(/Boss Hall/);
  expect(data(made).song.id).toBe('boss-hall');
  const changed = await call(c, 'change_song', { song_id: 'boss-hall', request: 'make the drums heavier' });
  expect(data(changed).version.n).toBe(2);
  expect(data(changed).song.code).toContain('~ cp');
  const shared = await call(c, 'share_song', { song_id: 'boss-hall', nickname: 'Boss Maker' });
  expect(data(shared).share.url).toMatch(new RegExp(`^${s.url}/s/[a-z2-9]{6}$`));
  const audio = await call(c, 'export_audio', { song_id: 'boss-hall', format: 'mp3' });
  expect(data(audio).audio).toMatchObject({ format: 'mp3', url: expect.stringMatching(new RegExp(`^${s.url}/v1/jobs/[0-9a-f-]{36}/audio$`)) });
  // the agent downloads it with the same key
  const file = await fetch(data(audio).audio.url, { headers: { authorization: `Bearer ${key}` } });
  expect(file.status).toBe(200);
  expect(file.headers.get('content-type')).toBe('audio/mpeg');
  expect(render.requests).toHaveLength(1);
});

test('a long make_song answers with a job; get_job waits for it', async () => {
  const s = await server();
  const p = await agentPerson(s.app, kit(), 'agent-wait@example.com', 'pro', s.url);
  const c = await keyClient(s.url, await p.newKey());
  const pending = await call(c, 'make_song', { description: 'a slow one', wait_seconds: 0 });
  expect(pending.isError).toBeFalsy();
  const job = data(pending).job;
  expect(pending.content[0].text).toMatch(/get_job/);
  const done = await call(c, 'get_job', { job_id: job.id, wait_seconds: 20 });
  expect(data(done).job.status).toBe('done');
  expect(data(done).job.result.song.id).toBe('a-slow-one');
});

test('no token: a private tool is 401 that names the resource metadata; a read-only key gets 403 insufficient_scope on a write tool', async () => {
  const s = await server();
  const r = await fetch(`${s.url}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_songs"}}' });
  expect(r.status).toBe(401);
  expect(r.headers.get('www-authenticate')).toContain(`resource_metadata="${s.url}/.well-known/oauth-protected-resource/mcp"`);
  const p = await agentPerson(s.app, kit(), 'agent-read@example.com', 'free', s.url);
  const key = await p.newKey('Reader', ['songs:read']);
  const c = await keyClient(s.url, key);
  expect(data(await call(c, 'list_songs')).songs).toEqual([]);
  await expect(call(c, 'write_song', { title: 'x', code: 's("bd")' })).rejects.toThrow(/403|insufficient_scope/);
});

/** A connector's OAuth state, in memory; the "browser" is the test, signed in with `cookie`. */
function connector(url: string, cookie: string): OAuthClientProvider & { saved: OAuthTokens[]; asked(): boolean; codeFor(): Promise<string> } {
  let info: OAuthClientInformationMixed | undefined;
  let toks: OAuthTokens | undefined;
  let verifier = '';
  let authUrl: URL | null = null;
  const saved: OAuthTokens[] = [];
  const redirectUrl = 'http://localhost:9/callback';
  return {
    saved,
    /** The person was sent to sign in. */
    asked: () => authUrl !== null,
    get redirectUrl() { return redirectUrl; },
    get clientMetadata(): OAuthClientMetadata {
      return { client_name: 'Test Connector', redirect_uris: [redirectUrl], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' };
    },
    clientInformation: () => info,
    saveClientInformation: (i) => { info = i; },
    tokens: () => toks,
    saveTokens: (t) => { toks = t; saved.push(t); },
    redirectToAuthorization: (u) => { authUrl = u; },
    saveCodeVerifier: (v) => { verifier = v; },
    codeVerifier: () => verifier,
    /** What the person's browser does: the consent page, Allow, and the code in the redirect. */
    async codeFor() {
      if (!authUrl) throw new Error('no authorization started');
      expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');
      expect(authUrl.searchParams.get('resource')).toBe(`${url}/mcp`);
      const start = await fetch(authUrl, { redirect: 'manual' });
      const id = new URL(start.headers.get('location')!, url).searchParams.get('request')!;
      const shown = await fetch(`${url}/api/oauth/requests/${id}`, { headers: { cookie, origin: url } });
      expect((await shown.json() as { client: { name: string } }).client.name).toBe('Test Connector');
      const back = await fetch(`${url}/api/oauth/requests/${id}`, {
        method: 'POST', headers: { 'content-type': 'application/json', cookie, origin: url }, body: JSON.stringify({ allow: true }),
      });
      const to = new URL((await back.json() as { redirect: string }).redirect);
      expect(to.searchParams.get('iss')).toBe(url);
      return to.searchParams.get('code')!;
    },
  };
}

test('a connector signs in with OAuth through the SDK, calls tools, and refreshes its token', async () => {
  const s = await server();
  const p = await agentPerson(s.app, kit(), 'oauth-agent@example.com', 'free', s.url);
  const provider = connector(s.url, p.cookie);
  const transport = new StreamableHTTPClientTransport(new URL(`${s.url}/mcp`), { authProvider: provider });
  const first = new Client({ name: 'connector', version: '1.0.0' });
  // the door is open (openDoor.ts): it connects, lists and reads the guide with nobody asked to sign in...
  await first.connect(transport);
  cleanup.push(() => first.close());
  expect((await first.listTools()).tools).toHaveLength(TOOLS.length);
  expect((await call(first, 'guide')).content[0].text).toMatch(/setcpm/);
  await new Promise((r) => setTimeout(r, 200));   // the SDK's own GET for a stream comes after `initialized`
  expect(provider.asked()).toBe(false);
  // ...and the first private tool starts the sign-in
  await expect(call(first, 'list_songs')).rejects.toBeInstanceOf(UnauthorizedError);
  expect(provider.asked()).toBe(true);
  await transport.finishAuth(await provider.codeFor());
  expect(provider.saved).toHaveLength(1);
  // the same connection carries on with the token: the person does not start again
  expect(data(await call(first, 'list_songs')).songs).toEqual([]);

  const c = new Client({ name: 'connector', version: '1.0.0' });
  const t2 = new StreamableHTTPClientTransport(new URL(`${s.url}/mcp`), { authProvider: provider });
  await c.connect(t2);
  cleanup.push(() => c.close());
  expect(data(await call(c, 'list_songs')).songs).toEqual([]);
  // the access token runs out: the SDK refreshes it with the refresh token and carries on
  await kit().db.query(`update oauth_tokens set expires_at = now() - interval '1 second' where kind = 'access'`);
  expect(data(await call(c, 'write_song', { title: 'Via OAuth', code: 's("bd")' })).song.id).toBe('via-oauth');
  expect(provider.saved).toHaveLength(2);
  expect(provider.saved[1].refresh_token).not.toBe(provider.saved[0].refresh_token);
  // the write is on the connection's use
  const { connections } = await (await p.session('/api/developer/connections')).json() as { connections: { clientName: string; usage: { writes: number } }[] };
  expect(connections[0]).toMatchObject({ clientName: 'Test Connector', usage: { writes: 1 } });
});

test('an app that signs in first (Cursor, ChatGPT) is sent to sign in as it connects, as before the door opened', async () => {
  const s = await server();
  const p = await agentPerson(s.app, kit(), 'cursor-first@example.com', 'free', s.url);
  const provider = connector(s.url, p.cookie);
  const transport = new StreamableHTTPClientTransport(new URL(`${s.url}/mcp`), { authProvider: provider });
  await expect(new Client({ name: 'cursor-vscode', version: '1.0.0' }).connect(transport)).rejects.toBeInstanceOf(UnauthorizedError);
  await transport.finishAuth(await provider.codeFor());
  const c = new Client({ name: 'cursor-vscode', version: '1.0.0' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${s.url}/mcp`), { authProvider: provider }));
  cleanup.push(() => c.close());
  expect(data(await call(c, 'list_songs')).songs).toEqual([]);
});
