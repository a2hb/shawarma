// The embed player's audio (render/shareAudio.ts): a share or an update queues a render of the SHARED code; the worker
// makes it into an MP3 with the credit in its tags, and the waveform's peaks; existing shares get one render each.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from 'vitest';
import { runOnce } from '../jobs/queue';
import { setNickname, shareProject, stopSharing } from '../shares/shares';
import { useKit } from '../testkit';
import { tempDir } from '../testing/tmp';
import { RenderServiceError, type RenderServiceRequest, type RenderSummary } from './client';
import { backfillShareAudio, peaksOf, SHARE_AUDIO_JOB, shareAudioHandlers, shareAudioOf, type ShareAudioDeps } from './shareAudio';

const kit = useKit();
const config = { maxSeconds: 240, timeoutMs: () => 5000, maxAttempts: 2, retryDelayMs: 0, maxOpenPerOwner: 3 };

/** A fake worker: a 220 Hz tone, quiet in its first half and loud in its second (the peaks show it). */
function tone() {
  const calls: RenderServiceRequest[] = [];
  const fn = async (req: RenderServiceRequest, o: { onPcm: (b: Buffer) => Promise<void> | void }): Promise<RenderSummary> => {
    calls.push(req);
    const sr = 48000;
    const seconds = Math.min(4, req.maxSeconds);
    const frames = Math.round(seconds * sr);
    const f = new Float32Array(frames * 2);
    for (let i = 0; i < frames; i++) f[2 * i] = f[2 * i + 1] = (i < frames / 2 ? 0.1 : 0.5) * Math.sin((2 * Math.PI * 220 * i) / sr);
    await o.onPcm(Buffer.from(f.buffer));
    return { sampleRate: sr, frames, seconds, cps: 0.5, truncated: false, missing: [], renderMs: 5 };
  };
  return Object.assign(fn, { calls });
}

async function setup(over: Partial<ShareAudioDeps> = {}) {
  const deps: ShareAudioDeps = {
    db: kit().db, store: kit().store, render: tone(), config, tmpDir: await tempDir('share-pcm-'), dir: await tempDir('share-audio-'),
    inspect: async () => ({ cycles: 2 }), ...over,
  };
  return deps;
}
const drain = async (d: ShareAudioDeps) => {
  for (let i = 0; i < 6; i++) if (!(await runOnce(d.db, shareAudioHandlers(d), { maxAttempts: 2, backoffMs: () => 0, onError: () => {} }))) return;
};
async function shared(code = 'note("c e g").s("sawtooth")', name = 'Cave Drip Loop') {
  await setNickname(kit().db, kit().owner.id, 'Quiet Fox 27').catch(() => {});
  const p = await kit().store.create(kit().owner.id, name, code);
  const s = await shareProject(kit().db, kit().owner.id, p.id);
  return { slug: p.id, id: s.id };
}
const tags = (file: string) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format_tags:format=bit_rate', '-of', 'json', file], { encoding: 'utf8' })).format;

test('a new share queues one render of its shared code; the worker makes a 128k MP3 with the credit, and its peaks', async () => {
  const d = await setup();
  const { id } = await shared();
  const jobs = (await kit().db.query('select payload from jobs where kind = $1', [SHARE_AUDIO_JOB])).rows;
  expect(jobs).toEqual([{ payload: { shareId: id } }]);
  expect((await shareAudioOf(kit().db, id))?.status).toBe('queued');
  await drain(d);
  const a = await shareAudioOf(kit().db, id);
  expect(a).toMatchObject({ status: 'done', seconds: 4 });
  expect((d.render as ReturnType<typeof tone>).calls[0].code).toBe('note("c e g").s("sawtooth")');
  const file = path.join(d.dir, a!.file!);
  const meta = tags(file);
  expect(meta.tags).toMatchObject({ title: 'Cave Drip Loop', artist: 'Quiet Fox 27', comment: 'Music: made with shawarma.example' });
  expect(Number(meta.bit_rate)).toBeLessThan(140_000);
  // the peaks: 0..1, quiet first half, loud second half
  expect(a!.peaks).toHaveLength(120);
  expect(Math.max(...a!.peaks!)).toBe(1);
  expect(a!.peaks![10]).toBeLessThan(0.4);
  expect(a!.peaks![110]).toBeGreaterThan(0.8);
});

