// The feed's tracks as they stand now: the last public daily tracks, each with its MP3's true size when it is made.
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Queryable } from '../db';
import { earlierDaily, publicDaily } from '../daily/store';
import { FEED_ITEMS, type FeedTrack } from './feed';

export async function loadFeed(db: Queryable, dir: string, now: Date): Promise<FeedTrack[]> {
  const newest = await publicDaily(db, now);
  if (!newest) return [];
  const all = [newest, ...(await earlierDaily(db, newest.day, FEED_ITEMS - 1))];
  return Promise.all(all.map(async (x) => {
    const bytes = (await fs.stat(path.join(dir, `${x.id}.mp3`)).catch(() => null))?.size;
    return { id: x.id, day: x.day, title: x.title, request: x.request, audio: bytes ? { bytes } : null };
  }));
}
