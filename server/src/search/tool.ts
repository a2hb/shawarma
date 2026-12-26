// The search_examples agent tool: input validation and the result text the model sees. The tool
// definition itself lives in ai/prompt.ts (SEARCH_TOOL); the agent calls deps.search with the parsed input.
import { MAX_LIMIT, SEARCH_KINDS, type SearchKind, type SearchResult } from './types';

export interface SearchToolInput {
  query: string;
  kinds?: SearchKind[];
  sounds?: string[];
  limit?: number;
}

/** Bound to the current user by the caller: `bindSearch(db, embedder, userId)`. */
export type SearchFn = (input: SearchToolInput) => Promise<SearchResult[]>;

export class SearchInputError extends Error {}

export function parseSearchInput(raw: unknown): SearchToolInput {
  if (!raw || typeof raw !== 'object') throw new SearchInputError('search_examples needs an object input');
  const { query, kinds, sounds, limit } = raw as Record<string, unknown>;
  if (typeof query !== 'string' || !query.trim()) throw new SearchInputError('search_examples needs a non-empty query string');
  const out: SearchToolInput = { query: query.trim().slice(0, 500) };
  if (kinds !== undefined) {
    if (!Array.isArray(kinds) || kinds.some((k) => !SEARCH_KINDS.includes(k as SearchKind)))
      throw new SearchInputError(`search_examples kinds must be a list of: ${SEARCH_KINDS.join(', ')}`);
    out.kinds = kinds as SearchKind[];
  }
  if (sounds !== undefined) {
    if (!Array.isArray(sounds) || sounds.some((s) => typeof s !== 'string')) throw new SearchInputError('search_examples sounds must be a list of strings');
    out.sounds = (sounds as string[]).slice(0, 20);
  }
  if (limit !== undefined) {
    if (typeof limit !== 'number' || !Number.isFinite(limit) || limit < 1) throw new SearchInputError(`search_examples limit must be a number from 1 to ${MAX_LIMIT}`);
    out.limit = Math.min(MAX_LIMIT, Math.floor(limit));
  }
  return out;
}

/** What the model sees: [{kind, title, source, content, sounds, why}]. */
export function formatSearchResults(results: SearchResult[]): string {
  if (!results.length) return 'No matching examples. Try other words, or drop the kinds/sounds filters.';
  return JSON.stringify(results.map(({ kind, title, source, content, sounds, why }) => ({ kind, title, source, content, sounds, why })));
}
