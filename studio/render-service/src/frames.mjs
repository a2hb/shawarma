// The render service's answer to POST /render: a stream of frames, each a 1-byte type, a 4-byte little-endian
// length and the payload. 'P': interleaved stereo float32 samples (little-endian), in order. 'D': the end, JSON
// { sampleRate, frames, seconds, cps, truncated, missing, renderMs }. 'E': a failure, JSON { error, code }.
// server/src/render/client.ts reads them (its tests use this file, so both sides agree).

export const PCM = 0x50; // 'P'
export const DONE = 0x44; // 'D'
export const FAIL = 0x45; // 'E'

/** One frame: type byte, payload length (uint32 LE), payload. */
export function encodeFrame(type, payload) {
  const body = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : Buffer.from(payload);
  const head = Buffer.alloc(5);
  head[0] = type;
  head.writeUInt32LE(body.length, 1);
  return Buffer.concat([head, body]);
}

export const doneFrame = (summary) => encodeFrame(DONE, JSON.stringify(summary));
export const failFrame = (error, code = 'render_failed') => encodeFrame(FAIL, JSON.stringify({ error, code }));
