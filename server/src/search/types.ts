// Shapes shared by the chunkers, the indexer and search.

/** What the platform indexes itself: the user's own songs and accepted edits. */
export type ChunkKind = 'song' | 'edit';
export const CHUNK_KINDS: readonly ChunkKind[] = ['song', 'edit'];

/** What search_examples can return: the Strudel reference (function, doc: from the check service) and the user's chunks. */
export type SearchKind = 'function' | 'doc' | ChunkKind;
export const SEARCH_KINDS: readonly SearchKind[] = ['function', 'doc', 'song', 'edit'];

/** Chunk content stays near this many characters, so 5-10 results are about 2k tokens. */
export const MAX_CHUNK_CHARS = 1500;

/** Results per search: default and most. */
export const DEFAULT_LIMIT = 5;
export const MAX_LIMIT = 10;

export interface ChunkFeatures {
  /** Sound names the chunk plays (base names: "bd", "sawtooth", "gm_piano"). */
  sounds?: string[];
  /** Sample banks (.bank("RolandTR909")). */
  banks?: string[];
  /** Cycles per second when the code sets a tempo. */
  cps?: number;
  /** arrange() section labels. */
  sections?: string[];
  /** Function and method names the code calls. */
  functions?: string[];
  /** The project they come from (to purge them with the project) and its name. */
  projectId?: string;
  projectName?: string;
  /** Edits only: what the user did with the proposal, and the reason they gave (if any). */
  outcome?: EditOutcome;
  reason?: string;
}

/** What the user did with one of Shawarma's proposals. */
export type EditOutcome = 'accepted' | 'partial' | 'rejected' | 'reverted';

export interface Chunk {
  kind: ChunkKind;
  /** Unique per (scope, owner): e.g. 'proposal:<id>', 'song:<project id>#layer-2'. */
  sourceRef: string;
  title: string;
  content: string;
  features: ChunkFeatures;
}

export interface SearchResult {
  kind: SearchKind;
  title: string;
  /** Where it came from: a link for the Strudel reference, "your song ..." / "your accepted edit ..." for the user's chunks. */
  source: string;
  sourceRef: string;
  content: string;
  sounds: string[];
  /** Why it matched, in a few words (which ranker found it and on which words). */
  why: string;
  score: number;
}
