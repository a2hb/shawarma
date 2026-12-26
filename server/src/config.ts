import os from 'node:os';
import path from 'node:path';
import { resolveFilesRoot } from './files';

/**
 * The server logs in with DATABASE_URL (the shawarma role, not a superuser). Other database passwords that reach
 * it with the rest of the environment (the Postgres superuser's, the role's own) leave process.env at start, so
 * child processes (ffmpeg on uploaded files) never get them (deploy/docker-compose.yml also blanks them).
 */
export function dropDatabaseAdminSecrets(env: NodeJS.ProcessEnv = process.env): void {
  delete env.POSTGRES_PASSWORD;
  delete env.SHAWARMA_DB_PASSWORD;
}
dropDatabaseAdminSecrets();

export const PORT = Number(process.env.PORT ?? 8787);
/** Ports the app's pages are served from (comma-separated); their localhost origins may call the API. */
export function parsePorts(raw: string | undefined, fallback: number[] = [5173]): number[] {
  if (!raw?.trim()) return fallback;
  const ports = raw.split(',').map((p) => Number(p.trim()));
  if (!ports.every((p) => Number.isInteger(p) && p > 0 && p < 65536)) throw new Error(`SHAWARMA_APP_PORT must be a port or a comma-separated list of ports, got ${JSON.stringify(raw)}`);
  return ports;
}
/**
 * App ports whose origins may call the API (the server's own port is always allowed on top). Set
 * explicitly with SHAWARMA_APP_PORT; otherwise the Vite dev port 5173 in development, and none in
 * production (`pnpm start`, SHAWARMA_SERVE_APP=1), where the app comes from this server itself.
 */
export function resolveAppPorts(env: NodeJS.ProcessEnv = process.env): number[] {
  if (env.SHAWARMA_APP_PORT?.trim()) return parsePorts(env.SHAWARMA_APP_PORT);
  return env.SHAWARMA_SERVE_APP === '1' ? [] : [5173];
}
export const APP_PORTS = resolveAppPorts();
/** The old file-based projects folder: only read by `shawarma import` (and the startup hint about it). */
export const PROJECTS_ROOT = process.env.SHAWARMA_PROJECTS_ROOT ?? path.join(os.homedir(), 'ShawarmaProjects');
/** Samples and exports (the file store): SHAWARMA_DATA_DIR, default ~/ShawarmaData/files. */
export const FILES_ROOT = resolveFilesRoot();
/**
 * Default daily AI spend cap (local mode): a finite number >= 0, else 5 (never NaN). The server reads it as the
 * setting `dailyCapUsd` (Admin, Settings; else SHAWARMA_DAILY_CAP_USD, read the same way: appSettings/registry.ts).
 */
export function resolveDailyCap(raw: string | undefined): number {
  const n = raw === undefined || raw.trim() === '' ? NaN : Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 5;
}
export const MODEL = 'claude-opus-5-5';
export const MAX_TOOL_ROUNDS = 6;
/** Output tokens per model round (local mode, your own key). */
export const MAX_OUTPUT_TOKENS = 64_000;
/**
 * Hosted mode: output tokens per model round. Bounds what one round can cost past a limit that is checked before it
 * (32k output at Opus 5.5's $20/M is $0.64). 16k cut off a very detailed request's reply mid-song (thinking counts
 * too); it is the person's own allowance, so the big ones get room.
 */
export const HOSTED_MAX_OUTPUT_TOKENS = 32_000;
/** What a model round is expected to cost before the first one of a turn is measured (reserved against the daily caps). */
export const ROUND_ESTIMATE_USD = 0.05;
export const ANALYSIS_TIMEOUT_MS = 60_000;
/**
 * The longest one reply may run, from the request to its end, watched or not (SHAWARMA_REPLY_LIMIT_MS; tests set
 * AppDeps.replyLimitMs). Nothing else bounds a reply as a whole: a turn is up to MAX_TOOL_ROUNDS model calls, each
 * under the API client's own 10-minute timeout with 2 retries, and a reply goes on when its page has left, so a
 * stuck call would hold the person's one reply and its reserve against the shared pools with nobody to press Stop. 5
 * minutes: most replies take well under a minute and slow ones about two; this leaves room for a
 * Careful-mode reply that also listens (60 s per listen).
 */
export function resolveReplyLimit(raw: string | undefined): number {
  const n = raw === undefined || raw.trim() === '' ? NaN : Number(raw);
  return Number.isFinite(n) && n >= 1000 ? n : 5 * 60_000;
}
export const REPLY_LIMIT_MS = resolveReplyLimit(process.env.SHAWARMA_REPLY_LIMIT_MS);
export const MAX_ANALYSIS_SEC = 600; // longest audio window the model may ask the browser to render
/**
 * Sample-map cache, settings.json and export upload temp files. SHAWARMA_CACHE_DIR wins; fake-AI runs
 * (tests, e2e) default to a temp dir so they never touch the real settings.
 */
export function resolveCacheDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.SHAWARMA_CACHE_DIR) return env.SHAWARMA_CACHE_DIR;
  if (env.SHAWARMA_FAKE_AI) return path.join(os.tmpdir(), 'shawarma-fake-cache');
  return path.join(os.homedir(), '.shawarma-cache');
}
export const CACHE_DIR = resolveCacheDir();
/** Temp files of export uploads (one per upload id). */
export const UPLOADS_DIR = path.join(CACHE_DIR, 'uploads');

/**
 * Hosted mode: exports in progress on the whole server (each one ends in ffmpeg). SHAWARMA_EXPORT_CONCURRENCY
 * when it is a whole number >= 1, else half the CPUs this process may use (1 to 4).
 */
export function resolveExportConcurrency(raw: string | undefined = process.env.SHAWARMA_EXPORT_CONCURRENCY, cpus: number = os.availableParallelism()): number {
  const n = raw === undefined || raw.trim() === '' ? NaN : Number(raw);
  if (Number.isInteger(n) && n >= 1) return n;
  return Math.min(4, Math.max(1, Math.floor(cpus / 2)));
}
