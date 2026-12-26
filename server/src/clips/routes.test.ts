// POST /api/projects/:id/clip/plan: how much checking one request may cost.
import { Hono } from 'hono';
import { expect, test } from 'vitest';
import type { InspectReport } from '@shawarma/shared';
import type { AppEnv } from '../auth/context';
import type { ProjectStore } from '../projects/store';
import { CLIP_MAX_NOTES } from './plan';
import { MAX_EVENT_QUERIES, registerClips } from './routes';

function app(events: (from: number, to: number) => { sec: number; sound: string }[]) {
  const calls: [number, number][] = [];
  const a = new Hono<AppEnv>();
  a.use('*', async (c, next) => { c.set('user', { id: 'u1' } as never); await next(); });
  registerClips(a, {
    db: null as never,
    store: { info: async () => ({ id: 'p', name: 'Loop' }) } as unknown as ProjectStore,
    hosted: false,
    publicUrl: 'https://shawarma.test',
    inspect: async () => ({ ok: true, map: null, checkedCycles: 8, issues: [], sectionEventCounts: [1], sounds: ['bd'] }) as InspectReport,
    queryEvents: async (_code, from, to) => { calls.push([from, to]); return { events: events(from, to) } as never; },
    now: () => new Date(),
  });
  return { a, calls };
}
const plan = (a: Hono<AppEnv>, cps: number) => a.request('/api/projects/p/clip/plan', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: 's("bd")', cps }) });

test('a sparse loop at the highest cps costs a few checks, not hundreds, and still covers the whole window', async () => {
  const { a, calls } = app((from, to) => Array.from({ length: to - from }, (_, i) => ({ sec: (from + i) / 100, sound: 'bd' })));
  const r = await plan(a, 100);
  expect(r.status).toBe(200);
  expect(calls.length).toBeLessThanOrEqual(MAX_EVENT_QUERIES);
  const body = (await r.json()) as { toCycle: number; notes: unknown[] };
  expect(calls[0][0]).toBe(0);
  expect(calls.at(-1)![1]).toBe(body.toCycle);
  expect(body.notes.length).toBe(body.toCycle);
});

test('a very dense answer is trimmed, not a stack overflow', async () => {
  const { a } = app((from) => Array.from({ length: 150_000 }, (_, i) => ({ sec: from / 0.5 + i / 150_000, sound: 'hh' })));
  const r = await plan(a, 0.5);
  expect(r.status).toBe(200);
  expect(((await r.json()) as { notes: unknown[] }).notes.length).toBe(CLIP_MAX_NOTES);
});
