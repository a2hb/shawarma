// Server-side renders: a saved song version made into an MP3 or WAV with no browser of the person's.
//
//   requestRender  checks the project and version are the owner's, keeps the version's code, and queues one
//                  job (jobs table, kind 'render') with a row in `renders` (migration 031)
//   the worker     one render at a time (startRenderWorker, its own queue worker): checks the song with the
//                  check service, has the render worker (studio/render-service, a headless Chromium running
//                  the app's own offline export) play it into float32 PCM, then converts it with the export
//                  path (http/exports.ts convertPcm) into the project's exports folder, like an app export
//   getRender      the owner's render: queued, running, done (with the download URL) or failed (with why)
//
// A deploy never loses a render: the job is in Postgres; a worker that stops mid-render puts it back
// (jobs/queue.ts), and the next server starts it again. One retry for passing trouble (the worker restarted,
// a timeout); none when the song itself is the problem (its code fails, its sounds are missing, it is silent).
// Who may render (Pro) is the caller's rule; storage is checked here, with the same rule as app exports.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AlertSender } from '../alerts';
import { CheckHangError, CheckUnavailableError, inspect, precheck } from '../check/client';
import { tx, type Db, type Queryable } from '../db';
import type { Taken } from '../billing/entitlements';
import { convertPcm, type Credit, defaultExportName, PeakTracker, scrubPaths, type ExportRoom } from '../http/exports';
import { enqueue, JobLater, startWorker, type JobContext, type JobHandlers } from '../jobs/queue';
import { log } from '../log';
import { reportError } from '../monitoring';
import { InvalidIdError, NotFoundError, type ProjectStore } from '../projects/store';
import { fittedSeconds } from '@shawarma/shared';
import { exactCode } from './exact';
import { isRenderBusy, RENDER_BUSY_RETRY_MS, renderOnService, RenderServiceError, type RenderSamples, type RenderServiceRequest, type RenderSummary } from './client';
import { timeoutSignal } from './timeoutSignal';

export const RENDER_JOB = 'render';
export type RenderFormat = 'mp3' | 'wav';
export type RenderStatus = 'queued' | 'running' | 'done' | 'failed';

/** Cycles rendered for a song without arrange() (its length is unknown): the app export's fixed loop (export/range.ts). */
export const FALLBACK_CYCLES = 8;
/** The render worker takes 0 < cycles <= this (studio/render-service/src/server.mjs parseRequest). */
export const MAX_WORKER_CYCLES = 100_000;
const SAMPLE_RATE = 48000;
/** Below this peak the render counts as silent (about -100 dBFS). */
const SILENT_PEAK = 1e-5;

export interface RenderConfig {
  /** Longest render, in seconds: a longer song is cut there (and a smaller maxSeconds is kept). */
  maxSeconds: number;
  /** Time limit for one try of a render this long. */
  timeoutMs: (seconds: number) => number;
  /** Tries per render, the first included (2: one retry). */
  maxAttempts: number;
  /** Wait before the retry. */
  retryDelayMs: number;
  /** Renders one person may have waiting or running at once. */
  maxOpenPerOwner: number;
}

/**
 * Defaults (docs/RUNNING.md, render worker): renders up to 5 minutes (SHAWARMA_RENDER_MAX_SECONDS), a try
 * may take 2 minutes plus a second per second of audio (SHAWARMA_RENDER_TIMEOUT_MS sets one fixed limit),
 * one retry after 30 s, 3 waiting per person.
 */
export function renderConfigFromEnv(env: NodeJS.ProcessEnv = process.env): RenderConfig {
  const num = (v: string | undefined, d: number) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };
  const fixed = Number(env.SHAWARMA_RENDER_TIMEOUT_MS);
  return {
    maxSeconds: num(env.SHAWARMA_RENDER_MAX_SECONDS, 300),
    timeoutMs: Number.isFinite(fixed) && fixed > 0 ? () => fixed : (s) => 120_000 + s * 1000,
    maxAttempts: 2,
    retryDelayMs: 30_000,
    maxOpenPerOwner: num(env.SHAWARMA_RENDER_MAX_OPEN, 3),
  };
}

export type RenderFn = (req: RenderServiceRequest, o: { onPcm: (b: Buffer) => Promise<void> | void; signal?: AbortSignal }) => Promise<RenderSummary>;
/** What the check service says about the song: its length in cycles (null: no arrange()), or its error. */
export type SongCheck = (code: string, ownerId: string) => Promise<{ cycles: number | null; error?: string }>;

