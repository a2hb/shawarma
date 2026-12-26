// The links this browser made for its boards: what is sent, what is kept, and what a dead link does.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Night } from '@shawarma/shared';
const night: Night = { v: 1, id: 'n1', name: 'Friday', folder: 'Curse of Vell', at: 5, themes: [], scenes: [{ id: '1', src: { ready: 'sea/harbour' }, name: 'Harbour', note: 'the captain lies', amb: { sea: 0.4, rain: 0.5 }, fx: ['bell'] }, { id: '2', src: { ready: 'dungeon/boss' } }] };
const kept = new Map<string, string>();
let asked: { url: string; init: RequestInit }[] = [];
let answer: (url: string, init: RequestInit) => [number, unknown];
beforeEach(() => {
  vi.resetModules(); kept.clear(); asked = [];
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => { asked.push({ url, init }); const [status, body] = answer(url, init); return new Response(JSON.stringify(body), { status }); });
});
afterEach(() => { vi.unstubAllGlobals(); });

test('a link: no private word leaves the page, and its key stays in this browser', async () => {
  const { makeShare } = await import('./share');
  answer = () => [200, { id: 'abcdefghjk', key: 'secret-key' }];
  await makeShare(night);
  expect(String(asked[0].init.body)).toContain('Harbour');
  expect(String(asked[0].init.body)).not.toMatch(/captain lies|Curse of Vell/);
  expect(JSON.parse(kept.get('shawarma.boards')!)).toEqual({ n1: { id: 'abcdefghjk', key: 'secret-key' } });
});
test('it knows when the board changed after it was shared, however the server orders the fields', async () => {
  const { makeShare, ownShare } = await import('./share');
  answer = (url) => (url.endsWith('/own') ? [200, { copies: 2, takenDown: false, night: { themes: [], v: 1, at: 0, id: 'shared', name: 'Friday', scenes: [{ fx: ['bell'], id: 's0', amb: { rain: 0.5, sea: 0.4 }, src: { ready: 'sea/harbour' }, name: 'Harbour' }, { id: 's1', src: { ready: 'dungeon/boss' } }] } }] : [200, { id: 'abcdefghjk', key: 'k' }]);
  await makeShare(night);
  expect(await ownShare(night)).toEqual({ copies: 2, takenDown: false, behind: false });
  expect((asked[1].init.headers as Record<string, string>)['X-Table-Key']).toBe('k');
  expect((await ownShare({ ...night, scenes: [{ ...night.scenes[0], note: 'only a note' }, night.scenes[1]] }))!.behind, 'a note is not in the link').toBe(false);
  expect((await ownShare({ ...night, scenes: [night.scenes[1]] }))!.behind).toBe(true);
});
test('a link that is gone is forgotten; one that could not be removed is not', async () => {
  const { learnShares, ownShare, removeShare } = await import('./share');
  learnShares({ n1: 'abcdefghjk' });
  answer = () => [500, { error: 'x' }];
  await expect(removeShare('n1')).rejects.toThrow();
  expect(JSON.parse(kept.get('shawarma.boards')!)).toEqual({ n1: { id: 'abcdefghjk' } });
  answer = () => [404, { error: 'gone', code: 'not_found' }];
  expect(await ownShare(night)).toBeNull();
  expect(JSON.parse(kept.get('shawarma.boards')!)).toEqual({});
});
