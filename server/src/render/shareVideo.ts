// The share as a small video: Discord and other chat apps play a pasted link in place only when the page names an
// MP4 (og:video; they list no audio tag). So after a share's MP3 is done (shareAudio.ts), the same queue makes
// CACHE_DIR/share-audio/<share>-<version>.mp4: the link-preview picture (shares/card.ts) as a still, with the first
// 60 seconds of the sound. The page names it only while the file is there (shares/routes.ts songPageHtml). cost: a
// few seconds of ffmpeg per share or update, about 1 MB of disk each; no model, no render worker turn. No row of its
// own: the file's name says the version. Stopping, or a take-down, deletes it (dropShareVideo); start-up deletes
// what a suspended or deleted account left (backfillShareVideo). The route asks "is it shared?" every time.
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Db, Queryable } from '../db';
import { enqueue, type JobContext } from '../jobs/queue';
import { log } from '../log';
import { LIVE_SHARE } from '../shares/shares';
import { spawnFfmpeg } from './ffmpeg';

export const SHARE_VIDEO_JOB = 'share_video';
export const SHARE_VIDEO_SECONDS = 60;
/** Chat apps refuse big files: one over this is not kept. */
export const SHARE_VIDEO_MAX_BYTES = 8 * 1024 * 1024;
export const SHARE_VIDEO_SIZE = { width: 1280, height: 720 };
const TIMEOUT_MS = 90_000;

/** The share's cover picture (shares/card.ts shareCardPng); null when it cannot be drawn. */
export type ShareCover = (key: string, s: { name: string; maker: string | null; code: string }) => Promise<Buffer | null>;

export const videoName = (mp3: string) => mp3.replace(/\.mp3$/, '.mp4');

function ffmpeg(args: string[], signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const ff = spawnFfmpeg(['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: ['ignore', 'ignore', 'pipe'], signal, killSignal: 'SIGKILL' });
    let err = '';
    ff.stderr?.on('data', (d) => { err = (err + String(d)).slice(-1000); });
    ff.on('error', reject);
    ff.on('close', (c) => { if (c === 0) resolve(); else reject(new Error(err.trim().slice(-300) || `ffmpeg ended with ${c}`)); });
  });
}

/** The job: the MP4 of the share's done MP3, when there is none. A failure leaves the page as it was without it. */
export async function makeShareVideo(d: { db: Db; dir: string; tmpDir: string; card?: ShareCover | undefined }, shareId: string, ctx: JobContext): Promise<void> {
  const s = (await d.db.query<{ id: string; name: string; code: string; updated_at: Date; nickname: string | null; file: string; seconds: number }>(
    `select s.id, s.name, s.code, s.updated_at, u.nickname, a.file, a.seconds
       from shares s join users u on u.id = s.owner_id join share_audio a on a.share_id = s.id and a.status = 'done' and a.version = s.updated_at and a.file is not null
      where s.id = $1 and ${LIVE_SHARE}`, [shareId])).rows[0];
  if (!s || !d.card) return;
  const out = path.join(d.dir, videoName(s.file));
  if (await fs.stat(out).catch(() => null)) return;
  const png = await d.card(s.updated_at.toISOString(), { name: s.name, maker: s.nickname, code: s.code });
  if (!png) return;
  await fs.mkdir(d.tmpDir, { recursive: true });
  const still = path.join(d.tmpDir, `share-${path.basename(out)}.png`);
  const tmp = path.join(d.dir, `.${path.basename(out)}`);
  const length = Math.min(SHARE_VIDEO_SECONDS, s.seconds);
  const { width: w, height: h } = SHARE_VIDEO_SIZE;
  const cut = s.seconds > SHARE_VIDEO_SECONDS ? ['-af', `afade=t=out:st=${SHARE_VIDEO_SECONDS - 2}:d=2`] : [];
  try {
    await fs.writeFile(still, png);
    await ffmpeg([
      '-loop', '1', '-framerate', '2', '-i', still, '-i', path.join(d.dir, s.file), '-t', String(length), '-map', '0:v', '-map', '1:a', '-map_metadata', '-1', '-metadata', `title=${s.name}`,
      '-vf', `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=0xf2f2f0,format=yuv420p`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'stillimage', '-crf', '26', '-threads', '1', ...cut, '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', tmp,
    ], AbortSignal.any([ctx.signal, AbortSignal.timeout(TIMEOUT_MS)]));
    if ((await fs.stat(tmp)).size > SHARE_VIDEO_MAX_BYTES) { log.warn('share video too big, not kept', { share: s.id }); return; }
    await fs.rename(tmp, out);
    // stopped or updated while it was made: the page has no use for it
    if (!(await d.db.query(`select 1 from shares s where s.id = $1 and s.updated_at = $2 and ${LIVE_SHARE}`, [s.id, s.updated_at])).rowCount) await fs.rm(out, { force: true });
  } catch (e) {
    if (ctx.signal.aborted || ctx.attempt < ctx.maxAttempts) throw e;
    log.warn('share video failed', { share: s.id, err: e });
  } finally {
    await Promise.all([still, tmp].map((f) => fs.rm(f, { force: true })));
  }
}

/** Deletes the share's MP4 (stopped or taken down). */
export async function dropShareVideo(dir: string, shareId: string): Promise<void> {
  for (const f of await fs.readdir(dir).catch(() => [] as string[])) if (f.startsWith(`${shareId}-`) && f.endsWith('.mp4')) await fs.rm(path.join(dir, f), { force: true });
}

/** At start: a job for every live share whose sound is done and has no MP4, and no file left of any other share. */
export async function backfillShareVideo(db: Queryable, dir: string): Promise<{ queued: number; removed: number }> {
  const live = (await db.query<{ id: string; file: string }>(
    `select s.id, a.file from shares s join share_audio a on a.share_id = s.id and a.status = 'done' and a.version = s.updated_at and a.file is not null where ${LIVE_SHARE}`)).rows;
  const want = new Map(live.map((r) => [videoName(r.file), r.id]));
  const have = new Set((await fs.readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith('.mp4') && !f.startsWith('.')));
  let queued = 0, removed = 0;
  for (const f of have) if (!want.has(f)) { await fs.rm(path.join(dir, f), { force: true }); removed++; }
  for (const [f, id] of want) if (!have.has(f)) { await enqueue(db, SHARE_VIDEO_JOB, { shareId: id }); queued++; }
  return { queued, removed };
}
