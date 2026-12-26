// The parts pack ("Get the parts" in Downloads): one zip with each part of a track as its own WAV, the whole track,
// a MIDI file of the notes, one WAV that repeats with no gap, and credits.txt (the plain rules: shared/partsPack.ts).
//
//   requestPack   checks the plan, the caps and the track, keeps the newest saved version's code and queues the
//                 first run (jobs table, kind 'parts_pack') with a row in `part_packs` (migration 071)
//   the worker    the render worker's own queue worker (render/index.ts startRenderWorker), so a pack and a render
//                 never use the render worker at once. One file per run: the whole track, then each part alone (the
//                 track with every other part muted, as the player's Mute does), then the loop, then the zip. Each
//                 run queues the next, so other people's renders get their turn in between, a run is never longer
//                 than one render, and a deploy loses at most the run in hand (the files made so far wait in
//                 CACHE_DIR/renders/pack-<id>, which both colours share).
//   packView      what the Downloads card shows: what a pack of this track holds, and the newest pack's state
//
// The game files (render/gamePack.ts) are a second kind of pack: the same table (`kind`, migration 090), queue, caps
// and room checks, with its own runs. What differs between the two is a PackRecipe.
//
// Every WAV is cut to the whole track's exact sample count and scaled by the whole track's gain (its peak at
// -1 dBFS, as every download), so the parts line up in any editor and add up to the whole track.
// Bounds: PACK_MAX_PARTS parts and PACK_MAX_SECONDS of track (more is refused, never cut), one pack per person at a
// time, `dailyCap` a day per person, `maxOpen` in the works on the whole server, and the plan's storage.
import { randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import {
  creditsText, loopFrames, loopProgram, midiFile, midiTracks, PACK_FALLBACK_CYCLES, PACK_MAX_PARTS, PACK_MAX_SECONDS, packPlan, partLanes, pickLoop, ProgramError,
  certificatePath, certificateText, soloCode, soundCreditsNeeded, type Certificate, type LoopPick, type NoteRow, type PackFile, type SongMap, type SoundPackSet,
} from '@shawarma/shared';
import type { AlertSender } from '../alerts';
import { CheckHangError, CheckUnavailableError, inspect, precheck, queryNotes } from '../check/client';
import { tx, type Db } from '../db';
import { createZip } from '../files/zipWriter';
import { f32ToWav24, NORMALISE_DB, normaliseGain, PeakTracker, scrubPaths, wavBytesFor, type ExportRoom } from '../http/exports';
import { enqueue, JobLater, type JobContext, type JobHandlers } from '../jobs/queue';
import { log } from '../log';
import { setting } from '../appSettings/store';
import { reportError } from '../monitoring';
import { NotFoundError, type ProjectStore } from '../projects/store';
import { isRenderBusy, RENDER_BUSY_RETRY_MS, RenderServiceError, type RenderSamples, type RenderSummary } from './client';
import type { RenderConfig, RenderFn } from './index';
import { timeoutSignal } from './timeoutSignal';
import type { GameManifest } from './gamePack';

export const PARTS_JOB = 'parts_pack';
export type PackKind = 'parts' | 'game';
export type PackStatus = 'queued' | 'running' | 'done' | 'failed';
export const SAMPLE_RATE = 48000;
export const SILENT_PEAK = 1e-5;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface PackConfig {
  /** Longest track a pack is made for, in seconds. */
  maxSeconds: number;
  /** Time limit for one run (one file) of a track this long. */
  timeoutMs: (seconds: number) => number;
  /** Tries per run, the first included. */
  maxAttempts: number;
  /** Packs one person may ask for in 24 hours. */
  dailyCap: number;
  /** Packs in the works on the whole server at once (each keeps its files so far on the shared disk). */
  maxOpen: number;
  /** A pack with no finished run for this long has stopped: it is failed and frees the person's slot. */
  stallMs: number;
  /** A pack is not started with less free room than this where its files wait. */
  minFreeBytes: number;
}

/**
 * Defaults: tracks up to 3 minutes, a run may take what one render may (2 minutes plus a second per second of
 * audio), 10 packs a day per person (Admin, Settings; SHAWARMA_PACK_DAILY before), 4 in the works on the server (SHAWARMA_PACK_MAX_OPEN),
 * stopped after 30 minutes without a finished run.
 */
export function packConfigFromEnv(render: RenderConfig, env: NodeJS.ProcessEnv = process.env): PackConfig {
  const num = (v: string | undefined, d: number) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };
  return {
    maxSeconds: Math.min(PACK_MAX_SECONDS, render.maxSeconds),
    timeoutMs: render.timeoutMs,
    maxAttempts: render.maxAttempts,
    dailyCap: setting('partsPackPerDay', env),
    maxOpen: Math.floor(num(env.SHAWARMA_PACK_MAX_OPEN, 4)),
    stallMs: 30 * 60_000,
    minFreeBytes: 2 * 1024 ** 3,
  };
}

/** What the check service says about the track: its error, or its sections, its sounds and each section's notes. */
export interface PackCheck { error?: string; map: SongMap | null; sounds: string[]; counts: number[] }
export type PackNotes = (code: string, fromCycle: number, toCycle: number, ownerId: string) => Promise<{ cps: number; notes: NoteRow[]; clipped: boolean }>;

