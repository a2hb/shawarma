// migrations/051_search_index_jobs.sql on data written by the old code: old index job payloads lose
// everything but ids, and chunks that late jobs wrote back for deleted or trashed tracks are removed.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from 'vitest';
import { MIGRATIONS_DIR } from '../db';
import { enqueue } from '../jobs/queue';
import { useKit } from '../testkit';
import { FakeEmbedder } from './embedder';
import { indexVersion } from './indexer';

const kit = useKit();

test('051 strips old index job payloads to ids and drops chunks of tracks that are gone or trashed', async () => {
  const { db, store, owner } = kit();
  await store.create(owner.id, 'Kept', 's("bd")');
  await store.create(owner.id, 'Binned', 's("hh")');
  const kept = (await store.info(owner.id, 'kept')).id;
  const binned = (await store.info(owner.id, 'binned')).id;
  await store.remove(owner.id, 'binned');
  const gone = '22222222-2222-2222-2222-222222222222';
  const e = new FakeEmbedder();
  for (const projectId of [kept, binned, gone]) await indexVersion(db, e, { ownerId: owner.id, projectId, projectName: 'x', code: 's("bd") // oldchunk' });
  await enqueue(db, 'index_version', { ownerId: owner.id, projectId: kept, projectName: 'Kept', slug: 'kept', code: 's("bd") // private code' });
  await enqueue(db, 'index_proposal', { ownerId: owner.id, projectId: kept, projectName: 'Kept', proposalId: 'p-1', request: 'my private request', summary: [], baseCode: 'a', code: 'b', outcome: 'rejected', reason: 'private reason' });
  await enqueue(db, 'send_email', { to: 'someone@example.com' });

  await db.query(await readFile(path.join(MIGRATIONS_DIR, '051_search_index_jobs.sql'), 'utf8'));

  const jobs = (await db.query<{ kind: string; payload: object }>(`select kind, payload from jobs order by id`)).rows;
  expect(jobs).toEqual([
    { kind: 'index_version', payload: { ownerId: owner.id, projectId: kept } },
    { kind: 'index_proposal', payload: { ownerId: owner.id, projectId: kept, proposalId: 'p-1', outcome: 'rejected' } },
    { kind: 'send_email', payload: { to: 'someone@example.com' } },
  ]);
  const left = (await db.query<{ p: string }>(`select distinct features ->> 'projectId' as p from search_chunks`)).rows.map((r) => r.p);
  expect(left).toEqual([kept]);
});
