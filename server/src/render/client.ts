// Talks to the render worker (studio/render-service, RENDER_SERVICE_URL): POST /render with the song, then
// reads its answer, a stream of frames (studio/render-service/src/frames.mjs): PCM pieces in order, then
// the summary, or an error.

/**
 * The person's own uploaded samples for one render: the worker fetches `<origin><base>/strudel.json` and the files
 * it names (server http/samples.ts, `base` = /samples/<signed per-user token>/<project>), sending `host` as the
 * Host header; it loads nothing else from outside.
 */
export interface RenderSamples { origin: string; host: string; base: string }
export interface RenderServiceRequest { code: string; cycles: number; maxSeconds: number; sampleRate?: number; timeoutMs: number; samples?: RenderSamples }
export interface RenderSummary { sampleRate: number; frames: number; seconds: number; cps: number; truncated: boolean; missing: string[]; renderMs?: number }

/** The worker said no for a reason that another try will not change (the song itself), or the worker is busy. */
export class RenderServiceError extends Error {
  constructor(message: string, readonly code: string) { super(message); }
}

const PCM = 0x50, DONE = 0x44, FAIL = 0x45;
/** Largest frame taken: the page sends 2 MB PCM pieces (app src/render/headless.ts), the worker at most 4 MB. */
const MAX_FRAME = 4 * 1024 * 1024 + 1024;

/**
 * Splits a byte stream into frames (type, payload), whatever the pieces it arrives in. The pieces of a frame are
 * kept in a list and joined once it is complete (no copy of the whole frame for each network piece).
 */
export async function* readFrames(body: AsyncIterable<Uint8Array>): AsyncGenerator<{ type: number; payload: Buffer }> {
  let buf = Buffer.alloc(0);          // the start of the next frame (at least its 5-byte head once known)
  let parts: Buffer[] = [];           // pieces after `buf` not joined yet
  let have = 0;                       // bytes in buf + parts
  for await (const chunk of body) {
    parts.push(Buffer.from(chunk));
    have += chunk.byteLength;
    for (;;) {
      if (buf.length < 5) {
        if (have < 5) break;
        buf = Buffer.concat([buf, ...parts]);
        parts = [];
      }
      const len = buf.readUInt32LE(1);
      if (len > MAX_FRAME) throw new Error(`render worker sent a frame of ${len} bytes`);
      if (have < 5 + len) break;
      if (parts.length) { buf = Buffer.concat([buf, ...parts]); parts = []; }
      yield { type: buf[0], payload: buf.subarray(5, 5 + len) };
      buf = buf.subarray(5 + len);
      have = buf.length;
    }
  }
  if (have) throw new Error('the render worker\'s answer ended mid-frame');
}

/** The render worker makes one thing at a time and is making another now. A person is waiting: ask again soon. */
export const isRenderBusy = (e: unknown): boolean => e instanceof RenderServiceError && e.code === 'busy';
export const RENDER_BUSY_RETRY_MS = 5_000;

/**
 * Renders a song on the worker at `url`. Each PCM piece (interleaved stereo float32) goes to `onPcm` in order
 * (awaited, so a slow disk slows the worker down). Resolves to the summary; rejects with RenderServiceError for
 * the worker's own errors, or the transport's error (aborted, connection lost).
 */
export async function renderOnService(
  url: string, key: string, req: RenderServiceRequest,
  o: { onPcm: (b: Buffer) => Promise<void> | void; signal?: AbortSignal; fetch?: typeof fetch },
): Promise<RenderSummary> {
  const res = await (o.fetch ?? fetch)(`${url.replace(/\/+$/, '')}/render`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-render-key': key },
    body: JSON.stringify(req),
    signal: o.signal,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({})) as { error?: string; code?: string };
    throw new RenderServiceError(body.error ?? `render worker answered ${res.status}`, body.code ?? (res.status === 429 ? 'busy' : `http_${res.status}`));
  }
  if (!res.body) throw new Error('the render worker sent no body');
  for await (const f of readFrames(res.body as unknown as AsyncIterable<Uint8Array>)) {
    if (f.type === PCM) await o.onPcm(f.payload);
    else if (f.type === DONE) return JSON.parse(f.payload.toString('utf8')) as RenderSummary;
    else if (f.type === FAIL) {
      const e = JSON.parse(f.payload.toString('utf8')) as { error?: string; code?: string };
      throw new RenderServiceError(e.error ?? 'the render failed', e.code ?? 'render_failed');
    } else throw new Error(`render worker sent an unknown frame type ${f.type}`);
  }
  throw new Error('the render worker\'s answer ended before the render did');
}
