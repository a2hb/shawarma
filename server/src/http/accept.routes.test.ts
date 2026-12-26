// Accepting, rejecting and saving proposals; the model conversation across restarts; Stop.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { useKit } from '../testkit';
import { fakeClient } from '../ai/fake';
import { MemoryKeyStore } from '../ai/keystore';
import { createApp } from './routes';

const kit = useKit();
const mk = (client: any) => createApp({
  ...kit().deps(),
  client,
  keys: new MemoryKeyStore('sk-ant-api03-test-not-a-real-key-wxyz'),
  verifyKey: async () => {},
  appPorts: [5173],
  serverPort: 8787,
});
const script = () => fakeClient([
  { tools: [{ name: 'propose_edit', input: { find: '"bd"', replace: '"bd sd"', reason: 'add snare' } }] },
  { tools: [{ name: 'check_code', input: {} }] },
  { text: 'Added a snare.' },
]);

const json = (body: object, method = 'POST') => ({ method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
const parse = (text: string) => text.split('\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)));
const chatBody = (message: string) => json({ code: 's("bd")', selection: null, message, deep: false });

async function project(app: ReturnType<typeof createApp>) {
  const p = await (await app.request('/api/projects', json({ name: 'demo', code: 's("bd")' }))).json();
  const got = await (await app.request(`/api/projects/${p.id}`)).json();
  return { id: p.id as string, head: got.versions.at(-1).id as string };
}

test('save and accept answer 409 when baseVersionId is no longer the newest version', async () => {
  const app = mk(script());
  const { id, head } = await project(app);
  const first = await app.request(`/api/projects/${id}`, json({ code: 's("hh")', baseVersionId: head }, 'PUT'));
  expect(first.status).toBe(200);
  const v1 = await first.json();
  // a second tab still based on the first version
  const stale = await app.request(`/api/projects/${id}`, json({ code: 's("cp")', baseVersionId: head }, 'PUT'));
  expect(stale.status).toBe(409);
  expect(await stale.json()).toMatchObject({ stale: true, headVersionId: v1.id, error: expect.stringMatching(/another tab/) });
  const staleAccept = await app.request(`/api/projects/${id}/accept`, json({ code: 's("cp")', message: 'm', baseVersionId: head }));
  expect(staleAccept.status).toBe(409);
  expect((await (await app.request(`/api/projects/${id}`)).json()).code).toBe('s("hh")');   // nothing overwritten
  // based on the newest version: fine, and the accept reports the version it replaced
  const ok = await (await app.request(`/api/projects/${id}/accept`, json({ code: 's("cp")', message: 'm', baseVersionId: v1.id }))).json();
  expect(ok).toMatchObject({ source: 'ai', previousVersionId: v1.id });
  // without baseVersionId there is no check (older clients)
  expect((await app.request(`/api/projects/${id}`, json({ code: 's("x")' }, 'PUT'))).status).toBe(200);
});

test('concurrent saves on the same base: exactly one wins', async () => {
  const app = mk(script());
  const { id, head } = await project(app);
  const rs = await Promise.all(['a', 'b', 'c'].map((c) => app.request(`/api/projects/${id}`, json({ code: c, baseVersionId: head }, 'PUT'))));
  expect(rs.map((r) => r.status).sort()).toEqual([200, 409, 409]);
});

test('proposals get an id; accept and reject decisions are kept in chat.jsonl', async () => {
  const app = mk(() => script());
  const { id, head } = await project(app);
  const events = parse(await (await app.request(`/api/projects/${id}/chat`, chatBody('add snare'))).text());
  const proposal = events.find((e) => e.type === 'proposal');
  expect(proposal.id).toEqual(expect.any(String));
  expect(events.some((e) => e.type === 'proposal_partial' && e.id === proposal.id)).toBe(true);

  const v = await (await app.request(`/api/projects/${id}/accept`, json({
    code: proposal.code, message: 'add snare', baseVersionId: head, proposalId: proposal.id, accepted: 1, total: 1,
  }))).json();
  // a second proposal, rejected with a reason
  const events2 = parse(await (await app.request(`/api/projects/${id}/chat`, chatBody('again'))).text());
  const p2 = events2.find((e) => e.type === 'proposal');
  expect((await app.request(`/api/projects/${id}/decisions`, json({ proposalId: p2.id, status: 'rejected', reason: 'too busy' }))).status).toBe(200);
  expect((await app.request(`/api/projects/${id}/decisions`, json({ proposalId: p2.id, status: 'maybe' }))).status).toBe(400);

  const chat = (await (await app.request(`/api/projects/${id}`)).json()).chat;
  expect(chat.map((m: any) => m.role)).toEqual(['user', 'assistant', 'proposal', 'decision', 'user', 'assistant', 'proposal', 'decision']);
  expect(chat[2]).toMatchObject({ id: proposal.id, code: proposal.code });
  expect(chat[3]).toMatchObject({ proposalId: proposal.id, status: 'accepted', accepted: 1, total: 1, versionId: v.id, previousVersionId: head });
  expect(chat[7]).toMatchObject({ proposalId: p2.id, status: 'rejected', reason: 'too busy' });
});

test('decisions reach the model at the start of the next request', async () => {
  const clients: any[] = [];
  const app = mk(() => { const c = script(); clients.push(c); return c; });
  const { id } = await project(app);
  const p = parse(await (await app.request(`/api/projects/${id}/chat`, chatBody('add snare'))).text()).find((e) => e.type === 'proposal');
  await app.request(`/api/projects/${id}/decisions`, json({ proposalId: p.id, status: 'rejected', reason: 'keep it sparse' }));
  await (await app.request(`/api/projects/${id}/chat`, chatBody('something else'))).text();
  const last = JSON.stringify(clients[1].calls[0].messages.at(-1).content);
  expect(last).toContain('"add snare\\": rejected');
  expect(last).toContain('keep it sparse');
  expect(last.indexOf('rejected')).toBeLessThan(last.indexOf('CURRENT CODE'));
});

test('the model conversation survives a server restart (model_histories)', async () => {
  const first = mk(() => script());
  const { id } = await project(first);
  await (await first.request(`/api/projects/${id}/chat`, chatBody('add snare'))).text();
  const file = (await kit().store.readModelHistory(kit().owner.id, id))!;
  expect(file.messages.length).toBeGreaterThan(2);
  expect(file.requests).toEqual([{ at: 0, text: 'add snare' }]);

  // a new server process over the same database
  const clients: any[] = [];
  const second = mk(() => { const c = fakeClient([{ text: 'ok' }]); clients.push(c); return c; });
  await (await second.request(`/api/projects/${id}/chat`, chatBody('and now?'))).text();
  const replay = clients[0].calls[0].messages;
  expect(replay.length).toBe(file.messages.length + 1);
  expect(JSON.stringify(replay[0])).toContain('REQUEST:\\nadd snare');
});

test('a stored conversation in an unexpected shape starts a fresh conversation instead of failing', async () => {
  const clients: any[] = [];
  const app = mk(() => { const c = fakeClient([{ text: 'ok' }]); clients.push(c); return c; });
  const { id } = await project(app);
  await kit().store.writeModelHistory(kit().owner.id, id, { messages: 'not a list' });
  const res = await app.request(`/api/projects/${id}/chat`, chatBody('hi'));
  expect(parse(await res.text()).at(-1).type).toBe('done');
  expect(clients[0].calls[0].messages).toHaveLength(1);
});

test('Stop ends the turn and its edits so far still arrive (and are kept) as a partial proposal', async () => {
  let release!: () => void;
  const reached = new Promise<void>((r) => { release = r; });
  const client = fakeClient([
    { tools: [{ name: 'propose_edit', input: { find: '"bd"', replace: '"bd sd"', reason: 'add snare' } }] },
    { tools: [{ name: 'propose_edit', input: { find: '"bd sd"', replace: '"bd sd hh"', reason: 'never' } }] },
  ]);
  const orig = client.stream.bind(client);
  client.stream = (p: any, o: any) => {
    const s = orig(p, o);
    if (client.calls.length < 2) return s;
    // the second model call waits until the user presses Stop
    return { on: s.on.bind(s), finalMessage: async () => { release(); await new Promise((r) => o.signal.addEventListener('abort', r)); throw new Error('aborted'); } } as any;
  };
  const app = mk(client);
  const { id } = await project(app);
  const res = app.request(`/api/projects/${id}/chat`, chatBody('add snare'));
  await reached;
  expect(await (await app.request(`/api/projects/${id}/chat/stop`, json({}))).json()).toEqual({ stopped: true });
  const events = parse(await (await res).text());
  const proposal = events.find((e) => e.type === 'proposal');
  expect(proposal).toMatchObject({ partial: true, code: 's("bd sd")', summary: ['add snare'] });
  expect(events.at(-1)).toMatchObject({ type: 'done', stopped: true });
  expect(events.some((e) => e.type === 'error')).toBe(false);
  const chat = (await (await app.request(`/api/projects/${id}`)).json()).chat;
  expect(chat.at(-1)).toMatchObject({ role: 'proposal', partial: true, id: proposal.id });
  // nothing running any more
  expect(await (await app.request(`/api/projects/${id}/chat/stop`, json({}))).json()).toEqual({ stopped: false });
});
