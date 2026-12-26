import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { useKit } from '../testkit';
import { fakeClient } from '../ai/fake';
import { MemoryKeyStore } from '../ai/keystore';
import { createApp } from './routes';

let app: ReturnType<typeof createApp>;
const kit = useKit();
const TEST_KEY = 'sk-ant-api03-test-not-a-real-key-wxyz';
const mk = (client: any, cap = 5) => createApp({
  ...kit().deps(cap),
  client,
  keys: new MemoryKeyStore(TEST_KEY),
  verifyKey: async () => { throw new Error('verifyKey must not be called here'); },
  appPorts: [5173],
  serverPort: 8787,
});
beforeEach(async () => {
  app = mk(fakeClient([
    { tools: [{ name: 'propose_edit', input: { find: '"bd"', replace: '"bd sd"', reason: 'add snare' } }] },
    { tools: [{ name: 'check_code', input: {} }] },
    { text: 'Added a snare.' },
  ]));
});

const json = (body: object, method = 'POST') => ({ method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
const parse = (text: string) => text.split('\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)));

test('project lifecycle', async () => {
  const p = await (await app.request('/api/projects', json({ name: 'demo', code: 's("bd")' }))).json();
  const got = await (await app.request(`/api/projects/${p.id}`)).json();
  expect(got.code).toBe('s("bd")');
  expect(got.versions).toHaveLength(1);
  const v = await (await app.request(`/api/projects/${p.id}`, json({ code: 's("hh")' }, 'PUT'))).json();
  expect(v.source).toBe('manual');
  const a = await (await app.request(`/api/projects/${p.id}/accept`, json({ code: 's("cp")', message: 'm' }))).json();
  expect(a.source).toBe('ai');
  expect((await (await app.request(`/api/projects/${p.id}/versions/${v.id}`)).json()).code).toBe('s("hh")');
  expect(await (await app.request('/api/projects')).json()).toHaveLength(1);
});

test('ghost projects 404, bad bodies 400, duplicate 409', async () => {
  expect((await app.request('/api/projects/ghost', json({ code: 'x' }, 'PUT'))).status).toBe(404);
  expect((await app.request('/api/projects/ghost/accept', json({ code: 'x' }))).status).toBe(404);
  expect((await app.request('/api/projects/ghost/exports/start', json({ name: 'x' }))).status).toBe(404);
  expect((await app.request('/api/projects')).status).toBe(200);
  expect(await (await app.request('/api/projects')).json()).toEqual([]);
  expect((await app.request('/api/projects', json({ name: '  ' }))).status).toBe(400);
  expect((await app.request('/api/projects', json({ name: 5 }))).status).toBe(400);
  await app.request('/api/projects', json({ name: 'dup' }));
  expect((await app.request('/api/projects', json({ name: 'dup' }))).status).toBe(409);
  expect((await app.request('/api/projects/dup', json({ message: 'x' }, 'PUT'))).status).toBe(400);
  expect((await app.request('/api/projects/dup/chat', json({ code: 1, message: 'x' }))).status).toBe(400);
  expect((await app.request('/api/analysis/abc', json({ error: 5 }))).status).toBe(400);
});

test('unknown project is 404, bad id is 400', async () => {
  expect((await app.request('/api/projects/nope')).status).toBe(404);
  expect((await app.request('/api/projects/..%2Fx')).status).toBe(400);
});

test('inspect endpoint', async () => {
  const rep = await (await app.request('/api/inspect', json({ code: 's("bd sd")' }))).json();
  expect(rep.ok).toBe(true);
});

test('chat streams events ending with proposal + done', async () => {
  const p = await (await app.request('/api/projects', json({ name: 'demo', code: 's("bd")' }))).json();
  const res = await app.request(`/api/projects/${p.id}/chat`, json({ code: 's("bd")', selection: null, message: 'add snare', deep: false }));
  const events = parse(await res.text());
  expect(events.map((e) => e.type)).toContain('proposal');
  expect(events.at(-1).type).toBe('done');
  const chat = (await (await app.request(`/api/projects/${p.id}`)).json()).chat;
  expect(chat.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant', 'proposal']);
  const stored = events.find((e) => e.type === 'proposal');
  expect(chat[2]).toMatchObject({ baseCode: stored.baseCode, code: stored.code, summary: stored.summary });   // a reload can still review it
});

test('spend cap yields error then done', async () => {
  const capped = mk(fakeClient([{ text: 'x' }]), 0);
  const p = await (await capped.request('/api/projects', json({ name: 'demo', code: 's("bd")' }))).json();
  const events = parse(await (await capped.request(`/api/projects/${p.id}/chat`, json({ code: 's("bd")', selection: null, message: 'hi', deep: false }))).text());
  expect(events.map((e) => e.type)).toEqual(['error', 'done']);
});

test('analysis round-trip', async () => {
  const a2 = mk(fakeClient([
    { tools: [{ name: 'request_audio_analysis', input: { from_sec: 0, to_sec: 2 } }] },
    { text: 'heard it' },
  ]));
  const p = await (await a2.request('/api/projects', json({ name: 'demo', code: 's("bd")' }))).json();
  const res = await a2.request(`/api/projects/${p.id}/chat`, json({ code: 's("bd")', selection: null, message: 'listen', deep: false }));
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let reqId = '';
  while (!reqId) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value);
    const ev = parse(buf).find((e) => e.type === 'analysis_request');
    if (ev) { reqId = ev.requestId; expect(ev.code).toBe('s("bd")'); }
  }
  expect(reqId).toBeTruthy();
  const ack = await (await a2.request(`/api/analysis/${reqId}`, json({ error: 'no audio' }))).json();
  expect(ack.ok).toBe(true);
  for (;;) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value); }
  expect(parse(buf).at(-1).type).toBe('done');
  const report = { fromSec: 0, toSec: 2, peakDb: -3, clipped: 0, sections: [{ label: 'A', peakDb: -3, rmsDb: -12, clipped: 0 }] };
  expect((await (await a2.request(`/api/analysis/${reqId}`, json(report))).json()).ok).toBe(false);
});

