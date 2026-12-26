// What the machines have put on the public site: the daily track has a passed track of today or before, the library
// has a public page or a published loop pack. Where the site links to them (the "What you can make" page, the empty
// library index, the daily page's missing state, llms.txt, robots.txt's sitemaps), it does so only when they exist,
// so a machine that is off (or has nothing published yet) leaves no dead link anywhere.
// GET /api/site/machines answers { daily, library } for the app's pages. Read at most every 10 seconds per server.
import { dailyDayOf, LIBRARY_MIN_TRACKS } from '@shawarma/shared';
import type { Hono } from 'hono';
import type { Queryable } from '../db';
import { log } from '../log';

export interface MachinePages { daily: boolean; library: boolean }

export async function machinePages(db: Queryable, now: Date): Promise<MachinePages> {
  const r = (await db.query<MachinePages>(
    `select exists (select 1 from daily_tracks where state = 'passed' and day <= $1::date) as daily,
            exists (select 1 from library_pages p where p.unpublished_at is null
                      and (select count(*) from machine_tracks t where t.kind = 'library' and t.target = p.page_id and t.state = 'passed') >= $2)
              or exists (select 1 from loop_packs where unpublished_at is null) as library`, [dailyDayOf(now), LIBRARY_MIN_TRACKS])).rows[0];
  return { daily: Boolean(r.daily), library: Boolean(r.library) };
}

/**
 * machinePages, kept for `ttlMs` (a published page shows up within 10 seconds; a taken-off one goes as fast). Never
 * throws: when the database cannot answer, nothing is linked ({ daily: false, library: false }, not kept, said in the
 * log once until it answers again), so robots.txt, llms.txt and the site's pages never fail because of it.
 */
export function cachedMachinePages(db: Queryable, now: () => Date, ttlMs = 10_000): () => Promise<MachinePages> {
  let kept: { at: number; v: MachinePages } | null = null;
  let failing = false;
  return async () => {
    const t = Date.now();
    if (kept && t - kept.at < ttlMs) return kept.v;
    try {
      const v = await machinePages(db, now());
      kept = { at: t, v };
      failing = false;
      return v;
    } catch (e) {
      if (!failing) log.warn('machine pages: the database did not answer; nothing is linked until it does', { err: e });
      failing = true;
      return { daily: false, library: false };
    }
  };
}

/** robots.txt without the sitemaps of what does not exist. */
export function filterRobots(text: string, p: MachinePages): string {
  return text.split('\n').filter((l) => !((!p.daily && /^Sitemap: .*\/daily\/sitemap\.xml$/.test(l)) || (!p.library && /^Sitemap: .*\/library\/sitemap\.xml$/.test(l)))).join('\n');
}

/** A prerendered page without the links (elements marked data-machine="daily" / "library") of what does not exist. */
export function filterMachineLinks(html: string, p: MachinePages): string {
  let out = html;
  for (const [name, on] of [['daily', p.daily], ['library', p.library]] as const) {
    if (!on) out = out.replace(new RegExp(`<(p|li)\\b[^>]*\\bdata-machine="${name}"[^>]*>[\\s\\S]*?</\\1>`, 'g'), '');
  }
  return out;
}

/** llms.txt without the lines of what does not exist. */
export function filterLlms(text: string, p: MachinePages): string {
  return text.split('\n').filter((l) => !((!p.daily && /\/daily\.md\)/.test(l)) || (!p.library && /\/library\.md\)/.test(l)))).join('\n');
}

export function registerMachinePages(app: Hono<any>, pages: () => Promise<MachinePages>): void {
  app.get('/api/site/machines', async (c) => {
    c.header('Cache-Control', 'no-cache');
    return c.json(await pages());
  });
}