export interface RenderDeps {
  /** The track's code made to an exact length (exact.ts; tests give their own). */
  exact?: typeof exactCode;
  db: Db;
  store: ProjectStore;
  /** The render worker (renderOnService against RENDER_SERVICE_URL; tests pass a fake). */
  render: RenderFn;
  config: RenderConfig;
  /** Where the PCM is kept while it arrives (CACHE_DIR/renders). */
  tmpDir: string;
  /** Default: the check service's pre-flight (hangs) and inspect (errors, length). */
  inspect?: SongCheck;
  /** Hosted: the storage the person has left (http/hosted.ts exportRoom). Unset: no quota. */
  room?: (owner: string, replacing: number) => Promise<ExportRoom>;
  /**
   * Hosted: what a finished file carries and costs its owner. `meta`: the tags of a file that must name Shawarma (Free),
   * else null; `take`: counts the download as the file lands (billing/entitlements.ts takeMp3). Unset: no tags, no count.
   */
  download?: (row: { owner: string; projectId: string; code: string; format: RenderFormat }) => Promise<{ meta: Credit | null; take: () => Promise<Taken> }>;
  /** The operator hears about renders that failed for good for a reason other than the song. */
  alert?: AlertSender;
  /**
   * Hosted: how the worker reaches the owner's uploaded samples for one render. `origin`: this server as the worker
   * sees it (SHAWARMA_RENDER_SAMPLES_ORIGIN), `host`: the Host its sample routes answer, `issue`: a short-lived
   * signed sample token for one person (auth/sessions.ts sampleTokens). Unset: renders see the packs and kits only.
   */
  samples?: { origin: string; host: string; issue(ownerId: string, scope?: { project?: string }): string };
}

/** One person has too many renders waiting already. */
export class RenderLimitError extends Error {
  readonly code = 'render_busy';
}
/** The song itself cannot be rendered: no second try. */
class RenderRefused extends Error {}
/** A render that found the worker busy waits its turn this long; after that it counts as a failure on our side. */
const MAX_BUSY_WAIT_MS = 30 * 60_000;

/** The person's words for a render whose job will never run again (its worker died on the last try). */
const STOPPED = 'The render stopped before it finished. Ask for it again.';

/**
 * SQL: the render `r` still has a job that can run (not done, and tries left or a try running now). A render
 * without one is spent: getRender reads it as failed, it holds no slot, and expireSpentRenders settles it.
 * `$max`, `$stale`: the parameters holding maxAttempts and the stale-lock time in ms.
 */
const liveJob = (max: string, stale: string) => `exists (select 1 from jobs j where j.id = r.job_id and j.done_at is null
  and (j.attempts < ${max}::int or (j.locked_at is not null and j.locked_at >= now() - make_interval(secs => ${stale}::double precision / 1000))))`;

let current: RenderDeps | null = null;
/** Sets up renders for this process (server start). */
export function initRender(deps: RenderDeps): void { current = deps; }
/** Tests: forget the setup. */
export function resetRender(): void { current = null; }
const deps = (): RenderDeps => {
  if (!current) throw new Error('renders are not set up in this server (initRender)');
  return current;
};

/** The render worker at `url` (RENDER_SERVICE_URL) with its key, as a RenderFn. */
export function serviceRenderer(url: string, key: string): RenderFn {
  return (req, o) => renderOnService(url, key, req, o);
}

const RENDER_ID = /^rnd_[0-9a-f]{24}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Queues a render of one saved version of the owner's project (`projectId`: the project's uuid, projects.id;
 * `versionId`: the version's id, as listVersions gives it). NotFoundError for a project or version that is
 * not theirs (or not there), RenderLimitError when they have `maxOpenPerOwner` renders waiting already.
 * `maxSeconds` (optional) shortens the render; it is never longer than the server's cap.
 */
