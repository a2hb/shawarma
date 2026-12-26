// The share's MP4 for chat apps that play a pasted link (render/shareVideo.ts): made after the share's MP3 on the same
// queue, 60 seconds at most, one per version, gone when the track is not shared any more.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from 'vitest';
import { runOnce } from '../jobs/queue';
import { setNickname, shareProject, stopSharing } from '../shares/shares';
import { useKit } from '../testkit';
import { tempDir } from '../testing/tmp';
import type { RenderServiceRequest, RenderSummary } from './client';
import { queueShareAudio, shareAudioHandlers, shareAudioOf, type ShareAudioDeps } from './shareAudio';
import { backfillShareVideo, dropShareVideo, SHARE_VIDEO_JOB, SHARE_VIDEO_MAX_BYTES } from './shareVideo';

const kit = useKit();
const render = (seconds: number) => async (req: RenderServiceRequest, o: { onPcm: (b: Buffer) => Promise<void> | void }): Promise<RenderSummary> => {
  const frames = seconds * 48000;
  const f = new Float32Array(frames * 2);
  for (let i = 0; i < frames; i++) f[2 * i] = f[2 * i + 1] = 0.4 * Math.sin((2 * Math.PI * 220 * i) / 48000);
  await o.onPcm(Buffer.from(f.buffer));
  return { sampleRate: 48000, frames, seconds, cps: 0.5, truncated: false, missing: [], renderMs: 5 };
};
/** A cover as the server's ffmpeg draws it (this machine's may not read SVG). */
const cover = () => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x336699:s=1200x630', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-']);
async function setup(over: Partial<ShareAudioDeps> = {}): Promise<ShareAudioDeps> {
  return {
    db: kit().db, store: kit().store, render: render(4), config: { maxSeconds: 240, timeoutMs: () => 5000, maxAttempts: 2, retryDelayMs: 0, maxOpenPerOwner: 3 },
    tmpDir: await tempDir('sv-pcm-'), dir: await tempDir('sv-'), inspect: async () => ({ cycles: 2 }), card: async () => cover(), ...over,
  };
}
const drain = async (d: ShareAudioDeps) => { for (let i = 0; i < 8; i++) if (!(await runOnce(d.db, shareAudioHandlers(d), { maxAttempts: 2, backoffMs: () => 0, onError: () => {} }))) return; };
async function shared() {
  await setNickname(kit().db, kit().owner.id, 'Quiet Fox 27').catch(() => {});
  const p = await kit().store.create(kit().owner.id, 'Cave Drip Loop', 'note("c e g").s("sawtooth")');
  return { slug: p.id, id: (await shareProject(kit().db, kit().owner.id, p.id)).id };
}
const mp4s = async (d: ShareAudioDeps) => (await fs.readdir(d.dir)).filter((f) => f.endsWith('.mp4'));

test('after the MP3: one MP4 beside it, H.264 1280x720 and AAC, with its index at the front', async () => {
  const d = await setup();
  const { id } = await shared();
  await drain(d);
  const mp3 = (await shareAudioOf(kit().db, id))!.file!;
  expect(await mp4s(d)).toEqual([mp3.replace(/\.mp3$/, '.mp4')]);
  const file = path.join(d.dir, (await mp4s(d))[0]);
  const p = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file], { encoding: 'utf8' }));
  const video = p.streams.find((s: any) => s.codec_type === 'video');
  expect(video).toMatchObject({ codec_name: 'h264', width: 1280, height: 720, pix_fmt: 'yuv420p' });
  expect(p.streams.find((s: any) => s.codec_type === 'audio').codec_name).toBe('aac');
  expect(Number(p.format.duration)).toBeGreaterThan(3.5);
  const head = (await fs.readFile(file)).subarray(0, 4096).toString('latin1');
  expect(head).toContain('moov');
});

test('a long track: its first 60 seconds, under the size a chat app takes', async () => {
  const d = await setup({ render: render(75) });
  await shared();
  await drain(d);
  const file = path.join(d.dir, (await mp4s(d))[0]);
  const seconds = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }));
  expect(seconds).toBeGreaterThan(59);
  expect(seconds).toBeLessThan(61);
  expect((await fs.stat(file)).size).toBeLessThan(SHARE_VIDEO_MAX_BYTES);
}, 60_000);

test('no cover, or a failing ffmpeg: the MP3 is still done, there is no MP4, and nothing is tried for ever', async () => {
  const d = await setup({ card: async () => null });
  const { id } = await shared();
  await drain(d);
  expect((await shareAudioOf(kit().db, id))!.status).toBe('done');
  expect(await mp4s(d)).toEqual([]);
  expect((await kit().db.query(`select 1 from jobs where kind = $1 and done_at is null`, [SHARE_VIDEO_JOB])).rowCount).toBe(0);
});

test('stop sharing takes the file away, sharing again makes it again; the same after a take-down is undone', async () => {
  const d = await setup();
  const { slug, id } = await shared();
  await drain(d);
  await stopSharing(kit().db, kit().owner.id, slug);
  await dropShareVideo(d.dir, id);
  expect(await mp4s(d)).toEqual([]);
  await shareProject(kit().db, kit().owner.id, slug);
  await drain(d);
  expect(await mp4s(d)).toHaveLength(1);
  // undone by the operator: the same version, so only the MP4 is made again
  await dropShareVideo(d.dir, id);
  await queueShareAudio(kit().db, id);
  await drain(d);
  expect(await mp4s(d)).toHaveLength(1);
});

test('at start: shares from before get one each, and files of tracks no longer shared go', async () => {
  const d = await setup();
  const { slug, id } = await shared();
  await drain(d);
  expect(await backfillShareVideo(kit().db, d.dir)).toEqual({ queued: 0, removed: 0 });
  await dropShareVideo(d.dir, id);
  expect(await backfillShareVideo(kit().db, d.dir)).toEqual({ queued: 1, removed: 0 });
  await drain(d);
  await stopSharing(kit().db, kit().owner.id, slug);
  expect(await backfillShareVideo(kit().db, d.dir)).toEqual({ queued: 0, removed: 1 });
  expect(await mp4s(d)).toEqual([]);
});
