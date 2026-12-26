// The files the render page needs, served on loopback only (never to the network): the built page and the
// song runtime (dist-render), Shawarma's own drum kits (/kits/) and the hosted sound packs (/packs/). While a
// render of a song with the owner's own samples runs, also those (/samples/<token>/<project>/...): fetched from
// the server with that render's signed per-user token (allowSamples), never anything else of the server's.
// Everything is public, sent with CORS open to any origin: the runtime is an opaque-origin frame.
//
// The packs' sample maps carry absolute URLs (deploy/fetch-samples.mts writes `<public packs URL>/<folder>/`
// into them, for the site): served here, that prefix is swapped for this server's own /packs, so the worker
// never needs the internet.
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.css': 'text/css', '.wasm': 'application/wasm', '.wav': 'audio/wav', '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg', '.flac': 'audio/flac', '.m4a': 'audio/mp4',
};

/** `rel` (URL-decoded) inside `root`, or null when it would leave it. */
export function inside(root, rel) {
  let decoded;
  try { decoded = decodeURIComponent(rel); } catch { return null; }
  if (decoded.includes('\0')) return null;
  const base = path.resolve(root);
  const file = path.resolve(base, `.${path.posix.sep}${decoded}`);
  return file.startsWith(base + path.sep) ? file : null;
}

/**
 * A request path to a file: [root, path inside it, rewrite JSON?]. Only the page, the runtime and their assets,
 * the kits and the packs; anything else is null (404).
 */
export function route(urlPath, o) {
  if (urlPath === '/render.html' || urlPath === '/runtime.html' || urlPath.startsWith('/assets/')) return o.dist ? [o.dist, urlPath, false] : null;
  if (urlPath.startsWith('/kits/')) return o.kits ? [o.kits, urlPath.slice('/kits/'.length), false] : null;
  if (urlPath.startsWith('/packs/')) return o.packs ? [o.packs, urlPath.slice('/packs/'.length), true] : null;
  return null;
}

/** A sample map with the site's packs URL swapped for `localBase` (both without a trailing slash). */
export function rewritePacksJson(text, publicBase, localBase) {
  return publicBase ? text.split(`${publicBase}/`).join(`${localBase}/`) : text;
}

/**
 * Starts the file server on 127.0.0.1 (port 0: any free port). `o`: { dist, kits, packs, packsPublicUrl }.
 * Resolves to { server, origin }.
 */
/** A path under a render's samples base: its map, or a sample file (the server's own name rules). */
const SAMPLE_PATH = /^\/(strudel\.json|[a-z][a-z0-9_]{0,39}\/[a-z0-9][a-z0-9_-]{0,79}\.(wav|mp3|ogg|flac))$/;
const SAMPLE_MAX_BYTES = 30 * 1024 * 1024;

/** GETs `url` with `host` as the Host header; resolves to the response (status, type, body) or rejects. */
function fetchUpstream(url, host) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.get(url, { headers: { host, accept: '*/*' }, timeout: 30_000 }, (res) => {
      const parts = [];
      let n = 0;
      res.on('data', (b) => { n += b.length; if (n > SAMPLE_MAX_BYTES) req.destroy(new Error('sample too large')); else parts.push(b); });
      res.on('end', () => resolve({ status: res.statusCode ?? 502, type: res.headers['content-type'] ?? 'application/octet-stream', body: Buffer.concat(parts) }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('sample fetch timed out')));
    req.on('error', reject);
  });
}

export function startStatic(o, port = 0) {
  // the render running now may read these samples (one render at a time: one allowance)
  let samples = null;
  const server = http.createServer(async (req, res) => {
    const headers = { 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin', 'x-content-type-options': 'nosniff' };
    const url = new URL(req.url ?? '/', 'http://local');
    if (url.pathname.startsWith('/samples/')) {
      const rest = samples && url.pathname.startsWith(`${samples.base}/`) ? url.pathname.slice(samples.base.length) : null;
      if (req.method !== 'GET' || !rest || !SAMPLE_PATH.test(rest)) { res.writeHead(404, { ...headers, 'content-type': 'text/plain' }); res.end('not found'); return; }
      try {
        const up = await fetchUpstream(`${samples.origin}${samples.base}${rest}`, samples.host);
        res.writeHead(up.status === 200 ? 200 : 404, { ...headers, 'content-type': up.type, 'content-length': up.body.length, 'cache-control': 'no-store' });
        res.end(up.body);
      } catch {
        res.writeHead(502, { ...headers, 'content-type': 'text/plain' }); res.end('sample not available');
      }
      return;
    }
    const r = (req.method === 'GET' || req.method === 'HEAD') ? route(url.pathname, o) : null;
    const file = r && inside(r[0], r[1]);
    const st = file && await fs.stat(file).catch(() => null);
    if (!st?.isFile()) { res.writeHead(404, { ...headers, 'content-type': 'text/plain' }); res.end('not found'); return; }
    const type = TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
    if (r[2] && file.endsWith('.json')) {
      const local = `http://${req.headers.host}/packs`;
      const body = rewritePacksJson(await fs.readFile(file, 'utf8'), o.packsPublicUrl, local);
      res.writeHead(200, { ...headers, 'content-type': type, 'content-length': Buffer.byteLength(body) });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }
    res.writeHead(200, { ...headers, 'content-type': type, 'content-length': st.size });
    if (req.method === 'HEAD') { res.end(); return; }
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({
      server,
      origin: `http://127.0.0.1:${server.address().port}`,
      /** Lets the render now running read the owner's samples ({ origin, host, base }); returns the function that ends it. */
      allowSamples(s) {
        samples = s;
        return () => { if (samples === s) samples = null; };
      },
    }));
  });
}
