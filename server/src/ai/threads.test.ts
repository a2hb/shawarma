import Anthropic from '@anthropic-ai/sdk';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { ChatEvent } from '@shawarma/shared';
import { ensureUser } from '../auth/context';
import { createTestDb, type TestDb } from '../db/testing';
import { UsageLedger, type UsageMeter } from './usage';
import { fakeClient, type ScriptedTurn } from './fake';
import { runAgent } from './agent';
import { withBackup } from './fallback';
import { THREADS_BETA, ThreadMemory, threadErrorCode, withThreads, type RoundLog } from './threads';

const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const code = 'setcpm(30)\narrange([2, s("bd sd")], [2, note("c4 e4").s("sine")])';
const input = (over: object = {}) => ({ code, selection: null, message: 'busier drums', history: [] as any[], deep: false, inspectReport: null, ...over });

let t: TestDb;
let usage: UsageMeter;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t?.drop(); });
beforeEach(async () => {
  await t.db.query('truncate users cascade');
  usage = new UsageLedger(t.db, 5).meter((await ensureUser(t.db, 'me@localhost')).id, null);
});

/** An API error as the SDK throws it, with error.details.error_code. */
const threadError = (status: number, error_code: string) =>
  Anthropic.APIError.generate(status, { type: 'error', error: { type: status === 404 ? 'not_found_error' : 'invalid_request_error', message: error_code, details: { error_code } } }, error_code, new Headers());

const edit = { tools: [{ name: 'propose_edit', input: { find: '"bd sd"', replace: '"bd sd bd sd"', reason: 'busier' } }] };
const check = { tools: [{ name: 'check_code', input: {} }] };
const done = { text: 'Doubled the kick pattern.' };

function setup(script: ScriptedTurn[], memory = new ThreadMemory(), key?: string) {
  const fake = fakeClient(script);
  const logs: RoundLog[] = [];
  const client = withThreads(fake, { memory, key, log: (l) => logs.push(l) });
  const events: ChatEvent[] = [];
  const deps = { client, usage, requestAnalysis: async () => { throw new Error('no'); }, emit: (e: ChatEvent) => events.push(e) };
  return { fake, logs, client, deps, events, memory };
}

test('round 1 creates a thread with system and tools; later rounds send only the new messages; both betas on every request', async () => {
  const { fake, logs, deps } = setup([edit, check, done]);
  const r = await runAgent(input(), deps);
  expect(r.finalCode).toContain('"bd sd bd sd"');
  const [c1, c2, c3] = fake.calls;
  expect(c1.thread).toEqual({ type: 'create' });
  expect(c1.system).toBeDefined();
  expect(c1.tools.length).toBeGreaterThan(0);
  expect(c1.messages).toHaveLength(1);
  for (const c of fake.calls) {
    expect(c.betas).toEqual([FALLBACK_BETA, THREADS_BETA]);
    expect(c.cache_control).toEqual({ type: 'ephemeral' });
    expect(c.fallbacks).toBe('default');
    expect(c.model).toBe(c1.model);
    expect(c.output_config).toEqual(c1.output_config);
    expect(c.tool_choice).toEqual(c1.tool_choice);
  }
  for (const [c, prev] of [[c2, 'msg_1'], [c3, 'msg_2']] as const) {
    expect(c.thread).toEqual({ type: 'continue', previous_message_id: prev });
    expect('system' in c).toBe(false);
    expect('tools' in c).toBe(false);
    // only the tool results that answer the previous response
    expect(c.messages).toHaveLength(1);
    expect(c.messages[0].role).toBe('user');
    expect(c.messages[0].content[0].type).toBe('tool_result');
  }
  // no breakpoint moves inside the messages (a thread can't move one): only the system block and the top-level one
  expect(JSON.stringify(fake.calls.map((c) => c.messages))).not.toContain('cache_control');
  expect(c1.system[0].cache_control).toEqual({ type: 'ephemeral' });
  expect(logs.map((l) => l.mode)).toEqual(['create', 'continue', 'continue']);
  expect(logs[1].bytes).toBeLessThan(logs[1].fullBytes);
  expect(logs.every((l) => typeof l.ttftMs === 'number')).toBe(true);
  // the history the agent keeps is the whole conversation, not the short form
  expect(r.history).toHaveLength(6);
});

