import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createTestDb, type TestDb } from '../db/testing';
import { FakeEmbedder, type Embedder } from './embedder';
import { bindSearch, type ReferenceFn } from './index';
import { EmbeddingPendingError, embedMissing, indexProposal, indexVersion, purgeProjectChunks, upsertChunks } from './indexer';
import { rrf, searchExamples, toTsQuery } from './search';

let t: TestDb;
let alice: string;
let bob: string;
const embedder = new FakeEmbedder();

const refs = (rs: { sourceRef: string }[]) => rs.map((r) => r.sourceRef);

beforeAll(async () => {
  t = await createTestDb();
  const u = await t.db.query<{ id: string }>(`insert into users (email) values ('alice@example.com'), ('bob@example.com') returning id`);
  [alice, bob] = u.rows.map((r) => r.id);
  await indexVersion(t.db, embedder, {
    ownerId: alice, projectId: '11111111-1111-1111-1111-111111111111', projectName: 'Night bus',
    code: 'setcpm(30)\nstack(\n  s("bd*4").bank("RolandTR808"),\n  note("c2 eb2").s("supersaw").lpf(300) // wobbly zorbflux bass\n)',
  });
  await indexProposal(t.db, embedder, {
    ownerId: alice, projectId: '11111111-1111-1111-1111-111111111111', projectName: 'Night bus', proposalId: 'prop-1',
    request: 'add a zorbflux shaker', summary: ['shaker on the offbeat'], baseCode: 's("bd*4")\n', code: 's("bd*4")\ns("~ shaker").gain(.5)\n',
  });
});
afterAll(async () => { await t?.drop(); });

test('reciprocal rank fusion rewards agreement between the lists', () => {
  const fused = rrf([['a', 'b', 'c'], ['b', 'd']], 60);
  expect(fused.map((f) => f.id)).toEqual(['b', 'a', 'd', 'c']);
  expect(fused[0].score).toBeCloseTo(1 / 62 + 1 / 61);
  expect(fused[0].ranks).toEqual([2, 1]);
  expect(fused.find((f) => f.id === 'c')!.ranks).toEqual([3, null]);
});

test('full-text query: any word, plurals also match the singular', () => {
  expect(toTsQuery(['delay', 'hats'])).toBe(`'delay' | 'hats' | 'hat':*`);
  expect(toTsQuery([])).toBeNull();
});

test('private chunks: the owner finds them, nobody else ever does', async () => {
  const mine = await searchExamples(t.db, embedder, { userId: alice, query: 'zorbflux', limit: 10 });
  expect(refs(mine)).toEqual(expect.arrayContaining(['song:11111111-1111-1111-1111-111111111111', 'proposal:prop-1']));
  const song = mine.find((r) => r.kind === 'song')!;
  expect(song.source).toBe('your track "Night bus"');
  expect(song.sounds).toEqual(['bd', 'supersaw']);
  expect(mine.find((r) => r.kind === 'edit')!.source).toBe('an edit the user accepted in "Night bus"');

  for (const q of ['zorbflux', 'wobbly zorbflux bass', 'shaker offbeat', 'supersaw RolandTR808']) {
    for (const kinds of [undefined, ['song', 'edit'] as const]) {
      const theirs = await searchExamples(t.db, embedder, { userId: bob, query: q, kinds: kinds && [...kinds], limit: 10 });
      expect(theirs.filter((r) => r.kind === 'song' || r.kind === 'edit')).toEqual([]);
    }
  }
});

test('re-indexing a song replaces its old parts', async () => {
  const pid = '22222222-2222-2222-2222-222222222222';
  const layer = (i: number) => `  note("c${i} e${i}").s("sawtooth").lpf(${i}00).room(.3) /* ${'y'.repeat(300)} */`;
  const long = `stack(\n${[1, 2, 3, 4, 5, 6].map(layer).join(',\n')}\n)`;
  const first = await indexVersion(t.db, embedder, { ownerId: alice, projectId: pid, slug: 'long-one', code: long });
  expect(first.total).toBe(7);
  const second = await indexVersion(t.db, embedder, { ownerId: alice, projectId: pid, slug: 'long-one', code: 's("bd")' });
  expect(second).toMatchObject({ total: 1, removed: 6 });
  const rows = await t.db.query(`select source_ref, title from search_chunks where owner_id = $1 and features ->> 'projectId' = $2`, [alice, pid]);
  expect(rows.rows).toEqual([{ source_ref: `song:${pid}`, title: 'Your track "long-one"' }]);
  expect(await purgeProjectChunks(t.db, alice, pid)).toBe(1);
});

test('when embedding fails the chunk is stored without a vector, found by words, and the job retries', async () => {
  const broken: Embedder = { name: 'fake', dims: 768, embed: async () => { throw new Error('model missing'); } };
  const pid = '33333333-3333-3333-3333-333333333333';
  await expect(indexVersion(t.db, broken, { ownerId: alice, projectId: pid, projectName: 'Quuxly', code: 's("quuxly")' })).rejects.toBeInstanceOf(EmbeddingPendingError);
  const found = await searchExamples(t.db, broken, { userId: alice, query: 'quuxly' });
  expect(refs(found)).toEqual([`song:${pid}`]);
  expect(found[0].why).toContain('meaning search unavailable');
  expect(await embedMissing(t.db, embedder)).toBe(1);
  expect((await t.db.query(`select count(*)::int as n from search_chunks where embedding is null`)).rows[0].n).toBe(0);
  await purgeProjectChunks(t.db, alice, pid);
});

