// Example search: public entry points for the integrator.
import { reference as checkReference, type ReferenceHit } from '../check/client';
import type { Db } from '../db';
import type { Embedder } from './embedder';
import { queryWords, searchExamples } from './search';
import { expandQuery } from './synonyms';
import type { SearchFn } from './tool';
import { SEARCH_KINDS, DEFAULT_LIMIT, MAX_LIMIT, type ChunkKind, type SearchKind, type SearchResult } from './types';

export { FakeEmbedder, EMBEDDING_DIMS, type Embedder, type EmbedKind } from './embedder';
export { LocalEmbedder, type LocalEmbedderOptions } from './localEmbedder';
export { DEFAULT_MODEL, MODELS, MODELS_DIR, fetchModel, verifyModel, type ModelKey, type ModelSpec } from './models';
export {
  embedMissing, EmbeddingPendingError, indexProposal, indexVersion, purgeProjectChunks, upsertChunks,
  type IndexProposalPayload, type IndexStats, type IndexVersionPayload,
} from './indexer';
export { searchExamples, rrf, type SearchQuery } from './search';
export { formatSearchResults, parseSearchInput, SearchInputError, type SearchFn, type SearchToolInput } from './tool';
export type { Chunk, ChunkFeatures, ChunkKind, SearchKind, SearchResult } from './types';

/** Strudel's reference search: the check service's /reference. */
export type ReferenceFn = (query: string, opts: { limit: number; kinds: ('function' | 'doc')[] }) => Promise<ReferenceHit[]>;

function fromReference(h: ReferenceHit, i: number): SearchResult {
  return { kind: h.kind, title: h.title, source: h.source, sourceRef: h.ref, content: h.content, sounds: [], why: h.why, score: Number((1 / (60 + i + 1)).toFixed(5)) };
}

/** Does the query name the function of the top reference hit ("how does .jux work", "delayfeedback")? */
function namesFunction(query: string, hits: ReferenceHit[]): boolean {
  const top = hits[0];
  if (!top || top.kind !== 'function') return false;
  return queryWords(query).includes(top.title.split(':')[0].toLowerCase());
}

/**
 * deps.search for runAgent, bound to the signed-in user. Function and doc results come from the check
 * service (Strudel's AGPL reference lives only there); song and edit results come from the user's own
 * private index. The two lists are interleaved, reference first when the query names a function, else
 * the user's own first. A check service that is down costs the reference results, not the search.
 */
export function bindSearch(db: Db, embedder: Embedder | null, userId: string, reference: ReferenceFn = checkReference): SearchFn {
  return async (input) => {
    const limit = Math.max(1, Math.min(MAX_LIMIT, Math.floor(input.limit ?? DEFAULT_LIMIT)));
    const kinds: SearchKind[] = input.kinds?.length ? input.kinds : [...SEARCH_KINDS];
    const refKinds = kinds.filter((k): k is 'function' | 'doc' => k === 'function' || k === 'doc');
    const ownKinds = kinds.filter((k): k is ChunkKind => k === 'song' || k === 'edit');
    // the reference has no sound names to filter on
    const wantRef = refKinds.length > 0 && !input.sounds?.length;

    const [refHits, own] = await Promise.all([
      wantRef ? reference(expandQuery(input.query), { limit, kinds: refKinds }).catch(() => [] as ReferenceHit[]) : Promise.resolve([] as ReferenceHit[]),
      ownKinds.length ? searchExamples(db, embedder, { userId, query: input.query, kinds: ownKinds, sounds: input.sounds, limit }) : Promise.resolve([] as SearchResult[]),
    ]);
    const ref = refHits.map(fromReference);
    const [first, second] = namesFunction(input.query, refHits) ? [ref, own] : [own, ref];
    const merged: SearchResult[] = [];
    for (let i = 0; merged.length < limit && (i < first.length || i < second.length); i++) {
      if (i < first.length) merged.push(first[i]);
      if (merged.length < limit && i < second.length) merged.push(second[i]);
    }
    return merged;
  };
}
