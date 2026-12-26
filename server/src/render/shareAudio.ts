// The embed player's audio: /embed/<id> plays an MP3 of the shared version, never the live runtime, so a stranger's
// page loads one small file and no song code. Each share and each update asks for one render of the SHARED code
// (shares.ts shareProject calls queueShareAudio in its transaction); the render worker's queue runs it like a
// person's render (render/index.ts), one at a time. The result: CACHE_DIR/share-audio/<share>-<version>.mp3 at
// SHARE_AUDIO_KBPS with the credit in its tags, and the waveform's peaks in share_audio (migration 084). cost: one
// render worker turn per share or update (about the track's length in headless Chromium, capped at the render limit)
// and about 1 MB of disk per minute of track; an update replaces the file. A render of the version already done is
// skipped; a stopped or taken-down share is not rendered (its page is gone).
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import type { AlertSender } from '../alerts';
import type { Db, Queryable } from '../db';
import { convertPcm, CREDIT_LINE, PeakTracker, scrubPaths } from '../http/exports';
import { enqueue, type JobContext, type JobHandlers } from '../jobs/queue';
import { log } from '../log';
import { reportError } from '../monitoring';
import type { ProjectStore } from '../projects/store';
import { LIVE_SHARE } from '../shares/shares';
import { RenderServiceError, type RenderSamples } from './client';
import { checkSong, FALLBACK_CYCLES, MAX_WORKER_CYCLES, type RenderConfig, type RenderFn, type SongCheck } from './index';
import { makeShareVideo, SHARE_VIDEO_JOB, videoName, type ShareCover } from './shareVideo';
import { timeoutSignal } from './timeoutSignal';

export const SHARE_AUDIO_JOB = 'share_audio';
/** The embed's MP3: small enough to start at once on a phone, clear enough for a loop. */
export const SHARE_AUDIO_KBPS = 128;
/** Bars of the waveform the player may draw (it draws fewer on a narrow page). */
export const PEAK_COUNT = 120;
const SAMPLE_RATE = 48000;
const SILENT_PEAK = 1e-5;
/** A busy render worker: the render is asked for again this much later. */
export const BUSY_RETRY_MS = 60_000;

export interface ShareAudioDeps {
  db: Db;
  store: ProjectStore;
  render: RenderFn;
  config: RenderConfig;
  /** Where the PCM waits while it arrives (CACHE_DIR/renders). */
  tmpDir: string;
  /** Where the MP3s live (CACHE_DIR/share-audio). */
  dir: string;
  /** The cover of the share's MP4 (shares/card.ts); without it no MP4 is made. */
  card?: ShareCover;
  inspect?: SongCheck;
  alert?: AlertSender;
  /** The owner's uploaded samples, as render/index.ts RenderDeps.samples. */
  samples?: { origin: string; host: string; issue(ownerId: string, scope?: { project?: string }): string };
}

export interface ShareAudio {
  status: 'queued' | 'running' | 'done' | 'failed';
  version: string;
  file: string | null;
  seconds: number | null;
  peaks: number[] | null;
  error: string | null;
}

/** The share's audio row (null: never asked for). */
export async function shareAudioOf(db: Queryable, shareId: string): Promise<ShareAudio | null> {
  const r = (await db.query('select * from share_audio where share_id = $1', [shareId])).rows[0];
  if (!r) return null;
  return { status: r.status, version: (r.version as Date).toISOString(), file: r.file, seconds: r.seconds, peaks: r.peaks, error: r.error };
}

/**
 * Asks for a render of the share's code as it is now (its updated_at is the version). Inside the share's own
 * transaction, so a share that is refused asks for nothing. A done render of another version keeps playing meanwhile.
 */
export async function queueShareAudio(q: Queryable, shareId: string): Promise<void> {
  await q.query(
    `insert into share_audio (share_id, version, status) select id, updated_at, 'queued' from shares where id = $1
     on conflict (share_id) do update set version = excluded.version, status = case when share_audio.status = 'done' and share_audio.version = excluded.version then 'done' else 'queued' end,
       error = null, updated_at = now()`,
    [shareId],
  );
  await enqueue(q, SHARE_AUDIO_JOB, { shareId });
}

/** Queues a render for every live share with none of its current version (existing shares, once). Returns how many. */
export async function backfillShareAudio(db: Queryable): Promise<number> {
  const r = await db.query<{ id: string }>(
    `select s.id from shares s where ${LIVE_SHARE}
       and not exists (select 1 from share_audio a where a.share_id = s.id and a.version = s.updated_at)`,
  );
  for (const { id } of r.rows) await queueShareAudio(db, id);
  return r.rows.length;
}