test('the same source_ref twice in one batch is refused', async () => {
  const c = { kind: 'song' as const, sourceRef: 'song:x', title: 't', content: 'c', features: {} };
  await expect(upsertChunks(t.db, embedder, { scope: 'private', ownerId: alice }, [c, c])).rejects.toThrow(/duplicate source_ref/);
});

test('re-indexing unchanged text embeds nothing', async () => {
  const code = 's("bd*4") // grumbly kick';
  const args = { ownerId: alice, projectId: '44444444-4444-4444-4444-444444444444', projectName: 'Steady', code };
  await indexVersion(t.db, embedder, args);
  const before = embedder.calls;
  expect(await indexVersion(t.db, embedder, args)).toMatchObject({ embedded: 0, removed: 0, failed: 0 });
  expect(embedder.calls).toBe(before);
  await purgeProjectChunks(t.db, alice, args.projectId);
});

test('only the asking user\'s chunks are searched: there are no public chunks', async () => {
  const hits = await searchExamples(t.db, embedder, { userId: bob, query: 'delay filter bass', limit: 10 });
  expect(hits).toEqual([]);
  expect((await t.db.query(`select count(*)::int as n from search_chunks where scope = 'public'`)).rows[0].n).toBe(0);
});

test('migration 003 deletes public rows and keeps private ones', async () => {
  await t.db.query(`insert into search_chunks (scope, owner_id, kind, source_ref, title, content, content_hash) values ('public', null, 'doc', 'doc:x', 'x', 'x', '\\x00')`);
  await t.db.query(readFileSync(new URL('../../migrations/003_drop_public_chunks.sql', import.meta.url), 'utf8'));
  expect((await t.db.query(`select count(*)::int as n from search_chunks where scope = 'public'`)).rows[0].n).toBe(0);
  expect((await t.db.query(`select count(*)::int as n from search_chunks where scope = 'private'`)).rows[0].n).toBeGreaterThan(0);
});

const hit = (kind: 'function' | 'doc', ref: string, title: string) => ({ kind, ref, title, source: `https://example.test/${ref} (AGPL-3.0, Strudel)`, content: `${title} text`, why: 'words x' });

test('bindSearch: reference results from the check service, the user\'s own from the private index, bound to one user', async () => {
  const calls: { query: string; limit: number; kinds: string[] }[] = [];
  const reference: ReferenceFn = async (query, opts) => { calls.push({ query, ...opts }); return [hit('function', 'function:jux', 'jux: Applies a function'), hit('doc', 'doc:learn/x#y', 'Page: Y')].filter((h) => opts.kinds.includes(h.kind)); };
  const mine = bindSearch(t.db, embedder, alice, reference);
  // a query that names a function: reference first
  const named = await mine({ query: 'how does jux work zorbflux' });
  expect(named.map((r) => r.sourceRef).slice(0, 2)).toEqual(['function:jux', expect.stringMatching(/^(song|proposal):/)]);
  expect(Object.keys(named[0]).sort()).toEqual(['content', 'kind', 'score', 'sounds', 'source', 'sourceRef', 'title', 'why']);
  expect(named[0]).toMatchObject({ kind: 'function', sounds: [], source: expect.stringContaining('AGPL-3.0') });
  // not naming one: the user's own first
  const plain = await mine({ query: 'zorbflux wobble' });
  expect(['song', 'edit']).toContain(plain[0].kind);
  expect(plain.some((r) => r.kind === 'function')).toBe(true);
  // kinds route to the right side only
  calls.length = 0;
  expect((await mine({ query: 'zorbflux', kinds: ['song', 'edit'] })).every((r) => r.kind === 'song' || r.kind === 'edit')).toBe(true);
  expect(calls).toEqual([]);
  const refOnly = await mine({ query: 'zorbflux', kinds: ['doc'] });
  expect(refOnly.map((r) => r.kind)).toEqual(['doc']);
  expect(calls).toEqual([{ query: 'zorbflux', limit: 5, kinds: ['doc'] }]);
  // limit applies to the merged list; a sounds filter skips the reference
  expect((await mine({ query: 'zorbflux', limit: 1 })).length).toBe(1);
  calls.length = 0;
  await mine({ query: 'zorbflux', sounds: ['supersaw'] });
  expect(calls).toEqual([]);
  // bob never sees alice's songs
  const bobs = await bindSearch(t.db, embedder, bob, reference)({ query: 'zorbflux' });
  expect(bobs.filter((r) => r.kind === 'song' || r.kind === 'edit')).toEqual([]);
});

test('bindSearch: a check service that is down costs the reference results, not the search', async () => {
  const down: ReferenceFn = async () => { throw new Error('check service unavailable'); };
  const r = await bindSearch(t.db, embedder, alice, down)({ query: 'zorbflux' });
  expect(r.length).toBeGreaterThan(0);
  expect(r.every((x) => x.kind === 'song' || x.kind === 'edit')).toBe(true);
});