test('the wrapper never changes the params the agent handed it (the stopped-round estimate uses the full size)', async () => {
  const fake = fakeClient([done, done]);
  const c = withThreads(fake, {});
  const params = { model: 'm', betas: [FALLBACK_BETA], system: [{ type: 'text', text: 's' }], tools: [], messages: [{ role: 'user', content: 'a' }] };
  const snapshot = JSON.stringify(params);
  await c.stream(params).finalMessage();
  const next = { ...params, messages: [...params.messages, { role: 'assistant', content: [{ type: 'text', text: done.text }] }, { role: 'user', content: 'b' }] };
  const nextSnapshot = JSON.stringify(next);
  await c.stream(next).finalMessage();
  expect(JSON.stringify(params)).toBe(snapshot);
  expect(JSON.stringify(next)).toBe(nextSnapshot);
  expect(fake.calls[1].thread.type).toBe('continue');
});

test('a 404 thread_not_found replays the full conversation once as a create; the listeners see the replay', async () => {
  const { fake, logs, deps, events } = setup([edit, { reject: threadError(404, 'thread_not_found') }, check, done]);
  await runAgent(input(), deps);
  expect(fake.calls.map((c) => c.thread?.type)).toEqual(['create', 'continue', 'create', 'continue']);
  const replay = fake.calls[2];
  expect(replay.messages).toHaveLength(3);   // request, edit, its tool result
  expect(replay.system).toBeDefined();
  expect(replay.tools).toBeDefined();
  expect(fake.calls[3].thread.previous_message_id).toBe('msg_3');
  expect(logs.map((l) => l.mode)).toEqual(['create', 'continue', 'replay', 'continue']);
  expect(logs[1]).toMatchObject({ ok: false, errorCode: 'thread_not_found' });
  expect(events.filter((e) => e.type === 'text').map((e: any) => e.delta).join('')).toBe(done.text);
});

test('thread_already_continued and thread_continue_in_flight replay too; a model 404 does not', async () => {
  for (const code of ['thread_already_continued', 'thread_continue_in_flight']) {
    const fake = fakeClient([edit, { reject: threadError(400, code) }, done]);
    await runAgent(input(), setupDeps(fake));
    expect(fake.calls.map((c) => c.thread?.type)).toEqual(['create', 'continue', 'create', 'continue']);
  }
  const notFound = Anthropic.APIError.generate(404, { type: 'error', error: { type: 'not_found_error', message: 'model: nope' } }, 'model: nope', new Headers());
  const fake = fakeClient([edit, { reject: notFound }]);
  const c = withThreads(fake, {});
  const events: ChatEvent[] = [];
  await runAgent(input(), { client: c, usage, requestAnalysis: async () => { throw new Error('no'); }, emit: (e) => events.push(e) });
  expect(fake.calls).toHaveLength(2);
  expect(events.some((e) => e.type === 'error')).toBe(true);
});

function setupDeps(fake: ReturnType<typeof fakeClient>) {
  return { client: withThreads(fake, {}), usage, requestAnalysis: async () => { throw new Error('no'); }, emit: () => {} };
}

test('thread_unsupported_request sends that request without thread, and the rest of the turn stays unthreaded', async () => {
  const { fake, logs, deps } = setup([{ reject: threadError(400, 'thread_unsupported_request') }, edit, check, done]);
  await runAgent(input(), deps);
  expect(fake.calls[0].thread).toEqual({ type: 'create' });
  for (const c of fake.calls.slice(1)) {
    expect(c.thread).toBeUndefined();
    expect(c.betas).toEqual([FALLBACK_BETA]);
    expect(c.system).toBeDefined();
  }
  expect(fake.calls.at(-1).messages).toHaveLength(5);
  expect(logs.map((l) => l.mode)).toEqual(['create', 'unthreaded', 'unthreaded', 'unthreaded']);
});

