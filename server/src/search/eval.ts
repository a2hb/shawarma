// Retrieval check: run the labelled queries against the check service's /reference and report
// recall@5 and MRR. Only queries that expect a function or doc count: example songs are no longer indexed.
import { readFile } from 'node:fs/promises';
import { reference } from '../check/client';
import { expandQuery } from './synonyms';

export interface EvalQuery { query: string; expect: string[] }
export interface EvalScore { recallAt5: number; mrr: number; ranks: (number | null)[] }

export async function loadQueries(file: string): Promise<EvalQuery[]> {
  return JSON.parse(await readFile(file, 'utf8')).queries;
}

const isReference = (ref: string) => ref.startsWith('function:') || ref.startsWith('doc:');

/** Keeps the expected function/doc refs; drops queries that have none left. */
export function referenceQueries(queries: EvalQuery[]): EvalQuery[] {
  return queries.map((q) => ({ ...q, expect: q.expect.filter(isReference) })).filter((q) => q.expect.length > 0);
}

/** recall@5: share of queries with an expected ref in the top 5; MRR: mean of 1/rank of the first hit (0 if none). */
export function score(ranked: string[][], queries: EvalQuery[]): EvalScore {
  const ranks = queries.map((q, i) => {
    const r = ranked[i].findIndex((ref) => q.expect.includes(ref));
    return r < 0 ? null : r + 1;
  });
  const n = queries.length || 1;
  return {
    recallAt5: ranks.filter((r) => r !== null && r <= 5).length / n,
    mrr: ranks.reduce<number>((s, r) => s + (r ? 1 / r : 0), 0) / n,
    ranks,
  };
}

/** Asks the check service (CHECK_SERVICE_URL) for the top 10 of each query, widened with synonyms as live search does. */
export async function runReferenceEval(queries: EvalQuery[], search: (q: string) => Promise<{ ref: string }[]> = (q) => reference(expandQuery(q), { limit: 10 })): Promise<EvalScore> {
  const ranked: string[][] = [];
  for (const q of queries) ranked.push((await search(q.query)).map((h) => h.ref));
  return score(ranked, queries);
}

export function formatReport(s: EvalScore, queries: EvalQuery[], verbose = false): string {
  const lines = [`${queries.length} queries: recall@5 ${(s.recallAt5 * 100).toFixed(1)}%, MRR ${s.mrr.toFixed(3)} (top 10, /reference)`];
  if (verbose) {
    lines.push('rank of the first expected result per query (- = not in top 10):');
    queries.forEach((q, i) => lines.push(`  ${q.query.slice(0, 60).padEnd(60)} ${s.ranks[i] ?? '-'}`));
  }
  return lines.join('\n');
}
