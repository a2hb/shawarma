// Shawarma for agents, the one service behind both doors (/v1 and /mcp): songs, versions, sharing, audio,
// the agent's own code (write_song, check_code) and Shawarma's composer (make_song, change_song).
//
// Composing runs as a job in the Postgres queue (kind agent_compose) so a release does not lose it: the
// request waits up to `wait` seconds for it, then answers with the job to poll (api_jobs). It goes through the
// same rules as the app's chat: the person's plan and allowance (Free: only its free replies), the daily
// caps, one AI reply per person at a time (shared with the app's chat), and the same usage meter, with the
// key or connection recorded on every usage row. write_song costs no model money and is allowed on Free,
// within AGENT_LIMITS.daily and the plan's song count.
import { MAX_FIT_SEC, MIN_FIT_SEC, SOUND_ALIASES, type FriendlyError, type InspectReport } from '@shawarma/shared';
import type { SessionUser } from '../auth/context';
import { hitRate, type RateRule } from '../auth/limits';
import { runAgent, type ClientOptions, type StreamClient } from '../ai/agent';
import { decisionPreface } from '../ai/decisions';
import { nextHistory } from '../ai/history';
import { pickModel, recordTurn } from '../ai/routing';
import type { UsageMeter } from '../ai/usage';
import { countTasteReply } from '../billing/allowance';
import type { SpendRefusal } from '../billing/spend';
import { CheckHangError, CheckUnavailableError, inspect, knownSounds } from '../check/client';
import { HOSTED_MAX_OUTPUT_TOKENS } from '../config';
import type { Db } from '../db';
import { randomBytes } from 'node:crypto';
import { FREE_MP3 } from '../billing/plans';
import { fileRefusal, planGate } from '../billing/entitlements';
import { canExportSong, planOf, projectLimit, storageLimit } from '../http/hosted';
import { enqueue, type JobHandlers } from '../jobs/queue';
import { log } from '../log';
import { projectNote } from '../projects/groups';
import { catalogue } from '../projects/palette';
import { ConflictError, InvalidIdError, NotFoundError, ProjectLimitError, slugify, StaleVersionError, type ProjectStore } from '../projects/store';
import { RenderLimitError } from '../render';
import { ExactLengthError } from '../render/exact';
import { learnedPreface, learningEnabled } from '../search/learning';
import { queueSongIndex, searchFor, type SearchSetup } from '../search/wire';
import { ownShare, setNickname, shareProject, ShareError, nicknameOf } from '../shares/shares';
import { countUse, type Caller, type Scope } from './credentials';
import { OPEN_CHECK_USER } from './openDoor';
import { gameTools, type GameDone, type GameJob } from './game';
import { GUIDE, GUIDE_TITLE, SCALES, SOUND_GROUPS } from './guide';
import type { AgentLimits, Renderer, RenderStatus } from './options';

/** Sound names for a list_sounds search: names that contain the words, then sounds people call by them ("rainfall"). */
export function searchSounds(all: Set<string>, q: string): string[] {
  const named = [...all].filter((n) => n.toLowerCase().includes(q));
  const aliased = Object.entries(SOUND_ALIASES).filter(([n, words]) => all.has(n) && words.some((w) => w.includes(q) || q.includes(w))).map(([n]) => n);
  return [...new Set([...named, ...aliased])].sort().slice(0, 200);
}

export const COMPOSE_JOB = 'agent_compose';
/** A composition stopped by a shutdown before it started: thrown so the queue gives the job to the next server. */
const RESTARTING = 'restarting: the job goes back to the queue for the next server';
/** A composition stopped by a shutdown while it ran: not run again from the start (that would pay twice). */
const RESTARTED = 'Shawarma restarted while it worked on this, so nothing was saved. Send the request again.';

/** A refusal the doors turn into an HTTP status or a tool error. */
export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly extra: Record<string, unknown> = {}, readonly retryAfterSec?: number) { super(message); }
}

/** The usage meter and the reply lock of the app's chat (http/routes.ts), shared with the API. */
export interface ChatBridge {
  meter(owner: string, projectUuid: string | null, via: { apiKeyId?: string; oauthConnectionId?: string }): UsageMeter & { tasted(): boolean };
  /** The company's model client, or null when there is no key (`opts.thread`: a composition's rounds, ai/threads.ts). */
  client(opts?: ClientOptions): Promise<StreamClient | null>;
  /** The key a song's message thread is kept under between turns (the app's chat uses the same one). */
  threadKey?(owner: string, slug: string): string;
  explainError(raw: string): FriendlyError;
  /**
   * The person's plan, allowance and the daily caps, before a reply starts (null: it may). With the reply's request,
   * the shared caps must also hold its first round's worst-case reserve.
   */
  refusal(owner: string, request?: string): Promise<SpendRefusal | null>;
  /** One reply per person at a time: the song a reply in this process works on now, or null. */
  busy(owner: string): string | null;
  /** Holds the person's reply lock for an API job (null when something else holds it); call the result to let go. */
  claim(owner: string, song: string, ac: AbortController): (() => void) | null;
  /** The chat's cached model history of a song is out of date. */
  forgetHistory(owner: string, slug: string): void;
  /** The person's own rate limit (chat, saves, inspect, exports), or null when rate limits are off. */
  rule(name: 'chat' | 'saves' | 'inspect' | 'exports'): RateRule | null;
  precheck(code: string, who: { user?: string }): Promise<object>;
  routing: boolean;
  search?: SearchSetup;
  now(): Date;
}

export interface ServiceDeps {
  db: Db;
  store: ProjectStore;
  publicUrl: string;
  limits: AgentLimits;
  render: Renderer;
  bridge: ChatBridge;
  /** Rate limits per key or connection on (off in tests unless asked for). */
  limitsOn: boolean;
}

// ---- views -------------------------------------------------------------------------------------------------

export interface VersionView { id: string; n: number; source: string; message: string; name?: string; created_at: string }
type StoreVersion = { id: string; n?: number; source: string; message: string; name?: string; createdAt: string };
const versionView = (v: StoreVersion): VersionView => ({ id: v.id, n: v.n ?? Number(v.id.slice(0, 4)), source: v.source, message: v.message, ...(v.name ? { name: v.name } : {}), created_at: v.createdAt });

/** Never the engine's name in what an agent reads (check reports and errors come from the engine). */
export function scrub<T>(x: T): T {
  if (typeof x === 'string') return x.replace(/@?strudel(?:\.cc|\.tidalcycles\.org)?(?:\/[\w-]+)?/gi, 'music code').replace(/tidal ?cycles/gi, 'music code') as T;
  if (Array.isArray(x)) return x.map(scrub) as T;
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, scrub(v)])) as T;
  return x;
}