test('a continue that 404s right after a replay goes unthreaded (the API cannot store this conversation)', async () => {
  const { fake, logs, deps } = setup([edit, { reject: threadError(404, 'thread_not_found') }, { ...check }, { reject: threadError(404, 'thread_not_found') }, done]);
  await runAgent(input(), deps);
  expect(logs.map((l) => l.mode)).toEqual(['create', 'continue', 'replay', 'continue', 'unthreaded']);
  expect(fake.calls.at(-1).thread).toBeUndefined();
});

test('a fallback_message entry in usage.iterations makes the next round a create', async () => {
  const fellBack = { ...edit, usage: { input_tokens: 10, output_tokens: 5, iterations: [{ type: 'fallback_message', model: 'claude-sonnet-5-5', input_tokens: 10, output_tokens: 5 }] } };
  const fake = fakeClient([fellBack, check, done]);
  await runAgent(input(), deps0(fake));
  expect(fake.calls.map((c) => c.thread?.type)).toEqual(['create', 'create', 'continue']);
  expect(fake.calls[1].messages).toHaveLength(3);
});

const deps0 = (fake: ReturnType<typeof fakeClient>, memory?: ThreadMemory, key?: string) =>
  ({ client: withThreads(fake, { memory, key }), usage, requestAnalysis: async () => { throw new Error('no'); }, emit: () => {} });

test('a refusal is never continued: the next request is a create', async () => {
  const memory = new ThreadMemory();
  const fake = fakeClient([{ text: 'No.', stop_reason: 'refusal' }, done]);
  const r = await runAgent(input(), deps0(fake, memory, 'p1'));
  expect(memory.get('p1')).toBeNull();
  await runAgent(input({ history: r.history, message: 'again' }), deps0(fake, memory, 'p1'));
  expect(fake.calls.map((c) => c.thread?.type)).toEqual(['create', 'create']);
});

test('a model or effort change starts a new thread', async () => {
  const memory = new ThreadMemory();
  const fake = fakeClient([done]);
  const r1 = await runAgent(input(), { ...deps0(fake, memory, 'p1'), model: 'claude-opus-5-5', effort: 'medium' });
  const r2 = await runAgent(input({ history: r1.history, message: 'more' }), { ...deps0(fake, memory, 'p1'), model: 'claude-sonnet-5-5', effort: 'medium' });
  const r3 = await runAgent(input({ history: r2.history, message: 'more' }), { ...deps0(fake, memory, 'p1'), model: 'claude-sonnet-5-5', effort: 'high' });
  await runAgent(input({ history: r3.history, message: 'more' }), { ...deps0(fake, memory, 'p1'), model: 'claude-sonnet-5-5', effort: 'high' });
  expect(fake.calls.map((c) => c.thread?.type)).toEqual(['create', 'create', 'create', 'continue']);
});

test('across turns: the next turn continues only when its history starts with exactly what was sent', async () => {
  const memory = new ThreadMemory();
  const fake = fakeClient([done]);
  const r1 = await runAgent(input(), deps0(fake, memory, 'p1'));
  // the stored history comes back from JSON (key order may differ): still the same conversation
  const stored = JSON.parse(JSON.stringify(r1.history));
  await runAgent(input({ history: stored, message: 'more' }), deps0(fake, memory, 'p1'));
  const c2 = fake.calls[1];
  expect(c2.thread).toEqual({ type: 'continue', previous_message_id: 'msg_1' });
  expect(c2.messages).toHaveLength(1);
  expect(c2.messages[0].content).toContain('REQUEST:\nmore');
  // a history that differs (a recap, an edited tail) is a create with the full conversation
  const r3 = await runAgent(input({ history: [{ role: 'user', content: 'CONVERSATION RECAP ...' }, { role: 'assistant', content: [{ type: 'text', text: 'ok' }] }], message: 'x' }), deps0(fake, memory, 'p1'));
  expect(fake.calls[2].thread).toEqual({ type: 'create' });
  expect(fake.calls[2].messages).toHaveLength(3);
  // another project never continues this one's thread
  await runAgent(input({ history: r3.history, message: 'y' }), deps0(fake, memory, 'p2'));
  expect(fake.calls[3].thread).toEqual({ type: 'create' });
});

