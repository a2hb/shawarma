// The push worker's address, /sw.js (studio/app/public/sw.js; push/service.ts). It is served here, not by the static
// files, for two reasons:
//  - its own Content-Security-Policy: a worker runs under the policy of its script's response, and the default the
//    proxy adds to answers without one (deploy/Caddyfile: default-src 'none') would stop its one request (the tap on a
//    notification, POST /api/push/opened) and its icon;
//  - the kill switch: SHAWARMA_PUSH_WORKER=off serves KILL_WORKER instead, which unregisters itself at once. Browsers
//    look for a new worker script on each navigation (the script is never taken from the HTTP cache for more than a
//    day, and we send no-cache), so every installed worker is gone the next time its person opens the site.
// The worker never caches anything and has no fetch handler (see its file): pages, builds and the API always come from
// the server, so blue/green deploys and the new-build reload (studio/app/src/seo/staleBuild.ts) work as before.
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Env, Hono } from 'hono';
import { hostAllowed } from './guard';

/** A worker that removes itself: it takes over at once (no waiting tab can hold it), then unregisters. */
export const KILL_WORKER = `// Shawarma: messages are switched off here. This worker removes itself.
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.registration.unregister()); });
`;
/** The worker may call this origin (the tap count) and show this origin's icon; nothing else. */
export const WORKER_CSP = "default-src 'none'; connect-src 'self'; img-src 'self'; base-uri 'none'";

export function registerPushWorker<E extends Env>(app: Hono<E>, distDir: string, opts: { off: boolean; publicHost?: string }) {
  app.on(['GET', 'HEAD'], '/sw.js', async (c) => {
    if (!hostAllowed(c.req.header('host') ?? new URL(c.req.url).host, opts.publicHost)) return c.text('forbidden host', 403);
    const body = opts.off ? KILL_WORKER : await fs.readFile(path.join(path.resolve(distDir), 'sw.js'), 'utf8').catch(() => null);
    if (body === null) return c.text('not found', 404);
    c.header('Content-Type', 'text/javascript; charset=utf-8');
    c.header('Cache-Control', 'no-cache');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Content-Security-Policy', WORKER_CSP);
    if (c.req.method === 'HEAD') return c.body(null, 200);
    return c.body(body, 200);
  });
}
