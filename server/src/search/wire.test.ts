import { expect, test } from 'vitest';
import { runOnce } from '../jobs/queue';
import { useKit } from '../testkit';
import { FakeEmbedder } from './embedder';
import { forgetDecision, forgetDecisions, rememberedDecisions, setLearning } from './learning';
import { INDEX_PROPOSAL_JOB, INDEX_VERSION_JOB, forgetProject, queueProposalIndex, queueSongIndex, searchFor, searchJobHandlers } from './wire';

const kit = useKit();

test('a saved song and an accepted change are queued, indexed in the background, and found by their owner only', async () => {
  const { db, store, owner } = kit();
  const embedder = new FakeEmbedder();
  await store.create(owner.id, 'Night bus', 's("bd*4")');
  await store.appendChat(owner.id, 'night-bus', { role: 'user', text: 'add a quorbly shaker' });
  await store.appendChat(owner.id, 'night-bus', { role: 'proposal', id: 'p-1', baseCode: 's("bd*4")\n', code: 's("bd*4")\ns("~ shaker")\n', summary: ['quorbly shaker on the offbeat'] });

  await store.saveVersion(owner.id, 'night-bus', 'stack(s("bd*4"), note("c2").s("supersaw")) // zindle bass', 'manual', 'save');
  await queueSongIndex(db, store, owner.id, 'night-bus', 'stack(s("bd*4"), note("c2").s("supersaw")) // zindle bass');
  await queueProposalIndex(db, store, owner.id, 'night-bus', 'p-1');
  const kinds = (await db.query(`select kind from jobs order by id`)).rows.map((r) => r.kind);
  expect(kinds).toEqual([INDEX_VERSION_JOB, INDEX_PROPOSAL_JOB]);

  const handlers = searchJobHandlers(db, embedder);
  while (await runOnce(db, handlers)) { /* drain */ }

  const search = searchFor(db, { embedder, reference: async () => [] }, owner.id);
  expect((await search({ query: 'zindle bass', kinds: ['song'] })).length).toBeGreaterThan(0);
  expect((await search({ query: 'quorbly shaker', kinds: ['edit'] })).length).toBeGreaterThan(0);

  const other = (await db.query<{ id: string }>(`insert into users (email) values ('other@example.com') returning id`)).rows[0].id;
  expect(await searchFor(db, { embedder, reference: async () => [] }, other)({ query: 'zindle bass', kinds: ['song'] })).toEqual([]);

  const p = await store.info(owner.id, 'night-bus');
  await forgetProject(db, owner.id, p.id);
  expect(await search({ query: 'zindle bass', kinds: ['song'] })).toEqual([]);
});

test('without a local model, songs are still indexed for word search and the job does not retry forever', async () => {
  const { db, store, owner } = kit();
  await store.create(owner.id, 'Plain', 's("hh*8")');
  await store.saveVersion(owner.id, 'plain', 's("hh*8") // vimbly hats', 'manual', 'save');
  await queueSongIndex(db, store, owner.id, 'plain', 's("hh*8") // vimbly hats');
  while (await runOnce(db, searchJobHandlers(db, null))) { /* drain */ }
  expect((await db.query(`select count(*)::int as n from jobs where done_at is null`)).rows[0].n).toBe(0);
  expect((await searchFor(db, { embedder: null, reference: async () => [] }, owner.id)({ query: 'vimbly hats', kinds: ['song'] })).length).toBeGreaterThan(0);
});