export interface PackDeps {
  db: Db;
  store: ProjectStore;
  /** The render worker (tests pass a fake). */
  render: RenderFn;
  config: PackConfig;
  /** Where a pack's files wait until the zip is made: CACHE_DIR/renders (swept by age at server start). */
  tmpDir: string;
  /** False where no render worker is set up (local mode without RENDER_KEY): the card is not offered. */
  available: boolean;
  check?: (code: string, ownerId: string) => Promise<PackCheck>;
  notes?: PackNotes;
  /** Hosted: who may make a pack (a paid plan); the refusal the app shows, or null. Unset: everyone (local mode). */
  allowed?: (ownerId: string, projectId: string) => Promise<{ error: string; code: string; canUpgrade?: boolean } | null>;
  /** The same question for the game files (http/gameGate.ts). */
  gameAllowed?: PackDeps['allowed'];
  /** Hosted: the finished pack is counted (billing/entitlements.ts takeFile). */
  taken?: (ownerId: string, projectId: string) => Promise<unknown>;
  /** Hosted: the storage the person has left (http/hosted.ts exportRoom). Unset: no quota. */
  room?: (owner: string, replacing: number) => Promise<ExportRoom>;
  alert?: AlertSender;
  /** Hosted: how the worker reaches the owner's uploaded samples (as RenderDeps.samples). */
  samples?: { origin: string; host: string; issue(ownerId: string, scope?: { project?: string }): string };
  /** Hosted: the track's rights certificate (certificates/store.ts), for the zip. */
  certificate?: (o: { ownerId: string; projectId: string; versionId: string; track: string; sounds: readonly string[] }) => Promise<Certificate>;
  /** The Terms page's address, for credits.txt. */
  termsUrl: string;
  /** The sound packs this server offers (credits). */
  packs: SoundPackSet;
  statfs?: (dir: string) => Promise<{ bavail: number | bigint; bsize: number | bigint }>;
  now?: () => Date;
}

/** A pack that is refused, in words for the person; `status` is the HTTP status the route answers. */
export class PackError extends Error {
  constructor(message: string, readonly code: string, readonly status: 402 | 409 | 422 | 429 | 503 = 422, readonly canUpgrade = false) { super(message); }
}
/** The track itself cannot be made into a pack: no second try. */
export class PackRefused extends Error {
  constructor(message: string, readonly code: string) { super(message); }
}

let current: PackDeps | null = null;
export function initPartsPack(deps: PackDeps): void { current = deps; }
export function resetPartsPack(): void { current = null; }
/** Whether packs are set up and a render worker is there to make them. */
export const partsPackAvailable = (): boolean => Boolean(current?.available);
const deps = (): PackDeps => {
  if (!current) throw new PackError('The parts pack is not available here.', 'pack_unavailable', 503);
  return current;
};

const PACK_ID = /^pk_[0-9a-f]{24}$/;
const workDir = (d: PackDeps, id: string) => path.join(d.tmpDir, `pack-${id}`);

export interface PlanJson { name: string; zip: string; files: PackFile[]; parts: { id: string; name: string; file: string }[]; /** The most files a pack holds, for the room check, when that is not its parts. */ most?: number }
export interface StateJson {
  cycles?: number; cps?: number; frames?: number; sampleRate?: number; gain?: number; peakDb?: number; sounds?: string[];
  loop?: LoopPick & { label?: string; wrapped?: boolean }; sizes?: Record<string, number>; startedAt?: number;
  /** What a game pack's runs decided (gamePack.ts). */
  game?: unknown;
}
export interface PackRow {
  id: string; kind: PackKind; owner_id: string; project_id: string; version_id: string; code: string; status: PackStatus; step: number; steps: number;
  plan: PlanJson; state: StateJson; error: string | null; error_code: string | null; file: string | null; bytes: number | null;
  manifest: PackManifest | null; created_at: Date; updated_at: Date;
}
export interface PackManifest {
  files: { file: string; kind: string; bytes: number; partName?: string; sound?: string }[];
  seconds: number; frames: number; sampleRate: number;
  loop: { startCycle: number; cycles: number; seconds: number; label?: string; wrapped: boolean };
  /** Tracks in the MIDI file and the notes moved to the nearest key; null when the pack has no MIDI file (`noMidi` says why). */
  midi: { tracks: number; notes: number; rounded: number } | null;
  noMidi?: string;
  /** Its rights certificate: the number, and the page that shows it. */
  certificate?: { id: string; url: string };
  /** Game files: tempo, key, tracks and layers (gamePack.ts). */
  game?: GameManifest;
}

/** What the Downloads card shows for one track. */
export interface PackView {
  /** A render worker is set up: the card is offered. */
  available: boolean;
  /** The account may make packs (hosted: a paid plan). */
  allowed: boolean;
  /** What a pack of the newest saved version holds. */
  files: PackFile[];
  /** The track has this many parts, more than a pack holds; else null. */
  tooMany: number | null;
  maxParts: number;
  maxSeconds: number;
  /** The newest pack of this track, if it was not deleted. */
  pack: null | {
    id: string; status: PackStatus; step: number; steps: number;
    /** Made from the newest saved version, with the files a pack of today has. */
    current: boolean;
    /** The track is the same, but the pack is from before its files changed. */
    oldFiles?: true;
    createdAt: string;
    error?: string; code?: string;
    /** Done: the zip's name, its size, its download address and what is in it. */
    file?: string; bytes?: number; url?: string; manifest?: PackManifest;
  };
}

/** SQL: the pack `p` is still in the works: waiting or running, with a finished run in the last `$stall` ms. */
const OPEN = (stall: string) => `p.status in ('queued', 'running') and p.updated_at >= now() - make_interval(secs => ${stall}::double precision / 1000)`;
// the reasons a pack fails in the worker (shown on the card in the person's language: i18n/en.ts error.parts.*)
const PARTS_WORDS = {
  unavailable: 'The parts pack is not available here.',
  unsaved: 'Save the track first, then ask for its parts.',
  busy: 'You have a parts pack in the works. Wait for it, then ask again.',
  daily: (n: number) => `You made ${n} parts packs in the last 24 hours, the most for one day. Ask again later.`,
  queue: 'Many parts packs are being made right now. Ask again in a few minutes.',
  stopped: 'The parts pack stopped before it was ready. Ask for it again.',
  cancelled: 'You stopped this parts pack.',
  proCode: 'pro_parts',
  space: 'There is not enough room on our server for a parts pack right now. Ask for it again in a few minutes.',
  gone: 'The track was deleted, so its parts were not made.',
  pro: 'The parts pack is part of Pro.',
  slow: 'The parts pack took too long to make, so it was stopped. Ask for it again.',
  trouble: 'The parts pack did not work because of a problem on our side. Ask for it again in a few minutes.',
};

