// Request ids and the access log: every request gets an id (X-Request-Id, a valid incoming one is kept so
// a proxy's id carries through) and one log line when it is answered: method, the matched route pattern
// (`/api/projects/:id`, never the concrete path, which holds project names), status, duration and the
// user as a hash. No bodies, query strings, headers or emails. Static files and /health log at debug.
import { randomUUID } from 'node:crypto';
import type { Context, MiddlewareHandler } from 'hono';
import { matchedRoutes } from 'hono/route';
import type { AppEnv } from '../auth/context';
import { hashUserId, log } from '../log';

const VALID_ID = /^[A-Za-z0-9._-]{8,100}$/;

/** The pattern of the route that answered (`/api/projects/:id/chat`), else the first path segment. */
export function routeOf(c: Context): string {
  let route = '';
  try {
    // app.use() middleware is registered for every method ('ALL'); the answering handler has its method
    for (const r of matchedRoutes(c)) if (r.method !== 'ALL') route = r.path;
  } catch { /* not routed yet */ }
  if (route && route !== '*') return route;
  const p = c.req.path;
  return p.startsWith('/api/') ? '/api/(unmatched)' : '(static)';
}

/** The signed-in user of a request, when there is one (auth runs after this middleware). */
const userOf = (c: Context<AppEnv>) => {
  try { return c.get('user')?.id; } catch { return undefined; }
};

export function requestLog(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const incoming = c.req.header('x-request-id');
    const id = incoming && VALID_ID.test(incoming) ? incoming : randomUUID();
    c.set('requestId', id);
    c.header('X-Request-Id', id);
    const started = performance.now();
    try {
      await next();
    } finally {
      try { if (!c.res.headers.has('X-Request-Id')) c.res.headers.set('X-Request-Id', id); } catch { /* immutable headers */ }
      const route = routeOf(c);
      const status = c.res?.status ?? 500;
      const uid = userOf(c);
      const quiet = (route === '(static)' || route === '/health') && status < 500;
      (quiet ? log.debug : status >= 500 ? log.warn : log.info)('request', {
        requestId: id,
        method: c.req.method,
        route,
        status,
        durationMs: Math.round(performance.now() - started),
        ...(uid ? { userHash: hashUserId(uid) } : {}),
      });
    }
  };
}
