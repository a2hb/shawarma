// Text -> vector. The server only ever embeds in-house: LocalEmbedder runs an open model from
// server/models/ in a worker thread; FakeEmbedder is a deterministic stand-in for tests.
import { createHash } from 'node:crypto';

export const EMBEDDING_DIMS = 768;

export type EmbedKind = 'document' | 'query';

export interface Embedder {
  /** Short name recorded with results and eval output, e.g. 'jina-code' or 'fake'. */
  readonly name: string;
  readonly dims: number;
  /** One L2-normalised vector per text, in order. */
  embed(texts: string[], kind: EmbedKind): Promise<number[][]>;
  close?(): Promise<void>;
}

/** Lower-case word and code-identifier tokens (camelCase and dotted names are split too). */
export function tokens(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.match(/[\p{L}\p{N}_]+/gu) ?? []) {
    const w = raw.toLowerCase();
    if (w.length < 2 && !/\d/.test(w)) continue;
    out.push(w);
    const parts = raw.split(/(?<=[a-z])(?=[A-Z])|_/).map((p) => p.toLowerCase()).filter((p) => p.length > 1);
    if (parts.length > 1) out.push(...parts);
  }
  return out;
}

export function l2normalise(v: number[]): number[] {
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return n > 0 ? v.map((x) => x / n) : v;
}

/**
 * Deterministic hashed bag-of-words vectors: each token adds +-1 to two hashed dimensions. Texts sharing
 * words point the same way, so ranking tests mean something without loading a model.
 */
export class FakeEmbedder implements Embedder {
  readonly name = 'fake';
  readonly dims = EMBEDDING_DIMS;
  calls = 0;
  async embed(texts: string[]): Promise<number[][]> {
    this.calls++;
    return texts.map((t) => {
      const v = new Array<number>(this.dims).fill(0);
      for (const tok of tokens(t)) {
        const h = createHash('sha1').update(tok).digest();
        for (let k = 0; k < 2; k++) {
          const dim = h.readUInt16BE(k * 4) % this.dims;
          v[dim] += h[k * 4 + 2] & 1 ? 1 : -1;
        }
      }
      if (!v.some(Boolean)) v[0] = 1;
      return l2normalise(v);
    });
  }
}