/** One run of a pack, as its recipe sees it. */
export interface PackRun {
  d: PackDeps; row: PackRow; slug: string; dir: string; state: StateJson; signal: AbortSignal;
  /** Renders code into interleaved float32 at `file` (renderTo). */
  render(code: string, o: { cycles: number; maxSeconds: number; file: string; skipFrames?: number; takeFrames?: number }): ReturnType<typeof renderTo>;
  /** Notes how much disk a file of this pack takes. */
  sized(file: string, bytes: number): void;
}
/** What makes one kind of pack: its words, its plan and its runs. */
export interface PackRecipe {
  kind: PackKind;
  job: string;
  words: typeof PARTS_WORDS;
  allowed(d: PackDeps): PackDeps['allowed'];
  plan(code: string, name: string): { json: PlanJson; steps: number; files: PackFile[]; tooMany: number | null };
  /** False: a finished pack from before the zip's files changed. It still downloads, and can be made again. */
  fresh?(m: PackManifest): boolean;
  /** Makes the files of run `row.step`; true: that was the last run and the pack is done (finishZip). */
  run(r: PackRun): Promise<boolean>;
}
const recipes = new Map<PackKind, PackRecipe>();
export const addPackRecipe = (r: PackRecipe) => { recipes.set(r.kind, r); };
const recipeOf = (kind: PackKind): PackRecipe => recipes.get(kind) ?? recipes.get('parts')!;

/**
 * The most disk a pack can hold at once: each file as a 24-bit stereo WAV (the whole track, every part, the loop),
 * the zip's copy of them all, and one float32 render in the works. `seconds`: the track's length (unknown before
 * the first run: the longest a pack takes).
 */
export function packWorstBytes(parts: number, seconds: number, sampleRate = SAMPLE_RATE): number {
  const frames = Math.ceil(seconds * sampleRate);
  return 2 * (parts + 2) * (frames * 6 + 44) + frames * 8;
}

/**
 * The disk where packs wait must keep `minFreeBytes` free after every open pack (this one too) reaches its worst case,
 * less what each has already written. Checked before the first run and again before the zip.
 */
export async function ensureRoom(d: PackDeps, dir: string, words: Pick<typeof PARTS_WORDS, 'space'> = PARTS_WORDS): Promise<void> {
  const free = await (d.statfs ?? ((p: string) => fs.statfs(p)))(dir);
  const open = await d.db.query<{ plan: PlanJson; state: StateJson }>(`select plan, state from part_packs where status in ('queued', 'running')`);
  let need = d.config.minFreeBytes;
  for (const p of open.rows) {
    const seconds = p.state?.frames && p.state?.sampleRate ? p.state.frames / p.state.sampleRate : d.config.maxSeconds;
    const written = Object.values(p.state?.sizes ?? {}).reduce((a, b) => a + (Number(b) || 0), 0);
    need += Math.max(0, packWorstBytes(p.plan?.most ?? p.plan?.parts?.length ?? 0, seconds, p.state?.sampleRate ?? SAMPLE_RATE) - written);
  }
  if (Number(free.bavail) * Number(free.bsize) < need) throw new PackRefused(words.space, 'pack_space');
}

/** Packs that made no progress for `stallMs` are failed, so they stop holding their person's slot. Returns how many. */
export async function expireStalledPacks(d: PackDeps = deps()): Promise<number> {
  const r = await d.db.query<{ id: string }>(
    `update part_packs p set status = 'failed', error = case when p.kind = 'game' then $3 else $2 end, error_code = 'pack_stopped', finished_at = now()
     where p.status in ('queued', 'running') and not (${OPEN('$1')}) returning id`,
    [d.config.stallMs, PARTS_WORDS.stopped, recipeOf('game').words.stopped],
  );
  for (const { id } of r.rows) await fs.rm(workDir(d, id), { recursive: true, force: true }).catch(() => {});
  return r.rowCount ?? 0;
}

async function latest(d: PackDeps, projectId: string, kind: PackKind): Promise<PackRow | null> {
  return (await d.db.query<PackRow>('select * from part_packs where project_id = $1 and kind = $2 order by created_at desc, id desc limit 1', [projectId, kind])).rows[0] ?? null;
}

