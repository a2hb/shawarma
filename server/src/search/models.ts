// The open embedding models Shawarma runs in-house, pinned to a Hugging Face revision.
// `fetch-model` downloads exactly these files once (build step) and checks each against the SHA-256 in
// models.manifest.json; at run time the files are only ever read from server/models/ (git-ignored).
// On disk: jina-embeddings-v2-base-code 163 MB, nomic-embed-text-v1.5 145 MB (int8 ONNX + tokenizer).
// Measured on an M-series Mac: about 0.7 GB resident for the process with the model loaded, 1.2 GB peak
// while embedding ~1500-char chunks; ~5 ms per query, ~28 ms per chunk.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import manifest from './models.manifest.json' with { type: 'json' };

export type ModelKey = 'jina-code' | 'nomic-text';

export interface ModelSpec {
  key: ModelKey;
  /** Hugging Face repo id; also the folder under server/models/ (the transformers.js local layout). */
  repo: string;
  revision: string;
  /** transformers.js dtype: 'q8' loads onnx/model_quantized.onnx (int8 weights). */
  dtype: 'q8';
  /** Prefixes some models were trained with (nomic needs them; jina does not). */
  queryPrefix: string;
  documentPrefix: string;
  /** Inputs longer than this many tokens are cut; chunks are ~1500 chars so this is never reached in practice. */
  maxTokens: number;
  /** Relative file path -> expected size and SHA-256 (hex). */
  files: Record<string, { size: number; sha256: string }>;
}

export const MODELS_DIR = process.env.SHAWARMA_MODELS_DIR
  ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '../../models');

export const MODELS: Record<ModelKey, ModelSpec> = {
  'jina-code': { key: 'jina-code', dtype: 'q8', queryPrefix: '', documentPrefix: '', maxTokens: 1024, ...manifest['jina-code'] },
  'nomic-text': {
    key: 'nomic-text', dtype: 'q8', queryPrefix: 'search_query: ', documentPrefix: 'search_document: ', maxTokens: 1024,
    ...manifest['nomic-text'],
  },
};

/** SHAWARMA_EMBED_MODEL=jina-code switches back. */
export const DEFAULT_MODEL: ModelKey = process.env.SHAWARMA_EMBED_MODEL === 'jina-code' ? 'jina-code' : 'nomic-text';

export function modelDir(spec: ModelSpec, root = MODELS_DIR): string {
  return path.join(root, ...spec.repo.split('/'));
}

export async function sha256File(file: string): Promise<string> {
  const h = createHash('sha256');
  await pipeline(createReadStream(file), h);
  return h.digest('hex');
}

/** Every file present with the pinned size and hash. Returns the problems (empty when all good). */
export async function verifyModel(spec: ModelSpec, root = MODELS_DIR): Promise<string[]> {
  const problems: string[] = [];
  for (const [rel, want] of Object.entries(spec.files)) {
    const file = path.join(modelDir(spec, root), rel);
    const st = await stat(file).catch(() => null);
    if (!st) { problems.push(`${rel}: missing`); continue; }
    if (st.size !== want.size) { problems.push(`${rel}: ${st.size} bytes, expected ${want.size}`); continue; }
    const got = await sha256File(file);
    if (got !== want.sha256) problems.push(`${rel}: sha256 ${got}, expected ${want.sha256}`);
  }
  return problems;
}

/**
 * Downloads the pinned files of one model into server/models/<repo>/ (skipping files already verified),
 * checking each SHA-256 before moving it into place. Throws on any mismatch.
 */
export async function fetchModel(spec: ModelSpec, opts: { root?: string; log?: (s: string) => void; fetchImpl?: typeof fetch } = {}): Promise<void> {
  const root = opts.root ?? MODELS_DIR;
  const log = opts.log ?? (() => {});
  const doFetch = opts.fetchImpl ?? fetch;
  const dir = modelDir(spec, root);
  for (const [rel, want] of Object.entries(spec.files)) {
    const dest = path.join(dir, rel);
    const st = await stat(dest).catch(() => null);
    if (st?.size === want.size && (await sha256File(dest)) === want.sha256) { log(`${spec.repo}/${rel}: ok`); continue; }
    await mkdir(path.dirname(dest), { recursive: true });
    const url = `https://huggingface.co/${spec.repo}/resolve/${spec.revision}/${rel}`;
    log(`${spec.repo}/${rel}: downloading ${(want.size / 1e6).toFixed(1)} MB`);
    const res = await doFetch(url);
    if (!res.ok || !res.body) throw new Error(`Could not download ${url}: HTTP ${res.status}`);
    const tmp = `${dest}.part`;
    const h = createHash('sha256');
    const body = Readable.fromWeb(res.body as any);
    body.on('data', (b: Buffer) => h.update(b));
    await pipeline(body, createWriteStream(tmp));
    const got = h.digest('hex');
    if (got !== want.sha256) {
      await rm(tmp, { force: true });
      throw new Error(`${spec.repo}/${rel}: sha256 ${got} does not match the pinned ${want.sha256}; nothing was installed`);
    }
    await rename(tmp, dest);
  }
}
