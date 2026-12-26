// Clip exports (Video for TikTok): the browser's video and the audio upload become one MP4 (real ffmpeg).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { useKit } from '../testkit';
import { fakeClient } from '../ai/fake';
import { MemoryKeyStore } from '../ai/keystore';
import { ffmpegMp4Args, VIDEO_UPLOAD_LIMIT } from './exports';
import { createApp } from './routes';

const kit = useKit();
let uploads = '';
const GB = 1024 ** 3;
const mk = () => createApp({
  ...kit().deps(), client: fakeClient([]), keys: new MemoryKeyStore(), verifyKey: async () => {}, appPorts: [5173], serverPort: 8787,
  uploads: { dir: uploads, statfs: async () => ({ bavail: 100 * GB, bsize: 1 }) },
});
let app: ReturnType<typeof mk>;
beforeEach(() => { uploads = path.join(kit().root, '.cache', 'uploads'); app = mk(); });

const json = (body: object, method = 'POST') => ({ method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
const putBytes = (url: string, body: Buffer) => app.request(url, { method: 'PUT', body: new Uint8Array(body), duplex: 'half' } as RequestInit);

function audio(sec: number) {
  const frames = Math.round(48000 * sec);
  const f = new Float32Array(frames * 2);
  for (let i = 0; i < frames; i++) { f[2 * i] = Math.sin(i * 0.05) * 0.5; f[2 * i + 1] = Math.sin(i * 0.07) * 0.5; }
  return Buffer.from(f.buffer);
}
/** A real encoded video: 2 s, 30 fps, small, as the browser would send it. */
async function video(kind: 'h264' | 'ivf'): Promise<Buffer> {
  const out = path.join(kit().root, `v.${kind}`);
  const enc = kind === 'h264' ? ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-f', 'h264'] : ['-c:v', 'libvpx', '-f', 'ivf'];
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=108x192:rate=30:duration=2', ...enc, out]);
  return fs.readFile(out);
}
const probe = (file: string) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]).toString()) as {
  streams: { codec_type: string; codec_name: string; width?: number; height?: number }[]; format: { duration: string };
};

for (const kind of ['h264', 'ivf'] as const) {
  test(`a clip with ${kind === 'h264' ? 'H.264' : 'VP8 in IVF'} video becomes one MP4 (H.264 + AAC) in the exports`, async () => {
    const id = (await (await app.request('/api/projects', json({ name: 'demo' }))).json()).id as string;
    const { uploadId } = await (await app.request(`/api/projects/${id}/exports/start`, json({ name: 'demo-clip' }))).json();
    const base = `/api/projects/${id}/exports/${uploadId}`;
    const a = audio(2);
    expect((await putBytes(`${base}/f32?offset=0`, a)).status).toBe(200);
    const v = await video(kind);
    const half = Math.floor(v.length / 2);
    expect((await (await putBytes(`${base}/video?offset=0`, v.subarray(0, half))).json()).size).toBe(half);
    expect((await putBytes(`${base}/video?offset=0`, v.subarray(0, 8))).status).toBe(409);   // stale offset
    expect((await (await putBytes(`${base}/video?offset=${half}`, v.subarray(half))).json()).size).toBe(v.length);
    const r = await app.request(`${base}/finish`, json({ format: 'f32', sampleRate: 48000, channels: 2, video: { codec: kind, fps: 30 } }));
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.mp4).toBe('demo-clip.mp4');   // a file name, never a server path
    const info = probe(path.join(await kit().dir(id), 'exports', body.mp4));
    expect(info.streams.map((s) => `${s.codec_type}:${s.codec_name}`).sort()).toEqual(['audio:aac', 'video:h264']);
    expect(Number(info.format.duration)).toBeGreaterThan(1.8);
    // listed with its kind, and nothing left behind in the upload folder
    const list = await (await app.request(`/api/projects/${id}/export-files`)).json();
    expect(list[0]).toMatchObject({ name: 'demo-clip', files: [{ kind: 'mp4', file: 'demo-clip.mp4' }] });
    expect((await fs.readdir(uploads)).filter((f) => !f.startsWith('.'))).toEqual([]);
    // it plays from the exports route as video
    const get = await app.request(`/api/projects/${id}/export-files/demo-clip.mp4`);
    expect(get.headers.get('content-type')).toBe('video/mp4');
  });
}

test('finish with video but no video uploaded is refused; the video upload has a size limit', async () => {
  const id = (await (await app.request('/api/projects', json({ name: 'demo' }))).json()).id as string;
  const { uploadId } = await (await app.request(`/api/projects/${id}/exports/start`, json({ name: 'c' }))).json();
  const base = `/api/projects/${id}/exports/${uploadId}`;
  await putBytes(`${base}/f32?offset=0`, audio(0.5));
  const r = await app.request(`${base}/finish`, json({ format: 'f32', sampleRate: 48000, channels: 2, video: { codec: 'h264', fps: 30 } }));
  expect(r.status).toBe(400);
  expect(VIDEO_UPLOAD_LIMIT).toBeGreaterThan(50 * 1024 * 1024);
});

test('ffmpeg arguments: H.264 is copied, IVF is re-encoded for phones', () => {
  expect(ffmpegMp4Args('v', 'h264', 30, 'a.wav', 'o.mp4')).toEqual(expect.arrayContaining(['-f', 'h264', '-framerate', '30', '-c:v', 'copy', '-movflags', '+faststart']));
  expect(ffmpegMp4Args('v', 'ivf', 30, 'a.wav', 'o.mp4')).toEqual(expect.arrayContaining(['libx264', 'yuv420p']));
});