test('a song saved just before its account is deleted: the index job ends quietly, with no error and no retry', async () => {
  const { db, store, owner } = kit();
  await store.create(owner.id, 'Last', 's("bd*2")');
  await store.appendChat(owner.id, 'last', { role: 'user', text: 'add a shaker' });
  await store.appendChat(owner.id, 'last', { role: 'proposal', id: 'p-9', baseCode: 's("bd*2")\n', code: 's("bd*2, shaker")\n', summary: ['shaker'] });
  await queueSongIndex(db, store, owner.id, 'last', 's("bd*2") // last song');
  await queueProposalIndex(db, store, owner.id, 'last', 'p-9');
  await db.query(`delete from users where id = $1`, [owner.id]);
  const errors: string[] = [];
  while (await runOnce(db, searchJobHandlers(db, new FakeEmbedder()), { onError: (_j, e) => errors.push(e.message) })) { /* drain */ }
  expect(errors).toEqual([]);
  expect((await db.query(`select count(*)::int as n from jobs where done_at is null`)).rows[0].n).toBe(0);
  expect((await db.query(`select count(*)::int as n from search_chunks where owner_id = $1`, [owner.id])).rows[0].n).toBe(0);
});

// ---- index jobs carry only ids and read the project when they run ----

const drain = async (db: ReturnType<typeof kit>['db'], embedder: FakeEmbedder | null = new FakeEmbedder()) => {
  while (await runOnce(db, searchJobHandlers(db, embedder))) { /* drain */ }
};
const chunkCount = async (db: ReturnType<typeof kit>['db'], where: string, args: unknown[] = []) =>
  (await db.query<{ n: number }>(`select count(*)::int as n from search_chunks where ${where}`, args)).rows[0].n;

/** A song with one proposal the user then decided about, the way the routes record it. */
async function decidedSong(k: ReturnType<typeof kit>, decision: Record<string, unknown> = { status: 'rejected', reason: 'too loud, private note' }) {
  const { db, store, owner } = k;
  await store.create(owner.id, 'Secret', 's("bd*4") // plinkwash');
  await store.appendChat(owner.id, 'secret', { role: 'user', text: 'add my private glorbic shaker' });
  await store.appendChat(owner.id, 'secret', { role: 'proposal', id: 'p-1', baseCode: 's("bd*4")\n', code: 's("bd*4")\ns("~ shaker")\n', summary: ['glorbic shaker'] });
  await store.appendChat(owner.id, 'secret', { role: 'decision', proposalId: 'p-1', ...decision });
  await queueSongIndex(db, store, owner.id, 'secret', 's("bd*4") // plinkwash');
  await queueProposalIndex(db, store, owner.id, 'secret', 'p-1', { outcome: decision.status as 'rejected', reason: decision.reason as string });
  return (await store.info(owner.id, 'secret')).id;
}

test('index job payloads hold only ids: no code, project name, request or reason', async () => {
  const k = kit();
  await decidedSong(k);
  const payloads = (await k.db.query<{ payload: object }>(`select payload from jobs order by id`)).rows.map((r) => r.payload);
  expect(payloads).toHaveLength(2);
  for (const p of payloads) {
    expect(Object.keys(p).sort()).toEqual(expect.arrayContaining(['ownerId', 'projectId']));
    for (const key of Object.keys(p)) expect(['ownerId', 'projectId', 'proposalId', 'outcome']).toContain(key);
    expect(JSON.stringify(p)).not.toMatch(/plinkwash|glorbic|private note|Secret/);
  }
  // the job still indexes what the user wrote, read from the project when it runs
  await drain(k.db);
  const [edit] = (await k.db.query<{ content: string }>(`select content from search_chunks where kind = 'edit'`)).rows;
  expect(edit.content).toContain('Reason: too loud, private note');
  expect(await chunkCount(k.db, `kind = 'song' and content like '%plinkwash%'`)).toBe(1);
});

test('a job queued before the track is deleted does not bring its chunks back', async () => {
  const k = kit();
  const uuid = await decidedSong(k);
  await k.store.remove(k.owner.id, 'secret');
  await forgetProject(k.db, k.owner.id, uuid);
  await drain(k.db);
  expect(await chunkCount(k.db, `features ->> 'projectId' = $1`, [uuid])).toBe(0);
  expect((await k.db.query(`select count(*)::int as n from jobs where done_at is null`)).rows[0].n).toBe(0);
});

