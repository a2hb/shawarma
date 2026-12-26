// How example search plugs into the running server: the jobs that index a user's saved songs and
// accepted changes, the calls the routes make to queue them, and the per-request search function the
// agent gets. Indexing always happens in the background job worker, so saving and chat never wait for it.
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Db, Queryable } from '../db';
import { enqueue, type JobHandlers } from '../jobs/queue';
import type { ProjectStore } from '../projects/store';
import type { Embedder } from './embedder';
import { FORGOT_ALL, learningEnabled } from './learning';
import type { EditOutcome } from './types';
import { EmbeddingPendingError, indexProposal, indexVersion, purgeProjectChunks, type IndexStats } from './indexer';
import { LocalEmbedder } from './localEmbedder';
import { DEFAULT_MODEL, MODELS, MODELS_DIR } from './models';
import { bindSearch, type ReferenceFn } from './index';
import type { SearchFn } from './tool';

export const INDEX_VERSION_JOB = 'index_version';
export const INDEX_PROPOSAL_JOB = 'index_proposal';

export interface SearchSetup {
  /** null: no local model on disk (or search turned off); search still works on words alone. */
  embedder: Embedder | null;
  /** Strudel reference search; defaults to the check service's /reference. */
  reference?: ReferenceFn;
}

/** The local model when its files are present (`pnpm --filter @shawarma/server shawarma fetch-model`), else null. */
export function localEmbedderIfPresent(env: NodeJS.ProcessEnv = process.env): Embedder | null {
  if (env.SHAWARMA_SEARCH === 'off') return null;
  const spec = MODELS[DEFAULT_MODEL];
  if (!existsSync(path.join(MODELS_DIR, spec.repo))) {
    console.warn(`example search: model ${spec.repo} is not in ${MODELS_DIR}; search uses words only. Fetch it with \`pnpm --filter @shawarma/server shawarma fetch-model\`.`);
    return null;
  }
  return new LocalEmbedder(DEFAULT_MODEL);
}

/**
 * Job payloads hold ids only: the jobs table is not cleaned, so no code, names or chat text goes in. The handler
 * reads the project when it runs, so a late or retried job indexes the newest code, and skips a project that is
 * deleted or in the trash.
 */
export interface IndexVersionJob { ownerId: string; projectId: string }
/** `outcome` is only a fallback for a proposal whose decision is not in the chat. */
export interface IndexProposalJob { ownerId: string; projectId: string; proposalId: string; outcome?: EditOutcome }