/** The card for the owner's track `slug` (the app's project id). NotFoundError for a track that is not theirs. */
export async function packView(ownerId: string, slug: string, kind: PackKind = 'parts'): Promise<PackView> {
  const d = current;
  const store = d?.store;
  if (!d || !store) return { available: false, allowed: false, files: [], tooMany: null, maxParts: PACK_MAX_PARTS, maxSeconds: PACK_MAX_SECONDS, pack: null };
  const info = await store.info(ownerId, slug);
  const code = await store.readCode(ownerId, slug);
  const recipe = recipeOf(kind);
  const plan = recipe.plan(code, info.name);
  const gate = recipe.allowed(d);
  const allowed = gate ? !(await gate(ownerId, info.id)) : true;
  const base = { available: d.available, allowed, files: plan.files, tooMany: plan.tooMany, maxParts: PACK_MAX_PARTS, maxSeconds: d.config.maxSeconds };
  await expireStalledPacks(d);
  const row = await latest(d, info.id, kind);
  if (!row) return { ...base, pack: null };
  const head = await store.headVersionId(ownerId, slug);
  const view = { id: row.id, status: row.status, step: row.step, steps: row.steps, current: row.version_id === head, createdAt: row.created_at.toISOString() };
  if (row.status === 'failed') return { ...base, pack: { ...view, error: row.error ?? recipe.words.stopped, code: row.error_code ?? 'pack_failed' } };
  if (row.status !== 'done') return { ...base, pack: view };
  // the zip is an export file: deleted by its person, or by the plan's retention, the pack is gone
  const st = row.file ? await fs.stat(await store.exportPath(ownerId, slug, row.file)).catch(() => null) : null;
  if (!st?.isFile() || !row.manifest) return { ...base, pack: null };
  const oldFiles = view.current && recipe.fresh?.(row.manifest) === false;
  return { ...base, pack: { ...view, ...(oldFiles ? { current: false, oldFiles } : {}), file: row.file!, bytes: st.size, url: `/api/projects/${encodeURIComponent(slug)}/export-files/${encodeURIComponent(row.file!)}`, manifest: row.manifest } };
}

/**
 * Queues a pack of the newest saved version of the owner's track. PackError when the plan does not include it
 * (402), the person has one in the works for another track or the server has too many (409), they made their
 * day's packs (429) or the track has too many parts (422). Asking again for the same version while its pack is in
 * the works, or ready, starts nothing new (two tabs, a double tap).
 */
export async function requestPack(ownerId: string, slug: string, kind: PackKind = 'parts'): Promise<PackView> {
  const d = deps();
  const { words, job, ...recipe } = recipeOf(kind);
  if (!d.available) throw new PackError(words.unavailable, 'pack_unavailable', 503);
  const info = await d.store.info(ownerId, slug);
  const refused = await recipe.allowed(d)?.(ownerId, info.id);
  if (refused) throw new PackError(refused.error, refused.code, 402, Boolean(refused.canUpgrade));
  const versionId = await d.store.headVersionId(ownerId, slug);
  if (!versionId) throw new PackError(words.unsaved, 'pack_unsaved');
  const code = await d.store.readVersion(ownerId, slug, versionId);
  const plan = recipe.plan(code, info.name);
  if (plan.tooMany) throw new PackError(`This track has ${plan.tooMany} parts. The parts pack takes up to ${PACK_MAX_PARTS}.`, 'pack_too_many');
  await expireStalledPacks(d);
  const now = (d.now ?? (() => new Date()))();
  await tx(d.db, async (c) => {
    // one person's requests one after another, so two tabs cannot both pass the checks
    await c.query('select pg_advisory_xact_lock(hashtext($1))', [`packs:${ownerId}`]);
    const mine = (await c.query<PackRow>(`select p.* from part_packs p where p.owner_id = $1 and ${OPEN('$2')} order by p.created_at desc limit 1`, [ownerId, d.config.stallMs])).rows[0];
    if (mine) {
      if (mine.project_id === info.id && mine.version_id === versionId && mine.kind === kind) return;   // this very pack is on its way
      throw new PackError(recipeOf(mine.kind).words.busy, 'pack_busy', 409);
    }
    const done = (await c.query<PackRow>(`select * from part_packs where project_id = $1 and kind = $2 order by created_at desc, id desc limit 1`, [info.id, kind])).rows[0];
    if (done?.status === 'done' && done.version_id === versionId && done.file && recipe.fresh?.(done.manifest!) !== false
      && (await fs.stat(await d.store.exportPath(ownerId, slug, done.file)).catch(() => null))?.isFile()) return;   // ready already
    // packs that failed for a reason on our side do not use up the day
    const today = (await c.query<{ n: number }>(
      `select count(*)::int as n from part_packs where owner_id = $1 and created_at > $2 and kind = $3 and not (status = 'failed' and error_code in ('pack_trouble', 'pack_stopped'))`,
      [ownerId, new Date(now.getTime() - DAY_MS), kind],
    )).rows[0].n;
    if (today >= d.config.dailyCap) throw new PackError(words.daily(today), 'pack_daily', 429);
    // every pack in the works on the server, one lock for all (short: a count and an insert)
    await c.query('select pg_advisory_xact_lock(hashtext($1))', ['packs:all']);
    const open = (await c.query<{ n: number }>(`select count(*)::int as n from part_packs p where ${OPEN('$1')}`, [d.config.stallMs])).rows[0].n;
    if (open >= d.config.maxOpen) throw new PackError(words.queue, 'pack_queue', 409);
    const id = `pk_${randomBytes(12).toString('hex')}`;
    await c.query(
      `insert into part_packs (id, owner_id, project_id, version_id, code, steps, plan, created_at, updated_at, kind) values ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9)`,
      [id, ownerId, info.id, versionId, code, plan.steps, JSON.stringify(plan.json), now, kind],
    );
    await enqueue(c, job, { packId: id, step: 0 });
    // old rows are only kept for the day's count and as the track's newest pack
    await c.query(
      `delete from part_packs p where p.owner_id = $1 and p.created_at < $2
         and (p.status <> 'done' or exists (select 1 from part_packs n where n.project_id = p.project_id and n.kind = p.kind and n.created_at > p.created_at))`,
      [ownerId, new Date(now.getTime() - 2 * DAY_MS)],
    );
  });
  return packView(ownerId, slug, kind);
}

