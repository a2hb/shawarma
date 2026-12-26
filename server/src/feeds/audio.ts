// The feed's MP3s: one render of each daily track in the feed, on the render worker's queue (render/index.ts), kept in
// CACHE_DIR/feed-audio/<track id>.mp3. A sweep (feeds/sweep.ts) asks for the ones that are missing and removes those that
// left the feed or were taken off the site. Cost: one render turn a day and about 1 MB per minute of track, 30 tracks.
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Db } from '../db';
import { convertPcm, CREDIT_LINE, PeakTracker } from '../http/exports';
import { enqueue, type JobContext, type JobHandlers } from '../jobs/queue';
import { log } from '../log';
import { publicDailyById } from '../daily/store';
import { RenderServiceError } from '../render/client';
import { checkSong, FALLBACK_CYCLES, MAX_WORKER_CYCLES, type RenderConfig, type RenderFn, type SongCheck } from '../render/index';
import { BUSY_RETRY_MS, SHARE_AUDIO_KBPS } from '../render/shareAudio';
import { timeoutSignal } from '../render/timeoutSignal';
import { loadFeed } from './load';

export const FEED_AUDIO_JOB = 'feed_audio';
const SAMPLE_RATE = 48000;
/** A track whose render did not work is asked for again only after this long. */
export const RETRY_AFTER_HOURS = 24;

export interface FeedAudioDeps { db: Db; render: RenderFn; config: RenderConfig; tmpDir: string; dir: string; inspect?: SongCheck; now?: () => Date }

export const feedAudioFile = (dir: string, id: string) => path.join(dir, `${id}.mp3`);

/** Asks for the missing MP3s of the feed's tracks (one ask a day per track at most) and removes the files that left it. */
export async function syncFeedAudio(d: Pick<FeedAudioDeps, 'db' | 'dir'>, now: Date): Promise<{ queued: number; removed: number }> {
  const tracks = await loadFeed(d.db, d.dir, now);
  const keep = new Set(tracks.map((x) => `${x.id}.mp3`));
  let removed = 0;
  for (const f of await fs.readdir(d.dir).catch(() => [] as string[])) {
    if (f.endsWith('.mp3') && !f.startsWith('.') && !keep.has(f)) { await fs.rm(path.join(d.dir, f), { force: true }); removed++; }
  }
  let queued = 0;
  for (const x of tracks) {
    if (x.audio) continue;
    const asked = await d.db.query(
      `select 1 from jobs where kind = $1 and payload = $2::jsonb and run_after > now() - make_interval(hours => $3) limit 1`,
      [FEED_AUDIO_JOB, JSON.stringify({ id: x.id }), RETRY_AFTER_HOURS]);
    if (asked.rowCount) continue;
    await enqueue(d.db, FEED_AUDIO_JOB, { id: x.id });
    queued++;
  }
  return { queued, removed };
}

export function feedAudioHandlers(d: FeedAudioDeps): JobHandlers {
  return {
    [FEED_AUDIO_JOB]: async (payload: { id: string }, ctx?: JobContext) => {
      const x = await publicDailyById(d.db, String(payload?.id ?? ''), d.now?.() ?? new Date());
      if (!x) return;   // taken down since
      const file = feedAudioFile(d.dir, x.id);
      if (await fs.stat(file).catch(() => null)) return;
      const pcm = path.join(d.tmpDir, `feed-${x.id}.f32`);
      const wav = path.join(d.tmpDir, `feed-${x.id}.wav`);
      const tmp = path.join(d.dir, `.${x.id}.mp3`);
      const timeoutMs = d.config.timeoutMs(d.config.maxSeconds);
      const stop = new AbortController();
      const signal = AbortSignal.any([timeoutSignal(timeoutMs), stop.signal, ...(ctx ? [ctx.signal] : [])]);
      try {
        const song = await (d.inspect ?? checkSong)(x.code, 'daily-feed');
        if (song.error) { log.warn('feed audio: the track does not run', { day: x.day }); return; }
        await fs.mkdir(d.tmpDir, { recursive: true });
        await fs.mkdir(d.dir, { recursive: true });
        const cycles = typeof song.cycles === 'number' && Number.isFinite(song.cycles) && song.cycles > 0 ? Math.min(song.cycles, MAX_WORKER_CYCLES) : FALLBACK_CYCLES;
        const cap = Math.ceil((d.config.maxSeconds + 1) * SAMPLE_RATE) * 2 * 4;
        const peak = new PeakTracker();
        const out = await fs.open(pcm, 'w');
        let summary;
        try {
          summary = await d.render({ code: x.code, cycles, maxSeconds: d.config.maxSeconds, sampleRate: SAMPLE_RATE, timeoutMs }, {
            signal,
            onPcm: async (b) => {
              if (peak.bytes + b.length > cap) { stop.abort(); throw new Error('The track sent more sound than its length allows.'); }
              peak.push(b);
              await out.write(b);
            },
          });
        } finally { await out.close(); }
        if (signal.aborted) throw new Error('aborted');
        if (summary.missing.length || !(peak.peak > 1e-5)) { log.warn('feed audio: no whole sound', { day: x.day, missing: summary.missing.length }); return; }
        await convertPcm(pcm, { channels: 2, sampleRate: summary.sampleRate, peak: peak.peak, wav, mp3: tmp, kbps: SHARE_AUDIO_KBPS, meta: { title: x.title.en, artist: 'Shawarma', comment: CREDIT_LINE } });
        await fs.rename(tmp, file);
        log.info('feed audio done', { day: x.day, seconds: Math.round(summary.seconds) });
      } catch (e) {
        // the render worker is busy with a person's render: later, no try spent
        if (e instanceof RenderServiceError && e.code === 'busy') { await enqueue(d.db, FEED_AUDIO_JOB, { id: x.id }, new Date(Date.now() + BUSY_RETRY_MS)); return; }
        throw e;
      } finally {
        await Promise.all([pcm, wav, tmp].map((f) => fs.rm(f, { force: true })));
      }
    },
  };
}