export async function requestRender(args: { ownerId: string; projectId: string; versionId: string; format: 'mp3' | 'wav'; maxSeconds?: number; /** Made to exactly this many seconds, with an end (exact.ts). */ exactSeconds?: number }): Promise<{ jobId: string }> {
  const d = deps();
  if (args.format !== 'mp3' && args.format !== 'wav') throw new InvalidIdError(`format must be mp3 or wav, not ${JSON.stringify(args.format)}`);
  if (args.maxSeconds !== undefined && !(Number.isFinite(args.maxSeconds) && args.maxSeconds > 0)) throw new InvalidIdError('maxSeconds must be a positive number of seconds');
  if (!UUID.test(args.ownerId) || !UUID.test(args.projectId)) throw new NotFoundError('That track was not found.');
  // projectId is the project's uuid (projects.id), never its per-owner slug
  const slug = (await d.db.query<{ slug: string }>('select slug from projects where id = $1 and owner_id = $2 and trashed_at is null', [args.projectId, args.ownerId])).rows[0]?.slug;
  if (!slug) throw new NotFoundError('That track was not found.');
  const project = { id: args.projectId };
  let code: string;
  try {
    code = await d.store.readVersion(args.ownerId, slug, args.versionId);
  } catch (e) {
    if (e instanceof InvalidIdError) throw new NotFoundError(`version not found: ${args.versionId}`);
    throw e;
  }
  if (args.exactSeconds !== undefined) code = await (d.exact ?? exactCode)(code, args.exactSeconds, args.ownerId);
  const maxSeconds = Math.min(args.maxSeconds ?? d.config.maxSeconds, d.config.maxSeconds);
  const id = `rnd_${randomBytes(12).toString('hex')}`;
  await tx(d.db, async (c) => {
    // one person's requests one after another, so parallel requests cannot all pass the count
    await c.query('select pg_advisory_xact_lock(hashtext($1))', [`renders:${args.ownerId}`]);
    const open = (await c.query<{ n: number }>(
      `select count(*)::int as n from renders r where r.owner_id = $1 and r.status in ('queued', 'running') and ${liveJob('$2', '$3')}`,
      [args.ownerId, d.config.maxAttempts, staleLockMs(d.config)],
    )).rows[0].n;
    if (open >= d.config.maxOpenPerOwner) throw new RenderLimitError(`You already have ${open} renders waiting. Wait for one to finish, then ask again.`);
    await c.query(
      `insert into renders (id, owner_id, project_id, version_id, code, format, max_seconds) values ($1, $2, $3, $4, $5, $6, $7)`,
      [id, args.ownerId, project.id, args.versionId, code, args.format, maxSeconds],
    );
    const jobId = await enqueue(c, RENDER_JOB, { renderId: id });
    await c.query('update renders set job_id = $2 where id = $1', [id, jobId]);
  });
  return { jobId: id };
}

/** A lock older than this means the worker that held it is gone (the longest try plus a margin). */
const staleLockMs = (c: RenderConfig) => c.timeoutMs(c.maxSeconds) + 5 * 60_000;

/**
 * The owner's render. NotFoundError for an unknown id or another person's render. `url` (done) is the export's
 * download route (GET, the owner's session), `error` (failed) says why in plain words.
 */
export async function getRender(jobId: string, ownerId: string): Promise<{ status: RenderStatus; url?: string; error?: string }> {
  const d = deps();
  if (!RENDER_ID.test(jobId) || !UUID.test(ownerId)) throw new NotFoundError(`render not found: ${jobId}`);
  const r = (await d.db.query(
    `select r.status, r.file, r.error, p.slug, p.trashed_at, j.attempts as job_attempts, j.done_at as job_done, j.locked_at,
            j.locked_at < now() - make_interval(secs => $3::double precision / 1000) as lock_stale
     from renders r join projects p on p.id = r.project_id left join jobs j on j.id = r.job_id
     where r.id = $1 and r.owner_id = $2`,
    [jobId, ownerId, staleLockMs(d.config)],
  )).rows[0];
  if (!r) throw new NotFoundError(`render not found: ${jobId}`);
  // a trashed track's slug may name a new track now: never hand out a link through it
  if (r.status === 'done' && r.trashed_at) return { status: 'failed', error: 'The track was deleted, so its render is gone.' };
  if (r.status === 'done') return { status: 'done', url: `/api/projects/${encodeURIComponent(r.slug)}/export-files/${encodeURIComponent(r.file)}` };
  if (r.status === 'failed') return { status: 'failed', error: r.error ?? 'The render failed.' };
  // queued or running, but its job can never run again: its worker died on the last try
  const spent = r.job_attempts === null || r.job_done !== null
    || (r.job_attempts >= d.config.maxAttempts && (r.locked_at === null || r.lock_stale));
  if (spent) return { status: 'failed', error: STOPPED };
  return { status: r.status as RenderStatus };
}