/**
 * The waveform of an interleaved float32 file: the loudest sample of each of `count` slices, scaled so the loudest slice
 * is 1, rounded to two places.
 */
export async function peaksOf(file: string, channels: number, count = PEAK_COUNT): Promise<number[]> {
  const frames = Math.floor((await fs.stat(file)).size / (4 * channels));
  const per = Math.max(1, frames / count);
  const out = new Array<number>(count).fill(0);
  let frame = 0;
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of createReadStream(file, { highWaterMark: 1 << 20 })) {
    const buf = rest.length ? Buffer.concat([rest, chunk as Buffer]) : (chunk as Buffer);
    const whole = Math.floor(buf.length / (4 * channels)) * 4 * channels;
    for (let o = 0; o < whole; o += 4 * channels, frame++) {
      const slot = Math.min(count - 1, Math.floor(frame / per));
      for (let ch = 0; ch < channels; ch++) {
        const v = Math.abs(buf.readFloatLE(o + 4 * ch));
        if (v > out[slot]) out[slot] = v;
      }
    }
    rest = buf.subarray(whole);
  }
  const top = Math.max(...out);
  return out.map((v) => (top > 0 ? Math.round((v / top) * 100) / 100 : 0));
}

class Refused extends Error {}

/** The job handlers for the render worker's queue (index.ts passes them with the parts pack's). */
export function shareAudioHandlers(d: ShareAudioDeps): JobHandlers {
  const alone = (): JobContext => ({ jobId: 0, attempt: 1, maxAttempts: 1, signal: new AbortController().signal });
  return {
    [SHARE_AUDIO_JOB]: (payload: { shareId: string }, ctx?: JobContext) => renderShareAudio(d, String(payload?.shareId ?? ''), ctx ?? alone()),
    [SHARE_VIDEO_JOB]: (payload: { shareId: string }, ctx?: JobContext) => makeShareVideo(d, String(payload?.shareId ?? ''), ctx ?? alone()),
  };
}

