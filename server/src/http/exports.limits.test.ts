// Export uploads: slots, clip rules, ffmpeg inputs and what finish answers.
import path from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { useKit } from '../testkit';
import { fakeClient } from '../ai/fake';
import { MemoryKeyStore } from '../ai/keystore';
import { createApp, type AppDeps } from './routes';
import { ffmpegMp4Args } from './exports';

const kit = useKit();
let uploads = '';
const GB = 1024 ** 3;
const mk = (extra: Partial<AppDeps['uploads']> = {}) => createApp({
  ...kit().deps(), client: fakeClient([]), keys: new MemoryKeyStore(), verifyKey: async () => {}, appPorts: [5173], serverPort: 8787,
  uploads: { dir: uploads, statfs: async () => ({ bavail: 100 * GB, bsize: 1 }), ...extra },
});
beforeEach(() => { uploads = path.join(kit().root, '.cache', 'uploads'); });

const json = (body: object) => ({ method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
type App = ReturnType<typeof mk>;
const project = async (a: App) => (await (await a.request('/api/projects', json({ name: 'demo' }))).json()).id as string;
const start = (a: App, id: string, body: object = {}) => a.request(`/api/projects/${id}/exports/start`, json(body));
const startId = async (a: App, id: string, body: object = {}) => {
  const r = await start(a, id, body);
  expect(r.status).toBe(200);
  return (await r.json()).uploadId as string;
};
const putF32 = (a: App, id: string, uid: string, offset: number, body: Uint8Array) =>
  a.request(`/api/projects/${id}/exports/${uid}/f32?offset=${offset}`, { method: 'PUT', body, duplex: 'half' } as RequestInit);
const putVideo = (a: App, id: string, uid: string, body: Uint8Array) =>
  a.request(`/api/projects/${id}/exports/${uid}/video?offset=0`, { method: 'PUT', body, duplex: 'half' } as RequestInit);
const finish = (a: App, id: string, uid: string, extra: object = {}) =>
  a.request(`/api/projects/${id}/exports/${uid}/finish`, json({ format: 'f32', sampleRate: 48000, channels: 2, ...extra }));
function sine(sec: number) {
  const frames = Math.round(48000 * sec);
  const f = new Float32Array(frames * 2);
  for (let i = 0; i < frames; i++) { f[2 * i] = Math.sin(i * 0.05) * 0.5; f[2 * i + 1] = Math.sin(i * 0.07) * 0.5; }
  return new Uint8Array(f.buffer);
}

test('an upload kept open with tiny requests does not hold a server slot', async () => {
  let t = 1_000_000;
  const a = mk({ maxConcurrent: 1, now: () => t });
  const id = await project(a);
  const held = await startId(a, id, { clip: true });
  let offset = 0;
  for (let i = 0; i < 3; i++) {
    t += 50_000;
    expect((await putF32(a, id, held, offset, new Uint8Array(4))).status).toBe(200);   // a keep-alive, no real data
    offset += 4;
  }
  const other = await start(a, id, { name: 'other' });
  expect(other.status).toBe(200);
});

test('an upload ends at the end of its lifetime, however active it is', async () => {
  let t = 1_000_000;
  const a = mk({ now: () => t });
  const id = await project(a);
  const uid = await startId(a, id, { clip: true });
  let offset = 0;
  for (let i = 0; i < 20; i++) {
    t += 50_000;
    const r = await putF32(a, id, uid, offset, new Uint8Array(4));
    if (r.status !== 200) break;
    offset += 4;
  }
  expect(t - 1_000_000).toBeGreaterThanOrEqual(15 * 60_000);
  expect((await putF32(a, id, uid, offset, new Uint8Array(4))).status).toBe(404);
});

test('a clip export never carries more than 30 s of audio', async () => {
  const a = mk();
  const id = await project(a);
  const uid = await startId(a, id, { clip: true });
  expect((await putF32(a, id, uid, 0, sine(35))).status).toBe(200);
  expect((await putVideo(a, id, uid, new Uint8Array([0, 0, 0, 1, 0x67]))).status).toBe(200);
  const r = await finish(a, id, uid, { video: { codec: 'h264', fps: 30 } });
  expect(r.status).toBe(400);
  expect((await r.json()).code).toBe('clip_too_long');
});

test('the MP4 is cut at 30 s whatever the uploads hold', () => {
  const args = ffmpegMp4Args('v', 'h264', 30, 'a.wav', 'o.mp4');
  expect(args[args.indexOf('-t') + 1]).toBe('30');
});

test('the video format is forced and ffmpeg may read local files only', () => {
  for (const codec of ['h264', 'ivf'] as const) {
    const args = ffmpegMp4Args('v', codec, 30, 'a.wav', 'o.mp4');
    const at = args.indexOf('v');
    expect(args.slice(at - 3, at + 1)).toEqual(['-f', codec, '-i', 'v']);
    expect(args.filter((x) => x === '-protocol_whitelist')).toHaveLength(2);
    expect(args[args.indexOf('-protocol_whitelist') + 1]).toBe('file');
  }
});

test('an "IVF" video that is not one is refused before ffmpeg sees it', async () => {
  const a = mk();
  const id = await project(a);
  const uid = await startId(a, id, { clip: true });
  expect((await putF32(a, id, uid, 0, sine(1))).status).toBe(200);
  expect((await putVideo(a, id, uid, new TextEncoder().encode('ffconcat version 1.0\nfile /etc/passwd\n'))).status).toBe(200);
  const r = await finish(a, id, uid, { video: { codec: 'ivf', fps: 30 } });
  expect(r.status).toBe(400);
  expect((await r.json()).error).toMatch(/not an IVF/);
});

test('finish answers with file names, never server paths', async () => {
  const a = mk();
  const id = await project(a);
  const uid = await startId(a, id, { name: 'tune' });
  expect((await putF32(a, id, uid, 0, sine(0.5))).status).toBe(200);
  const r = await finish(a, id, uid, { small: true });
  expect(r.status).toBe(200);
  const body = await r.json();
  expect(body.wav).toBe('tune.wav');
  expect(body.mp3).toBe('tune.mp3');
  expect(body.small.path).toBe('tune-small.mp3');
  expect(JSON.stringify(body)).not.toContain(kit().root);
});