/** The render setup in use, or the defaults (monitoring may run before initRender). */
const configNow = (): RenderConfig => current?.config ?? renderConfigFromEnv();

/**
 * Renders waiting and running now (spent ones left out: they will never run), failed in the last 24 hours, and
 * how long the oldest one has waited.
 */
export async function renderStats(db: Queryable, config: RenderConfig = configNow()): Promise<{ queued: number; running: number; failed24h: number; done24h: number; oldestQueuedSec: number | null }> {
  const r = (await db.query(
    `select count(*) filter (where status = 'queued' and live)::int as queued,
            count(*) filter (where status = 'running' and live)::int as running,
            count(*) filter (where status = 'failed' and finished_at > now() - interval '24 hours')::int as failed24h,
            count(*) filter (where status = 'done' and finished_at > now() - interval '24 hours')::int as done24h,
            extract(epoch from now() - min(created_at) filter (where status = 'queued' and live))::int as oldest
     from (select r.*, ${liveJob('$1', '$2')} as live from renders r) r`,
    [config.maxAttempts, staleLockMs(config)],
  )).rows[0];
  return { queued: r.queued, running: r.running, failed24h: r.failed24h, done24h: r.done24h, oldestQueuedSec: r.oldest ?? null };
}

/**
 * Marks renders whose job will never run again (or the job ended without them) as failed, so they stop holding the
 * person's slots and the queue alert. Returns how many.
 */
export async function expireSpentRenders(db: Queryable, config: RenderConfig = configNow()): Promise<number> {
  return (await db.query(
    `update renders r set status = 'failed', error = $3, finished_at = now()
     where r.status in ('queued', 'running') and not ${liveJob('$1', '$2')}`,
    [config.maxAttempts, staleLockMs(config), STOPPED],
  )).rowCount ?? 0;
}

/** The check service's view of a song: hangs and errors refuse it; its arrange() gives its length. */
export const checkSong: SongCheck = async (code, ownerId) => {
  try {
    await precheck(code, { user: ownerId });
  } catch (e) {
    if (e instanceof CheckUnavailableError) throw e;
    if (e instanceof CheckHangError) return { cycles: null, error: 'The track hangs when it runs, so it cannot be rendered. Fix the code first.' };
    return { cycles: null, error: (e as Error).message };
  }
  const r = await inspect(code, { user: ownerId });
  if (!r.ok) return { cycles: null, error: r.error ?? 'The track has an error, so it cannot be rendered.' };
  return { cycles: r.map?.totalCycles ?? null };
};

interface RenderRow {
  id: string; owner_id: string; project_id: string; version_id: string; code: string; format: RenderFormat; max_seconds: number; status: RenderStatus; created_at: Date;
}

/** The export file stem for a render: the project's usual export name, the version number, and the length when cut. */
function stemFor(slug: string, versionId: string, s: RenderSummary, code: string): string {
  const exact = fittedSeconds(code);
  const seq = Number(/^(\d+)-/.exec(versionId)?.[1] ?? 0);
  return `${defaultExportName(slug)}-v${seq}${exact ? `-${String(exact).replace('.', '_')}s` : s.truncated ? `-${Math.round(s.seconds)}s` : ''}`.slice(0, 100).replace(/[-.]+$/, '');
}

/** The job handlers for the render worker's own queue worker. */
export function renderJobHandlers(d: RenderDeps): JobHandlers {
  // called straight (no worker): a single try that nothing stops
  const alone = (): JobContext => ({ jobId: 0, attempt: 1, maxAttempts: 1, signal: new AbortController().signal });
  return { [RENDER_JOB]: (payload: { renderId: string }, ctx?: JobContext) => runRender(d, payload.renderId, ctx ?? alone()) };
}

