import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, test, vi } from 'vitest';
// the worker's own frame writer, so both sides agree on the format
import { doneFrame, encodeFrame, failFrame, PCM } from '../../../studio/render-service/src/frames.mjs';
import { readFrames, renderOnService, RenderServiceError } from './client';

let server: http.Server | null = null;
afterEach(async () => { await new Promise((r) => (server ? server.close(r) : r(null))); server = null; });

/** A fake worker that answers with `chunks` (written one by one, so frames arrive split anywhere). */
async function fakeWorker(answer: (req: http.IncomingMessage, res: http.ServerResponse) => void): Promise<string> {
  server = http.createServer(answer);
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

test('readFrames splits a stream into frames whatever the piece boundaries', async () => {
  const all = Buffer.concat([encodeFrame(PCM, Buffer.from([1, 2, 3, 4])), doneFrame({ frames: 1 })]);
  async function* bytewise() { for (const b of all) yield Uint8Array.of(b); }
  const got = [];
  for await (const f of readFrames(bytewise())) got.push(f);
  expect(got.map((f) => f.type)).toEqual([PCM, 0x44]);
  expect([...got[0].payload]).toEqual([1, 2, 3, 4]);
});

test('a stream that ends mid-frame is an error, not a short file', async () => {
  const cut = encodeFrame(PCM, Buffer.alloc(100)).subarray(0, 50);
  async function* once() { yield cut; }
  await expect((async () => { for await (const _ of readFrames(once())) { /* drain */ } })()).rejects.toThrow(/mid-frame/);
});

test('renderOnService sends the key and the song, hands over PCM in order, returns the summary', async () => {
  let seen: { key?: string; body?: unknown } = {};
  const url = await fakeWorker(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    seen = { key: req.headers['x-render-key'] as string, body: JSON.parse(body) };
    res.writeHead(200);
    res.write(encodeFrame(PCM, Buffer.from([1, 0, 0, 0])));
    res.write(encodeFrame(PCM, Buffer.from([2, 0, 0, 0])));
    res.end(doneFrame({ sampleRate: 48000, frames: 0, seconds: 0, cps: 0.5, truncated: false, missing: [] }));
  });
  const pieces: number[] = [];
  const s = await renderOnService(url, 'sekret', { code: 's("bd")', cycles: 4, maxSeconds: 60, timeoutMs: 1000 }, { onPcm: (b) => { pieces.push(b[0]); } });
  expect(seen).toEqual({ key: 'sekret', body: { code: 's("bd")', cycles: 4, maxSeconds: 60, timeoutMs: 1000 } });
  expect(pieces).toEqual([1, 2]);
  expect(s.cps).toBe(0.5);
});

test('the worker\'s error frame and its refusals become RenderServiceError with their code', async () => {
  let mode = 'fail';
  const url = await fakeWorker((_req, res) => {
    if (mode === 'busy') { res.writeHead(429, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: 'busy with another render', code: 'busy' })); return; }
    res.writeHead(200);
    res.end(failFrame('ReferenceError: x is not defined', 'song_error'));
  });
  const req = { code: 'x', cycles: 1, maxSeconds: 1, timeoutMs: 1000 };
  await expect(renderOnService(url, 'k', req, { onPcm: () => {} })).rejects.toMatchObject({ code: 'song_error', message: 'ReferenceError: x is not defined' });
  mode = 'busy';
  const e = await renderOnService(url, 'k', req, { onPcm: () => {} }).catch((x) => x);
  expect(e).toBeInstanceOf(RenderServiceError);
  expect(e.code).toBe('busy');
});

test('an answer that stops before the summary is an error', async () => {
  const url = await fakeWorker((_req, res) => { res.writeHead(200); res.end(encodeFrame(PCM, Buffer.alloc(8))); });
  await expect(renderOnService(url, 'k', { code: 'x', cycles: 1, maxSeconds: 1, timeoutMs: 1000 }, { onPcm: () => {} })).rejects.toThrow(/ended before/);
});

test('readFrames refuses a frame far bigger than the page\'s 2 MB pieces, and copies each frame once', async () => {
  const head = Buffer.alloc(5); head[0] = PCM; head.writeUInt32LE(8 * 1024 * 1024, 1);
  async function* big() { yield head; }
  await expect((async () => { for await (const _ of readFrames(big())) { /* drain */ } })()).rejects.toThrow(/frame of/);
  // a 2 MB piece in 64 KB pieces: fast (no copy of the whole frame per network piece)
  const piece = encodeFrame(PCM, Buffer.alloc(2 * 1024 * 1024, 7));
  async function* split() { for (let i = 0; i < piece.length; i += 1024) yield piece.subarray(i, i + 1024); }
  // counted as bytes joined, not as time (a slow CI runner): joining the whole frame again per network piece would
  // copy about a gigabyte here; once is the frame's size
  const concat = vi.spyOn(Buffer, 'concat');
  const got = [];
  let joined = 0;
  try {
    for await (const f of readFrames(split())) got.push(f.payload.length);
    joined = concat.mock.results.reduce((n, r) => n + (r.value as Buffer).length, 0);
  } finally { concat.mockRestore(); }
  expect(got).toEqual([2 * 1024 * 1024]);
  expect(joined).toBeGreaterThanOrEqual(piece.length - 1024);
  expect(joined).toBeLessThan(2 * piece.length);
});