/** Deletes the track's pack: the zip (its storage is free again) and a pack still in the works (it stops at its next run). */
export async function deletePack(ownerId: string, slug: string, kind: PackKind = 'parts'): Promise<void> {
  const d = deps();
  const info = await d.store.info(ownerId, slug);
  const rows = (await d.db.query<PackRow>('select * from part_packs where project_id = $1 and owner_id = $2 and kind = $3', [info.id, ownerId, kind])).rows;
  for (const r of rows) {
    if (r.status === 'queued' || r.status === 'running') {
      await d.db.query(`update part_packs set status = 'failed', error = $2, error_code = 'pack_cancelled', finished_at = now() where id = $1 and status in ('queued', 'running')`, [r.id, recipeOf(kind).words.cancelled]);
    }
    await fs.rm(workDir(d, r.id), { recursive: true, force: true }).catch(() => {});
    if (r.file) await d.store.removeExport(ownerId, slug, r.file).catch((e) => { if (!(e instanceof NotFoundError)) throw e; });
  }
  // the rows stay for the day's count, without their file
  await d.db.query(`update part_packs set file = null, manifest = null where project_id = $1 and owner_id = $2 and kind = $3`, [info.id, ownerId, kind]);
}

/** Packs waiting and running now, failed for a reason on our side in the last 24 hours, and done in that time. */
export async function packStats(db: Db, config: PackConfig): Promise<{ open: number; failed24h: number; done24h: number }> {
  const r = (await db.query(
    `select count(*) filter (where ${OPEN('$1')})::int as open,
            count(*) filter (where p.status = 'failed' and p.error_code in ('pack_trouble', 'pack_stopped') and p.finished_at > now() - interval '24 hours')::int as failed,
            count(*) filter (where p.status = 'done' and p.finished_at > now() - interval '24 hours')::int as done
     from part_packs p`,
    [config.stallMs],
  )).rows[0];
  return { open: r.open, failed24h: r.failed, done24h: r.done };
}

// ---- the worker ------------------------------------------------------------------------------------------------------

export const checkTrack = async (code: string, ownerId: string): Promise<PackCheck> => {
  try {
    await precheck(code, { user: ownerId });
  } catch (e) {
    if (e instanceof CheckUnavailableError) throw e;
    if (e instanceof CheckHangError) return { error: 'The track hangs when it runs, so its parts cannot be made. Fix the code first.', map: null, sounds: [], counts: [] };
    return { error: (e as Error).message, map: null, sounds: [], counts: [] };
  }
  const r = await inspect(code, { user: ownerId });
  if (!r.ok) return { error: r.error ?? 'The track has an error, so its parts cannot be made.', map: null, sounds: [], counts: [] };
  return { map: r.map, sounds: r.sounds, counts: r.sectionEventCounts };
};
export const trackNotes: PackNotes = (code, from, to, ownerId) => queryNotes(code, from, to, { user: ownerId });

/** The job handler for the render worker's queue worker: one run (one file of one pack). */
export function partsJobHandlers(d: PackDeps): JobHandlers {
  const alone = (): JobContext => ({ jobId: 0, attempt: 1, maxAttempts: 1, signal: new AbortController().signal });
  const run = (payload: { packId: string; step: number }, ctx?: JobContext) => runStep(d, payload, ctx ?? alone());
  return Object.fromEntries([...recipes.values()].map((r) => [r.job, run]));
}

/** Renders `code` into interleaved float32 at `file`, keeping frames [skip, skip + take) only when asked. */
export async function renderTo(
  d: PackDeps, row: PackRow, slug: string, code: string, o: { cycles: number; maxSeconds: number; file: string; signal: AbortSignal; stop: AbortController; timeoutMs: number; skipFrames?: number; takeFrames?: number },
): Promise<{ summary: RenderSummary; peak: number; frames: number }> {
  const own = d.samples && (await d.store.sampleNames(row.owner_id, slug).catch(() => [])).length
    ? { origin: d.samples.origin, host: d.samples.host, base: `/samples/${encodeURIComponent(d.samples.issue(row.owner_id, { project: row.project_id }))}/${encodeURIComponent(slug)}` } satisfies RenderSamples
    : undefined;
  const peak = new PeakTracker();
  const out = await fs.open(o.file, 'w');
  const cap = Math.ceil((o.maxSeconds + 1) * SAMPLE_RATE) * 2 * 4;
  const from = (o.skipFrames ?? 0) * 8;
  const to = o.takeFrames === undefined ? Infinity : from + o.takeFrames * 8;
  let got = 0;
  let kept = 0;
  let summary: RenderSummary;
  try {
    summary = await d.render(
      { code, cycles: o.cycles, maxSeconds: o.maxSeconds, sampleRate: SAMPLE_RATE, timeoutMs: o.timeoutMs, ...(own ? { samples: own } : {}) },
      {
        signal: o.signal,
        onPcm: async (b) => {
          if (got + b.length > cap) {
            o.stop.abort();
            throw new PackRefused('The track sent more sound than its length allows, so its parts cannot be made.', 'pack_song');
          }
          const a = Math.max(from - got, 0);
          const z = Math.min(to - got, b.length);
          got += b.length;
          if (z <= a) return;
          const piece = b.subarray(a, z);
          peak.push(piece);
          kept += piece.length;
          await out.write(piece);
        },
      },
    );
  } finally {
    await out.close();
  }
  if (o.signal.aborted) throw new Error('aborted');
  if (got !== summary.frames * 8) throw new Error(`the render worker sent ${got} bytes for ${summary.frames} frames`);
  return { summary, peak: peak.peak, frames: Math.floor(kept / 8) };
}

/** A float32 file made exactly `frames` long (a part is never a sample longer or shorter than the whole track), then a 24-bit WAV. */
async function toWav(pcm: string, wav: string, frames: number, sampleRate: number, gain: number): Promise<number> {
  await fs.truncate(pcm, frames * 8);   // a shorter file is filled with silence
  await f32ToWav24(pcm, wav, { channels: 2, sampleRate, gain });
  await fs.rm(pcm, { force: true });
  return (await fs.stat(wav)).size;
}

