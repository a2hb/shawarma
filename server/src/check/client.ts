import type { EventQuery, InspectReport } from '@shawarma/shared';

// Song checks (does the code run, which sounds, which events) live in the check service, the only process
// that loads Strudel. This is its HTTP client: CHECK_SERVICE_URL (default http://127.0.0.1:8792) and, if the
// service requires one, CHECK_KEY. Every song check says whom it is for (x-check-user: the service takes
// users in turn and caps each one's queue) and, for checks made while typing, a supersede key (only the
// latest waiting check per user and key runs).

const DEFAULT_URL = 'http://127.0.0.1:8792';
const CHECK_TIMEOUT_MS = 45_000;   // a bit over the service's own hard limit for one song
const PRECHECK_TIMEOUT_MS = 10_000;
const REFERENCE_TIMEOUT_MS = 5_000;
const SOUNDS_TIMEOUT_MS = 30_000;  // the first call may download sample maps

/** The song hangs or eats memory while being evaluated. */
export class CheckHangError extends Error {}
/** The service could not be reached, did not answer in time, or failed (says nothing about the song). */
export class CheckUnavailableError extends Error {}
/** Too many checks at once: this one could not run in time (says nothing about the song). */
export class CheckBusyError extends CheckUnavailableError {}
/** A newer check from the same user (same supersede key) replaced this one before it ran. */
export class CheckSupersededError extends Error {}

/** Whom a check is for: the user (fairness between users) and, while typing, a supersede key. */
export interface CheckCaller { user?: string; supersede?: string }

function baseUrl(): string {
  return (process.env.CHECK_SERVICE_URL?.trim() || DEFAULT_URL).replace(/\/+$/, '');
}

async function call<T>(method: 'GET' | 'POST', route: string, body: unknown, timeoutMs: number, who: CheckCaller = {}): Promise<T> {
  const key = process.env.CHECK_KEY?.trim();
  const caller = { ...(who.user ? { 'x-check-user': who.user } : {}), ...(who.supersede ? { 'x-check-supersede': who.supersede } : {}) };
  let res: Response;
  try {
    res = await fetch(`${baseUrl()}${route}`, {
      method,
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(key ? { 'x-check-key': key } : {}), ...caller },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw new CheckUnavailableError(`check service unavailable (${(e as Error).name === 'TimeoutError' ? 'timed out' : (e as Error).message})`);
  }
  const text = await res.text();
  let json: unknown;
  try { json = JSON.parse(text); } catch { /* handled below */ }
  const err = json as { error?: string; code?: string } | undefined;
  if (res.status === 409 && err?.code === 'superseded') throw new CheckSupersededError(err.error ?? 'replaced by a newer check');
  if (res.status === 503 && err?.code === 'busy') throw new CheckBusyError(err.error ?? 'too many track checks at once; try again');
  if (!res.ok) throw new CheckUnavailableError(`check service ${res.status}: ${err?.error ?? text.slice(0, 200)}`);
  return json as T;
}

export function inspect(code: string, opts: { extraSounds?: Iterable<string> } & CheckCaller = {}): Promise<InspectReport> {
  return call('POST', '/inspect', { code, extraSounds: opts.extraSounds ? [...opts.extraSounds] : undefined }, CHECK_TIMEOUT_MS, opts);
}

export function queryEvents(code: string, fromCycle: number, toCycle: number, sound?: string, who: CheckCaller = {}): Promise<EventQuery> {
  return call('POST', '/events', { code, fromCycle, toCycle, sound }, CHECK_TIMEOUT_MS, who);
}

/** One note of a stretch (the check service's /notes): [begin, end, midi, sound, velocity], in cycles; midi null for a hit with no pitch. */
export type CheckNote = [number, number, number | null, string, number];

/** The notes that start between two cycles, with their keys and lengths (the parts pack's MIDI file). `clipped`: not the whole window. */
export function queryNotes(code: string, fromCycle: number, toCycle: number, who: CheckCaller = {}): Promise<{ cps: number; notes: CheckNote[]; clipped: boolean }> {
  return call('POST', '/notes', { code, fromCycle, toCycle }, CHECK_TIMEOUT_MS, who);
}

/**
 * Pre-flight before the browser runs a song: resolves with the cycles checked, throws CheckHangError if it
 * hangs, CheckUnavailableError (or CheckBusyError) if it could not be checked, a plain Error for the song's
 * own error.
 */
export async function precheck(code: string, who: CheckCaller = {}): Promise<object> {
  const r = await call<{ ok: boolean; hang?: boolean; error?: string }>('POST', '/precheck', { code }, PRECHECK_TIMEOUT_MS, who);
  if (r.hang) throw new CheckHangError(r.error ?? 'the track hangs');
  if (r.error) throw new Error(r.error);
  const { ok: _ok, ...rest } = r;
  return rest;
}

/** Known sound names, or null when the service could not load every sample map (offline). */
export async function knownSounds(): Promise<Set<string> | null> {
  const r = await call<{ sounds: string[] | null }>('GET', '/sounds', undefined, SOUNDS_TIMEOUT_MS);
  return r.sounds ? new Set(r.sounds) : null;
}

export interface ReferenceHit { kind: 'function' | 'doc'; ref: string; title: string; source: string; content: string; why: string }

/** Strudel's function reference and docs (BM25 keyword search in the check service, which holds the AGPL text). */
export async function reference(query: string, opts: { limit?: number; kinds?: ('function' | 'doc')[] } = {}): Promise<ReferenceHit[]> {
  const qs = new URLSearchParams({ q: query });
  if (opts.limit) qs.set('limit', String(opts.limit));
  if (opts.kinds?.length) qs.set('kinds', opts.kinds.join(','));
  return (await call<{ results: ReferenceHit[] }>('GET', `/reference?${qs}`, undefined, REFERENCE_TIMEOUT_MS)).results;
}

/** Nothing to warm up on this side: the service prewarms its own sandbox at start. Kept for callers' symmetry. */
export function prewarm(): void {}