/** Sound names the check could not find (they would play as silence, and export refuses them). */
export function unknownSounds(r: InspectReport): string[] {
  const names = (r.issues ?? []).filter((i: { kind?: string }) => i.kind === 'unknown_sound')
    .flatMap((i: { message?: string }) => (i.message ?? '').replace(/^[^:]*:/, '').split(',').map((n) => n.trim()).filter(Boolean));
  return [...new Set(names)];
}

const checkView = (r: InspectReport) => scrub({
  ok: r.ok && unknownSounds(r).length === 0, ...(r.error ? { error: r.error } : {}), unknown_sounds: unknownSounds(r), issues: r.issues, sounds: r.sounds,
  duration_sec: r.map?.durationSec ?? null, sections: r.map?.sections?.map((s: { label?: string; startSec?: number; endSec?: number }) => ({ label: s.label, start_sec: s.startSec, end_sec: s.endSec })) ?? null,
});

/** Error codes of failed jobs and refusals, and their HTTP status. */
export function statusFor(code: string): number {
  if (['pro_required', 'allowance', 'project_limit', 'pro_export', 'pro_game'].includes(code)) return 402;
  if (code === 'revoked') return 403;
  if (['global_cap', 'trial_cap', 'taste_cap', 'rate_limited', 'daily_limit', 'share_limit'].includes(code)) return 429;
  if (['busy', 'stale', 'nickname_required', 'not_shared', 'conflict'].includes(code)) return 409;
  // the account's room, or a file too large for the plan
  if (['storage_limit', 'export_too_large'].includes(code)) return 413;
  // the track itself: it does not play, or its render failed (a silent track, missing sounds, too long). The render
  // worker gives no code of its own, so a rare fault of the worker is a 422 too
  if (['no_change', 'does_not_play', 'hangs', 'unknown_sounds', 'export_failed'].includes(code)) return 422;
  if (['check_unavailable', 'restarting', 'unavailable', 'export_unavailable', 'interrupted'].includes(code)) return 503;
  if (code === 'not_found') return 404;
  return 500;
}