async function renderShareAudio(d: ShareAudioDeps, shareId: string, ctx: JobContext): Promise<void> {
  const s = (await d.db.query<{ id: string; owner_id: string; project_id: string; name: string; code: string; updated_at: Date; nickname: string | null; slug: string | null }>(
    `select s.id, s.owner_id, s.project_id, s.name, s.code, s.updated_at, u.nickname, p.slug
     from shares s join users u on u.id = s.owner_id left join projects p on p.id = s.project_id and p.trashed_at is null
     where s.id = $1 and ${LIVE_SHARE}`,
    [shareId],
  )).rows[0];
  if (!s) return;   // stopped, taken down, deleted: no page plays it
  const done = (await d.db.query<{ file: string | null }>('select file from share_audio where share_id = $1 and status = $2 and version = $3', [s.id, 'done', s.updated_at])).rows[0];
  if (done) {
    // shared again after a stop: the sound is still there, its MP4 is not
    if (done.file && !(await fs.stat(path.join(d.dir, videoName(done.file))).catch(() => null))) await enqueue(d.db, SHARE_VIDEO_JOB, { shareId: s.id });
    return;
  }
  await d.db.query(
    `insert into share_audio (share_id, version, status) values ($1, $2, 'running')
     on conflict (share_id) do update set status = 'running', updated_at = now()`,
    [s.id, s.updated_at],
  );
  const started = Date.now();
  const timeoutMs = d.config.timeoutMs(d.config.maxSeconds);
  const timer = timeoutSignal(timeoutMs);
  const stop = new AbortController();
  const signal = AbortSignal.any([ctx.signal, timer, stop.signal]);
  const stem = `${s.id}-${s.updated_at.getTime()}`;
  const pcm = path.join(d.tmpDir, `share-${stem}.f32`);
  const wav = path.join(d.tmpDir, `share-${stem}.wav`);
  const mp3Tmp = path.join(d.dir, `.${stem}.mp3`);
  try {
    const song = await (d.inspect ?? checkSong)(s.code, s.owner_id);
    if (song.error) throw new Refused(song.error);
    const own = d.samples && s.slug && (await d.store.sampleNames(s.owner_id, s.slug).catch(() => [])).length
      ? { origin: d.samples.origin, host: d.samples.host, base: `/samples/${encodeURIComponent(d.samples.issue(s.owner_id, { project: s.project_id }))}/${encodeURIComponent(s.slug)}` } satisfies RenderSamples
      : undefined;
    await fs.mkdir(d.tmpDir, { recursive: true });
    await fs.mkdir(d.dir, { recursive: true });
    const peak = new PeakTracker();
    const out = await fs.open(pcm, 'w');
    const cap = Math.ceil((d.config.maxSeconds + 1) * SAMPLE_RATE) * 2 * 4;
    const cycles = typeof song.cycles === 'number' && Number.isFinite(song.cycles) && song.cycles > 0 ? Math.min(song.cycles, MAX_WORKER_CYCLES) : FALLBACK_CYCLES;
    let summary;
    try {
      summary = await d.render(
        { code: s.code, cycles, maxSeconds: d.config.maxSeconds, sampleRate: SAMPLE_RATE, timeoutMs, ...(own ? { samples: own } : {}) },
        {
          signal,
          onPcm: async (b) => {
            if (peak.bytes + b.length > cap) { stop.abort(); throw new Refused('The track sent more sound than its length allows.'); }
            peak.push(b);
            await out.write(b);
          },
        },
      );
    } finally {
      await out.close();
    }
    if (signal.aborted) throw new Error('aborted');
    if (summary.missing.length) throw new Refused(`These sounds are not available on Shawarma: ${summary.missing.join(', ')}.`);
    if (!(peak.peak > SILENT_PEAK)) throw new Refused('The track is silent.');
    const peaks = await peaksOf(pcm, 2);
    await convertPcm(pcm, { channels: 2, sampleRate: summary.sampleRate, peak: peak.peak, wav, mp3: mp3Tmp, kbps: SHARE_AUDIO_KBPS, meta: { title: s.name, artist: s.nickname, comment: CREDIT_LINE } });
    const file = `${stem}.mp3`;
    await fs.rename(mp3Tmp, path.join(d.dir, file));
    const bytes = (await fs.stat(path.join(d.dir, file))).size;
    await d.db.query(
      `update share_audio set status = 'done', version = $2, file = $3, seconds = $4, bytes = $5, peaks = $6, error = null, render_ms = $7, updated_at = now() where share_id = $1`,
      [s.id, s.updated_at, file, summary.seconds, bytes, JSON.stringify(peaks), Date.now() - started],
    );
    // the older versions' files of this share go
    for (const f of await fs.readdir(d.dir).catch(() => [] as string[])) {
      if (f.startsWith(`${s.id}-`) && f !== file) await fs.rm(path.join(d.dir, f), { force: true });
    }
    await enqueue(d.db, SHARE_VIDEO_JOB, { shareId: s.id });
    log.info('share audio done', { share: s.id, seconds: Math.round(summary.seconds), ms: Date.now() - started, bytes });
  } catch (e) {
    if (ctx.signal.aborted) {
      await d.db.query(`update share_audio set status = 'queued' where share_id = $1`, [s.id]);
      throw e;
    }
    // the render worker is busy with something else (an export, the daily machine, the other server): later, no try spent
    if (e instanceof RenderServiceError && e.code === 'busy') {
      await d.db.query(`update share_audio set status = 'queued' where share_id = $1`, [s.id]);
      await enqueue(d.db, SHARE_AUDIO_JOB, { shareId: s.id }, new Date(Date.now() + BUSY_RETRY_MS));
      return;
    }
    const songFault = e instanceof Refused || (e instanceof RenderServiceError && e.code === 'song_error');
    if (songFault || ctx.attempt >= ctx.maxAttempts) {
      const raw = scrubPaths(timer.aborted ? `timed out after ${Math.round(timeoutMs / 1000)} s` : (e as Error).message ?? String(e), [d.tmpDir, d.dir]);
      await d.db.query(`update share_audio set status = 'failed', error = $2, updated_at = now() where share_id = $1`, [s.id, (songFault ? (e as Error).message : raw).slice(0, 500)]);
      if (!songFault) {
        reportError(e, { where: `job ${SHARE_AUDIO_JOB}`, userId: s.owner_id });
        void d.alert?.(`Shawarma: a shared track's embed audio failed twice (${raw.slice(0, 160)}).`).catch(() => {});
      }
      return;
    }
    await d.db.query(`update share_audio set status = 'queued' where share_id = $1`, [s.id]);
    throw e;
  } finally {
    await Promise.all([pcm, wav, mp3Tmp].map((f) => fs.rm(f, { force: true })));
  }
}