test('a job queued before "Forget what it learned" (all, or this one) does not bring the decision back', async () => {
  for (const forget of [() => forgetDecisions, () => (db: any, owner: string) => forgetDecision(db, owner, 'proposal:p-1')]) {
    const k = kit();
    await k.db.query('truncate users, jobs, search_chunks cascade');
    const owner = (await k.db.query<{ id: string }>(`insert into users (email) values ('f@example.com') returning id`)).rows[0].id;
    const kk = { ...k, owner: { ...k.owner, id: owner } };
    await decidedSong(kk);
    await forget()(k.db, owner);
    await drain(k.db);
    expect(await rememberedDecisions(k.db, owner)).toBe(0);
    // a decision made after forgetting is learned again
    await k.store.appendChat(owner, 'secret', { role: 'decision', proposalId: 'p-1', status: 'reverted' });
    await queueProposalIndex(k.db, k.store, owner, 'secret', 'p-1', { outcome: 'reverted' });
    await drain(k.db);
    expect(await rememberedDecisions(k.db, owner)).toBe(1);
  }
});

test('learning turned off after the job was queued: the decision is not remembered', async () => {
  const k = kit();
  await decidedSong(k);
  await setLearning(k.db, k.owner.id, false);
  await drain(k.db);
  expect(await rememberedDecisions(k.db, k.owner.id)).toBe(0);
});

test('a retried old index job never writes an older version over the newer index', async () => {
  const { db, store, owner } = kit();
  await store.create(owner.id, 'Tune', 's("bd")');
  // v1 is saved; its job fails to embed and waits for a retry
  await store.saveVersion(owner.id, 'tune', 's("bd") // firstwobble', 'manual', 'v1');
  await queueSongIndex(db, store, owner.id, 'tune', 's("bd") // firstwobble');
  const failing: FakeEmbedder = Object.assign(new FakeEmbedder(), { embed: async () => { throw new Error('worker died'); } });
  await runOnce(db, searchJobHandlers(db, failing), { onError: () => {} });
  // v2 is saved and indexed
  await store.saveVersion(owner.id, 'tune', 's("hh") // secondshimmer', 'manual', 'v2');
  await queueSongIndex(db, store, owner.id, 'tune', 's("hh") // secondshimmer');
  await db.query(`update jobs set run_after = now() + interval '1 hour' where attempts > 0`);
  await drain(db);
  // now the old job's retry runs
  await db.query(`update jobs set run_after = now() where done_at is null`);
  await drain(db);
  expect(await chunkCount(db, `content like '%secondshimmer%'`)).toBe(1);
  expect(await chunkCount(db, `content like '%firstwobble%'`)).toBe(0);
});

test('a save that lands while a job is embedding: the job indexes the newest code, not what it read first', async () => {
  const { db, store, owner } = kit();
  await store.create(owner.id, 'Race', 's("bd") // oldzap');
  await queueSongIndex(db, store, owner.id, 'race', 's("bd") // oldzap');
  const inner = new FakeEmbedder();
  let saved = false;
  const racing: FakeEmbedder = Object.assign(new FakeEmbedder(), {
    embed: async (texts: string[]) => {
      if (!saved) { saved = true; await store.saveVersion(owner.id, 'race', 's("cp") // newzap', 'manual', 'v2'); }
      return inner.embed(texts);
    },
  });
  while (await runOnce(db, searchJobHandlers(db, racing))) { /* drain */ }
  expect(await chunkCount(db, `content like '%newzap%'`)).toBe(1);
  expect(await chunkCount(db, `content like '%oldzap%'`)).toBe(0);
});

test('saves in a row while the worker is busy queue one index job, not one per save', async () => {
  const { db, store, owner } = kit();
  await store.create(owner.id, 'Busy', 's("bd")');
  for (let i = 0; i < 5; i++) await queueSongIndex(db, store, owner.id, 'busy', `s("bd") // v${i}`);
  expect((await db.query(`select count(*)::int as n from jobs where kind = $1`, [INDEX_VERSION_JOB])).rows[0].n).toBe(1);
});
