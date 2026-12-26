// Learning from accept/reject through the routes: a rejected change is remembered across projects and told
// to the model on a similar request in another song; Settings turns it off and forgets it.
import { expect, test } from 'vitest';
import { useKit } from '../testkit';
import { fakeClient } from '../ai/fake';
import { MemoryKeyStore } from '../ai/keystore';
import { runOnce } from '../jobs/queue';
import { FakeEmbedder } from '../search/embedder';
import { searchJobHandlers } from '../search/wire';
import { createApp } from './routes';

const kit = useKit();
const embedder = new FakeEmbedder();
const clients: any[] = [];
const mk = () => createApp({
  ...kit().deps(),
  client: () => {
    const c = fakeClient([
      { tools: [{ name: 'propose_edit', input: { find: '"bd"', replace: '"bd sd"', reason: 'gated reverb snare' } }] },
      { tools: [{ name: 'check_code', input: {} }] },
      { text: 'Added a snare with gated reverb.' },
    ]);
    clients.push(c);
    return c;
  },
  keys: new MemoryKeyStore('sk-ant-api03-test-not-a-real-key-wxyz'),
  verifyKey: async () => {},
  appPorts: [5173],
  serverPort: 8787,
  search: { embedder, reference: async () => [] },
});

const json = (body: object, method = 'POST') => ({ method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
const parse = (text: string) => text.split('\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)));
const chat = (message: string) => json({ code: 's("bd")', selection: null, message, deep: false });
const drain = async () => { const { db } = kit(); while (await runOnce(db, searchJobHandlers(db, embedder))) { /* drain */ } };
const lastPrompt = () => JSON.stringify(clients.at(-1).calls[0].messages.at(-1).content);

test('a rejected change is remembered and told to the model on a similar request in another song', async () => {
  clients.length = 0;
  const app = mk();
  const a = await (await app.request('/api/projects', json({ name: 'First', code: 's("bd")' }))).json();
  const b = await (await app.request('/api/projects', json({ name: 'Second', code: 's("bd")' }))).json();
  expect(await (await app.request('/api/learning')).json()).toEqual({ enabled: true, remembered: 0, available: true });

  const p = parse(await (await app.request(`/api/projects/${a.id}/chat`, chat('make the snare huge with gated reverb'))).text()).find((e) => e.type === 'proposal');
  await app.request(`/api/projects/${a.id}/decisions`, json({ proposalId: p.id, status: 'rejected', reason: 'I like it dry' }));
  await drain();
  expect((await (await app.request('/api/learning')).json()).remembered).toBe(1);

  await (await app.request(`/api/projects/${b.id}/chat`, chat('gated reverb on the snare'))).text();
  expect(lastPrompt()).toContain('How this user decided on similar requests before');
  expect(lastPrompt()).toContain('Rejected (in First): asked \\"make the snare huge with gated reverb\\"');
  expect(lastPrompt()).toContain('their reason: I like it dry');
});

test('turned off, decisions are neither remembered nor told; forgetting empties the memory', async () => {
  clients.length = 0;
  const app = mk();
  const a = await (await app.request('/api/projects', json({ name: 'Solo', code: 's("bd")' }))).json();
  const p = parse(await (await app.request(`/api/projects/${a.id}/chat`, chat('gated reverb snare'))).text()).find((e) => e.type === 'proposal');
  await app.request(`/api/projects/${a.id}/decisions`, json({ proposalId: p.id, status: 'rejected' }));
  await drain();
  expect((await (await app.request('/api/learning')).json()).remembered).toBe(1);

  expect(await (await app.request('/api/learning', json({ enabled: false }, 'PUT'))).json()).toEqual({ enabled: false });
  expect((await app.request('/api/learning', json({ enabled: 'no' }, 'PUT'))).status).toBe(400);
  await (await app.request(`/api/projects/${a.id}/chat`, chat('gated reverb snare'))).text();
  expect(lastPrompt()).not.toContain('How this user decided');

  expect(await (await app.request('/api/learning', { method: 'DELETE' })).json()).toEqual({ forgotten: 1 });
  expect(await (await app.request('/api/learning')).json()).toMatchObject({ enabled: false, remembered: 0 });
});

test('Settings lists what it remembers in plain words, and forgets one decision', async () => {
  clients.length = 0;
  const app = mk();
  const a = await (await app.request('/api/projects', json({ name: 'Listed', code: 's("bd")' }))).json();
  const p = parse(await (await app.request(`/api/projects/${a.id}/chat`, chat('make the snare huge'))).text()).find((e) => e.type === 'proposal');
  await app.request(`/api/projects/${a.id}/decisions`, json({ proposalId: p.id, status: 'rejected', reason: 'too loud' }));
  await drain();
  const { decisions } = await (await app.request('/api/learning/decisions')).json();
  expect(decisions).toEqual([expect.objectContaining({ request: 'make the snare huge', outcome: 'rejected', reason: 'too loud', song: 'Listed' })]);
  expect(await (await app.request(`/api/learning/decisions/${encodeURIComponent(decisions[0].id)}`, { method: 'DELETE' })).json()).toEqual({ forgotten: true });
  expect((await (await app.request('/api/learning')).json()).remembered).toBe(0);
  expect(await (await app.request('/api/learning/decisions/nothing-here', { method: 'DELETE' })).json()).toEqual({ forgotten: false });
});
