// Arabic mode on the chat route: the picks add an instruction for the model after the request (only with the mode
// on), the reply costs what any reply costs, and the server checks the returned code's notes.
import { expect, test } from 'vitest';
import { useKit } from '../testkit';
import { fakeClient } from '../ai/fake';
import { MemoryKeyStore } from '../ai/keystore';
import { createApp } from './routes';

const kit = useKit();
const mk = (client: any) => createApp({
  ...kit().deps(5),
  client,
  keys: new MemoryKeyStore('sk-ant-test-0000000000000000000000000000'),
  verifyKey: async () => { throw new Error('not here'); },
  appPorts: [5173],
  serverPort: 8787,
});
const json = (body: object) => ({ method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
const parse = (text: string) => text.split('\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)));
/** One reply that writes an oud line (`notes`), checks it and says so. */
const script = (notes: string) => fakeClient([
  { tools: [{ name: 'propose_edit', input: { find: 's("bd")', replace: `arrange([1, stack(s("bd darbuka_doum"), note("${notes}").s("oud"))])`, reason: 'an oud line' } }] },
  { tools: [{ name: 'check_code', input: {} }] },
  { text: 'An oud line in Bayati over the maqsum.' },
]);
const PICKS = { maqam: 'bayati', rhythm: 'maqsum', lead: 'oud' };

let made = 0;
async function ask(client: ReturnType<typeof fakeClient>, body: object, headers: Record<string, string> = {}) {
  const app = mk(client);
  const p = await (await app.request('/api/projects', json({ name: `majlis ${++made}`, code: 's("bd")' }))).json();
  const res = await app.request(`/api/projects/${p.id}/chat`, { ...json({ code: 's("bd")', selection: null, deep: false, ...body }), headers: { 'content-type': 'application/json', ...headers } });
  expect(res.status).toBe(200);
  const events = parse(await res.text());
  const stored = (await (await app.request(`/api/projects/${p.id}`)).json()).chat as { role: string; text?: string; arabic?: unknown }[];
  /** What the model was given as the request (the first round's user turn). */
  const turn = JSON.stringify(client.calls[0].messages.at(-1).content);
  return { events, stored, turn };
}

test('with the mode on: the exact notes, pattern and sound go after the request (no groove idea), and the card checks the code', async () => {
  const client = script('50 51.5 53 55 57 58 60');
  const { events, stored, turn } = await ask(client, { message: 'a calm majlis evening. Maqam Bayati on D, maqsum rhythm, oud in front.', arabic: PICKS });
  expect(turn).toContain('REQUEST:\\na calm majlis evening. Maqam Bayati on D, maqsum rhythm, oud in front.\\n\\nARABIC MODE');
  expect(turn).toContain('50 51.5 53 55 57 58 60');
  expect(turn).toContain('darbuka_doum darbuka_tek ~ darbuka_tek darbuka_doum ~ darbuka_tek ~');
  expect(turn).toContain('.s(\\"oud\\")');
  expect(turn).toContain('Stay inside the maqam');
  expect(turn).not.toContain('GROOVE IDEA');
  // one normal reply: the model's three rounds and nothing more (the check is the check service's, not the model's)
  expect(client.calls).toHaveLength(3);
  const types = events.map((e) => e.type);
  expect(types.indexOf('arabic')).toBeGreaterThan(types.indexOf('proposal'));
  const card = events.find((e) => e.type === 'arabic').card;
  expect(card).toEqual({ picks: PICKS, used: { lead: true, rhythm: true }, check: { notes: 7, outside: [], complete: true, clash: 0 } });
  // kept under the change, with words a page from before this release shows instead
  // (as a reply: no new chat role, so a page from before this release shows the words)
  expect(stored.map((m) => m.role)).toEqual(['user', 'assistant', 'proposal', 'assistant']);
  expect(stored[3]).toMatchObject({ role: 'assistant', arabic: card, text: 'Maqam Bayati on D, maqsum rhythm, oud in front. Every note is inside the maqam.' });
});

test('the check is the code\'s, not the model\'s claim: notes outside the maqam are counted (in Arabic for an Arabic page)', async () => {
  const { events, stored } = await ask(script('50 52 53 59'), { message: 'سهرة. مقام بياتي على ري.', arabic: { maqam: 'bayati' } }, { 'x-ui-lang': 'ar' });
  expect(events.find((e) => e.type === 'arabic').card.check).toEqual({ notes: 4, outside: [4, 11], complete: true, clash: expect.any(Number) });
  expect(stored.at(-1)!.text).toBe('مقام بياتي على ري. نوتتين برا المقام.');
});

test('with the mode off nothing changes: no instruction, no card; it costs the same as with the mode on', async () => {
  const off = script('50 52');
  const plain = await ask(off, { message: 'a calm evening' });
  expect(plain.turn).not.toContain('ARABIC MODE');
  expect(plain.events.some((e) => e.type === 'arabic')).toBe(false);
  expect(plain.stored.some((m) => m.arabic)).toBe(false);
  expect(plain.stored.map((m) => m.role)).toEqual(['user', 'assistant', 'proposal']);
  const on = await ask(script('50 52'), { message: 'a calm evening', arabic: PICKS });
  const cost = (r: typeof plain) => r.events.find((e) => e.type === 'done').costUsd;
  expect(cost(on)).toBe(cost(plain));
});

test('only real picks are accepted; a command that changes nothing gets no instruction', async () => {
  const app = mk(script('50'));
  const p = await (await app.request('/api/projects', json({ name: 'x', code: 's("bd")' }))).json();
  for (const arabic of [{ lead: 'qanun' }, { lead: 'mizmar' }, { maqam: 'sikah' }, { rhythm: 'khaleeji' }, { maqam: 5 }]) {
    expect((await app.request(`/api/projects/${p.id}/chat`, json({ code: 's("bd")', selection: null, deep: false, message: 'x', arabic }))).status, JSON.stringify(arabic)).toBe(400);
  }
  const client = fakeClient([{ text: 'It is a kick.' }]);
  const { turn, events } = await ask(client, { message: '/explain', arabic: PICKS });
  expect(turn).not.toContain('ARABIC MODE');
  expect(events.some((e) => e.type === 'arabic')).toBe(false);
});
