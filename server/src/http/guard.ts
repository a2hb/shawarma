import type { MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { isSampleUpload } from './samples';

// The server is a personal local tool that can run code and spend API money, so it only talks to
// pages served from this machine:
//  - Host must be localhost / 127.0.0.1 (blocks DNS-rebinding pages that resolve to 127.0.0.1);
//  - an Origin header, when present, must be one of the app's own origins: http://localhost:<port> or
//    http://127.0.0.1:<port> for the app's port(s) (SHAWARMA_APP_PORT, default 5173) and this server's
//    own port (the production build it serves). Other local ports (any other dev server or tool on this
//    machine) are refused, as is every cross-site origin; requests without Origin (curl, tests) are
//    allowed. This also rejects `Origin: null`, which is what the browser's song runtime (an
//    opaque-origin sandboxed iframe) sends for every request, GET included;
//  - bodies sent to JSON routes must be application/json (blocks "simple" cross-site form posts
//    that skip CORS preflight).
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

/** The exact Origin values the app's pages send. */
export function allowedOrigins(ports: readonly number[]): Set<string> {
  return new Set(ports.flatMap((p) => [`http://localhost:${p}`, `http://127.0.0.1:${p}`]));
}

export const JSON_BODY_LIMIT = 1024 * 1024; // 1 MB
// Export uploads are streamed to disk by the route (never buffered); the whole upload is capped at the
// RIFF format's own 4 GiB limit and each chunk request at EXPORT_CHUNK_LIMIT.
export const EXPORT_BODY_LIMIT = 0xffffffff;
export const EXPORT_CHUNK_LIMIT = 64 * 1024 * 1024;

/** The raw upload routes: PUT /exports/:uploadId/f32 (a float32 chunk) and /video (a clip's encoded video). */
const isExportUpload = (method: string, path: string) => method === 'PUT' && /^\/api\/projects\/[^/]+\/exports\/[^/]+\/(f32|video)$/.test(path);

function hostname(host: string): string {
  // strip the port; IPv6 literals ([::1]:8787) are not local hosts we serve
  const m = /^([^:[\]]+)(:\d+)?$/.exec(host.trim().toLowerCase());
  return m ? m[1] : '';
}

export const isLocalHost = (host: string | undefined) => LOCAL_HOSTS.has(hostname(host ?? ''));

/** Whether a Host header is one this server answers: localhost / 127.0.0.1, or PUBLIC_URL's host (hosted mode). */
export function hostAllowed(host: string | undefined, publicHost?: string | null): boolean {
  if (isLocalHost(host)) return true;
  return Boolean(publicHost && (host ?? '').trim().toLowerCase() === publicHost.toLowerCase());
}

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

export interface HostedGuard {
  /** PUBLIC_URL's origin: the only Origin the app's requests may have. */
  publicOrigin: string;
  /** Requests that skip the Origin and content-type checks (the Polar webhook). */
  exempt?: (method: string, path: string) => boolean;
}

/**
 * API guard; `ports` are the app's port(s) plus this server's own port. With `hosted`, the server also
 * answers PUBLIC_URL's host, and every non-GET request must come from PUBLIC_URL's origin (the CSRF
 * check: a missing Origin is refused too); the local app origins are not accepted.
 */
export const localOnly = (ports: readonly number[], hosted?: HostedGuard): MiddlewareHandler => {
  const origins = hosted ? new Set([hosted.publicOrigin]) : allowedOrigins(ports);
  const publicHost = hosted ? new URL(hosted.publicOrigin).host : null;
  return async (c, next) => {
    const host = c.req.header('host') ?? new URL(c.req.url).host;
    if (!hostAllowed(host, publicHost)) return c.json({ error: 'forbidden host' }, 403);
    const m = c.req.method;
    if (hosted?.exempt?.(m, c.req.path)) return next();
    const origin = c.req.header('origin');
    if (origin !== undefined && !origins.has(origin)) return c.json({ error: 'forbidden origin' }, 403);
    if (hosted && origin === undefined && !READS.has(m)) return c.json({ error: 'forbidden origin' }, 403);
    if ((m === 'POST' || m === 'PUT' || m === 'PATCH') && !isExportUpload(m, c.req.path) && !isSampleUpload(m, c.req.path)) {
      const type = (c.req.header('content-type') ?? '').split(';')[0].trim().toLowerCase();
      if (type !== 'application/json') return c.json({ error: 'content-type must be application/json' }, 415);
    }
    await next();
  };
};

const tooLarge = (limit: number) => bodyLimit({ maxSize: limit, onError: (c) => c.json({ error: `request body larger than ${limit} bytes` }, 413) });
const jsonLimit = tooLarge(JSON_BODY_LIMIT);

// Export uploads: reject an oversized declared Content-Length up front; the route itself counts the
// streamed bytes (hono's bodyLimit would buffer a chunked body in memory).
const chunkExportLimit: MiddlewareHandler = async (c, next) => {
  const declared = Number(c.req.header('content-length') ?? NaN);
  if (Number.isFinite(declared) && declared > EXPORT_CHUNK_LIMIT) return c.json({ error: `request body larger than ${EXPORT_CHUNK_LIMIT} bytes` }, 413);
  await next();
};

// sample uploads (raw audio PUT) are capped by their route, which counts the bytes it reads
export const sizeLimits: MiddlewareHandler = (c, next) =>
  (isExportUpload(c.req.method, c.req.path) ? chunkExportLimit(c, next) : isSampleUpload(c.req.method, c.req.path) ? next() : jsonLimit(c, next));

/** Sign-in and OAuth requests carry a few short fields: their bodies are capped well below the API's. */
export const AUTH_BODY_LIMIT = 64 * 1024; // 64 KB
export const authBodyLimit: MiddlewareHandler = tooLarge(AUTH_BODY_LIMIT);