async function runRender(d: RenderDeps, renderId: string, ctx: JobContext): Promise<void> {
  const row = (await d.db.query<RenderRow>('select * from renders where id = $1', [renderId])).rows[0];
  if (!row || row.status === 'done' || row.status === 'failed') return;   // gone with its project, or settled
  // live projects only: a trashed project's slug may belong to a new track now
  const slug = (await d.db.query<{ slug: string }>('select slug from projects where id = $1 and trashed_at is null', [row.project_id])).rows[0]?.slug;
  if (!slug) {
    await d.db.query(`update renders set status = 'failed', error = $2, finished_at = now() where id = $1`, [row.id, 'The track was deleted, so it was not rendered.']);
    return;
  }
  await d.db.query(`update renders set status = 'running', attempts = $2, started_at = now() where id = $1`, [row.id, ctx.attempt]);
  const started = Date.now();
  const timeoutMs = d.config.timeoutMs(row.max_seconds);
  const timer = timeoutSignal(timeoutMs);
  const stop = new AbortController();
  const signal = AbortSignal.any([ctx.signal, timer, stop.signal]);
  const pcm = path.join(d.tmpDir, `${row.id}.f32`);
  const temps: string[] = [];
  try {
    const song = await (d.inspect ?? checkSong)(row.code, row.owner_id);
    // the project's own samples (uploaded by its owner), for this render only
    const own = d.samples && (await d.store.sampleNames(row.owner_id, slug).catch(() => [])).length
      ? { origin: d.samples.origin, host: d.samples.host, base: `/samples/${encodeURIComponent(d.samples.issue(row.owner_id, { project: row.project_id }))}/${encodeURIComponent(slug)}` } satisfies RenderSamples
      : undefined;
    if (song.error) throw new RenderRefused(song.error);
    await fs.mkdir(d.tmpDir, { recursive: true });
    const peak = new PeakTracker();
    const out = await fs.open(pcm, 'w');
    // the worker may send the render's length plus one second, no more
    const cap = Math.ceil((row.max_seconds + 1) * SAMPLE_RATE) * 2 * 4;
    // arrange weights the check did not test (0, negative, huge): the fixed loop, or the worker's limit
    const cycles = typeof song.cycles === 'number' && Number.isFinite(song.cycles) && song.cycles > 0 ? Math.min(song.cycles, MAX_WORKER_CYCLES) : FALLBACK_CYCLES;
    let summary: RenderSummary;
    try {
      summary = await d.render(
        { code: row.code, cycles, maxSeconds: row.max_seconds, sampleRate: SAMPLE_RATE, timeoutMs, ...(own ? { samples: own } : {}) },
        {
          signal,
          onPcm: async (b) => {
            if (peak.bytes + b.length > cap) {
              stop.abort();
              throw new RenderRefused('The track sent more sound than its length allows, so the render was stopped.');
            }
            peak.push(b);
            await out.write(b);
          },
        },
      );
    } finally {
      await out.close();
    }
    if (signal.aborted) throw new Error('aborted');
    if (summary.missing.length) throw new RenderRefused(`These sounds are not available on Shawarma: ${summary.missing.join(', ')}. Use other sounds, then ask again.`);
    if (peak.bytes !== summary.frames * 2 * 4) throw new Error(`the render worker sent ${peak.bytes} bytes for ${summary.frames} frames`);
    if (!(peak.peak > SILENT_PEAK)) throw new RenderRefused('The track is silent: the render has no sound in it.');

    const file = `${stemFor(slug, row.version_id, summary, row.code)}.${row.format}`;
    const final = await d.store.exportPath(row.owner_id, slug, file);
    await fs.mkdir(path.dirname(final), { recursive: true });
    // temporary names the export sweep knows (`.<32 hex>-<name>`), so a crash leaves nothing for good
    const tmpName = (f: string) => path.join(path.dirname(final), `.${randomBytes(16).toString('hex')}-${f}`);
    const wav = tmpName(`${file}.wav`);
    const mp3 = row.format === 'mp3' ? tmpName(file) : undefined;
    temps.push(wav, ...(mp3 ? [mp3] : []));
    const download = d.download ? await d.download({ owner: row.owner_id, projectId: row.project_id, code: row.code, format: row.format }) : null;
    await convertPcm(pcm, { channels: 2, sampleRate: summary.sampleRate, peak: peak.peak, wav, mp3, meta: download?.meta ?? null });
    const result = mp3 ?? wav;
    const bytes = (await fs.stat(result)).size;
    if (d.room) {
      const replacing = (await fs.stat(final).catch(() => null))?.size ?? 0;
      const room = await d.room(row.owner_id, replacing);
      if (bytes > room.bytes) throw new RenderRefused(room.error);
    }
    const taken = download ? await download.take() : null;
    if (taken && !taken.ok) throw new RenderRefused(taken.refusal.error);
    try { await fs.rename(result, final); } catch (e) { await taken?.undo(); throw e; }
    await d.store.listExports(row.owner_id, slug).catch(() => {});   // the exports table follows the new file
    await d.db.query(
      `update renders set status = 'done', file = $2, seconds = $3, bytes = $4, truncated = $5, render_ms = $6, error = null, finished_at = now() where id = $1`,
      [row.id, file, summary.seconds, bytes, summary.truncated, Date.now() - started],
    );
    log.info('render done', { render: row.id, seconds: Math.round(summary.seconds), ms: Date.now() - started, bytes });
  } catch (e) {
    if (ctx.signal.aborted) {
      // the worker is stopping (a deploy): back in the queue, the next worker starts it again
      await d.db.query(`update renders set status = 'queued' where id = $1`, [row.id]);
      throw e;
    }
    // its turn has not come: later, no try spent
    if (isRenderBusy(e) && Date.now() - new Date(row.created_at).getTime() < MAX_BUSY_WAIT_MS) {
      await d.db.query(`update renders set status = 'queued' where id = $1`, [row.id]);
      throw new JobLater(RENDER_BUSY_RETRY_MS, (e as Error).message);
    }
    const timedOut = timer.aborted;
    const songFault = e instanceof RenderRefused || (e instanceof RenderServiceError && e.code === 'song_error');
    // the worker refused the request itself (400 and the like): another try sends the same request
    const refusedRequest = e instanceof RenderServiceError && /^http_4\d\d$/.test(e.code) && e.code !== 'http_429';
    const raw = scrubPaths(timedOut ? `timed out after ${Math.round(timeoutMs / 1000)} s` : (e as Error).message ?? String(e), [d.tmpDir]);
    if (songFault || refusedRequest || ctx.attempt >= ctx.maxAttempts) {
      const error = songFault ? (e as Error).message
        : timedOut ? `The render took longer than ${Math.round(timeoutMs / 1000)} s, so it was stopped. Ask for a shorter render (maxSeconds).`
        : 'The render did not work because of a problem on our side. Try again in a few minutes.';
      await d.db.query(`update renders set status = 'failed', error = $2, finished_at = now() where id = $1`, [row.id, error]);
      if (!songFault) {
        reportError(e, { where: `job ${RENDER_JOB}`, userId: row.owner_id });
        void d.alert?.(`Shawarma: a render failed${refusedRequest ? ' (the worker refused the request)' : ' twice'} (${raw.slice(0, 160)}).`).catch(() => {});
      }
      return;
    }
    // passing trouble: the queue tries once more after the retry delay
    await d.db.query(`update renders set status = 'queued', error = $2 where id = $1`, [row.id, raw.slice(0, 1000)]);
    throw timedOut ? new Error(raw) : e;
  } finally {
    await Promise.all([pcm, ...temps].map((f) => fs.rm(f, { force: true })));
  }
}