/** Job handlers for the background worker. Without an embedder the chunks are stored for word search. */
export function searchJobHandlers(db: Db, embedder: Embedder | null): JobHandlers {
  const e: Embedder = embedder ?? { name: 'none', dims: 768, embed: async () => { throw new Error('no embedding model on this server'); } };
  return {
    [INDEX_VERSION_JOB]: async (p) => { await runIndexVersion(db, e, p as IndexVersionJob).catch(ignoreWithoutModel(embedder)).catch(ignoreGoneOwner); },
    [INDEX_PROPOSAL_JOB]: async (p) => { await runIndexProposal(db, e, p as IndexProposalJob).catch(ignoreWithoutModel(embedder)).catch(ignoreGoneOwner); },
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface LiveProject { name: string; slug: string; code: string; codeRev: number }

/** The project when it is still the owner's and not in the trash; `lock` holds it (for share) until the transaction ends. */
async function liveProject(q: Queryable, owner: string, projectId: string, lock = false): Promise<LiveProject | null> {
  if (!UUID.test(owner ?? '') || !UUID.test(projectId ?? '')) return null;
  const r = await q.query<{ name: string; slug: string; code: string; code_rev: number }>(
    `select name, slug, code, code_rev from projects where id = $1 and owner_id = $2 and trashed_at is null${lock ? ' for share' : ''}`,
    [projectId, owner],
  );
  const p = r.rows[0];
  return p ? { name: p.name, slug: p.slug, code: p.code, codeRev: p.code_rev } : null;
}

// the person's row first, then the project's, as account deletion locks them (no deadlock with it)
const lockOwner = (q: Queryable, owner: string) => q.query<{ learn: boolean }>('select learn_from_decisions as learn from users where id = $1 for share', [owner]);

/** Tries when saves keep landing while the job embeds; after that, the newer save's own job indexes it. */
const VERSION_TRIES = 3;

/** index_version: (re)index the project's current code, unless a newer save or a delete lands first. */
export async function runIndexVersion(db: Db, embedder: Embedder, job: IndexVersionJob): Promise<IndexStats | null> {
  for (let i = 0; i < VERSION_TRIES; i++) {
    const p = await liveProject(db, job.ownerId, job.projectId);
    if (!p) return null;
    const stats = await indexVersion(db, embedder, { ownerId: job.ownerId, projectId: job.projectId, projectName: p.name, slug: p.slug, code: p.code }, async (q) => {
      if (!(await lockOwner(q, job.ownerId)).rowCount) return false;
      return (await liveProject(q, job.ownerId, job.projectId, true))?.codeRev === p.codeRev;
    });
    if (!stats.skipped) return stats;
  }
  return null;
}

const OUTCOMES = new Set<string>(['accepted', 'partial', 'rejected', 'reverted']);
type ChatRow = { role: string; body: Record<string, any>; created_at: Date };

/** index_proposal: index a decided proposal as the chat records it now; skipped when learning is off or it was forgotten. */
export async function runIndexProposal(db: Db, embedder: Embedder, job: IndexProposalJob): Promise<IndexStats | null> {
  const p = await liveProject(db, job.ownerId, job.projectId);
  if (!p || !(await learningEnabled(db, job.ownerId))) return null;
  const chat = (await db.query<ChatRow>('select role, body, created_at from chat_entries where project_id = $1 order by id', [job.projectId])).rows;
  const at = chat.findIndex((e) => e.role === 'proposal' && e.body.id === job.proposalId);
  const proposal = chat[at]?.body;
  if (!proposal?.baseCode || !proposal.code) return null;
  const request = chat.slice(0, at).reverse().find((e) => e.role === 'user')?.body.text ?? '';
  const decided = chat.slice(at + 1).reverse().find((e) => e.role === 'decision' && e.body.proposalId === job.proposalId);
  const d = decided?.body;
  const outcome: EditOutcome = !d ? job.outcome ?? 'accepted'
    : d.status === 'accepted' ? (typeof d.accepted === 'number' && typeof d.total === 'number' && d.accepted < d.total ? 'partial' : 'accepted')
      : OUTCOMES.has(d.status) ? d.status : job.outcome ?? 'rejected';
  // an accept saved the code as accepted (all of it, or part): that version's code
  let code: string = proposal.code;
  if (d?.status === 'accepted' && typeof d.versionId === 'string') {
    const seq = Number.parseInt(d.versionId, 10);
    const v = Number.isFinite(seq) ? (await db.query<{ code: string }>('select code from versions where project_id = $1 and seq = $2', [job.projectId, seq])).rows[0] : undefined;
    if (v) code = v.code;
  }
  const reason = typeof d?.reason === 'string' && d.reason.trim() ? d.reason.trim() : undefined;
  const decidedAt = (decided ?? chat[at]).created_at;
  const ref = `proposal:${job.proposalId}`;
  const stats = await indexProposal(db, embedder, {
    ownerId: job.ownerId, projectId: job.projectId, projectName: p.name, proposalId: job.proposalId,
    request, summary: Array.isArray(proposal.summary) ? proposal.summary : [], baseCode: proposal.baseCode, code, outcome, ...(reason ? { reason } : {}),
  }, async (q) => {
    const owner = (await lockOwner(q, job.ownerId)).rows[0];
    if (!owner?.learn || !(await liveProject(q, job.ownerId, job.projectId, true))) return false;
    const forgot = await q.query(
      `select 1 from search_forgotten where owner_id = $1 and source_ref = any($2) and forgotten_at >= $3`,
      [job.ownerId, [FORGOT_ALL, ref], decidedAt],
    );
    return !forgot.rowCount;
  });
  return stats.skipped ? null : stats;
}

// the account was deleted after the job was queued (e.g. the live check's throwaway account): nothing to index
const ignoreGoneOwner = (err: Error & { code?: string; constraint?: string }) => {
  if (err.code === '23503' && err.constraint === 'search_chunks_owner_id_fkey') return;
  throw err;
};

// without a model the rows are stored without vectors; retrying cannot help, so the job counts as done
const ignoreWithoutModel = (embedder: Embedder | null) => (err: Error) => {
  if (embedder || !(err instanceof EmbeddingPendingError)) throw err;
};

/**
 * Queue indexing of the project's current code (after a save or an accepted change). The job reads the code
 * when it runs (`_code` is not stored), so one waiting job covers any number of saves.
 */
export async function queueSongIndex(db: Db, store: ProjectStore, owner: string, slug: string, _code?: string): Promise<void> {
  const p = await store.info(owner, slug);
  const waiting = await db.query(
    `select 1 from jobs where kind = $1 and done_at is null and locked_at is null and attempts = 0 and payload ->> 'projectId' = $2 limit 1`,
    [INDEX_VERSION_JOB, p.id],
  );
  if (waiting.rowCount) return;
  const payload: IndexVersionJob = { ownerId: owner, projectId: p.id };
  await enqueue(db, INDEX_VERSION_JOB, payload);
}

/**
 * What the user decided about a proposal. Only `outcome` goes into the job, as a fallback: the reason and the
 * code as accepted are read from the decision the route records in the chat first.
 */
export interface ProposalDecision { outcome: EditOutcome; reason?: string; code?: string }

/**
 * Queue indexing of a decided proposal: the request that led to it, what the user did with it, its
 * changes and its summary. Skipped while the person has learning turned off (Settings).
 */
export async function queueProposalIndex(db: Db, store: ProjectStore, owner: string, slug: string, proposalId: string,
  decision: ProposalDecision = { outcome: 'accepted' }): Promise<void> {
  if (!(await learningEnabled(db, owner))) return;
  const chat = (await store.readChat(owner, slug)) as { role: string; id?: string; baseCode?: string; code?: string }[];
  const proposal = chat.find((e) => e.role === 'proposal' && e.id === proposalId);
  if (!proposal?.baseCode || !proposal.code) return;
  const p = await store.info(owner, slug);
  // the request, the reason and the code are read from the chat when the job runs (the decision is recorded there first)
  const payload: IndexProposalJob = { ownerId: owner, projectId: p.id, proposalId, outcome: decision.outcome };
  await enqueue(db, INDEX_PROPOSAL_JOB, payload);
}

/** The project's private chunks go when the project is deleted. */
export async function forgetProject(db: Db, owner: string, projectUuid: string): Promise<void> {
  await purgeProjectChunks(db, owner, projectUuid);
}

/** The agent's search_examples for one request. */
export function searchFor(db: Db, setup: SearchSetup, owner: string, opts: { decisions?: boolean } = {}): SearchFn {
  const search = bindSearch(db, setup.embedder, owner, setup.reference);
  if (opts.decisions !== false) return search;
  return async (input) => (await search(input)).filter((r) => r.kind !== 'edit');
}