/** Reads a chat stream until `until` is true of the events so far; returns the reader (not yet done). */
async function readUntil(res: Response, until: (events: any[]) => boolean) {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = '';
  while (!until(parse(buf))) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value);
  }
  return reader;
}
/** Waits until the project's reply is no longer running (GET .../chat/status). */
async function replyEnded(a: typeof app, id: string) {
  for (let i = 0; i < 200; i++) {
    const s = await (await a.request(`/api/projects/${id}/chat/status`)).json();
    if (!s.running) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('the reply never ended');
}

test('the reply is finished when the page goes away: the change is in the chat on return (r1-land)', async () => {
  let go!: () => void;
  const gate = new Promise<void>((r) => { go = r; });
  const script = fakeClient([
    { tools: [{ name: 'propose_edit', input: { find: '"bd"', replace: '"bd sd"', reason: 'add snare' } }] },
    { tools: [{ name: 'check_code', input: {} }] },
    { text: 'Added a snare.' },
  ]);
  // the second model round waits until the page has gone
  const client = { calls: script.calls, stream: (p: any, o: any) => { const s = script.stream(p, o); const fm = s.finalMessage; if (script.calls.length === 2) s.finalMessage = async () => { await gate; return fm(); }; return s; } };
  const a2 = mk(client);
  const p = await (await a2.request('/api/projects', json({ name: 'demo', code: 's("bd")' }))).json();
  expect(await (await a2.request(`/api/projects/${p.id}/chat/status`)).json()).toEqual({ running: false });
  const res = await a2.request(`/api/projects/${p.id}/chat`, json({ code: 's("bd")', selection: null, message: 'snare', deep: false }));
  const reader = await readUntil(res, (ev) => ev.some((e) => e.type === 'proposal_partial'));
  await reader.cancel();   // the phone sleeps, the tab closes, the connection drops
  await new Promise((r) => setTimeout(r, 50));
  // the reply is still running, and the page can ask
  const status = await (await a2.request(`/api/projects/${p.id}/chat/status`)).json();
  expect(status).toMatchObject({ running: true, elapsedMs: expect.any(Number) });
  expect((await (await a2.request(`/api/projects/${p.id}`)).json()).replying).toMatchObject({ elapsedMs: expect.any(Number) });
  go();
  await replyEnded(a2, p.id);
  expect(script.calls).toHaveLength(3);   // every round ran
  const got = await (await a2.request(`/api/projects/${p.id}`)).json();
  expect(got.replying).toBeUndefined();
  expect(got.chat.map((m: any) => m.role)).toEqual(['user', 'assistant', 'proposal']);
  expect(got.chat[1].text).toBe('Added a snare.');
  expect(got.chat[2]).toMatchObject({ code: 's("bd sd")', summary: ['add snare'] });
  expect(got.chat[2].partial).toBeUndefined();   // finished, not cut
});

test('a page that went away cannot listen: the reply carries on without it, and Stop still stops it', async () => {
  const client = fakeClient([
    { tools: [{ name: 'request_audio_analysis', input: { from_sec: 0, to_sec: 2 } }] },
    { text: 'It looks fine as it is.' },
  ]);
  const a2 = mk(client);
  const p = await (await a2.request('/api/projects', json({ name: 'demo', code: 's("bd")' }))).json();
  const chatReq = json({ code: 's("bd")', selection: null, message: 'listen', deep: false });
  const res = await a2.request(`/api/projects/${p.id}/chat`, chatReq);
  const reader = await readUntil(res, (ev) => ev.some((e) => e.type === 'analysis_request'));
  await reader.cancel();
  await replyEnded(a2, p.id);
  expect(client.calls).toHaveLength(2);
  // the listening it asked for failed at once (not after the 60 s wait), and the model was told why
  expect(client.calls[1].messages.at(-1).content[0]).toMatchObject({ type: 'tool_result', is_error: true, content: expect.stringMatching(/page is closed/) });
  expect((await (await a2.request(`/api/projects/${p.id}`)).json()).chat.at(-1)).toMatchObject({ role: 'assistant', text: 'It looks fine as it is.' });
  // a reply with nobody watching still stops on request
  const hang = mk(fakeClient([{ text: 'thinking', fail: 'hang' }]));
  const q = await (await hang.request('/api/projects', json({ name: 'demo2', code: 's("bd")' }))).json();
  const r2 = await hang.request(`/api/projects/${q.id}/chat`, chatReq);
  await r2.body!.cancel();
  await new Promise((r) => setTimeout(r, 50));
  expect((await (await hang.request(`/api/projects/${q.id}/chat/status`)).json()).running).toBe(true);
  expect(await (await hang.request(`/api/projects/${q.id}/chat/stop`, json({}))).json()).toEqual({ stopped: true });
  await replyEnded(hang, q.id);
});

test('empty assistant replies are not logged; errors are', async () => {
  const capped = mk(fakeClient([{ text: 'x' }]), 0);
  const p = await (await capped.request('/api/projects', json({ name: 'demo', code: 's("bd")' }))).json();
  await (await capped.request(`/api/projects/${p.id}/chat`, json({ code: 's("bd")', selection: null, message: 'hi', deep: false }))).text();
  const chat = (await (await capped.request(`/api/projects/${p.id}`)).json()).chat;
  expect(chat).toHaveLength(2);
  expect(chat[1].text).toMatch(/^\[error\]/);
});

test('client factory gives each chat a fresh script', async () => {
  const f = mk(() => fakeClient([{ text: 'hello' }]) as any);
  const p = await (await f.request('/api/projects', json({ name: 'demo', code: 's("bd")' }))).json();
  for (let i = 0; i < 2; i++) {
    const ev = parse(await (await f.request(`/api/projects/${p.id}/chat`, json({ code: 's("bd")', selection: null, message: 'hi', deep: false }))).text());
    expect(ev.some((e) => e.type === 'text' && e.delta === 'hello')).toBe(true);
  }
});

test('rejects cross-origin, non-local Host and non-JSON bodies', async () => {
  const body = JSON.stringify({ name: 'evil' });
  const post = (headers: Record<string, string>) => app.request('/api/projects', { method: 'POST', body, headers });
  expect((await post({ 'content-type': 'application/json', origin: 'https://evil.example' })).status).toBe(403);
  expect((await post({ 'content-type': 'application/json', origin: 'http://localhost.evil.example:5173' })).status).toBe(403);
  expect((await post({ 'content-type': 'application/json', host: 'evil.example:8787' })).status).toBe(403);
  expect((await post({ 'content-type': 'application/json', host: 'localhost.evil.example' })).status).toBe(403);
  expect((await app.request('/api/projects', { headers: { host: 'rebind.example:8787' } })).status).toBe(403);
  expect((await post({ 'content-type': 'text/plain' })).status).toBe(415);
  expect((await post({})).status).toBe(415);
  expect(await (await app.request('/api/projects')).json()).toEqual([]);
  // other local ports (another dev server or tool on this machine) are not the app
  for (const origin of ['http://localhost:3000', 'http://127.0.0.1:5174', 'http://localhost', 'https://localhost:5173']) {
    expect((await post({ 'content-type': 'application/json', origin })).status, origin).toBe(403);
    expect((await app.request('/api/settings/key', { method: 'DELETE', headers: { origin } })).status, `DELETE key from ${origin}`).toBe(403);
    expect((await app.request('/api/settings', { headers: { origin } })).status, `GET settings from ${origin}`).toBe(403);
  }
  expect((await (await app.request('/api/settings')).json()).hasKey).toBe(true); // the key survived
  // local pages and origin-less clients still work
  expect((await post({ 'content-type': 'application/json; charset=utf-8', origin: 'http://localhost:5173', host: 'localhost:5173' })).status).toBe(200);
  expect((await app.request('/api/projects', { headers: { host: '127.0.0.1:8787', origin: 'http://127.0.0.1:8787' } })).status).toBe(200);
});

test('oversized JSON bodies are rejected with 413', async () => {
  const big = JSON.stringify({ code: 'x'.repeat(1024 * 1024 + 10) });
  const res = await app.request('/api/inspect', { method: 'POST', body: big, headers: { 'content-type': 'application/json', 'content-length': String(big.length) } });
  expect(res.status).toBe(413);
});

test('history: a round-capped turn is replayed next time; past 40 messages it continues from a recap', async () => {
  const clients: any[] = [];
  const f = mk(() => {
    const c = fakeClient([{ tools: [{ name: 'check_code', input: {} }] }]);
    clients.push(c);
    return c as any;
  });
  const p = await (await f.request('/api/projects', json({ name: 'demo', code: 's("bd")' }))).json();
  const chat = async (message = 'hi') => (await f.request(`/api/projects/${p.id}/chat`, json({ code: 's("bd")', selection: null, message, deep: false }))).text();
  const firstRequest = (i: number) => clients[i].calls[0].messages;
  await chat('first');
  await chat('second');
  expect(firstRequest(0)).toHaveLength(1);
  expect(firstRequest(1)).toHaveLength(14 + 1); // user + 6×(tool_use, tool_result) + closing note, then the new user turn
  expect(firstRequest(1)[0].content).toMatch(/^CURRENT CODE/); // replayed verbatim
  await f.request(`/api/projects/${p.id}/accept`, json({ code: 's("bd sd")', message: 'add a snare' }));
  await chat('third'); // stored history is now 42 > 40 → a new conversation starting with a recap
  await chat('fourth');
  expect(firstRequest(2)).toHaveLength(28 + 1);
  const fourth = firstRequest(3);
  expect(fourth).toHaveLength(2); // the recap, then the new request (merged into one user turn by the API)
  expect(fourth.map((m: any) => m.role)).toEqual(['user', 'user']);
  const recap: string = fourth[0].content; // stored as plain text (caching is one top-level breakpoint, ai/agent.ts)
  expect(recap).toMatch(/^CONVERSATION RECAP/);
  expect(recap).toMatch(/1\. User asked: first[\s\S]*3\. User asked: third/);
  expect(recap).toContain('- add a snare');
  expect(fourth[1].content).toMatch(/REQUEST:\nfourth$/);
}, 60_000);

test('an aborted chat keeps its completed tool rounds in the history replayed next time', async () => {
  const clients: any[] = [];
  const f = mk(() => {
    const c = fakeClient(clients.length === 0
      ? [{ tools: [{ name: 'check_code', input: {} }] }, { tools: [{ name: 'request_audio_analysis', input: { from_sec: 0, to_sec: 2 } }] }, { text: 'never' }]
      : [{ text: 'ok' }]);
    clients.push(c);
    return c as any;
  });
  const p = await (await f.request('/api/projects', json({ name: 'demo', code: 's("bd")' }))).json();
  const chatReq = json({ code: 's("bd")', selection: null, message: 'listen', deep: false });
  const res = await f.request(`/api/projects/${p.id}/chat`, chatReq);
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = '';
  while (!parse(buf).some((e) => e.type === 'analysis_request')) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value);
  }
  await f.request(`/api/projects/${p.id}/chat/stop`, json({})); // the user stops the run while the browser renders audio (a dropped connection no longer stops it)
  await reader.cancel();
  await replyEnded(f, p.id);   // the stopped turn stored its history (never a fixed wait: slow CI runners)
  await (await f.request(`/api/projects/${p.id}/chat`, json({ code: 's("bd")', selection: null, message: 'again', deep: false }))).text();
  const replay = clients[1].calls[0].messages;
  // request, check_code round, aborted analysis round (its error result kept), abort note, new request
  expect(replay.map((m: any) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'user', 'assistant', 'user']);
  expect(JSON.stringify(replay[1])).toContain('check_code');
  expect(replay[4].content[0]).toMatchObject({ type: 'tool_result', is_error: true, content: 'chat aborted' });
  expect(replay[5].content[0].text).toMatch(/user stopped this turn/);
}, 30_000);

