// Shawarma's own drum kits (studio/app/public/kits, made by studio/app/scripts/make-kits.mjs): public sounds,
// served at /kits/ to anyone (the sandboxed song runtime fetches them with Origin: null, like a CDN's files).
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Hono } from 'hono';

export const KITS_DIR = process.env.SHAWARMA_KITS_DIR
  ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../studio/app/public/kits');

/** /kits/<name>.json, /kits/<kit>/<sound>.wav or a sound's light copy, /kits/light/<kit>/<sound>.ogg|flac: plain names only. */
const KIT_FILE = /^\/kits\/((?:[a-z0-9-]+\.json)|(?:[a-z0-9-]+\/[a-z0-9-]+\.wav)|(?:light\/[a-z0-9-]+\/[a-z0-9-]+\.(?:ogg|flac)))$/;
const TYPES: Record<string, string> = { '.json': 'application/json', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.flac': 'audio/flac' };

export function registerKits(app: Hono<any>, dir = KITS_DIR) {
  app.on(['GET', 'HEAD'], '/kits/*', async (c) => {
    const m = KIT_FILE.exec(c.req.path);
    if (!m) return c.text('not found', 404);
    const file = path.join(dir, m[1]);
    const body = await fs.readFile(file).catch(() => null);
    if (!body) return c.text('not found', 404);
    c.header('Content-Type', TYPES[path.extname(file)]);
    c.header('Access-Control-Allow-Origin', '*');
    c.header('Cross-Origin-Resource-Policy', 'cross-origin');
    c.header('Cache-Control', 'public, max-age=86400');
    c.header('X-Content-Type-Options', 'nosniff');
    return c.req.method === 'HEAD' ? c.body(null) : c.body(body);
  });
}