test('the cross-turn memory forgets a thread after its time and keeps at most `max` of them', () => {
  let now = 0;
  const m = new ThreadMemory({ max: 2, ttlMs: 1000, now: () => now });
  const s = (id: string) => ({ id, count: 2, hash: 'h', fp: 'f', at: now });
  m.set('a', s('1'));
  m.set('b', s('2'));
  m.set('c', s('3'));
  expect(m.get('a')).toBeNull();
  expect(m.get('b')?.id).toBe('2');
  now = 1001;
  expect(m.get('c')).toBeNull();
});

test('within a turn, a thread older than its 5 minutes is not continued (a create instead of a 404)', async () => {
  let now = 0;
  const fake = fakeClient([edit, done]);
  const client = withThreads(fake, { now: () => now });
  const s1 = client.stream({ model: 'm', betas: [FALLBACK_BETA], system: [], tools: [], messages: [{ role: 'user', content: 'a' }] });
  const m1 = await s1.finalMessage();
  now = 5 * 60_000;
  await client.stream({ model: 'm', betas: [FALLBACK_BETA], system: [], tools: [], messages: [{ role: 'user', content: 'a' }, { role: 'assistant', content: m1.content }, { role: 'user', content: 'b' }] }).finalMessage();
  expect(fake.calls[1].thread).toEqual({ type: 'create' });
});

test('the backup always gets the full conversation, without thread, threads beta or top-level cache_control', async () => {
  const limit = Anthropic.APIError.generate(429, { type: 'error', error: { type: 'rate_limit_error', message: 'slow down' } }, 'slow down', new Headers());
  const claude = fakeClient([edit, { reject: limit }]);
  const second = fakeClient([check, done]);
  const client = withBackup(withThreads(claude, {}), second, 'other/model');
  await runAgent(input(), { client, usage, requestAnalysis: async () => { throw new Error('no'); }, emit: () => {} });
  expect(claude.calls.map((c) => c.thread?.type)).toEqual(['create', 'continue']);
  expect(second.calls).toHaveLength(2);
  for (const c of second.calls) {
    expect(c.thread).toBeUndefined();
    expect(c.betas).toBeUndefined();
    expect(c.cache_control).toBeUndefined();
    expect(c.system).toBeDefined();
    expect(c.tools).toBeDefined();
  }
  expect(second.calls[0].messages).toHaveLength(3);
  expect(second.calls[1].messages).toHaveLength(5);
});

test('threadErrorCode reads error.details.error_code', () => {
  expect(threadErrorCode(threadError(404, 'thread_not_found'))).toBe('thread_not_found');
  expect(threadErrorCode(new Error('x'))).toBeNull();
});

test('SDK 0.133 sends thread and the top-level cache_control in the body, both betas in the header; a 404 reads as thread_not_found', async () => {
  const { anthropicStreamClient } = await import('./agent');
  const sent: { body: any; beta: string | null }[] = [];
  const sdk = new Anthropic({
    apiKey: 'test', authToken: null, baseURL: 'http://api.invalid', maxRetries: 0,
    fetch: (async (_url: any, init: any) => {
      sent.push({ body: JSON.parse(init.body), beta: new Headers(init.headers).get('anthropic-beta') });
      return new Response(JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: 'gone', details: { error_code: 'thread_not_found' } } }), { status: 404, headers: { 'content-type': 'application/json' } });
    }) as any,
  });
  const client = withThreads(anthropicStreamClient(sdk), {});
  const params = { model: 'claude-opus-5-5', max_tokens: 10, betas: [FALLBACK_BETA], fallbacks: 'default', system: [{ type: 'text', text: 's' }], tools: [], cache_control: { type: 'ephemeral' }, messages: [{ role: 'user', content: 'hi' }] };
  const err = await client.stream(params).finalMessage().catch((e) => e);
  expect(threadErrorCode(err)).toBe('thread_not_found');
  expect(sent[0].body.thread).toEqual({ type: 'create' });
  expect(sent[0].body.cache_control).toEqual({ type: 'ephemeral' });
  expect(sent[0].body.fallbacks).toBe('default');
  expect(sent[0].body.betas).toBeUndefined();
  expect(sent[0].beta).toBe(`${FALLBACK_BETA},${THREADS_BETA}`);
});
