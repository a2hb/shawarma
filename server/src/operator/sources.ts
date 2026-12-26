// Source links: /go/<source> (a TikTok bio, a post) counts a visit for that source, remembers it in a 30-day cookie
// and sends the person to the home page; a sign-up with the cookie records the source on the account (onSignIn).
// Analytics drop query strings (privacy), so the source is in the path, not ?ref=. The home page is /?from=<source>:
// the cookie is httpOnly, and the page itself wants to know (the short first screen for TikTok,
// landing/firstScreen.ts; the tap counts' `src`). The marker also survives the way out of an app's browser (Open in
// Safari keeps the address), where the cookie does not. The links are open to anyone, so: a name of the home page's
// own steps (try-*, demo-*, same table) is never counted or kept; one IP counts at most SOURCE_RATE visits; and at
// most NEW_SOURCES_PER_DAY names not seen before are counted a UTC day. Past a limit the link still works (cookie,
// home page), it is only not counted.
import { getCookie, setCookie } from 'hono/cookie';
import type { Context, Hono } from 'hono';
import { isAutomated, isMonitor } from '@shawarma/shared';
import type { AppEnv } from '../auth/context';
import { clientIp, hitRate, type RateRule } from '../auth/limits';
import type { Queryable } from '../db';

export const SOURCE_COOKIE = 'shawarma_src';
const SOURCE = /^[a-z0-9][a-z0-9-]{0,23}$/;
/** The home page's steps (demo/tryRoutes.ts) in source_visits: never a /go source. */
const STEP = /^(try|demo)-/;
/** Counted /go visits per IP. */
export const SOURCE_RATE: RateRule = { limit: 20, windowSec: 10 * 60 };
/** Source names not seen before, counted per UTC day from everyone together. */
export const NEW_SOURCES_PER_DAY = 20;
/** The most source names a report lists (the most visited). */
export const SOURCE_REPORT_LIMIT = 50;

/** A source name as it may be stored: lower case letters, digits and dashes, at most 24; else null. */
export function cleanSource(raw: string | undefined | null): string | null {
  const s = (raw ?? '').trim().toLowerCase();
  return SOURCE.test(s) ? s : null;
}

/** One of our own checks, or an automated visitor by its user agent (@shawarma/shared monitor.ts): never counted as a visit. */
export const fromMonitor = (c: Context) => { const ua = c.req.header('user-agent'); return isMonitor(ua) || isAutomated(ua); };

/** Whether this visit may be counted: under the IP's rate, and a known name or room for a new one today. */
async function countable(db: Queryable, c: Context, source: string, day: string, now: Date, rate: RateRule | null): Promise<boolean> {
  if (rate && !(await hitRate(db, `goSource:ip:${clientIp(c)}`, rate, now)).ok) return false;
  const r = await db.query<{ known: boolean; fresh: number }>(
    `select exists (select 1 from source_visits where source = $1) as known,
            (select count(*) from source_visits v where v.day = $2::date
               and not exists (select 1 from source_visits o where o.source = v.source and o.day < $2::date))::int as fresh`,
    [source, day],
  );
  return r.rows[0].known || r.rows[0].fresh < NEW_SOURCES_PER_DAY;
}

/** `rate`: counted visits per IP (default SOURCE_RATE; null: no limit, for tests). */
export function registerSourceLinks(app: Hono<AppEnv>, deps: { db: Queryable; secureCookies: boolean; now: () => Date; rate?: RateRule | null }): void {
  const rate = deps.rate === undefined ? SOURCE_RATE : deps.rate;
  // /ar/go/<source>: the same link for the Arabic site, home in Arabic
  const go = (home: string) => async (c: Context) => {
    const raw = cleanSource(c.req.param('source'));
    const source = raw && !STEP.test(raw) ? raw : null;
    if (source) {
      const now = deps.now();
      const day = now.toISOString().slice(0, 10);
      if (!fromMonitor(c) && await countable(deps.db, c, source, day, now, rate)) await deps.db.query(
        `insert into source_visits (source, day, visits) values ($1, $2::date, 1)
         on conflict (source, day) do update set visits = source_visits.visits + 1`,
        [source, day],
      );
      setCookie(c, SOURCE_COOKIE, source, { path: '/', maxAge: 30 * 24 * 3600, httpOnly: true, secure: deps.secureCookies, sameSite: 'Lax' });
      return c.redirect(`${home}?from=${source}`, 302);
    }
    return c.redirect(home, 302);
  };
  app.get('/go/:source', go('/'));
  app.get('/ar/go/:source', go('/ar'));
}

/** The source cookie of a request, cleaned (null when absent or malformed). */
export const sourceOf = (c: Parameters<typeof getCookie>[0]) => cleanSource(getCookie(c, SOURCE_COOKIE));

export interface SourceRow { source: string; visits: number; signups: number }

/** Visits and sign-ups per source over the last `days` days, most visits first (at most SOURCE_REPORT_LIMIT). */
export async function sourceReport(db: Queryable, days: number, now = new Date()): Promise<SourceRow[]> {
  const since = new Date(now.getTime() - days * 86_400_000);
  const r = await db.query<{ source: string; visits: string; signups: string }>(
    `with v as (select source, sum(visits) as visits from source_visits where day >= $1::date group by source),
          s as (select signup_source as source, count(*) as signups from users where signup_source is not null and created_at >= $1 group by signup_source)
     select coalesce(v.source, s.source) as source, coalesce(v.visits, 0) as visits, coalesce(s.signups, 0) as signups
     from v full join s on s.source = v.source order by 2 desc, 3 desc, 1 limit $2`,
    [since.toISOString(), SOURCE_REPORT_LIMIT],
  );
  return r.rows.map((x) => ({ source: x.source, visits: Number(x.visits), signups: Number(x.signups) }));
}

/**
 * `source_visits` holds two things: visits from /go links, and steps of the home page (`try-*`, `demo-*`), which
 * count taps and loads, so one person can count many times. Reports show them apart.
 */
export function splitSources(rows: SourceRow[]): { links: SourceRow[]; steps: SourceRow[] } {
  const isStep = (r: SourceRow) => /^(try|demo)-/.test(r.source);
  return { links: rows.filter((r) => !isStep(r)), steps: rows.filter(isStep) };
}
