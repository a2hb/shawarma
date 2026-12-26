// Worker thread for LocalEmbedder: loads one ONNX embedding model with transformers.js from the local
// models folder only (remote downloads are switched off before anything loads) and answers
// {id, texts} messages with mean-pooled, L2-normalised vectors. Plain .mjs so it runs without a TS loader.
import { parentPort, workerData } from 'node:worker_threads';
import { env, pipeline } from '@huggingface/transformers';

const { root, repo, dtype, threads } = workerData;
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = root;
env.useFSCache = false;
env.useBrowserCache = false;

const ready = pipeline('feature-extraction', repo, {
  dtype,
  local_files_only: true,
  session_options: threads ? { intraOpNumThreads: threads, interOpNumThreads: 1 } : undefined,
});

parentPort.on('message', async ({ id, texts }) => {
  try {
    const extractor = await ready;
    const out = await extractor(texts, { pooling: 'mean', normalize: true });
    parentPort.postMessage({ id, vectors: out.tolist() });
  } catch (e) {
    parentPort.postMessage({ id, error: String(e?.message ?? e) });
  }
});