/** Frames [start, start + frames) of a 24-bit stereo WAV made by toWav, as a WAV of their own (the loop, when the track cannot be looped in the engine). */
export async function cutWav(src: string, dst: string, start: number, frames: number, sampleRate: number): Promise<number> {
  const bytes = frames * 6;
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + bytes, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22);
  h.writeUInt32LE(sampleRate, 24); h.writeUInt32LE(sampleRate * 6, 28); h.writeUInt16LE(6, 32); h.writeUInt16LE(24, 34);
  h.write('data', 36); h.writeUInt32LE(bytes, 40);
  await fs.writeFile(dst, h);
  await pipeline(createReadStream(src, { start: 44 + start * 6, end: 44 + (start + frames) * 6 - 1 }), createWriteStream(dst, { flags: 'a' }));
  const size = (await fs.stat(dst)).size;
  if (size !== 44 + bytes) throw new Error('the loop is longer than the track');
  return size;
}

async function fail(d: PackDeps, id: string, error: string, code: string): Promise<void> {
  await d.db.query(`update part_packs set status = 'failed', error = $2, error_code = $3, finished_at = now(), updated_at = now() where id = $1 and status in ('queued', 'running')`, [id, error.slice(0, 1000), code]);
  await fs.rm(workDir(d, id), { recursive: true, force: true }).catch(() => {});
}

async function runStep(d: PackDeps, payload: { packId: string; step: number }, ctx: JobContext): Promise<void> {
  if (!PACK_ID.test(String(payload?.packId))) return;
  const row = (await d.db.query<PackRow>('select * from part_packs where id = $1', [payload.packId])).rows[0];
  // gone with its track, settled, stopped by its person, or a second copy of a run that was already made
  if (!row || row.status === 'done' || row.status === 'failed' || row.step !== payload.step) return;
  // live tracks only: a trashed track's slug may belong to a new track now
  const slug = (await d.db.query<{ slug: string }>('select slug from projects where id = $1 and trashed_at is null', [row.project_id])).rows[0]?.slug;
  const recipe = recipeOf(row.kind);
  const { words } = recipe;
  if (!slug) { await fail(d, row.id, words.gone, 'pack_gone'); return; }
  if (await recipe.allowed(d)?.(row.owner_id, row.project_id)) { await fail(d, row.id, words.pro, words.proCode); return; }
  await d.db.query(`update part_packs set status = 'running' where id = $1 and status in ('queued', 'running')`, [row.id]);
  const dir = workDir(d, row.id);
  const state: StateJson = { ...row.state };
  const seconds = state.frames && state.sampleRate ? state.frames / state.sampleRate : d.config.maxSeconds;
  const timeoutMs = d.config.timeoutMs(seconds);
  const timer = timeoutSignal(timeoutMs);
  const stop = new AbortController();
  const signal = AbortSignal.any([ctx.signal, timer, stop.signal]);
  try {
    await fs.mkdir(dir, { recursive: true });
    const done = await recipe.run({
      d, row, slug, dir, state, signal,
      render: (code, o) => renderTo(d, row, slug, code, { ...o, signal, stop, timeoutMs }),
      sized: (file, bytes) => { state.sizes = { ...state.sizes, [file]: bytes }; },
    });
    if (done) return;
    if (signal.aborted) throw new Error('aborted');
    await tx(d.db, async (c) => {
      // the run and the next one together: a failed write leaves neither, and a second copy of this run finds the step moved on
      const moved = await c.query(`update part_packs set step = step + 1, state = $3, steps = $4, updated_at = now() where id = $1 and step = $2 and status = 'running'`, [row.id, row.step, JSON.stringify(state), row.steps]);
      if (moved.rowCount) await enqueue(c, recipe.job, { packId: row.id, step: row.step + 1 });
    });
  } catch (e) {
    if (ctx.signal.aborted) throw e;   // the worker is stopping (a deploy): the queue hands this run to the next worker
    // stopped by its person (or failed as stalled) while this run was going: its files are gone on purpose
    const now = (await d.db.query<{ status: PackStatus }>('select status from part_packs where id = $1', [row.id])).rows[0]?.status;
    if (now !== 'running') { await fs.rm(dir, { recursive: true, force: true }).catch(() => {}); return; }
    // its turn has not come: later, no try spent (a pack that waits longer than `stallMs` is failed by expireStalledPacks)
    if (isRenderBusy(e)) throw new JobLater(RENDER_BUSY_RETRY_MS, (e as Error).message);
    const timedOut = timer.aborted;
    const songFault = e instanceof PackRefused || (e instanceof RenderServiceError && e.code === 'song_error');
    const refusedRequest = e instanceof RenderServiceError && /^http_4\d\d$/.test(e.code) && e.code !== 'http_429';
    const raw = scrubPaths(timedOut ? `timed out after ${Math.round(timeoutMs / 1000)} s` : (e as Error).message ?? String(e), [d.tmpDir]);
    if (songFault || refusedRequest || ctx.attempt >= ctx.maxAttempts) {
      if (songFault) await fail(d, row.id, (e as Error).message, e instanceof PackRefused ? e.code : 'pack_song');
      else {
        await fail(d, row.id, timedOut ? words.slow : words.trouble, 'pack_trouble');
        reportError(e, { where: `job ${recipe.job}`, userId: row.owner_id });
        void d.alert?.(`Shawarma: a ${row.kind === 'game' ? 'game files' : 'parts'} pack failed (${raw.slice(0, 160)}).`).catch(() => {});
      }
      return;
    }
    throw timedOut ? new Error(raw) : e;   // passing trouble: the queue tries this run once more
  }
}

