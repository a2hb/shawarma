// Hybrid search over the user's own songs and decided edits: up to 30 candidates by vector
// similarity and up to 30 by full-text match, merged with reciprocal rank fusion. Exact filters (kinds,
// sounds) apply before ranking; chunks come only from the asking user. Strudel's own reference is not
// here: it is searched in the check service (see index.ts bindSearch).
import { tx, type Db } from '../db';
import { tokens, type Embedder } from './embedder';
import { toVector } from './indexer';
import { CHUNK_KINDS, DEFAULT_LIMIT, MAX_LIMIT, type ChunkFeatures, type ChunkKind, type SearchResult } from './types';

export const CANDIDATES = 30;
export const RRF_K = 60;

export interface SearchQuery {
  userId: string;
  query: string;
  kinds?: ChunkKind[];
  sounds?: string[];
  limit?: number;
}

const STOP = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with', 'how', 'do', 'does', 'i', 'my', 'is', 'it', 'me', 'make', 'use', 'using', 'what', 'can', 'like', 'some', 'that', 'this', 'by', 'at', 'be', 'from', 'into']);

/** The query's search words (stop words dropped). */
export function queryWords(query: string): string[] {
  return [...new Set(tokens(query).filter((w) => !STOP.has(w)))];
}

/** A tsquery matching any of the words; a plural also matches its singular as a prefix. */
export function toTsQuery(words: string[]): string | null {
  const terms = new Set<string>();
  for (const w of words) {
    const clean = w.replace(/[^\p{L}\p{N}_]/gu, '');
    if (!clean) continue;
    terms.add(`'${clean}'`);
    if (clean.length > 3 && clean.endsWith('s')) terms.add(`'${clean.slice(0, -1)}':*`);
  }
  return terms.size ? [...terms].join(' | ') : null;
}

/** Reciprocal rank fusion of ranked id lists: score = sum of 1 / (k + rank), rank from 1. */
export function rrf<T>(lists: T[][], k = RRF_K): { id: T; score: number; ranks: (number | null)[] }[] {
  const by = new Map<T, { id: T; score: number; ranks: (number | null)[] }>();
  lists.forEach((list, li) => list.forEach((id, i) => {
    let e = by.get(id);
    if (!e) { e = { id, score: 0, ranks: lists.map(() => null) }; by.set(id, e); }
    e.score += 1 / (k + i + 1);
    e.ranks[li] = i + 1;
  }));
  return [...by.values()].sort((a, b) => b.score - a.score);
}

type Row = { id: number; kind: ChunkKind; source_ref: string; title: string; content: string; features: ChunkFeatures };

function sourceOf(r: Row): string {
  const name = r.features.projectName ? `"${r.features.projectName}"` : 'one of your tracks';
  if (r.kind !== 'edit') return `your track ${name}`;
  const did = { accepted: 'accepted', partial: 'partly accepted', rejected: 'rejected', reverted: 'reverted' }[r.features.outcome ?? 'accepted'];
  return `an edit the user ${did} in ${name}${r.features.reason ? ` (their reason: ${r.features.reason})` : ''}`;
}

export async function searchExamples(db: Db, embedder: Embedder | null, q: SearchQuery): Promise<SearchResult[]> {
  const limit = Math.max(1, Math.min(MAX_LIMIT, Math.floor(q.limit ?? DEFAULT_LIMIT)));
  const kinds = q.kinds?.length ? q.kinds.filter((k) => CHUNK_KINDS.includes(k)) : null;
  const sounds = q.sounds?.length ? q.sounds.map((s) => s.trim()).filter(Boolean) : null;
  const query = q.query.trim();
  if (!query) return [];
  // the filters every candidate query shares: $1 user, $2 kinds, $3 sounds
  const where = `owner_id = $1::uuid
    and ($2::text[] is null or kind = any($2::text[]))
    and ($3::text[] is null or features -> 'sounds' ?| $3::text[])`;
  const base = [q.userId, kinds, sounds];

  let vectorIds: number[] = [];
  let vectorNote: string | null = null;
  if (embedder) {
    try {
      const [v] = await embedder.embed([query], 'query');
      // filtered HNSW scans keep going until enough rows pass the filters (pgvector >= 0.8)
      vectorIds = await tx(db, async (c) => {
        await c.query(`set local hnsw.iterative_scan = relaxed_order`);
        await c.query(`set local hnsw.ef_search = 100`);
        const r = await c.query<{ id: number }>(
          `with c as materialized (
             select id, embedding <=> $4::vector as d from search_chunks
              where ${where} and embedding is not null order by d limit ${CANDIDATES})
           select id from c order by d`,
          [...base, toVector(v)],
        );
        return r.rows.map((x) => x.id);
      });
    } catch (e) {
      vectorNote = `meaning search unavailable (${(e as Error).message.slice(0, 80)})`;
    }
  }

  const words = queryWords(query);
  const ts = toTsQuery(words);
  let textIds: number[] = [];
  if (ts) {
    const r = await db.query<{ id: number }>(
      // the tsv index finds the matches; ranking weighs words in the title above words in the content
      `select id from search_chunks where ${where} and tsv @@ to_tsquery('simple', $4)
        order by ts_rank_cd(setweight(to_tsvector('simple', title), 'A') || setweight(to_tsvector('simple', content), 'D'),
                            to_tsquery('simple', $4), 1) desc, id
        limit ${CANDIDATES}`,
      [...base, ts],
    );
    textIds = r.rows.map((x) => x.id);
  }

  const fused = rrf([vectorIds, textIds]).slice(0, limit);
  if (!fused.length) return [];
  const rows = await db.query<Row>(
    `select id, kind, source_ref, title, content, features from search_chunks where id = any($1) and owner_id = $2::uuid`,
    [fused.map((f) => f.id), q.userId],
  );
  const byId = new Map(rows.rows.map((r) => [r.id, r]));
  return fused.flatMap((f) => {
    const r = byId.get(f.id);
    if (!r) return [];
    const why: string[] = [];
    if (f.ranks[0]) why.push(`similar meaning (#${f.ranks[0]})`);
    if (f.ranks[1]) {
      const hay = new Set(tokens(`${r.title} ${r.content}`));
      const hit = words.filter((w) => hay.has(w) || (w.length > 3 && w.endsWith('s') && [...hay].some((h) => h.startsWith(w.slice(0, -1)))));
      why.push(`words ${hit.length ? hit.join(', ') : 'matched'} (#${f.ranks[1]})`);
    }
    if (sounds) why.push(`uses ${sounds.filter((s) => r.features.sounds?.includes(s)).join(', ')}`);
    if (vectorNote) why.push(vectorNote);
    return [{
      kind: r.kind,
      title: r.title,
      source: sourceOf(r),
      sourceRef: r.source_ref,
      content: r.content,
      sounds: r.features.sounds ?? [],
      why: why.join('; '),
      score: Number(f.score.toFixed(5)),
    }];
  });
}
