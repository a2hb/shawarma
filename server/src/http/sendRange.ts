// A small file (an MP3, an MP4) with byte ranges for seeking: the embed player's files (shares/embed.ts) and the feed's
// MP3s (feeds/routes.ts). The caller sets the content type and the caching headers first.
import fs from 'node:fs/promises';
import type { Context } from 'hono';

export async function sendRange(c: Context, file: string, size: number): Promise<Response> {
  c.header('Accept-Ranges', 'bytes');
  const range = /^bytes=(\d*)-(\d*)$/.exec(c.req.header('range') ?? '');
  let start = 0;
  let end = size - 1;
  if (range && (range[1] || range[2])) {
    start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start > end || start >= size) {
      c.header('Content-Range', `bytes */${size}`);
      return c.body(null, 416);
    }
    c.header('Content-Range', `bytes ${start}-${end}/${size}`);
  }
  c.header('Content-Length', String(end - start + 1));
  const status = range && (range[1] || range[2]) ? 206 : 200;
  if (c.req.method === 'HEAD') return c.body(null, status);
  const fh = await fs.open(file, 'r');
  try {
    const buf = Buffer.alloc(end - start + 1);
    await fh.read(buf, 0, buf.length, start);
    return c.body(new Uint8Array(buf), status);
  } finally { await fh.close(); }
}