/** The pack's rights certificate as a file for the zip, and its number for the card; null where there are none (local mode). */
export async function packCertificate(r: PackRun): Promise<{ text: string; id: string; url: string } | null> {
  const { d, row, state } = r;
  if (!d.certificate) return null;
  const c = await d.certificate({ ownerId: row.owner_id, projectId: row.project_id, versionId: row.version_id, track: row.plan.name, sounds: state.sounds ?? [] });
  const base = new URL(d.termsUrl).origin;
  return { text: certificateText(c, base), id: c.id, url: `${base}${certificatePath(c.id)}` };
}

/** The last run: the MIDI file and credits.txt are written, every file goes into the zip, and the zip into the track's downloads. */
async function zipStep(r: PackRun): Promise<void> {
  const { d, row, state, dir } = r;
  const parts = row.plan.parts;
  const cycles = state.cycles!;
  // the notes, part by part, from the engine itself; without all of them there is no MIDI file (never a part of one)
  let midi: Uint8Array | null = null;
  let midiInfo: PackManifest['midi'] = null;
  let noMidi: string | undefined;
  try {
    const ask = async (name: string, code: string) => {
      const r = await (d.notes ?? trackNotes)(code, 0, cycles, row.owner_id);
      if (r.clipped) throw new PackRefused('the track has more notes than one MIDI file of ours holds', 'midi');
      return { name, rows: r.notes };
    };
    const lists = parts.length ? [] as { name: string; rows: NoteRow[] }[] : [await ask(row.plan.name, row.code)];
    for (const p of parts) lists.push(await ask(p.name, soloCode(row.code, p.id)));
    const { tracks, rounded } = midiTracks(lists);
    if (!tracks.length) throw new PackRefused('the track has no notes to write down', 'midi');
    midi = midiFile(tracks, { cps: state.cps!, title: row.plan.name, cycles });
    midiInfo = { tracks: tracks.length, notes: tracks.reduce((n, t) => n + t.notes.length, 0), rounded };
  } catch (e) {
    noMidi = e instanceof PackRefused ? e.message : 'the notes could not be read this time';
    if (!(e instanceof PackRefused)) log.warn('parts pack: no MIDI', { pack: row.id, err: e });
  }
  const files = row.plan.files.filter((f) => f.kind !== 'midi' || midi);
  const loop = state.loop!;
  const credits = creditsText({
    track: row.plan.name, termsUrl: d.termsUrl, credits: soundCreditsNeeded(state.sounds ?? [], d.packs), files,
    loop, midi: midiInfo ? { rounded: midiInfo.rounded } : null, ...(noMidi ? { noMidiWhy: noMidi } : {}),
  });
  const certificate = await packCertificate(r);
  await finishZip(r, [...files.map((f) => ({
    file: f.file, kind: f.kind, ...(f.partName ? { partName: f.partName } : {}), ...(f.sound ? { sound: f.sound } : {}),
    from: f.kind === 'part' ? path.join(dir, `part-${parts.findIndex((p) => p.file === f.file) + 1}.wav`)
      : f.kind === 'mix' ? path.join(dir, 'mix.wav') : f.kind === 'loop' ? path.join(dir, 'loop.wav')
      : f.kind === 'midi' ? midi! : new TextEncoder().encode(credits),
  })), ...(certificate ? [{ file: 'certificate.txt', kind: 'certificate', from: new TextEncoder().encode(certificate.text) }] : [])], {
    ...(certificate ? { certificate: { id: certificate.id, url: certificate.url } } : {}),
    seconds: state.frames! / state.sampleRate!, frames: state.frames!, sampleRate: state.sampleRate!,
    loop: { startCycle: loop.startCycle, cycles: loop.cycles, seconds: loop.cycles / state.cps!, ...(loop.label ? { label: loop.label } : {}), wrapped: Boolean(loop.wrapped) },
    midi: midiInfo, ...(noMidi ? { noMidi } : {}),
  });
}

/** Puts the files into the zip, the zip into the track's downloads, and settles the pack as done. */
export async function finishZip(r: PackRun, files: (Omit<PackManifest['files'][number], 'bytes'> & { from: string | Uint8Array })[], info: Omit<PackManifest, 'files'>): Promise<void> {
  const { d, row, slug, state, dir } = r;
  const final = await d.store.exportPath(row.owner_id, slug, row.plan.zip);
  await fs.mkdir(path.dirname(final), { recursive: true });
  // a temporary name the export sweep knows (`.<32 hex>-<name>`), so a crash leaves nothing for good
  const tmp = path.join(path.dirname(final), `.${randomBytes(16).toString('hex')}-${row.plan.zip}`);
  const zip = await createZip(tmp);
  try {
    const listed: PackManifest['files'] = [];
    for (const { from, ...f } of files) {
      const m = await zip.add(f.file, from);
      listed.push({ ...f, bytes: m.bytes });
    }
    const { bytes } = await zip.finish();
    if (d.room) {
      const replacing = (await fs.stat(final).catch(() => null))?.size ?? 0;
      const room = await d.room(row.owner_id, replacing);
      if (bytes > room.bytes) throw new PackRefused(room.error, 'pack_room');
    }
    // stopped or deleted by its person while this run was going: nothing lands
    const still = await d.db.query(`select 1 from part_packs p join projects pr on pr.id = p.project_id where p.id = $1 and p.status = 'running' and pr.trashed_at is null`, [row.id]);
    if (!still.rowCount) { await fs.rm(tmp, { force: true }); await fs.rm(dir, { recursive: true, force: true }); return; }
    await fs.rename(tmp, final);
    await d.taken?.(row.owner_id, row.project_id);
    await d.store.listExports(row.owner_id, slug).catch(() => {});   // the exports table follows the new file
    const manifest: PackManifest = { files: listed, ...info };
    const makeMs = state.startedAt ? Date.now() - state.startedAt : null;
    await d.db.query(
      `update part_packs set status = 'done', step = steps, file = $2, bytes = $3, manifest = $4, make_ms = $5, error = null, error_code = null, finished_at = now(), updated_at = now() where id = $1`,
      [row.id, row.plan.zip, bytes, JSON.stringify(manifest), makeMs],
    );
    log.info('pack done', { pack: row.id, kind: row.kind, files: files.length, seconds: Math.round(manifest.seconds), ms: makeMs, bytes });
  } catch (e) {
    await zip.abort().catch(() => {});
    throw e;
  }
  await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
}

