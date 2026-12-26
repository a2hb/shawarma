// LocalEmbedder: an open embedding model (default jina-embeddings-v2-base-code, int8 ONNX) run in-house
// with transformers.js inside a worker_thread, so embedding never blocks the server's event loop.
// Model files come only from server/models/ (see models.ts / `fetch-model`); nothing goes over the network.
import { existsSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { EMBEDDING_DIMS, type EmbedKind, type Embedder } from './embedder';
import { DEFAULT_MODEL, MODELS, MODELS_DIR, modelDir, type ModelKey, type ModelSpec } from './models';

type Pending = { resolve: (v: number[][]) => void; reject: (e: Error) => void };

export interface LocalEmbedderOptions {
  /** Folder holding <repo>/... model files; default server/models (or SHAWARMA_MODELS_DIR). */
  root?: string;
  /** Texts per forward pass. Default 1: no padding, so faster on CPU and about half the peak memory of 8. */
  batchSize?: number;
  /** ONNX Runtime intra-op threads; default: ONNX Runtime's choice. */
  threads?: number;
}

export class LocalEmbedder implements Embedder {
  readonly name: ModelKey;
  readonly dims = EMBEDDING_DIMS;
  private readonly spec: ModelSpec;
  private readonly root: string;
  private readonly batchSize: number;
  private readonly threads?: number;
  private worker: Worker | null = null;
  private nextId = 0;
  private readonly pending = new Map<number, Pending>();

  constructor(model: ModelKey = DEFAULT_MODEL, opts: LocalEmbedderOptions = {}) {
    this.name = model;
    this.spec = MODELS[model];
    this.root = opts.root ?? MODELS_DIR;
    this.batchSize = opts.batchSize ?? 1;
    this.threads = opts.threads;
  }

  /** True when the model's files are in place (not hash-checked; `fetch-model` does that). */
  available(): boolean {
    return Object.keys(this.spec.files).every((f) => existsSync(`${modelDir(this.spec, this.root)}/${f}`));
  }

  async embed(texts: string[], kind: EmbedKind): Promise<number[][]> {
    if (texts.length === 0) return [];
    if (!this.available()) throw new Error(`The ${this.spec.repo} model is not in ${this.root}. Run \`pnpm --filter @shawarma/server shawarma fetch-model\` once.`);
    const prefix = kind === 'query' ? this.spec.queryPrefix : this.spec.documentPrefix;
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += this.batchSize) {
      out.push(...(await this.request(texts.slice(i, i + this.batchSize).map((t) => prefix + t))));
    }
    return out;
  }

  async close(): Promise<void> {
    const w = this.worker;
    this.worker = null;
    if (w) await w.terminate();
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('./embed-worker.mjs', import.meta.url), {
      workerData: { root: this.root, repo: this.spec.repo, dtype: this.spec.dtype, threads: this.threads },
    });
    w.on('message', (m: { id: number; vectors?: number[][]; error?: string }) => {
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (this.pending.size === 0) w.unref();
      if (m.error) p.reject(new Error(`embedding failed: ${m.error}`));
      else p.resolve(m.vectors!);
    });
    const fail = (e: Error) => {
      if (this.worker === w) this.worker = null;
      for (const p of this.pending.values()) p.reject(e);
      this.pending.clear();
    };
    w.on('error', fail);
    w.on('exit', (code) => fail(new Error(`embedding worker exited (${code})`)));
    w.unref();
    this.worker = w;
    return w;
  }

  private request(texts: string[]): Promise<number[][]> {
    const w = this.ensureWorker();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      w.ref();
      w.postMessage({ id, texts });
    });
  }
}
