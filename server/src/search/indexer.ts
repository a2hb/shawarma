// Writes chunks into search_chunks: upsert by (scope, owner, source_ref), re-embedding only when the
// embedded text changed (content_hash). Chunks are the user's own: via the index jobs in wire.ts (queued on save / accept).
import { createHash } from 'node:crypto';
import { tx, type Db, type Queryable } from '../db';
import { editChunks } from './chunkers/edit';
import { songChunks } from './chunkers/song';
import type { Embedder } from './embedder';
import type { Chunk, EditOutcome } from './types';

export type Owner = { scope: 'private'; ownerId: string };

export interface IndexStats {
  total: number;
  /** Rows whose text changed or that were new (embedded now). */
  embedded: number;
  /** Rows whose text was unchanged (no embedding call). */
  unchanged: number;
  /** Rows removed because the source no longer has them. */
  removed: number;
  /** Rows stored without an embedding because the embedder failed (search still finds them by words). */
  failed: number;
  /** The guard said no: nothing was written. */
  skipped?: boolean;
}

/**
 * Runs first in the write transaction; false writes nothing. It can lock the rows it checks (for share), so
 * a delete, a forget or a newer save cannot happen between the check and the write.
 */
export type WriteGuard = (q: Queryable) => Promise<boolean>;

/** The text that is embedded and hashed: title and content. */
export const embedText = (c: Chunk) => `${c.title}\n${c.content}`;
// the model name is part of the hash, so switching models re-embeds everything on the next run
const hashOf = (c: Chunk, model: string) => createHash('sha256').update(`${model}\u0000${c.kind}\u0000${embedText(c)}`).digest();
export const toVector = (v: number[]) => `[${v.join(',')}]`;

const ownerId = (o: Owner) => (o.scope === 'private' ? o.ownerId : null);

/**
 * Upserts `chunks` for one owner. When `replace` is given, rows of that owner whose source_ref equals or
 * starts with `replace + '#'` and that are not in `chunks`
 * are deleted, so a re-indexed song loses parts it no longer has.
 */
export async function upsertChunks(db: Db, embedder: Embedder, owner: Owner, chunks: Chunk[], opts: { replace?: string; batchSize?: number; log?: (s: string) => void; guard?: WriteGuard } = {}): Promise<IndexStats> {
  const oid = ownerId(owner);
  const refs = chunks.map((c) => c.sourceRef);
  if (new Set(refs).size !== refs.length) throw new Error('duplicate source_ref in one indexing batch');
  const existing = new Map<string, { hash: Buffer; embedded: boolean }>();
  const rows = await db.query<{ source_ref: string; content_hash: Buffer; embedded: boolean }>(
    `select source_ref, content_hash, embedding is not null as embedded from search_chunks
      where scope = $1 and owner_id is not distinct from $2 and source_ref = any($3)`,
    [owner.scope, oid, refs],
  );
  for (const r of rows.rows) existing.set(r.source_ref, { hash: r.content_hash, embedded: r.embedded });

  const stats: IndexStats = { total: chunks.length, embedded: 0, unchanged: 0, removed: 0, failed: 0 };
  const todo: { c: Chunk; hash: Buffer }[] = [];
  const same: { c: Chunk; hash: Buffer }[] = [];
  for (const c of chunks) {
    const hash = hashOf(c, embedder.name);
    const prev = existing.get(c.sourceRef);
    (prev && prev.embedded && prev.hash.equals(hash) ? same : todo).push({ c, hash });
  }

  // embed outside the transaction (it can take a while); a failed batch is stored without vectors
  const vectors = new Map<string, number[] | null>();
  const size = opts.batchSize ?? 16;
  for (let i = 0; i < todo.length; i += size) {
    const batch = todo.slice(i, i + size);
    try {
      const vs = await embedder.embed(batch.map(({ c }) => embedText(c)), 'document');
      batch.forEach(({ c }, k) => vectors.set(c.sourceRef, vs[k]));
      stats.embedded += batch.length;
    } catch (e) {
      opts.log?.(`embedding failed for ${batch.length} chunks: ${(e as Error).message}`);
      batch.forEach(({ c }) => vectors.set(c.sourceRef, null));
      stats.failed += batch.length;
    }
    opts.log?.(`embedded ${Math.min(i + size, todo.length)}/${todo.length}`);
  }
  stats.unchanged = same.length;

  await tx(db, async (q) => {
    if (opts.guard && !(await opts.guard(q))) {
      stats.skipped = true;
      return;
    }
    for (const { c, hash } of todo) await writeRow(q, owner, c, hash, vectors.get(c.sourceRef) ?? null);
    for (const { c } of same) {
      // text unchanged: keep the vector, refresh the features (e.g. a new source link)
      await q.query(
        `update search_chunks set features = $4 where scope = $1 and owner_id is not distinct from $2 and source_ref = $3`,
        [owner.scope, oid, c.sourceRef, c.features],
      );
    }
    if (opts.replace) {
      const del = await q.query(
        `delete from search_chunks where scope = $1 and owner_id is not distinct from $2
           and (source_ref = $3 or starts_with(source_ref, $3 || '#')) and not (source_ref = any($4))`,
        [owner.scope, oid, opts.replace, refs],
      );
      stats.removed = del.rowCount ?? 0;
    }
  });
  return stats;
}