/** The parts pack's runs: the whole track, each part alone, the loop, the zip. */
async function partsRun(r: PackRun): Promise<boolean> {
  const { d, row, dir, state, render, sized } = r;
  const parts = row.plan.parts;
  if (row.step === 0) {
    await ensureRoom(d, dir);
    const song = await (d.check ?? checkTrack)(row.code, row.owner_id);
    if (song.error) throw new PackRefused(song.error, 'pack_song');
    const tooLong = (sec: number) => {
      const length = `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;
      return new PackRefused(`The parts pack works for tracks up to ${Math.round(d.config.maxSeconds / 60)} minutes. This track is ${length}.`, 'pack_too_long');
    };
    if (song.map && song.map.durationSec > d.config.maxSeconds + 0.5) throw tooLong(song.map.durationSec);
    const total = song.map?.totalCycles;
    const cycles = typeof total === 'number' && Number.isFinite(total) && total > 0 ? total : PACK_FALLBACK_CYCLES;
    const pcm = path.join(dir, 'mix.f32');
    const mix = await render(row.code, { cycles, maxSeconds: d.config.maxSeconds + 1, file: pcm });
    if (mix.summary.truncated) throw tooLong(cycles / mix.summary.cps);
    if (mix.summary.missing.length) throw new PackRefused(`These sounds are not available on Shawarma: ${mix.summary.missing.join(', ')}. Use other sounds, then ask again.`, 'pack_song');
    if (!(mix.peak > SILENT_PEAK)) throw new PackRefused('The track is silent: there is no sound to put in a pack.', 'pack_song');
    if (d.room) {
      // the whole track alone must fit; the real size is checked again when the zip is made
      const room = await d.room(row.owner_id, 0);
      if (wavBytesFor(mix.frames * 8) > room.bytes) throw new PackRefused(room.error, 'pack_room');
    }
    const gain = normaliseGain(mix.peak, NORMALISE_DB);
    Object.assign(state, { cycles, cps: mix.summary.cps, frames: mix.frames, sampleRate: mix.summary.sampleRate, gain, peakDb: 20 * Math.log10(mix.peak * gain), sounds: song.sounds.slice(0, 500), startedAt: Date.now() });
    sized('mix', await toWav(pcm, path.join(dir, 'mix.wav'), mix.frames, mix.summary.sampleRate, gain));
    const lanes = partLanes(row.code);
    const pick = pickLoop(song.map, lanes.plays, song.counts, { cps: mix.summary.cps, fallbackCycles: cycles });
    const label = pick.section === null ? undefined : song.map?.sections[pick.section]?.label;
    state.loop = { ...pick, ...(label ? { label } : {}) };
  } else if (row.step <= parts.length) {
    const part = parts[row.step - 1];
    const pcm = path.join(dir, `part-${row.step}.f32`);
    await render(soloCode(row.code, part.id), { cycles: state.cycles!, maxSeconds: d.config.maxSeconds + 1, file: pcm });
    sized(part.file, await toWav(pcm, path.join(dir, `part-${row.step}.wav`), state.frames!, state.sampleRate!, state.gain!));
  } else if (row.step === parts.length + 1) {
    const loop = state.loop!;
    const frames = loopFrames(loop.cycles, state.cps!, state.sampleRate!);
    const wav = path.join(dir, 'loop.wav');
    let code: string | null = null;
    try { code = loopProgram(row.code, loop.startCycle, loop.cycles); } catch (e) { if (!(e instanceof ProgramError)) throw e; }
    if (code) {
      // the bars twice over, and the second time kept: its start carries the first time's ringing, so the
      // end of the file runs into its own start with no gap
      const cycles = loop.cycles * 2 + 0.25;
      const pcm = path.join(dir, 'loop.f32');
      await render(code, { cycles, maxSeconds: cycles / state.cps! + 1, file: pcm, skipFrames: frames, takeFrames: frames });
      sized('loop', await toWav(pcm, wav, frames, state.sampleRate!, state.gain!));
      state.loop = { ...loop, wrapped: true };
    } else {
      // a track with no last line to loop: the same bars cut out of the whole track
      const start = Math.min(loopFrames(loop.startCycle, state.cps!, state.sampleRate!), Math.max(0, state.frames! - frames));
      sized('loop', await cutWav(path.join(dir, 'mix.wav'), wav, start, Math.min(frames, state.frames!), state.sampleRate!));
      state.loop = { ...loop, wrapped: false };
    }
  } else {
    await ensureRoom(d, dir);
    await zipStep(r);
    return true;
  }
  return false;
}

addPackRecipe({
  kind: 'parts',
  job: PARTS_JOB,
  words: PARTS_WORDS,
  allowed: (d) => d.allowed,
  plan(code, name) {
    const p = packPlan(code, name);
    return { json: { name, zip: p.zip, files: p.files, parts: p.parts.map((x) => ({ id: x.id, name: x.name, file: x.file })) }, steps: p.parts.length + 3, files: p.files, tooMany: p.tooMany };
  },
  run: partsRun,
});