test('analysis results must be an AnalysisReport or an error', async () => {
  const bad = [{}, { peakDb: -3 }, { fromSec: 0, toSec: 1, peakDb: 'loud', clipped: 0, sections: [] }, { fromSec: 0, toSec: 1, peakDb: -3, clipped: 0, sections: [{ label: 1 }] }];
  for (const b of bad) expect((await app.request('/api/analysis/x', json(b))).status, JSON.stringify(b)).toBe(400);
  expect((await app.request('/api/analysis/x', json({ fromSec: 0, toSec: 1, peakDb: -3, clipped: 0, sections: [] }))).status).toBe(200);
  expect((await app.request('/api/analysis/x', json({ error: 'no audio' }))).status).toBe(200);
});

test('analysis report reaches the model as sent', async () => {
  const client = fakeClient([{ tools: [{ name: 'request_audio_analysis', input: { from_sec: 0, to_sec: 2 } }] }, { text: 'heard it' }]);
  const a2 = mk(client);
  const p = await (await a2.request('/api/projects', json({ name: 'demo', code: 's("bd")' }))).json();
  const res = await a2.request(`/api/projects/${p.id}/chat`, json({ code: 's("bd")', selection: null, message: 'listen', deep: false }));
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let reqId = '';
  while (!reqId) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value);
    reqId = parse(buf).find((e) => e.type === 'analysis_request')?.requestId ?? '';
  }
  const report = { fromSec: 0, toSec: 2, peakDb: -3, clipped: 0, sections: [{ label: 'A', peakDb: -3, rmsDb: -12, clipped: 0 }] };
  expect((await (await a2.request(`/api/analysis/${reqId}`, json(report))).json()).ok).toBe(true);
  for (;;) { const { done } = await reader.read(); if (done) break; }
  expect(JSON.parse(client.calls[1].messages.at(-1).content[0].content)).toEqual(report);
});

