// The feeds' routes (feeds/feed.ts), registered before the daily pages, whose /daily/:rest would take them:
//   GET /daily/feed.xml, /ar/daily/feed.xml, /daily/feed.json, /ar/daily/feed.json   ETag and Last-Modified; 304
//   GET /daily/audio/<YYYY-MM-DD>.mp3                                                the feed's MP3, with byte ranges
// Public and read-only. A track that is taken off the site is out of the feed and its MP3 answers 404 at once.
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { splitLangPath } from '@shawarma/shared';
import type { Context, Hono } from 'hono';
import type { AppEnv } from '../auth/context';
import type { Limiter } from '../auth/limits';
import type { Queryable } from '../db';
import { publicDaily } from '../daily/store';
import { hostAllowed } from '../http/guard';
import { sendRange } from '../http/sendRange';
import { feedAudioFile } from './audio';
import { jsonFeed, rssFeed } from './feed';
import { loadFeed } from './load';

export interface FeedRouteDeps { db: Queryable; dir: string; publicUrl: string; publicHost?: string; now: () => Date; limiter: Pick<Limiter, 'rate'> }

export function registerFeeds(app: Hono<AppEnv>, d: FeedRouteDeps): void {
  const base = d.publicUrl.replace(/\/+$/, '');
  const byIp = d.limiter.rate('songPage');
  const hostOk = (c: Context) => hostAllowed(c.req.header('host') ?? new URL(c.req.url).host, d.publicHost);
  // when this server first saw each feed as it is now: a track taken down changes the feed too, and its newest day would not say so
  const seen = new Map<string, { etag: string; at: Date }>();
  app.on(['GET', 'HEAD'], ['/daily/feed.xml', '/ar/daily/feed.xml', '/daily/feed.json', '/ar/daily/feed.json'], byIp, async (c) => {
    if (!hostOk(c)) return c.text('forbidden host', 403);
    const { lang, path } = splitLangPath(c.req.path);
    const json = path.endsWith('.json');
    const tracks = await loadFeed(d.db, d.dir, d.now());
    const body = json ? jsonFeed(tracks, base, lang) : rssFeed(tracks, base, lang);
    const etag = `"${createHash('sha256').update(body).digest('base64url').slice(0, 27)}"`;
    const key = `${lang}${path}`;
    if (seen.get(key)?.etag !== etag) seen.set(key, { etag, at: new Date(Math.floor(Date.now() / 1000) * 1000) });
    const { at } = seen.get(key)!;
    c.header('ETag', etag);
    c.header('Last-Modified', at.toUTCString());
    c.header('Cache-Control', 'public, max-age=300');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Access-Control-Allow-Origin', '*');
    const none = c.req.header('if-none-match');
    const since = Date.parse(c.req.header('if-modified-since') ?? '');
    // (a proxy that compresses the answer marks the tag weak)
    if (none ? none.split(',').some((x) => x.trim().replace(/^W\//, '') === etag) : since >= at.getTime()) return c.body(null, 304);
    c.header('Content-Type', json ? 'application/feed+json; charset=utf-8' : 'application/rss+xml; charset=utf-8');
    return c.req.method === 'HEAD' ? c.body(null, 200) : c.body(body, 200);
  });
  app.on(['GET', 'HEAD'], '/daily/audio/:file{\\d{4}-\\d{2}-\\d{2}\\.mp3}', byIp, async (c) => {
    if (!hostOk(c)) return c.text('forbidden host', 403);
    const day = (c.req.param('file') ?? '').slice(0, 10);
    const real = !Number.isNaN(Date.parse(`${day}T00:00:00Z`)) && new Date(`${day}T00:00:00Z`).toISOString().startsWith(day);
    const x = real ? await publicDaily(d.db, d.now(), day) : null;
    const file = x ? feedAudioFile(d.dir, x.id) : null;
    const size = file ? (await fs.stat(file).catch(() => null))?.size : undefined;
    if (!file || !size) return c.text('No sound for this day.\n', 404);
    c.header('Content-Type', 'audio/mpeg');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Cache-Control', 'public, max-age=300');
    return sendRange(c, file, size);
  });
}
