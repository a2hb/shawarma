// The export credit line: "Music: made with shawarma.example" in every download's tags (MP3 and its small copy, WAV's
// LIST/INFO, the video's MP4), with the track's name and the maker's nickname. On by default; only a plan that may
// hide the video mark (Pro) may turn it off.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { fakeClient } from '../ai/fake';
import { MemoryKeyStore } from '../ai/keystore';
import { useKit } from '../testkit';
import { tempDir } from '../testing/tmp';
import { appendWavInfo, CREDIT_LINE, f32ToWav24, ffmpegMp4Args, metadataArgs, wavDurationSec } from './exports';
import { createApp, type AppDeps } from './routes';

const kit = useKit();
const GB = 1024 ** 3;
let uploads: string;
beforeEach(() => { uploads = path.join(kit().root, '.cache', 'uploads'); });
const mk = (extra: Partial<AppDeps['uploads']> = {}) => createApp({
  ...kit().deps(), client: fakeClient([]), keys: new MemoryKeyStore(), verifyKey: async () => {}, appPorts: [5173], serverPort: 8787,
  uploads: { dir: uploads, statfs: async () => ({ bavail: 100 * GB, bsize: 1 }), ...extra },
});
const json = (body: object) => ({ method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
const probe = (file: string) => (JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format_tags', '-of', 'json', file], { encoding: 'utf8' })).format.tags ?? {}) as Record<string, string>;
function sine(sec: number) {
  const frames = Math.round(48000 * sec);
  const f = new Float32Array(frames * 2);
  for (let i = 0; i < frames; i++) f[2 * i] = f[2 * i + 1] = Math.sin(i * 0.05) * 0.5;
  return Buffer.from(f.buffer);
}
async function exported(app: ReturnType<typeof mk>, extra: object = {}, name = 'Cave Drip Loop') {
  const id = (await (await app.request('/api/projects', json({ name }))).json()).id as string;
  const uid = (await (await app.request(`/api/projects/${id}/exports/start`, json({ name: 'cave' }))).json()).uploadId as string;
  await app.request(`/api/projects/${id}/exports/${uid}/f32?offset=0`, { method: 'PUT', body: sine(0.5), duplex: 'half' } as RequestInit);
  const r = await app.request(`/api/projects/${id}/exports/${uid}/finish`, json({ format: 'f32', sampleRate: 48000, channels: 2, small: true, ...extra }));
  expect(r.status).toBe(200);
  const dir = path.join(await kit().dir(id), 'exports');
  return { mp3: path.join(dir, 'cave.mp3'), wav: path.join(dir, 'cave.wav'), small: path.join(dir, 'cave-small.mp3') };
}

test('metadataArgs: title, artist and the credit as single arguments; none: no tags at all', () => {
  expect(metadataArgs({ title: 'A -y "b"', artist: 'Quiet Fox 27', comment: CREDIT_LINE })).toEqual(['-map_metadata', '-1', '-metadata', 'title=A -y "b"', '-metadata', 'artist=Quiet Fox 27', '-metadata', `comment=${CREDIT_LINE}`]);
  expect(metadataArgs({ title: 'x\ny', artist: null, comment: CREDIT_LINE })).toEqual(['-map_metadata', '-1', '-metadata', 'title=x y', '-metadata', `comment=${CREDIT_LINE}`]);
  expect(metadataArgs(null)).toEqual(['-map_metadata', '-1']);
  expect(CREDIT_LINE).toBe('Music: made with shawarma.example');
  // the video: the same tags before its output
  const mp4 = ffmpegMp4Args('v.h264', 'h264', 30, 'a.wav', 'o.mp4', { title: 'T', artist: null, comment: CREDIT_LINE });
  expect(mp4.slice(-9, -4)).toEqual(['-metadata', 'title=T', '-metadata', `comment=${CREDIT_LINE}`, '-movflags']);
});

test('appendWavInfo: a LIST/INFO chunk after the sound (odd sizes padded); the WAV still plays the same', async () => {
  const dir = await tempDir('wavinfo-');
  const f32 = path.join(dir, 'a.f32');
  const mono = new Float32Array(4801).map((_, i) => Math.sin(i / 10) * 0.3);   // odd frames, 3 bytes each: odd data size
  await fs.writeFile(f32, Buffer.from(mono.buffer));
  const wav = path.join(dir, 'a.wav');
  await f32ToWav24(f32, wav, { channels: 1, sampleRate: 48000, gain: 1 });
  const before = await wavDurationSec(wav);
  await appendWavInfo(wav, { title: 'Cave Drip Loop', artist: 'Quiet Fox 27', comment: CREDIT_LINE });
  expect(await wavDurationSec(wav)).toBe(before);
  const buf = await fs.readFile(wav);
  expect(buf.readUInt32LE(4)).toBe(buf.length - 8);
  expect(probe(wav)).toMatchObject({ title: 'Cave Drip Loop', artist: 'Quiet Fox 27', comment: CREDIT_LINE });
});

test('a download carries the credit by default: MP3, the small copy and the WAV say the track, the maker and the line', async () => {
  const f = await exported(mk({ credit: async () => ({ artist: 'Quiet Fox 27', canHide: false }) }));
  for (const file of [f.mp3, f.small, f.wav]) expect(probe(file), file).toMatchObject({ title: 'Cave Drip Loop', artist: 'Quiet Fox 27', comment: CREDIT_LINE });
});

test('credit: false is kept only where the plan may hide it (Pro, or the local app); Free keeps the line', async () => {
  const free = await exported(mk({ credit: async () => ({ artist: null, canHide: false }) }), { credit: false });
  expect(probe(free.mp3).comment).toBe(CREDIT_LINE);
  expect(probe(free.mp3).artist).toBeUndefined();
  const local = await exported(mk(), { credit: false }, 'Local track');
  expect(probe(local.mp3).comment).toBeUndefined();
  expect(probe(local.wav).comment).toBeUndefined();
});
