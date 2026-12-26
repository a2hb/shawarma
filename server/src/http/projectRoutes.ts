import { spawn } from 'node:child_process';
import path from 'node:path';
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../auth/context';
import type { ProjectStore } from '../projects/store';
import { registerExportListRoutes } from './exportsList';

// Project housekeeping: duplicate, delete (to the trash), and "Reveal in Finder" for a project's
// folder of audio files or one of its export files. Plus the export history (exportsList.ts).

/** Shows a file or folder in the OS file manager. */
export type Reveal = (target: string) => Promise<void>;

export class RevealUnsupportedError extends Error {}

/** macOS: `open -R <path>` selects the item in a Finder window. Elsewhere: unsupported. */
export const revealInFinder: Reveal = (target) => new Promise((resolve, reject) => {
  if (process.env.SHAWARMA_NO_REVEAL || process.env.SHAWARMA_FAKE_AI || process.env.VITEST) return resolve();   // tests and e2e: never open windows
  if (process.platform !== 'darwin') return reject(new RevealUnsupportedError('Reveal in Finder only works on macOS'));
  const child = spawn('open', ['-R', target], { stdio: 'ignore' });
  child.on('error', reject);
  child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`open -R exited with code ${code}`))));
});

const duplicateBody = z.object({ name: z.string().trim().min(1).max(100).optional() }).strict();
const revealBody = z.object({ file: z.string().min(1).max(200).optional() }).strict();

async function parse<T extends z.ZodTypeAny>(c: Context, schema: T): Promise<{ ok: true; data: z.infer<T> } | { ok: false; error: string }> {
  let raw: unknown = {};
  const text = await c.req.text();
  if (text.trim()) {
    try { raw = JSON.parse(text); } catch { return { ok: false, error: 'invalid JSON body' }; }
  }
  const r = schema.safeParse(raw);
  return r.success ? { ok: true, data: r.data } : { ok: false, error: r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
}

/** Loopback peers only (the API guard checks Host/Origin; this checks the socket itself where known). */
function fromLoopback(c: Context): boolean {
  const addr: string | undefined = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress;
  if (!addr) return true;   // in-process requests (tests) have no socket
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

export function registerProjectRoutes(app: Hono<AppEnv>, deps: { store: ProjectStore; files?: { root: string }; reveal?: Reveal }) {
  const { store } = deps;
  const reveal = deps.reveal ?? revealInFinder;

  app.post('/api/projects/:id/duplicate', async (c) => {
    const b = await parse(c, duplicateBody);
    if (!b.ok) return c.json({ error: b.error }, 400);
    return c.json(await store.duplicate(c.get('user').id, c.req.param('id'), b.data.name));
  });

  app.delete('/api/projects/:id', async (c) => c.json(await store.remove(c.get('user').id, c.req.param('id'))));

  app.post('/api/projects/:id/reveal', async (c) => {
    if (!fromLoopback(c)) return c.json({ error: 'Reveal in Finder only works from this computer' }, 403);
    const b = await parse(c, revealBody);
    if (!b.ok) return c.json({ error: b.error }, 400);
    const id = c.req.param('id');
    const owner = c.get('user').id;
    const dir = await store.projectDir(owner, id);
    let target = dir;
    if (b.data.file) {
      if (b.data.file.startsWith('.')) return c.json({ error: 'invalid file name' }, 400);
      target = await store.exportPath(owner, id, b.data.file);
      const known = (await store.listExports(owner, id)).some((e) => e.files.some((f) => f.file === b.data.file));
      if (!known) return c.json({ error: `export not found: ${b.data.file}` }, 404);
    }
    try {
      await reveal(target);
    } catch (e) {
      if (e instanceof RevealUnsupportedError) return c.json({ error: e.message }, 501);
      return c.json({ error: `Could not open Finder: ${(e as Error).message}` }, 500);
    }
    // relative to the file store root (users/<id>/projects/<id>/...), never an absolute path
    return c.json({ ok: true, path: path.relative(deps.files?.root ?? path.dirname(dir), target) });
  });

  registerExportListRoutes(app, store);
}