interface JobRow {
  id: string; user_id: string; credential_id: string | null; kind: 'make' | 'change' | 'export'; project_id: string | null;
  status: 'queued' | 'running' | 'done' | 'failed'; input: any; result: any; error: string | null; error_code: string | null;
  attempts: number; render_job_id: string | null; created_at: Date; started_at: Date | null; finished_at: Date | null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const PRO_HINT = ' You can still write the music code yourself with write_song (see guide), which is free.';

/** A song's name from the words asked for: the first few words, capitalized. */
export function titleFrom(description: string): string {
  const words = description.replace(/[^\p{L}\p{N}\s'-]+/gu, ' ').split(/\s+/).filter(Boolean).slice(0, 5).join(' ');
  const t = words.slice(0, 60).trim() || 'New track';
  return t[0].toUpperCase() + t.slice(1);
}

const MAKE_PREFACE = 'An assistant app asked Shawarma for this track for its user, through Shawarma\'s API: nobody watches the editor. '
  + 'Write one complete track for the request from scratch: finished-sounding, with a clear form in arrange(), a groove and a melody, '
  + 'built only from the built-in sounds. Make it in one go, check it, and keep your words to one or two short sentences.';

export function createService(deps: ServiceDeps) {
  const { db, store, bridge, limits: L } = deps;
  const pub = deps.publicUrl;
  const active = new Map<AbortController, { restarting: boolean }>();
  let draining = false;

  // ---- small helpers ---------------------------------------------------------------------------------------

  const need = (c: Caller, scope: Scope) => {
    if (!c.credential.scopes.includes(scope)) throw new ApiError(403, 'insufficient_scope', `This ${c.credential.kind === 'key' ? 'key' : 'connection'} may not do that: it needs the ${scope} scope.`, { scope });
  };
  const rate = async (key: string, rule: RateRule | null, what: string) => {
    if (!rule) return;
    const r = await hitRate(db, key, rule);
    if (!r.ok) throw new ApiError(429, 'rate_limited', `Too many ${what} in a short time. Wait ${r.retryAfterSec} seconds and try again.`, {}, r.retryAfterSec);
  };
  const daily = async (c: Caller, what: 'songs' | 'writes' | 'checks') => {
    const plan = await planOf(db, c.user.id, bridge.now());
    const limit = L.daily[plan][what];
    const r = await hitRate(db, `api${what}:user:${c.user.id}`, { limit, windowSec: 24 * 3600 });
    if (!r.ok) {
      const words = what === 'songs' ? `${limit} new tracks a day` : what === 'writes' ? `${limit} saves a day` : `${limit} code checks a day`;
      throw new ApiError(429, 'daily_limit', `The ${plan === 'free' ? 'Free plan' : 'API'} allows ${words} through the API. Try again tomorrow${plan === 'free' ? ', or upgrade to Pro for more' : ''}.`, {}, r.retryAfterSec);
    }
  };
  const codeOk = (code: unknown): string => {
    if (typeof code !== 'string' || !code.trim()) throw new ApiError(400, 'bad_request', 'Send the track\'s music code in "code".');
    if (code.length > L.maxCodeChars) throw new ApiError(413, 'too_long', `The code is longer than ${L.maxCodeChars} characters.`);
    return code;
  };
  /** Opens the song in the app (signed in; studio/app/src/projects/openLink.ts). */
  const appUrl = (slug: string) => `${pub}/open?song=${encodeURIComponent(slug)}`;
  const via = (c: Caller) => (c.credential.kind === 'key' ? { apiKeyId: c.credential.id } : { oauthConnectionId: c.credential.id });
  const shareUrl = async (owner: string, slug: string) => {
    const s = await ownShare(db, owner, slug).catch(() => null);
    return s?.shared ? `${pub}/s/${s.id}` : null;
  };

  const songView = async (owner: string, slug: string, o: { code?: boolean; versions?: boolean } = {}) => {
    const info = await store.info(owner, slug);
    const versions = (await store.listVersions(owner, slug)) as StoreVersion[];
    const head = versions.at(-1);
    return {
      id: info.slug, name: info.name, updated_at: info.updatedAt, app_url: appUrl(info.slug),
      head_version_id: head?.id ?? null, versions_count: versions.length, share_url: await shareUrl(owner, slug),
      ...(o.code === false ? {} : { code: await store.readCode(owner, slug) }),
      ...(o.versions ? { versions: versions.slice(-50).map(versionView) } : {}),
    };
  };
  type SongView = Awaited<ReturnType<typeof songView>>;

  /** Turns the store's and share module's errors into ApiErrors. */
  const mapped = async <T,>(fn: () => Promise<T>): Promise<T> => {
    try { return await fn(); } catch (e) {
      if (e instanceof ApiError) throw e;
      if (e instanceof NotFoundError) throw new ApiError(404, 'not_found', 'No track or version with that id in this account.');
      if (e instanceof InvalidIdError) throw new ApiError(400, 'bad_request', e.message);
      if (e instanceof StaleVersionError) throw new ApiError(409, 'stale', 'The track changed since that version: read it again (get_song) and send your change based on the newest version.', { head_version_id: e.headVersionId });
      if (e instanceof ConflictError) throw new ApiError(409, 'conflict', e.message);
      if (e instanceof ProjectLimitError) throw new ApiError(402, e.refusal.code, e.refusal.error);
      if (e instanceof ShareError) throw new ApiError(e.status, e.code, e.message);
      if (e instanceof CheckUnavailableError) throw new ApiError(503, 'check_unavailable', 'The track check is busy right now. Try again in a moment.', {}, 5);
      throw e;
    }
  };

  /** A new song under `title`, numbered when the name is taken. */
  const createSong = async (owner: string, title: string, code: string, message: string) => {
    for (let n = 1; n < 50; n++) {
      // the id is cut at 64 characters: a long title is shortened so its number stays in the id
      let base = title;
      while (n > 1 && base && !slugify(`${base} ${n}`).endsWith(`-${n}`)) base = base.slice(0, -1).trimEnd();
      if (!base) break;
      try {
        return await store.create(owner, n === 1 ? title : `${base} ${n}`, code, { source: 'ai', message });
      } catch (e) {
        if (!(e instanceof ConflictError)) throw e;
      }
    }
    throw new ApiError(409, 'conflict', `You have many tracks called "${title}". Give this one another title.`);
  };

  /** A new track, within the plan's project limit (counted under the owner's lock as it is saved: ProjectStore). */
  const createWithinLimit = (owner: string, title: string, code: string, message: string) => mapped(() => createSong(owner, title, code, message));

  const check = async (owner: string, code: string, slug?: string) => {
    const extraSounds = slug ? await store.sampleNames(owner, slug).catch(() => []) : [];
    return inspect(code, { extraSounds, user: owner });
  };

  // ---- reading -----------------------------------------------------------------------------------------------

  async function listSongs(c: Caller) {
    need(c, 'songs:read');
    const songs = await store.list(c.user.id);
    return { songs: songs.map((s) => ({ id: s.id, name: s.name, updated_at: s.updatedAt, app_url: appUrl(s.id) })) };
  }

  async function getSong(c: Caller, slug: string) {
    need(c, 'songs:read');
    return { song: await mapped(() => songView(c.user.id, slug, { versions: true })) };
  }

  async function listVersions(c: Caller, slug: string) {
    need(c, 'songs:read');
    return { versions: ((await mapped(() => store.listVersions(c.user.id, slug))) as StoreVersion[]).map(versionView) };
  }

  async function getVersion(c: Caller, slug: string, vid: string) {
    need(c, 'songs:read');
    const versions = (await mapped(() => store.listVersions(c.user.id, slug))) as StoreVersion[];
    const v = versions.find((x) => x.id === vid);
    if (!v) throw new ApiError(404, 'not_found', 'No version with that id in this track.');
    return { version: { ...versionView(v), code: await mapped(() => store.readVersion(c.user.id, slug, vid)) } };
  }

  let soundsCache: { at: number; names: Set<string> } | null = null;
  // sounds, guide and checkCode also answer without anyone signed in (c null: /mcp's open door, openDoor.ts)
  async function sounds(c: Caller | null, query?: string) {
    if (c) need(c, 'songs:read');
    if (!soundsCache || Date.now() - soundsCache.at > 10 * 60_000) {
      const names = await knownSounds().catch(() => null);
      if (names) soundsCache = { at: Date.now(), names };
    }
    const all = soundsCache?.names ?? null;
    const cat = all ? catalogue(all) : null;
    const q = query?.trim().toLowerCase();
    return scrub({
      groups: SOUND_GROUPS,
      kits: cat ? [...cat.kits.entries()].slice(0, 200).map(([name, pieces]) => ({ name, pieces: Object.keys(pieces) })) : [],
      scales: SCALES,
      ...(q ? { matches: all ? searchSounds(all, q) : [] } : {}),
      total_sounds: all?.size ?? null,
      note: 'Use these names with s() or .s(). Kits are families such as 808_bd, 808_sd: use .bank("808") with the plain names, or the full name. Search with a query for more.',
    });
  }

  function guide(c: Caller | null) {
    if (c) need(c, 'songs:read');
    return { title: GUIDE_TITLE, text: GUIDE };
  }

  async function checkCode(c: Caller | null, raw: unknown) {
    if (c) need(c, 'songs:read');
    const code = codeOk(raw);
    // no one signed in: the door has counted it (openDoor.ts); one turn at the check service for all of them
    if (!c) return mapped(async () => checkView(await check(OPEN_CHECK_USER, code)));
    await rate(`inspect:user:${c.user.id}`, bridge.rule('inspect'), 'track checks');
    await daily(c, 'checks');
    return mapped(async () => checkView(await check(c.user.id, code)));
  }

  // ---- the agent's own code ----------------------------------------------------------------------------------

  /** Refuses code that does not play (or hangs); returns the check. */
  const playable = async (owner: string, code: string, slug?: string) => {
    const rep = await mapped(() => check(owner, code, slug));
    if (!rep.ok) throw new ApiError(422, 'does_not_play', scrub(`The code does not play: ${rep.error ?? 'it has an error'}. Nothing was saved. Fix it (check_code helps) and send it again.`), { check: checkView(rep) });
    const missing = unknownSounds(rep);
    if (missing.length) throw new ApiError(422, 'unknown_sounds', scrub(`These sounds do not exist in Shawarma: ${missing.join(', ')}. Nothing was saved. Pick sounds from list_sounds (drum machines go in .bank("808") or .bank("909")) and send it again.`), { check: checkView(rep) });
    try {
      await bridge.precheck(code, { user: owner });
    } catch (e) {
      if (e instanceof CheckHangError) throw new ApiError(422, 'hangs', 'The code hangs while it plays (an endless loop, or far too many events). Nothing was saved.', { check: checkView(rep) });
      if (!(e instanceof CheckUnavailableError)) throw new ApiError(422, 'does_not_play', scrub(`The code does not play: ${(e as Error).message}. Nothing was saved.`), { check: checkView(rep) });
    }
    return rep;
  };

  async function writeSong(c: Caller, b: { song_id?: unknown; title?: unknown; code?: unknown; message?: unknown; base_version_id?: unknown }) {
    need(c, 'songs:write');
    const owner = c.user.id;
    const code = codeOk(b.code);
    const message = typeof b.message === 'string' && b.message.trim() ? b.message.trim().slice(0, 200) : `Written by ${c.credential.name}`;
    const slug = typeof b.song_id === 'string' && b.song_id ? b.song_id : null;
    let title = '';
    if (slug) await mapped(() => store.info(owner, slug));
    else {
      title = typeof b.title === 'string' ? b.title.replace(/\s+/g, ' ').trim() : '';
      if (!title || title.length > 100) throw new ApiError(400, 'bad_request', 'A new track needs a "title" of 1 to 100 characters (or send "song_id" to change one).');
      if (!slugify(title)) throw new ApiError(400, 'bad_request', 'A new track\'s "title" needs at least one letter or digit.');
      const refused = await projectLimit(db, owner, bridge.now());
      if (refused) throw new ApiError(402, refused.code, refused.error);
    }
    // the limits first: a write that does not play still ran the full check, so it counts too
    await rate(`saves:user:${owner}`, bridge.rule('saves'), 'saves');
    if (!slug) await daily(c, 'songs');
    await daily(c, 'writes');
    const rep = await playable(owner, code, slug ?? undefined);
    const base = typeof b.base_version_id === 'string' ? b.base_version_id : undefined;
    const saved = await mapped(async () => (slug
      ? { slug, version: await store.saveVersionChecked(owner, slug, code, 'ai', message, base) }
      : await (async () => { const p = await createWithinLimit(owner, title, code, message); return { slug: p.id, version: null }; })()));
    await countUse(db, c, 'writes').catch(() => {});
    if (bridge.search) await queueSongIndex(db, store, owner, saved.slug, code).catch(() => {});
    const song = await songView(owner, saved.slug, { code: true });
    const versions = (await store.listVersions(owner, saved.slug)) as StoreVersion[];
    return { created: !slug, song, version: versionView(versions.at(-1)!), check: checkView(rep) };
  }

  async function restoreVersion(c: Caller, slug: string, vid: string) {
    need(c, 'songs:write');
    const owner = c.user.id;
    const versions = (await mapped(() => store.listVersions(owner, slug))) as StoreVersion[];
    const v = versions.find((x) => x.id === vid);
    if (!v) throw new ApiError(404, 'not_found', 'No version with that id in this track.');
    const code = await mapped(() => store.readVersion(owner, slug, vid));
    await rate(`saves:user:${owner}`, bridge.rule('saves'), 'saves');
    await daily(c, 'writes');
    await mapped(() => store.saveVersionChecked(owner, slug, code, 'manual', `Restored version ${versionView(v).n}`));
    await countUse(db, c, 'writes').catch(() => {});
    const after = (await store.listVersions(owner, slug)) as StoreVersion[];
    return { song: await songView(owner, slug), version: versionView(after.at(-1)!) };
  }

  async function share(c: Caller, slug: string, b: { nickname?: unknown }) {
    need(c, 'songs:write');
    const owner = c.user.id;
    return mapped(async () => {
      await store.info(owner, slug);
      if (b.nickname !== undefined && !(await nicknameOf(db, owner))) await setNickname(db, owner, b.nickname);
      if (!(await nicknameOf(db, owner))) throw new ApiError(409, 'nickname_required', 'Sharing shows a nickname on the track page, and this account has none yet. Send "nickname" (2 to 24 letters or digits) once.');
      const s = await shareProject(db, owner, slug, { now: bridge.now() });
      return { share: { url: `${pub}/s/${s.id}`, shared: s.shared, plays: s.plays, remixes: s.remixes, remix_allowed: s.remix } };
    });
  }

  // ---- jobs --------------------------------------------------------------------------------------------------

  const jobView = (j: JobRow) => {
    const finished = j.status === 'done' || j.status === 'failed';
    return {
      id: j.id, kind: j.kind, status: j.status, created_at: j.created_at.toISOString(),
      ...(j.finished_at ? { finished_at: j.finished_at.toISOString() } : {}),
      ...(j.status === 'done' ? { result: j.result } : {}),
      ...(j.status === 'failed' ? { error: { message: j.error, code: j.error_code }, ...(j.result ? { result: j.result } : {}) } : {}),
      poll_url: `${pub}/v1/jobs/${j.id}`,
      ...(finished ? {} : { retry_after_sec: j.kind === 'export' ? 5 : 3 }),
    };
  };
  type JobView = ReturnType<typeof jobView>;

  const loadJob = async (id: string, owner?: string): Promise<JobRow | null> => {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const r = await db.query<JobRow>(`select * from api_jobs where id = $1${owner ? ' and user_id = $2' : ''}`, owner ? [id, owner] : [id]);
    return r.rows[0] ?? null;
  };
  const finish = async (id: string, status: 'done' | 'failed', o: { result?: unknown; error?: string; code?: string }) => {
    await db.query(`update api_jobs set status = $2, result = $3, error = $4, error_code = $5, finished_at = now() where id = $1`,
      [id, status, o.result === undefined ? null : JSON.stringify(o.result), o.error ?? null, o.code ?? null]);
  };

  /** An export follows its render: the job is brought up to date from the render worker. */
  const refreshExport = async (j: JobRow): Promise<JobRow> => {
    if (j.kind !== 'export' || j.status !== 'running' || !j.render_job_id) return j;
    let st;
    try { st = await deps.render.getRender(j.render_job_id, j.user_id); } catch (e) {
      log.warn('render status failed', { err: e });
      return j;
    }
    if (st.status === 'done') {
      // the render's own link needs the person's session: the agent downloads through /v1 with its key or token
      await finish(j.id, 'done', { result: { audio: { url: `${pub}/v1/jobs/${j.id}/audio`, format: j.input.format, version_id: j.input.version_id, song_id: j.input.song_id } } });
    } else if (st.status === 'failed') {
      // the render's own words (they say what to change: a missing sound, a song that is silent or too long)
      await finish(j.id, 'failed', { error: scrub(st.error ?? 'The audio could not be made. Try again; if it fails again, the track may be too heavy to render.'), code: 'export_failed' });
    } else return j;
    return (await loadJob(j.id))!;
  };

  /** Waits up to `waitSec` for the job to finish; returns it as it is then. */
  const waitFor = async (id: string, owner: string, waitSec: number): Promise<JobRow> => {
    const deadline = Date.now() + Math.max(0, Math.min(waitSec, L.wait.maxSec)) * 1000;
    // quick at first (a short job is answered soon), then less often: a long wait is a few reads, not hundreds
    for (let pause = 300; ; pause = Math.min(2000, pause * 1.5)) {
      let j = await loadJob(id, owner);
      if (!j) throw new ApiError(404, 'not_found', 'No job with that id in this account.');
      j = await refreshExport(j);
      if (j.status === 'done' || j.status === 'failed' || Date.now() >= deadline) return j;
      await sleep(Math.min(pause, Math.max(20, deadline - Date.now())));
    }
  };
  const waitSec = (raw: unknown) => {
    const n = typeof raw === 'string' ? Number(raw) : raw;
    return typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.min(n, L.wait.maxSec)) : L.wait.defaultSec;
  };

  async function getJob(c: Caller, id: string, wait?: unknown) {
    return { job: jobView(await waitFor(id, c.user.id, wait === undefined ? 0 : waitSec(wait))) };
  }

  /**
   * In-flight jobs a crash left behind are failed after half an hour, so nobody stays "busy" for good. An export
   * follows its render instead: one still waiting or running at the render worker (a long queue) is not stale, and
   * one whose render ended takes the render's outcome. Only past 6 hours is an export failed whatever its render says.
   */
  const sweepStale = async (owner: string) => {
    const exports = await db.query<JobRow>(
      `select * from api_jobs where user_id = $1 and kind = 'export' and status = 'running' and render_job_id is not null
       and created_at < now() - interval '30 minutes' and created_at > now() - interval '6 hours'`, [owner]);
    const keep: string[] = [];
    for (const j of exports.rows) {
      let st: RenderStatus | null = null;
      try { st = await deps.render.getRender(j.render_job_id!, owner); } catch { /* the render is gone */ }
      if (st?.status === 'queued' || st?.status === 'running') keep.push(j.id);
      else if (st) await refreshExport(j);
    }
    await db.query(
      `update api_jobs set status = 'failed', error = 'This job was interrupted. Try again.', error_code = 'interrupted', finished_at = now()
       where user_id = $1 and status in ('queued', 'running') and created_at < now() - interval '30 minutes' and not (id = any($2::uuid[]))`, [owner, keep]);
  };

  const busyError = async (owner: string, kind: 'compose' | 'export') => {
    const r = await db.query<JobRow>(`select * from api_jobs where user_id = $1 and status in ('queued', 'running') and kind ${kind === 'export' ? "= 'export'" : "in ('make', 'change')"} order by created_at limit 1`, [owner]);
    const j = r.rows[0];
    return new ApiError(409, 'busy', kind === 'export'
      ? 'An export of yours is still being made. Wait for it (get_job), then ask for the next one.'
      : 'Shawarma is still working on your last request. One reply runs at a time: wait for it (get_job), then send this again.',
    j ? { job: jobView(j) } : {}, j ? 10 : 15);
  };

  /** Starts make or change: the checks a reply needs before anything runs, then the queued job. */
  async function startCompose(c: Caller, kind: 'make' | 'change', input: Record<string, unknown>, slug: string | null) {
    need(c, 'songs:compose');
    const owner = c.user.id;
    let projectUuid: string | null = null;
    if (slug) projectUuid = (await mapped(() => store.info(owner, slug))).id;
    if (deps.limitsOn) await rate(`apiCompose:${c.credential.id}`, L.rate.composeCredential, 'requests for Shawarma\'s AI with this key');
    await rate(`chat:user:${owner}`, bridge.rule('chat'), 'messages to Shawarma');
    const asked = typeof input.request === 'string' ? input.request : typeof input.description === 'string' ? input.description : '';
    const refusal = await bridge.refusal(owner, asked);
    if (refusal) throw new ApiError(refusal.status, refusal.body.code, refusal.body.error + (refusal.body.code === 'pro_required' ? PRO_HINT : ''));
    if (kind === 'make') {
      const r = await projectLimit(db, owner, bridge.now());
      if (r) throw new ApiError(402, r.code, r.error);
    }
    await sweepStale(owner);
    // the API's own job first (the caller gets it to poll), then a reply running in the app
    const inFlight = await db.query(`select 1 from api_jobs where user_id = $1 and status in ('queued', 'running') and kind in ('make', 'change') limit 1`, [owner]);
    if (inFlight.rowCount) throw await busyError(owner, 'compose');
    const song = bridge.busy(owner);
    if (song) throw new ApiError(409, 'busy', `Shawarma is working on "${song}" in the app right now. One reply runs at a time: send this again in a little while.`, {}, 15);
    await sweepStale(owner);
    let job: JobRow;
    try {
      job = (await db.query<JobRow>(
        `insert into api_jobs (user_id, credential_id, kind, project_id, input) values ($1, $2, $3, $4, $5) returning *`,
        [owner, c.credential.id, kind, projectUuid, JSON.stringify({ ...input, via: c.credential })],
      )).rows[0];
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw await busyError(owner, 'compose');
      throw e;
    }
    await enqueue(db, COMPOSE_JOB, { jobId: job.id });
    await countUse(db, c, 'composes').catch(() => {});
    return job;
  }

  async function makeSong(c: Caller, b: { description?: unknown; title?: unknown; length_seconds?: unknown; wait?: unknown }) {
    const description = typeof b.description === 'string' ? b.description.trim() : '';
    if (description.length < 3 || description.length > 2000) throw new ApiError(400, 'bad_request', 'Describe the track in "description" (3 to 2000 characters): style, mood, instruments, length.');
    const asked = typeof b.title === 'string' ? b.title.replace(/\s+/g, ' ').trim().slice(0, 100) : '';
    // a title with no letter or digit cannot be a track's id: the name comes from the description instead
    const title = asked && slugify(asked) ? asked : null;
    const len = typeof b.length_seconds === 'number' && Number.isFinite(b.length_seconds) ? Math.round(Math.min(600, Math.max(5, b.length_seconds))) : null;
    const job = await startCompose(c, 'make', { description, title, length_seconds: len }, null);
    return jobView(await waitFor(job.id, c.user.id, waitSec(b.wait)));
  }

  async function changeSong(c: Caller, slug: string, b: { request?: unknown; wait?: unknown }) {
    const request = typeof b.request === 'string' ? b.request.trim() : '';
    if (request.length < 2 || request.length > 4000) throw new ApiError(400, 'bad_request', 'Say what to change in "request" (2 to 4000 characters).');
    const job = await startCompose(c, 'change', { request, song_id: slug }, slug);
    return jobView(await waitFor(job.id, c.user.id, waitSec(b.wait)));
  }

  async function exportAudio(c: Caller, slug: string, b: { format?: unknown; version_id?: unknown; length_seconds?: unknown; wait?: unknown }) {
    need(c, 'audio:export');
    const owner = c.user.id;
    const format = b.format === undefined ? 'mp3' : b.format;
    if (format !== 'mp3' && format !== 'wav') throw new ApiError(400, 'bad_request', 'format is "mp3" or "wav".');
    const exact = b.length_seconds;
    if (exact !== undefined && !(typeof exact === 'number' && exact >= MIN_FIT_SEC && exact <= MAX_FIT_SEC)) throw new ApiError(400, 'bad_request', `length_seconds is a number from ${MIN_FIT_SEC} to ${MAX_FIT_SEC}.`);
    const info = await mapped(() => store.info(owner, slug));
    // refused before the render worker spends a whole render on it; the count itself is taken when the file lands
    const versionCode = typeof b.version_id === 'string' && b.version_id ? await mapped(() => store.readVersion(owner, slug, b.version_id as string)) : undefined;
    const refused = await fileRefusal(db, owner, format, { slug, now: bridge.now(), code: versionCode });
    if (refused) throw new ApiError(402, refused.code, `${refused.error.replace(/ Sharing the (?:song|track).*$/, '')} Sharing the track (share_song) stays free.`);
    if (await planOf(db, owner, bridge.now()) === 'free') {
      const asked = (await db.query<{ n: number }>(`select count(*)::int as n from renders where owner_id = $1 and created_at > now() - interval '24 hours'`, [owner])).rows[0].n;
      if (asked >= FREE_MP3.rendersPerDay) throw new ApiError(429, 'rate_limited', `You asked for ${asked} files in the last 24 hours, the most on Free. Ask again later.`, {}, 3600);
    }
    // as the app's own export: a full account is refused before the render worker spends a whole render on it
    const full = await storageLimit(db, owner, 1, 0, bridge.now());
    if (full) throw new ApiError(413, full.code, full.error);
    const versionId = typeof b.version_id === 'string' && b.version_id ? b.version_id : await store.headVersionId(owner, slug);
    if (!versionId) throw new ApiError(404, 'not_found', 'This track has no saved version yet.');
    await mapped(() => store.readVersion(owner, slug, versionId));
    await rate(`exports:user:${owner}`, bridge.rule('exports'), 'exports');
    await sweepStale(owner);
    let job: JobRow;
    try {
      job = (await db.query<JobRow>(
        `insert into api_jobs (user_id, credential_id, kind, project_id, status, input, started_at) values ($1, $2, 'export', $3, 'running', $4, now()) returning *`,
        [owner, c.credential.id, info.id, JSON.stringify({ format, version_id: versionId, song_id: slug, ...(exact === undefined ? {} : { length_seconds: exact }) })],
      )).rows[0];
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw await busyError(owner, 'export');
      throw e;
    }
    try {
      const { jobId } = await deps.render.requestRender({ ownerId: owner, projectId: info.id, versionId, format, maxSeconds: L.exportMaxSeconds, ...(exact === undefined ? {} : { exactSeconds: exact as number }) });
      await db.query('update api_jobs set render_job_id = $2 where id = $1', [job.id, jobId]);
    } catch (e) {
      await db.query('delete from api_jobs where id = $1', [job.id]);
      if (e instanceof ExactLengthError) throw new ApiError(422, 'length', e.message);
      if (e instanceof RenderLimitError) throw new ApiError(409, 'busy', e.message, {}, 30);
      if (e instanceof NotFoundError) throw new ApiError(404, 'not_found', 'No track or version with that id in this account.');
      log.warn('render request failed', { err: e });
      throw new ApiError(503, 'export_unavailable', 'Audio export is not available right now. Try again later; sharing the track (share_song) works meanwhile.', {}, 60);
    }
    await countUse(db, c, 'exports').catch(() => {});
    return jobView(await waitFor(job.id, owner, waitSec(b.wait)));
  }

  /**
   * A finished export's file, for the key or connection that asked for it (and only that one): the agent's
   * download, with its Bearer credential instead of the person's session.
   */
  async function audioFile(c: Caller, id: string) {
    need(c, 'audio:export');
    const j = await loadJob(id, c.user.id);
    if (!j || j.kind !== 'export' || j.credential_id !== c.credential.id || !j.render_job_id) throw new ApiError(404, 'not_found', 'No audio with that id for this key or connection.');
    const done = await refreshExport(j);
    if (done.status !== 'done') throw new ApiError(409, 'not_ready', done.status === 'failed' ? 'This export failed, so there is no file.' : 'The audio is not ready yet: call get_job until it is done.');
    const f = await deps.render.file(j.render_job_id, c.user.id);
    if (!f) throw new ApiError(404, 'gone', 'The file is gone (deleted or expired). Export the track again.');
    return f;
  }

  // ---- game files (game.ts) ----------------------------------------------------------------------------------
  const game = gameTools({
    db, store, publicUrl: pub, now: () => bridge.now(), mapped, writeSong,
    need: (c) => need(c, 'audio:export'),
    spend: async (c) => { await rate(`exports:user:${c.user.id}`, bridge.rule('exports'), 'exports'); await countUse(db, c, 'exports').catch(() => {}); },
    waitSec,
    read: async (c, slug) => { const v = await mapped(() => songView(c.user.id, slug, { code: true })); return { name: v.name, code: v.code ?? '' }; },
  });
  /** The set of a track (its files), or the job that composes one. */
  async function makeSet(c: Caller, b: { song_id?: unknown; theme_from?: unknown; theme_scene?: unknown; code?: unknown; title?: unknown; description?: unknown; scenes?: unknown; wait?: unknown }): Promise<{ files: GameDone | GameJob } | { job: ReturnType<typeof jobView> }> {
    const r = await game.makeSet(c, b);
    if (!('compose' in r)) return { files: r };
    const asked = typeof b.title === 'string' ? b.title.replace(/\s+/g, ' ').trim().slice(0, 100) : '';
    const title = asked && slugify(asked) ? asked : titleFrom(String(b.description));
    const job = await startCompose(c, 'make', { description: r.compose, title }, null);
    return { job: jobView(await waitFor(job.id, c.user.id, waitSec(b.wait))) };
  }

  // ---- the composer job --------------------------------------------------------------------------------------

  const failJob = (id: string, code: string, message: string, result?: unknown) => finish(id, 'failed', { error: message, code, ...(result ? { result } : {}) });

  async function compose(jobId: string): Promise<void> {
    const job = await loadJob(jobId);
    if (!job || job.status === 'done' || job.status === 'failed') return;
    // shutting down: the job goes back to the queue (the next server's worker takes it)
    if (draining) throw new Error(RESTARTING);
    if (job.attempts >= 3) return failJob(job.id, 'interrupted', 'This job was interrupted several times. Try again.');
    await db.query(`update api_jobs set status = 'running', attempts = attempts + 1, started_at = coalesce(started_at, now()) where id = $1`, [job.id]);
    const owner = job.user_id;
    const user = (await db.query<{ id: string; email: string; name: string | null; avatar_url: string | null; suspended_at: Date | null }>('select id, email, name, avatar_url, suspended_at from users where id = $1 and deleted_at is null', [owner])).rows[0];
    if (!user) return failJob(job.id, 'not_found', 'This account is gone.');
    const credential = job.input.via as Caller['credential'];
    // the key or connection may have been revoked (or the account suspended) while the job waited: nothing runs then
    const live = credential?.kind === 'key'
      ? await db.query('select 1 from api_keys where id = $1 and user_id = $2 and revoked_at is null', [credential.id, owner])
      : credential?.kind === 'oauth' ? await db.query('select 1 from oauth_connections where id = $1 and user_id = $2 and revoked_at is null', [credential.id, owner]) : null;
    if (user.suspended_at || !live?.rowCount) return failJob(job.id, 'revoked', 'The key or connection that asked for this was revoked, or the account cannot use the API now, so Shawarma did not run it.');
    const caller: Caller = { user: { id: user.id, email: user.email, name: user.name, avatarUrl: user.avatar_url } satisfies SessionUser, credential };

    const slug: string | null = job.kind === 'change' ? job.input.song_id : null;
    const songName = slug ? (await store.info(owner, slug).catch(() => null))?.name : job.input.title ?? 'a new track';
    if (!songName) return failJob(job.id, 'not_found', 'That track is gone.');
    const ac = new AbortController();
    let release = bridge.claim(owner, songName, ac);
    for (let i = 0; !release && i < 120; i++) {   // a reply in the app finishes first (up to a minute)
      await sleep(500);
      if (draining) throw new Error(RESTARTING);
      release = bridge.claim(owner, songName, ac);
    }
    if (!release) return failJob(job.id, 'busy', 'Shawarma was busy with another reply of yours for too long. Send this again.');
    // a shutdown that began before this run was registered would not stop it: nothing has run yet, so it goes back
    if (draining) { release(); throw new Error(RESTARTING); }
    const run = { restarting: false };
    active.set(ac, run);
    const timer = setTimeout(() => ac.abort(), L.composeTimeoutMs);
    try {
      const outcome = await composeOnce(job, caller, slug, ac, () => run.restarting);
      // stopped by a shutdown while it ran: the rounds so far are paid and lost, so it ends here (another server
      // running it again from the start would pay for it twice); the caller sends it again
      if (run.restarting) return await failJob(job.id, 'restarting', RESTARTED);
      if ('error' in outcome) return await failJob(job.id, outcome.code, outcome.error, outcome.result);
      await finish(job.id, 'done', { result: outcome.result });
    } catch (e) {
      if (run.restarting) return await failJob(job.id, 'restarting', RESTARTED);
      if ((e as Error).message === RESTARTING) throw e;
      // a failure of ours is not retried (the rounds so far are paid for): the caller hears about it
      log.error('API composition failed', { job: job.id, err: e });
      await failJob(job.id, 'failed', 'Something went wrong while Shawarma composed. Try again.');
    } finally {
      clearTimeout(timer);
      active.delete(ac);
      release();
    }
  }

  async function composeOnce(job: JobRow, caller: Caller, slug: string | null, ac: AbortController, restarting: () => boolean)
    : Promise<{ result: { song: SongView; version: VersionView; reply: string; changes: string[]; cost_usd: number } } | { error: string; code: string; result?: unknown }> {
    const owner = caller.user.id;
    const client = await bridge.client();
    if (!client) return { error: 'Shawarma\'s AI is not available right now. Try again later.', code: 'unavailable' };
    const projectUuid = slug ? (await store.info(owner, slug)).id : null;
    const meter = bridge.meter(owner, projectUuid, via(caller));
    const request = job.kind === 'make'
      ? `${job.input.description}${job.input.length_seconds ? `\n\nLength: about ${job.input.length_seconds} seconds.` : ''}`
      : job.input.request as string;
    const code = slug ? await store.readCode(owner, slug) : '';
    const baseVersion = slug ? await store.headVersionId(owner, slug) : null;
    const prior = slug ? (await store.readModelHistory(owner, slug)) ?? { messages: [], requests: [] } : { messages: [], requests: [] };
    const chat = slug ? (await store.readChat(owner, slug)) as { role?: unknown }[] : [];
    // the same notes the app's chat gives the composer
    const notes: string[] = [];
    if (job.kind === 'make') notes.push(MAKE_PREFACE);
    let learn = true;
    if (slug) {
      const group = await projectNote(db, owner, slug).catch(() => null);
      if (group) notes.push(group);
      if (bridge.search) {
        learn = await learningEnabled(db, owner);
        const learned = learn ? await learnedPreface(db, bridge.search.embedder, owner, request).catch(() => null) : null;
        if (learned) notes.push(learned);
      }
      const d = decisionPreface(chat as any);
      if (d) notes.push(d);
    }
    const route = bridge.routing && projectUuid
      ? await pickModel({ db, client, embedder: bridge.search?.embedder, usage: meter, userId: owner, projectId: projectUuid, request, chat: chat as any, deep: false, hosted: true, now: bridge.now(), signal: ac.signal }).catch(() => null)
      : null;

    let reply = '';
    type Proposal = { code: string; summary: string[]; check?: string; partial?: boolean };
    let proposal: Proposal | null = null;
    let error: { message: string; code?: string } | null = null;
    let cost = 0;
    let r: Awaited<ReturnType<typeof runAgent>>;
    try {
      r = await runAgent(
        { code, selection: null, message: request, deep: false, history: prior.messages as any, inspectReport: null, ...(notes.length ? { preface: notes.join('\n\n') } : {}) },
        {
          client: (await bridge.client({ thread: slug && bridge.threadKey ? { key: bridge.threadKey(owner, slug) } : {} })) ?? client,
          usage: meter, explainError: bridge.explainError,
          ...(route ? { model: route.model, effort: route.effort } : {}),
          maxTokens: HOSTED_MAX_OUTPUT_TOKENS,
          extraSounds: slug ? await store.sampleNames(owner, slug).catch(() => []) : [],
          checkUser: owner,
          ...(bridge.search ? { search: searchFor(db, bridge.search, owner, { decisions: learn }) } : {}),
          signal: ac.signal,
          // no browser to listen with: the song is judged by the checks alone
          requestAnalysis: async () => { throw new Error('Listening is not available here: judge the track by check_code and query_events.'); },
          emit: (e) => {
            if (e.type === 'text') reply += e.delta;
            if (e.type === 'proposal') proposal = { code: e.code, summary: e.summary, ...(e.check ? { check: e.check } : {}), ...(e.partial ? { partial: true } : {}) };
            if (e.type === 'error') error = { message: e.message, ...(e.code ? { code: e.code } : {}) };
            if (e.type === 'done') cost = e.costUsd;
          },
        },
      );
    } finally {
      // a free reply counts only for a turn that ran to its end (not one a shutdown stopped)
      if (meter.tasted() && !restarting()) await countTasteReply(db, owner, bridge.now()).catch((e) => log.warn('could not count a free reply', { err: e }));
    }
    if (route) await recordTurn(db, route.eventId, r.stats).catch((e) => log.warn('could not record a turn', { err: e }));
    if (restarting()) return { error: 'restarting', code: 'restarting' };
    reply = scrub(reply.trim());
    const p = proposal as unknown as Proposal | null;
    const said = reply ? { reply } : {};
    if (error && !p) {
      const e = error as { message: string; code?: string };
      return { error: scrub(e.message) + (e.code === 'pro_required' ? PRO_HINT : ''), code: e.code ?? (ac.signal.aborted ? 'timeout' : 'failed'), result: said };
    }
    if (ac.signal.aborted && !p) return { error: 'Composing took too long and was stopped. Try a shorter or simpler request.', code: 'timeout', result: said };
    if (!p || p.partial || !p.code.trim() || p.code === code) {
      return { error: reply ? 'Shawarma answered without changing the track (see reply).' : 'Shawarma did not change the track. Try saying it another way.', code: 'no_change', result: said };
    }
    if (p.check) return { error: scrub(`${p.check}. Nothing was saved; try again or say it another way.`), code: 'does_not_play', result: said };
    const changes = p.summary.map((s) => scrub(s));
    const message = (changes.join('; ') || 'AI change').slice(0, 300);
    let saved: string;
    try {
      if (slug) {
        await store.saveVersionChecked(owner, slug, p.code, 'ai', message, baseVersion);
        saved = slug;
      } else {
        const made = await createWithinLimit(owner, job.input.title ?? titleFrom(job.input.description), p.code, message).catch((e) => {
          // a finished composition is never lost to its name: a title that cannot be an id, or is taken many times
          if (e instanceof InvalidIdError || (e instanceof ApiError && e.code === 'conflict')) {
            return createWithinLimit(owner, `${titleFrom(job.input.description)} ${randomBytes(2).toString('hex')}`, p.code, message);
          }
          throw e;
        });
        saved = made.id;
        await db.query('update api_jobs set project_id = (select id from projects where owner_id = $1 and slug = $2 and trashed_at is null) where id = $3', [owner, saved, job.id]);
      }
    } catch (e) {
      if (e instanceof StaleVersionError) return { error: 'The track was changed somewhere else while Shawarma worked on it. Nothing was saved: send the request again.', code: 'stale', result: said };
      if (e instanceof NotFoundError) return { error: 'That track is gone.', code: 'not_found' };
      // over the plan's projects by the time it was done (another new track came first): the code goes back with it
      if (e instanceof ApiError && e.code === 'project_limit') return { error: `${e.message} Nothing was saved; the code Shawarma wrote is in the result.`, code: e.code, result: { ...said, code: p.code } };
      throw e;
    }
    // the app's chat shows what the agent asked and what Shawarma said; the composer remembers the turn
    await store.appendChat(owner, saved, { role: 'user', text: request, via: caller.credential.name }).catch(() => {});
    if (reply) await store.appendChat(owner, saved, { role: 'assistant', text: reply }).catch(() => {});
    const next = await nextHistory(r!.history, {
      requests: [...prior.requests, { at: prior.messages.length, text: request }],
      aborted: r!.aborted,
      acceptedEdits: async () => ((await store.listVersions(owner, saved)) as StoreVersion[]).filter((v) => v.source === 'ai').map((v) => v.message),
    });
    await store.writeModelHistory(owner, saved, next).catch((e) => log.warn('could not store the API turn\'s history', { err: e }));
    bridge.forgetHistory(owner, saved);
    if (bridge.search) await queueSongIndex(db, store, owner, saved, p.code).catch(() => {});
    const versions = (await store.listVersions(owner, saved)) as StoreVersion[];
    return { result: { song: await songView(owner, saved), version: versionView(versions.at(-1)!), reply, changes, cost_usd: Math.round(cost * 1e6) / 1e6 } };
  }

  const jobHandlers: JobHandlers = { [COMPOSE_JOB]: async (payload: { jobId: string }) => compose(payload.jobId) };

  return {
    listSongs, getSong, listVersions, getVersion, sounds, guide, checkCode, writeSong, restoreVersion, share,
    makeSong, changeSong, exportAudio, getJob, audioFile, jobHandlers,
    gameFiles: game.files, getLoop: game.getLoop, getParts: game.getParts, gameFile: game.file, makeSet,
    /** Shutting down: stop the running compositions (they go back to the queue). */
    drain() {
      draining = true;
      for (const [ac, run] of active) { run.restarting = true; ac.abort(); }
    },
    /** The plan's downloads; with `slug`, also that track when it was paid for once (as the page and exportAudio). */
    canExport: (owner: string, slug?: string) => canExportSong(db, owner, bridge.now(), slug),
    /** Free's MP3s of this month (null: not counted). */
    freeMp3: async (owner: string) => { const m = (await planGate(db, owner, { now: bridge.now() })).mp3; return m && { total: m.total, left: m.left, renewsAt: m.renewsAt }; },
  };
}

export type AgentService = ReturnType<typeof createService>;
