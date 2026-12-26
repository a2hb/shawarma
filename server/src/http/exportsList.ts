import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import { Readable } from 'node:stream';
import type { Context, Hono } from 'hono';
import type { AppEnv } from '../auth/context';
import type { ProjectStore } from '../projects/store';

// Past exports of a project: GET /api/projects/:id/export-files lists them (newest first),
// GET /api/projects/:id/export-files/:file streams one (with Range, for <audio>), and
// DELETE /api/projects/:id/export-files/:name removes every file of one export (WAV, MP3, small copy).
// A separate path from /exports/* (the upload API), so an export name can never look like an upload id.
// A parts pack's zip (render/partsPack.ts) is an export file too: it downloads through the same route and counts
// in the same storage, but the list leaves it out (the Downloads tab shows it in its own card, from /parts, and a
// page from before the pack existed would not know what to do with it).

const AUDIO_TYPES: Record<string, string> = { wav: 'audio/wav', mp3: 'audio/mpeg', mp4: 'video/mp4', zip: 'application/zip' };

/** Parses a single `bytes=a-b` range against a file size; null for none, 'invalid' when unsatisfiable. */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | null | 'invalid' {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (!m[1] && !m[2])) return 'invalid';
  let start: number, end: number;
  if (!m[1]) { // suffix: the last N bytes
    const n = Number(m[2]);
    if (n === 0) return 'invalid';
    start = Math.max(0, size - n); end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  }
  if (start >= size || start > end) return 'invalid';
  return { start, end };
}

export function registerExportListRoutes(app: Hono<AppEnv>, store: ProjectStore) {
  app.get('/api/projects/:id/export-files', async (c) => {
    const all = await store.listExports(c.get('user').id, c.req.param('id'));
    return c.json(all.filter((e) => e.files.every((f) => f.kind !== 'zip')));
  });

  app.get('/api/projects/:id/export-files/:file', async (c: Context<AppEnv>) => {
    const id = c.req.param('id')!;
    const file = c.req.param('file')!;
    const ext = /\.(wav|mp3|mp4|zip)$/.exec(file)?.[1];
    if (!ext || file.startsWith('.')) return c.json({ error: 'only finished .wav, .mp3 and .mp4 exports can be played' }, 400);
    // 404 for an unknown project, InvalidIdError for a path-like name
    const full = await store.exportPath(c.get('user').id, id, file);
    const st = await fs.stat(full).catch(() => null);
    if (!st?.isFile()) return c.json({ error: `export not found: ${file}` }, 404);
    const range = parseRange(c.req.header('range'), st.size);
    const headers: Record<string, string> = { 'content-type': AUDIO_TYPES[ext], 'accept-ranges': 'bytes', 'cache-control': 'no-cache' };
    // a zip is only ever saved, never shown in the page
    if (ext === 'zip') { headers['content-disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(file)}`; headers['x-content-type-options'] = 'nosniff'; }
    if (range === 'invalid') return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${st.size}` } });
    const { start, end } = range ?? { start: 0, end: st.size - 1 };
    const body = st.size === 0 ? null : (Readable.toWeb(createReadStream(full, { start, end })) as unknown as ReadableStream);
    headers['content-length'] = String(st.size === 0 ? 0 : end - start + 1);
    if (range) headers['content-range'] = `bytes ${start}-${end}/${st.size}`;
    return new Response(body, { status: range ? 206 : 200, headers });
  });

  app.delete('/api/projects/:id/export-files/:name', async (c) => {
    await store.removeExport(c.get('user').id, c.req.param('id'), c.req.param('name'));
    return c.json({ ok: true });
  });
}