async function writeRow(q: Queryable, owner: Owner, c: Chunk, hash: Buffer, vec: number[] | null) {
  await q.query(
    `insert into search_chunks (scope, owner_id, kind, source_ref, title, content, features, content_hash, embedding)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9::vector)
     on conflict (scope, coalesce(owner_id, '00000000-0000-0000-0000-000000000000'::uuid), source_ref)
     do update set kind = excluded.kind, title = excluded.title, content = excluded.content, features = excluded.features,
                   content_hash = excluded.content_hash, embedding = excluded.embedding`,
    [owner.scope, ownerId(owner), c.kind, c.sourceRef, c.title, c.content, c.features, hash, vec ? toVector(vec) : null],
  );
}

/** What indexVersion indexes: the latest saved code of one project (the job reads it from the project, search/wire.ts). */
export interface IndexVersionPayload {
  ownerId: string;
  /** projects.id (uuid); chunks are keyed by it so a renamed slug keeps its chunks. */
  projectId: string;
  /** Shown to the assistant ("your song ..."); defaults to the slug or id. */
  projectName?: string;
  slug?: string;
  code: string;
  /** Sound names from the song inspection, when the caller has them. */
  sounds?: string[];
}

/** What indexProposal indexes: one decided proposal (the job reads it from the project's chat, search/wire.ts). */
export interface IndexProposalPayload {
  ownerId: string;
  projectId: string;
  projectName?: string;
  proposalId: string;
  /** The user's message that led to the proposal. */
  request: string;
  summary: string[];
  baseCode: string;
  /** The code as accepted (after any partial accept), or as proposed when it was rejected. */
  code: string;
  /** Default accepted (jobs queued before outcomes existed). */
  outcome?: EditOutcome;
  reason?: string;
}

/** Thrown after storing chunks without vectors, so the job queue retries the embedding later. */
export class EmbeddingPendingError extends Error {}

/** Job handler: (re)index the latest version of a song. Replaces that song's previous chunks. */
export async function indexVersion(db: Db, embedder: Embedder, p: IndexVersionPayload, guard?: WriteGuard): Promise<IndexStats> {
  const name = p.projectName ?? p.slug ?? p.projectId;
  const ref = `song:${p.projectId}`;
  const chunks = p.code.trim()
    ? songChunks(p.code, { kind: 'song', refBase: ref, title: `Your track "${name}"`, sounds: p.sounds, extra: { projectId: p.projectId, projectName: name } })
    : [];
  const stats = await upsertChunks(db, embedder, { scope: 'private', ownerId: p.ownerId }, chunks, { replace: ref, guard });
  if (stats.failed && !stats.skipped) throw new EmbeddingPendingError(`${stats.failed} chunks of ${ref} are waiting for embeddings`);
  return stats;
}

/** Job handler: index one decided proposal; a later decision about it replaces the earlier one. */
export async function indexProposal(db: Db, embedder: Embedder, p: IndexProposalPayload, guard?: WriteGuard): Promise<IndexStats> {
  const name = p.projectName ?? p.projectId;
  const chunks = editChunks({ proposalId: p.proposalId, request: p.request, summary: p.summary, baseCode: p.baseCode, code: p.code, projectName: name, outcome: p.outcome, reason: p.reason })
    .map((c) => ({ ...c, features: { ...c.features, projectId: p.projectId, projectName: name } }));
  const stats = await upsertChunks(db, embedder, { scope: 'private', ownerId: p.ownerId }, chunks, { replace: `proposal:${p.proposalId}`, guard });
  if (stats.failed && !stats.skipped) throw new EmbeddingPendingError(`${stats.failed} chunks of proposal ${p.proposalId} are waiting for embeddings`);
  return stats;
}

/** Removes a project's private chunks (song and edits), e.g. when it is deleted or trashed. */
export async function purgeProjectChunks(db: Db, ownerId: string, projectId: string): Promise<number> {
  const r = await db.query(
    `delete from search_chunks where scope = 'private' and owner_id = $1 and features ->> 'projectId' = $2`,
    [ownerId, projectId],
  );
  return r.rowCount ?? 0;
}

/** Fills in embeddings that failed earlier (rows with embedding = null), oldest first. */
export async function embedMissing(db: Db, embedder: Embedder, limit = 200): Promise<number> {
  const rows = await db.query<{ id: number; kind: Chunk['kind']; title: string; content: string }>(
    `select id, kind, title, content from search_chunks where embedding is null order by id limit $1`, [limit],
  );
  if (!rows.rows.length) return 0;
  const vs = await embedder.embed(rows.rows.map((r) => `${r.title}\n${r.content}`), 'document');
  for (let i = 0; i < rows.rows.length; i++) {
    await db.query(`update search_chunks set embedding = $2::vector where id = $1`, [rows.rows[i].id, toVector(vs[i])]);
  }
  return rows.rows.length;
}