test('requests from the opaque-origin song runtime (Origin: null) are rejected, GET included', async () => {
  for (const init of <RequestInit[]>[
    { headers: { origin: 'null' } },
    { headers: { origin: 'null', host: 'localhost:5173' } },
    { method: 'POST', body: JSON.stringify({ name: 'evil' }), headers: { origin: 'null', 'content-type': 'application/json' } },
    { method: 'POST', body: JSON.stringify({ name: 'evil' }), headers: { origin: 'null', 'content-type': 'text/plain' } },
    { method: 'OPTIONS', headers: { origin: 'null', 'access-control-request-method': 'POST' } },
  ]) expect((await app.request('/api/projects', init)).status, JSON.stringify(init)).toBe(403);
  expect((await app.request('/api/projects/x/exports/start', { method: 'POST', body: '{"name":"a"}', headers: { origin: 'null', 'content-type': 'application/json' } })).status).toBe(403);
  expect((await app.request(`/api/projects/x/exports/${'0'.repeat(32)}/f32?offset=0`, { method: 'PUT', body: 'RIFF', headers: { origin: 'null' } })).status).toBe(403);
  expect(await (await app.request('/api/projects')).json()).toEqual([]);
});

test('allowed origins follow the configured app port(s) and the server port', async () => {
  const a = createApp({
    ...kit().deps(), client: fakeClient([]),
    keys: new MemoryKeyStore(TEST_KEY), verifyKey: async () => {}, appPorts: [5197], serverPort: 8890,
  });
  const get = (origin: string) => a.request('/api/projects', { headers: { origin } });
  expect((await get('http://localhost:5197')).status).toBe(200);
  expect((await get('http://127.0.0.1:5197')).status).toBe(200);
  expect((await get('http://localhost:8890')).status).toBe(200);          // the production build served by this server
  expect((await get('http://localhost:5173')).status).toBe(403);          // not configured here
  expect((await a.request('/api/settings/key', { method: 'DELETE', headers: { origin: 'http://localhost:5173' } })).status).toBe(403);
});