test('an update renders the new shared code and replaces the old file; a render of the same version runs once', async () => {
  const d = await setup();
  const { slug, id } = await shared();
  await drain(d);
  const first = (await shareAudioOf(kit().db, id))!.file!;
  await kit().store.saveVersion(kit().owner.id, slug, 'note("a c e").s("square")', 'manual', 'edit');
  await shareProject(kit().db, kit().owner.id, slug, { update: true, now: new Date(Date.now() + 1000) });
  await drain(d);
  const second = (await shareAudioOf(kit().db, id))!;
  expect(second.status).toBe('done');
  expect(second.file).not.toBe(first);
  expect((d.render as ReturnType<typeof tone>).calls.map((c) => c.code)).toEqual(['note("c e g").s("sawtooth")', 'note("a c e").s("square")']);
  expect(await fs.readdir(d.dir)).toEqual([second.file]);
  // the same version again: no second render
  await kit().db.query(`insert into jobs (kind, payload) values ($1, $2)`, [SHARE_AUDIO_JOB, { shareId: id }]);
  await drain(d);
  expect((d.render as ReturnType<typeof tone>).calls).toHaveLength(2);
});

test('a song the check refuses fails for good with its reason; a stopped share is not rendered', async () => {
  const d = await setup({ inspect: async () => ({ cycles: null, error: 'The track has an error.' }) });
  const { id } = await shared();
  await drain(d);
  expect(await shareAudioOf(kit().db, id)).toMatchObject({ status: 'failed', error: 'The track has an error.' });
  const d2 = await setup();
  const two = await shared('note("d").s("sine")', 'Second');
  await stopSharing(kit().db, kit().owner.id, two.slug);
  await drain(d2);
  expect((d2.render as ReturnType<typeof tone>).calls).toHaveLength(0);
});

test('existing shares get one render each (backfill), and only once', async () => {
  const { id } = await shared();
  await kit().db.query('delete from share_audio');
  await kit().db.query('delete from jobs');
  expect(await backfillShareAudio(kit().db)).toBe(1);
  expect(await backfillShareAudio(kit().db)).toBe(0);
  expect((await kit().db.query('select payload from jobs where kind = $1', [SHARE_AUDIO_JOB])).rows).toEqual([{ payload: { shareId: id } }]);
});

test('peaksOf: the loudest sample of each slice, scaled so the loudest slice is 1', async () => {
  const dir = await tempDir('peaks-');
  const f = new Float32Array(400 * 2);
  for (let i = 0; i < 400; i++) f[2 * i] = f[2 * i + 1] = i < 200 ? 0.25 : -0.5;
  await fs.writeFile(path.join(dir, 'x.f32'), Buffer.from(f.buffer));
  const p = await peaksOf(path.join(dir, 'x.f32'), 2, 4);
  expect(p).toEqual([0.5, 0.5, 1, 1]);
});

test('a busy render worker: the render is asked for again a minute later, with no try spent and no failure', async () => {
  const d = await setup({ render: async () => { throw new RenderServiceError('busy with another render', 'busy'); } });
  const { id } = await shared();
  await runOnce(d.db, shareAudioHandlers(d), { maxAttempts: 2, backoffMs: () => 0, onError: () => {} });
  expect((await shareAudioOf(kit().db, id))?.status).toBe('queued');
  const later = (await kit().db.query(`select run_after > now() + interval '30 seconds' as later from jobs where kind = $1 and done_at is null`, [SHARE_AUDIO_JOB])).rows;
  expect(later).toEqual([{ later: true }]);
});
