// First sound fast: the chat's `starter` and `step` events, as the page gets them down the stream.
import { expect, test } from 'vitest';
import { useKit } from '../testkit';
import { fakeClient, watchSteps } from '../ai/fake';
import { MemoryKeyStore } from '../ai/keystore';
import { GROOVES } from '../ai/prompt';
import { SIMPLE_BEAT } from '../ai/starter';
import { createApp } from './routes';

const kit = useKit();
const mk = (client: any) => createApp({
  ...kit().deps(5),
  client: () => client(),
  keys: new MemoryKeyStore('k'),
  verifyKey: async () => { throw new Error('verifyKey must not be called here'); },
  appPorts: [5173],
  serverPort: 8787,
});
const json = (body: object, method = 'POST') => ({ method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
const parse = (text: string) => text.split('\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)));
const beat = 's("bd*4, [~ hh]*4").gain(.8)';
/** Two edits, then the words. With a watcher, the model waits for each step the page gets (never a fixed time). */
const twoEdits = (w?: ReturnType<typeof watchSteps>) => fakeClient([
  { blockGapMs: w ? 0 : 120, afterBlock: (n) => (w && n === 1 ? w.stepsSent(1)() : undefined), tools: [
    { name: 'propose_edit', input: { find: 'bd*4', replace: 'bd*4, ~ sd', reason: 'drums with a snare' } },
    { name: 'propose_edit', input: { find: '.gain(.8)', replace: '.gain(.8)\nnote("c2 g2").s("sawtooth").gain(.3)', reason: 'a low bass' } },
  ] },
  { text: 'Here is your track.', before: w?.stepsSent(2) },
]);
const chat = async (app: ReturnType<typeof createApp>, id: string, body: object, w = watchSteps()) =>
  parse(await w.read(app.request(`/api/projects/${id}/chat`, json({ code: beat, selection: null, deep: false, ...body }))));
const make = async (app: ReturnType<typeof createApp>, name = 'new') => (await (await app.request('/api/projects', json({ name, code: beat }))).json()).id as string;

test('a new track\'s first request, asked with `starter`: the first event is a shipped groove in the asked style', async () => {
  const app = mk(twoEdits);
  const events = await chat(app, await make(app), { message: 'Rainy lo-fi to study', starter: true, steps: true });
  const lofi = GROOVES.find((g) => g.style === 'Lo-fi')!;
  expect(events[0]).toEqual({ type: 'starter', id: 'lofi', style: 'Lo-fi', bpm: lofi.bpm, code: lofi.code });
  expect(events.at(-1).type).toBe('done');
});

test('no shipped style in the words: the simple beat; the request\'s words are not in the event', async () => {
  const app = mk(twoEdits);
  const events = await chat(app, await make(app), { message: 'Slow tavern music for Sam', starter: true });
  // the simple beat, at the tempo of the groove idea the model gets for the same words (a slow request: 100 BPM or under)
  expect(events[0]).toMatchObject({ type: 'starter', id: SIMPLE_BEAT.id, style: SIMPLE_BEAT.style });
  expect(events[0].bpm).toBeLessThanOrEqual(100);
  expect(JSON.stringify(events[0])).not.toMatch(/Sam/);
});

test('only when the page asks, and only for the first request of a track', async () => {
  const app = mk(twoEdits);
  const id = await make(app);
  // an older page (no `starter`, no `steps`): the stream it always got
  const old = await chat(app, id, { message: 'a house beat' });
  expect(old.some((e) => e.type === 'starter' || e.type === 'step')).toBe(false);
  expect(old.map((e) => e.type)).toContain('proposal');
  // the track has a request in its chat now: a change to it never gets a starter
  const second = await chat(app, id, { message: 'make it house', starter: true, steps: true });
  expect(second.some((e) => e.type === 'starter')).toBe(false);
  // a slash command is no request for a new track
  const fresh = await make(app, 'other');
  const cmd = await chat(app, fresh, { message: '/ideas house', starter: true });
  expect(cmd.some((e) => e.type === 'starter')).toBe(false);
});

test('steps come down the stream in order, before the change, and only the change is stored (one version at the end is the page\'s)', async () => {
  const w = watchSteps();
  const app = mk(() => twoEdits(w));
  const id = await make(app);
  const events = await chat(app, id, { message: 'tavern music', starter: true, steps: true }, w);
  const types = events.map((e) => e.type);
  const steps = events.filter((e) => e.type === 'step');
  const proposal = events.find((e) => e.type === 'proposal');
  expect(steps.map((s) => s.n)).toEqual([1, 2]);
  expect(steps.map((s) => s.summary)).toEqual([['drums with a snare'], ['drums with a snare', 'a low bass']]);
  for (const s of steps) expect(s).toMatchObject({ id: proposal.id, baseCode: beat });
  expect(steps[1].code).toBe(proposal.code);
  expect(types.indexOf('starter')).toBe(0);
  expect(types.lastIndexOf('step')).toBeLessThan(types.indexOf('proposal'));
  // nothing of the starter or the steps is kept: the chat holds the request, the words and the one change; no version was written
  const stored = await (await app.request(`/api/projects/${id}`)).json();
  expect(stored.chat.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant', 'proposal']);
  expect(JSON.stringify(stored.chat)).not.toContain('starter');
  expect(stored.versions).toHaveLength(1);
  expect(stored.code).toBe(beat);
});

test('a reply that breaks mid-way after a step: the error, and no change is handed over or stored', async () => {
  const w = watchSteps();
  const app = mk(() => fakeClient([
    { afterBlock: w.stepsSent(1), breakAfterBlocks: 1, tools: [
      { name: 'propose_edit', input: { find: 'bd*4', replace: 'bd*4, ~ sd', reason: 'drums with a snare' } },
      { name: 'propose_edit', input: { find: '.gain(.8)', replace: '.gain(.7)', reason: 'softer' } },
    ] },
  ]));
  const id = await make(app);
  const events = await chat(app, id, { message: 'tavern music', starter: true, steps: true }, w);
  expect(events.filter((e) => e.type === 'step')).toHaveLength(1);
  expect(events.some((e) => e.type === 'proposal')).toBe(false);
  expect(events.some((e) => e.type === 'error')).toBe(true);
  expect(events.at(-1).type).toBe('done');
  const stored = await (await app.request(`/api/projects/${id}`)).json();
  expect(stored.chat.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant']);
  expect(stored.code).toBe(beat);
});