test('production (no app ports): only the server\'s own origin', async () => {
  const a = createApp({
    ...kit().deps(), client: fakeClient([]),
    keys: new MemoryKeyStore(TEST_KEY), verifyKey: async () => {}, appPorts: [], serverPort: 8787,
  });
  expect((await a.request('/api/projects', { headers: { origin: 'http://localhost:8787' } })).status).toBe(200);
  expect((await a.request('/api/projects', { headers: { origin: 'http://127.0.0.1:8787' } })).status).toBe(200);
  expect((await a.request('/api/projects', { headers: { origin: 'http://localhost:5173' } })).status).toBe(403);
  expect((await a.request('/api/settings/key', { method: 'DELETE', headers: { origin: 'http://localhost:5173' } })).status).toBe(403);
});

test('Replies > Short: the request carries the Simplified Technical English note; Explain does not', async () => {
  const { SHORT_REPLY_NOTE } = await import('../ai/history');
  const calls: any[] = [];
  const client = {
    stream(params: any) {
      calls.push(JSON.parse(JSON.stringify(params)));
      const message = { model: params.model, content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', stop_details: null, usage: { input_tokens: 10, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
      return { on(ev: string, cb: (d: string) => void) { if (ev === 'text') cb('ok'); return this; }, finalMessage: async () => message };
    },
  };
  const f = mk(() => client as any);
  const p = await (await f.request('/api/projects', json({ name: 'demo', code: 's("bd")' }))).json();
  await (await f.request(`/api/projects/${p.id}/chat`, json({ code: 's("bd")', selection: null, message: 'louder', deep: false, style: 'short' }))).text();
  expect(calls[0].messages.at(-1).content).toContain(SHORT_REPLY_NOTE);
  await (await f.request(`/api/projects/${p.id}/chat`, json({ code: 's("bd")', selection: null, message: 'again', deep: false, style: 'explain' }))).text();
  expect(calls[1].messages.at(-1).content).not.toContain(SHORT_REPLY_NOTE);
  expect((await f.request(`/api/projects/${p.id}/chat`, json({ code: 's("bd")', selection: null, message: 'x', deep: false, style: 'loud' }))).status).toBe(400);
});

test('a chat stopped after the final text was streamed: the next request starts with the "previous turn was stopped" note', async () => {
  const { PREVIOUS_TURN_STOPPED_NOTE } = await import('../ai/history');
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const calls: any[] = [];
  let n = 0;
  const client = {
    stream(params: any) {
      calls.push(JSON.parse(JSON.stringify(params)));
      const first = n++ === 0;
      const text = first ? 'Made it louder.' : 'ok';
      const message = { model: params.model, content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_details: null, usage: { input_tokens: 10, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
      return {
        on(ev: string, cb: (d: string) => void) { if (ev === 'text') cb(text); return this; },
        finalMessage: async () => { if (first) await gate; return message; },
      };
    },
  };
  const f = mk(() => client as any);
  const p = await (await f.request('/api/projects', json({ name: 'demo', code: 's("bd")' }))).json();
  const res = await f.request(`/api/projects/${p.id}/chat`, json({ code: 's("bd")', selection: null, message: 'louder', deep: false }));
  const reader = res.body!.getReader();
  // the reply's words are held until its round ends (ai/agent.ts), so the stop comes once the model is writing
  while (calls.length === 0) await new Promise((r) => setTimeout(r, 10));
  await f.request(`/api/projects/${p.id}/chat/stop`, json({}));   // the user stops while the final text is being written
  await reader.cancel();
  await new Promise((r) => setTimeout(r, 50));
  release();
  await replyEnded(f, p.id);   // the stopped turn stored its history (never a fixed wait: slow CI runners)
  await (await f.request(`/api/projects/${p.id}/chat`, json({ code: 's("bd")', selection: null, message: 'again', deep: false }))).text();
  const second = calls[1].messages;
  expect(second.map((m: any) => m.role)).toEqual(['user', 'assistant', 'user']);
  expect(second[1].content).toEqual([{ type: 'text', text: 'Made it louder.' }]);   // kept as the model wrote it
  const lastText = JSON.stringify(second[2].content);
  expect(lastText).toContain(PREVIOUS_TURN_STOPPED_NOTE);
  expect(lastText.indexOf(PREVIOUS_TURN_STOPPED_NOTE)).toBeLessThan(lastText.indexOf('CURRENT CODE'));
  // only once: a later, normal turn has no note
  await (await f.request(`/api/projects/${p.id}/chat`, json({ code: 's("bd")', selection: null, message: 'third', deep: false }))).text();
  expect(JSON.stringify(calls[2].messages.at(-1).content)).not.toContain(PREVIOUS_TURN_STOPPED_NOTE);
});

test('POST /api/precheck: a hanging song is refused, other errors are left to the browser, an unchecked song is 503', async () => {
  const { CheckBusyError, CheckHangError, CheckUnavailableError } = await import('../check/client');
  const users: (string | undefined)[] = [];
  const a = createApp({
    ...kit().deps(), client: fakeClient([]),
    keys: new MemoryKeyStore(TEST_KEY), verifyKey: async () => {}, appPorts: [5173], serverPort: 8787,
    precheck: async (code, who) => {
      users.push(who.user);
      if (code.includes('hang')) throw new CheckHangError('evaluation timed out after 3 s (endless loop or far too much work?)');
      if (code.includes('boom')) throw new Error('boom is not defined');
      if (code.includes('busy')) throw new CheckBusyError('too many checks waiting');
      if (code.includes('down')) throw new CheckUnavailableError('check service unavailable (timed out)');
      return { cyclesQueried: 8, windows: 1, cutShort: false };
    },
  });
  const post = async (code: string) => (await a.request('/api/precheck', json({ code }))).json();
  expect(await post('s("bd")')).toEqual({ ok: true, cyclesQueried: 8, windows: 1, cutShort: false });
  expect(await post('hang')).toEqual({ ok: false, hang: true, error: expect.stringMatching(/timed out after 3 s/) });
  expect(await post('boom')).toEqual({ ok: true, error: 'boom is not defined' });
  // not checked says nothing about the song: an error status, so Safari does not run it
  for (const code of ['busy', 'down']) {
    const r = await a.request('/api/precheck', json({ code }));
    expect(r.status, code).toBe(503);
    expect(await r.json()).toMatchObject({ code: 'check_unavailable' });
  }
  expect(new Set(users)).toEqual(new Set([users[0]]));
  expect(users[0]).toBeTruthy();   // checks say whom they are for (the check service takes users in turn)
  expect((await a.request('/api/precheck', json({ code: 5 }))).status).toBe(400);
});

test('rename changes the display name only; bad names 400, unknown project 404', async () => {
  const p = await (await app.request('/api/projects', json({ name: 'Old-Song', code: 's("bd")' }))).json();
  const r = await app.request(`/api/projects/${p.id}`, json({ name: 'My Old Song' }, 'PATCH'));
  expect(r.status).toBe(200);
  expect((await r.json()).name).toBe('My Old Song');
  const listed = (await (await app.request('/api/projects')).json()).find((x: any) => x.id === p.id);
  expect(listed.name).toBe('My Old Song');
  expect((await (await app.request(`/api/projects/${p.id}`)).json()).code).toBe('s("bd")');
  expect((await app.request(`/api/projects/${p.id}`, json({ name: '   ' }, 'PATCH'))).status).toBe(400);
  expect((await app.request(`/api/projects/${p.id}`, json({ name: 'x'.repeat(101) }, 'PATCH'))).status).toBe(400);
  expect((await app.request('/api/projects/nope', json({ name: 'X' }, 'PATCH'))).status).toBe(404);
});

test("a project's own samples are known sounds to the checks", async () => {
  const p = await (await app.request('/api/projects', json({ name: 'kit', code: 's("bd")' }))).json();
  const code = 's("my_kick")';
  const before = await (await app.request('/api/inspect', json({ code, projectId: p.id }))).json();
  expect(before.issues.map((i: { kind: string }) => i.kind)).toContain('unknown_sound');
  await fs.mkdir(path.join(await kit().dir(p.id), 'samples', 'my_kick'), { recursive: true });
  const after = await (await app.request('/api/inspect', json({ code, projectId: p.id }))).json();
  expect(after.issues.map((i: { kind: string }) => i.kind)).not.toContain('unknown_sound');
});

test('GET /health says the database answers', async () => {
  const r = await app.request('/health');
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({ ok: true });
});

test('slash commands: the list, app commands as actions, and a chat command sent to the model expanded', async () => {
  const list = await (await app.request('/api/commands')).json();
  expect(list.find((c: { name: string }) => c.name === 'review')).toMatchObject({ runs: 'chat', group: 'Listen and fix' });
  expect(await (await app.request('/api/commands/app', json({ text: '/tempo 124' }))).json()).toEqual({ type: 'tempo', bpm: 124 });
  expect((await app.request('/api/commands/app', json({ text: '/tempo fast' }))).status).toBe(400);

  const client = fakeClient([{ text: 'It does a kick.' }]);
  const a2 = mk(client);
  const p = await (await a2.request('/api/projects', json({ name: 'demo', code: 's("bd")' }))).json();
  const res = await a2.request(`/api/projects/${p.id}/chat`, json({ code: 's("bd")', selection: null, message: '/explain', deep: false }));
  expect(parse(await res.text()).at(-1).type).toBe('done');
  const sent = JSON.stringify(client.calls[0].messages.at(-1));
  expect(sent).toContain('in plain words for someone learning music code');
  expect(sent).not.toContain('REQUEST:\\n/explain');
  // the chat keeps what was typed
  const chat = (await (await a2.request(`/api/projects/${p.id}`)).json()).chat;
  expect(chat[0]).toMatchObject({ role: 'user', text: '/explain' });
  // a command that needs words, without them, is refused before anything runs
  const bare = await a2.request(`/api/projects/${p.id}/chat`, json({ code: 's("bd")', selection: null, message: '/style', deep: false }));
  expect(bare.status).toBe(400);
  expect(await bare.json()).toMatchObject({ code: 'command', error: expect.stringMatching(/after \/style/) });
});

test('versions have numbers, and the person can name one (an empty name clears it)', async () => {
  const f = mk(() => fakeClient([{ text: 'ok' }]) as any);
  const p = await (await f.request('/api/projects', json({ name: 'named', code: 's("bd")' }))).json();
  await f.request(`/api/projects/${p.id}`, { ...json({ code: 's("bd sd")', message: 'more' }), method: 'PUT' });
  const { versions } = await (await f.request(`/api/projects/${p.id}`)).json();
  expect(versions.map((v: any) => v.n)).toEqual([1, 2]);
  const res = await f.request(`/api/projects/${p.id}/versions/${versions[1].id}`, { ...json({ name: '  the good   drop ' }), method: 'PATCH' });
  expect((await res.json()).versions[1]).toMatchObject({ n: 2, name: 'the good drop' });
  const cleared = await (await f.request(`/api/projects/${p.id}/versions/${versions[1].id}`, { ...json({ name: '' }), method: 'PATCH' })).json();
  expect(cleared.versions[1].name).toBeUndefined();
  expect((await f.request(`/api/projects/${p.id}/versions/9-nope`, { ...json({ name: 'x' }), method: 'PATCH' })).status).toBe(404);
});

test('our own kits are served to anyone at /kits/ (sample map and sounds), nothing else under it', async () => {
  const f = mk(() => fakeClient([{ text: 'ok' }]) as any);
  const map = await f.request('/kits/shawarma-kits.json', { headers: { origin: 'null' } });
  expect(map.status).toBe(200);
  expect(map.headers.get('access-control-allow-origin')).toBe('*');
  expect((await map.json())['808_bd']).toEqual(['808/bd.wav']);
  const wav = await f.request('/kits/808/bd.wav');
  expect(wav.headers.get('content-type')).toBe('audio/wav');
  expect((await wav.arrayBuffer()).byteLength).toBeGreaterThan(1000);
  expect((await f.request('/kits/../package.json')).status).toBe(404);
  expect((await f.request('/kits/808/nope.wav')).status).toBe(404);
  // the light copies the player loads
  const light = await f.request('/kits/light/808/bd.ogg', { headers: { origin: 'null' } });
  expect([light.status, light.headers.get('content-type'), light.headers.get('access-control-allow-origin')]).toEqual([200, 'audio/ogg', '*']);
  expect((await f.request('/kits/light/808/cr.flac')).headers.get('content-type')).toBe('audio/flac');
  expect((await f.request('/kits/light/808/bd.wav')).status).toBe(404);
});

test('albums: a colour (1-6) is set, kept through other edits, and cleared with null; others are refused', async () => {
  const f = mk(() => ({}) as any);
  const g = await (await f.request('/api/groups', json({ name: 'Cart' }))).json();
  expect(g.color).toBeNull();
  const patch = (b: object) => f.request(`/api/groups/${g.id}`, { ...json(b), method: 'PATCH' });
  const colorOf = async (r: Response) => (await r.json()).groups.find((x: any) => x.id === g.id).color;
  expect(await colorOf(await patch({ color: 3 }))).toBe(3);
  expect(await colorOf(await patch({ name: 'Cart 2' }))).toBe(3);
  expect(await colorOf(await patch({ color: null }))).toBeNull();
  expect((await patch({ color: 7 })).status).toBe(400);
});

test('message threads: the chat asks for a thread under its own key, and its next message continues it', async () => {
  const { ThreadMemory, withThreads } = await import('../ai/threads');
  const memory = new ThreadMemory();
  const seen: unknown[] = [];
  const fake = fakeClient([{ tools: [{ name: 'check_code', input: {} }] }, { text: 'Here you go.' }, { text: 'And again.' }]);
  const f = mk((_key: string, opts?: { thread?: { key?: string } }) => {
    seen.push(opts);
    return opts?.thread ? withThreads(fake, { memory, key: opts.thread.key }) : fake;
  });
  const p = await (await f.request('/api/projects', json({ name: 'demo', code: 's("bd")' }))).json();
  const chat = async (message: string) => (await f.request(`/api/projects/${p.id}/chat`, json({ code: 's("bd")', selection: null, message, deep: false }))).text();
  await chat('first');
  await chat('second');
  const keys = seen.map((o: any) => o?.thread?.key);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  // round 1 creates, round 2 continues; the next message continues from the last reply with only its request
  expect(fake.calls.map((c) => c.thread?.type)).toEqual(['create', 'continue', 'continue']);
  expect(fake.calls[2].messages).toHaveLength(1);
  expect(fake.calls[2].messages[0].content).toMatch(/REQUEST:\nsecond$/);
  expect(fake.calls[2].thread.previous_message_id).toBe('msg_2');
}, 30_000);

test('a new project with a deleted project\'s name starts a new conversation', async () => {
  const clients: any[] = [];
  const f = mk(() => {
    const c = fakeClient([{ text: 'ok' }]);
    clients.push(c);
    return c as any;
  });
  const chat = async (id: string, message: string) => (await f.request(`/api/projects/${id}/chat`, json({ code: 's("bd")', selection: null, message }))).text();
  const old = await (await f.request('/api/projects', json({ name: 'Simple beat', code: 's("bd")' }))).json();
  await chat(old.id, 'SECRET OLD REQUEST');
  expect((await f.request(`/api/projects/${old.id}`, { method: 'DELETE' })).status).toBe(200);
  const fresh = await (await f.request('/api/projects', json({ name: 'Simple beat', code: 's("bd")' }))).json();
  expect(fresh.id).toBe(old.id);   // the same name, so the same id in the URL
  await chat(fresh.id, 'new request');
  const sent = JSON.stringify(clients.at(-1).calls[0].messages);
  expect(sent).toContain('new request');
  expect(sent).not.toContain('SECRET OLD REQUEST');
});

test('the feel: sent with the reply and kept with the chat as a card with no picture, never with the name', async () => {
  const feel = { tempo: '100 to 110 BPM, steady', groove: 'a kick on every beat', key: 'minor, a little dark', sounds: 'warm bass, bright plucks', mood: 'calm, but it moves' };
  const script = fakeClient([
    { tools: [{ name: 'propose_edit', input: { find: '"bd"', replace: '"bd sd"', reason: 'a steady kick' } }, { name: 'describe_feel', input: { ...feel, mood: 'calm, but it moves, like the Copper Owls' } }] },
    { tools: [{ name: 'check_code', input: {} }] },
    { text: 'A steady groove with a new melody.' },
  ]);
  const a2 = mk(script);
  const p = await (await a2.request('/api/projects', json({ name: 'night', code: 's("bd")' }))).json();
  const res = await a2.request(`/api/projects/${p.id}/chat`, json({ code: 's("bd")', selection: null, message: 'something like the Copper Owls', deep: false }));
  const events = parse(await res.text());
  expect(events.filter((e) => e.type === 'feel')).toEqual([{ type: 'feel', ...feel }]);
  // one reply: the edit with the feel, the check, the words
  expect(script.calls).toHaveLength(3);
  const chat = (await (await a2.request(`/api/projects/${p.id}`)).json()).chat as { role: string; feel?: unknown; svg?: unknown; text?: string }[];
  const cards = chat.filter((m) => m.role === 'card');
  expect(cards).toHaveLength(1);
  expect(cards[0].feel).toEqual(feel);
  expect('svg' in cards[0]).toBe(false);
  // the person's own message keeps the name; nothing the product wrote has it
  expect(JSON.stringify(chat.filter((m) => m.role !== 'user'))).not.toMatch(/copper|owls/i);
});