/**
 * The render worker's queue worker: render jobs only, one at a time, with the render's own retry rule.
 * Stopping it (shutdown) stops the render in hand and puts it back in the queue. Returns the stop function.
 * `more`: other work for the same render worker, taken in the same turn (the parts pack's runs, partsPack.ts), so
 * the worker is never asked for two things at once.
 */
export function startRenderWorker(d: RenderDeps, more: JobHandlers = {}): () => Promise<void> {
  return startWorker(d.db, { ...renderJobHandlers(d), ...more }, {
    pollMs: 2000,
    maxAttempts: d.config.maxAttempts,
    backoffMs: () => d.config.retryDelayMs,
    lockTimeoutMs: staleLockMs(d.config),
  });
}

/**
 * Every `everyMs`, alerts (rate-limited by the caller's sender) when renders pile up: one has waited longer
 * than `maxWaitSec`. Returns the stop function.
 */
export function watchRenderQueue(db: Queryable, alert: AlertSender, o: { everyMs?: number; maxWaitSec?: number } = {}): () => void {
  const maxWait = o.maxWaitSec ?? 15 * 60;
  const t = setInterval(() => {
    void expireSpentRenders(db).catch((e) => log.warn('render sweep', { err: e })).then(() => renderStats(db)).then((s) => {
      if (s.oldestQueuedSec !== null && s.oldestQueuedSec > maxWait) {
        return alert(`Shawarma: ${s.queued} render(s) waiting, the oldest for ${Math.round(s.oldestQueuedSec / 60)} min. Is the render worker running?`);
      }
    }).catch((e) => log.warn('render queue check', { err: e }));
  }, o.everyMs ?? 5 * 60_000);
  t.unref();
  return () => clearInterval(t);
}
