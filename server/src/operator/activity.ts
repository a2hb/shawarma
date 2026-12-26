// The admin's Activity page (GET /api/admin/activity): what Shawarma did by itself, newest first, with the result and
// the reason, and how to undo it. Read only: nothing here waits for an answer, and nothing depends on it being read.
//   daily     daily tracks: published on a day, dropped by the checks, taken down (daily/)
//   library   library tracks and pages (library/)
//   pack      loops and monthly packs (library/)
// `undo` names the route that reverses an item (each checks and keeps the reason itself).
import { libraryPageById, themeOf } from '@shawarma/shared';
import type { Queryable } from '../db';

export const ACTIVITY_TYPES = ['daily', 'library', 'pack'] as const;
export type ActivityType = typeof ACTIVITY_TYPES[number];
/** published; passed (in a page or pack that is not public yet); dropped by the checks; off (taken off the site). */
export type ActivityResult = 'published' | 'passed' | 'dropped' | 'off';
export interface ActivityItem {
  id: string;
  at: string;
  type: ActivityType;
  title: string;
  /** Where it is or was. */
  where: string | null;
  result: ActivityResult;
  reason: string | null;
  /** Its public page. */
  url?: string;
  /** A track to hear: its code and the route of its pre-flight check. */
  play?: { code: string; precheck: string };
  /** The route that reverses it; `reason`: it asks for one line. */
  undo?: { label: 'Take down' | 'Take off' | 'Put back'; path: string; reason: boolean };
}
export interface ActivityReport { items: ActivityItem[] }

/** Of each kind, at most. */
const EACH = 60;

export async function activityReport(db: Queryable, now: Date): Promise<ActivityReport> {
  const rows = async <T extends object>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
  const [daily, tracks, pages, packs] = await Promise.all([
    rows<{ id: string; title_en: string; code: string; state: string; day: string | null; live: boolean; reason: string | null; at: Date }>(
      `select id, title_en, code, state, to_char(day, 'YYYY-MM-DD') as day, coalesce(day <= $2::date, false) as live, reason, coalesce(decided_at, created_at) as at
         from daily_tracks where state <> 'waiting' order by at desc limit $1`, [EACH, now.toISOString().slice(0, 10)]),
    rows<{ id: string; kind: 'library' | 'loop'; target: string; title_en: string; code: string; state: string; reason: string | null; at: Date; live: boolean }>(
      `select t.id, t.kind, t.target, t.title_en, t.code, t.state, t.reason, coalesce(t.decided_at, t.created_at) as at,
              case t.kind when 'library' then exists (select 1 from library_pages p where p.page_id = t.target and p.unpublished_at is null)
                          else exists (select 1 from loop_packs p where p.month = t.target and p.unpublished_at is null) end as live
         from machine_tracks t where t.state <> 'waiting' order by at desc limit $1`, [EACH]),
    rows<{ page_id: string; published_at: Date; unpublished_at: Date | null; reason: string | null }>('select page_id, published_at, unpublished_at, reason from library_pages'),
    rows<{ month: string; published_at: Date; unpublished_at: Date | null; reason: string | null; downloads: number }>('select month, published_at, unpublished_at, reason, downloads from loop_packs'),
  ]);
  const pageName = (id: string) => libraryPageById(id)?.words.en.title ?? id;
  const items: ActivityItem[] = [
    ...daily.map((t): ActivityItem => ({
      id: `daily-${t.id}`, at: t.at.toISOString(), type: 'daily', title: t.title_en, where: t.day, result: t.state === 'passed' ? (t.live ? 'published' : 'passed') : t.state === 'taken_down' ? 'off' : 'dropped', reason: t.reason,
      play: { code: t.code, precheck: `/api/admin/daily/${t.id}/precheck` },
      ...(t.state === 'passed' ? { ...(t.live ? { url: `/daily/${t.day}` } : {}), undo: { label: 'Take down', path: `/api/admin/daily/${t.id}/take-down`, reason: true } } : {}),
    })),
    ...tracks.map((t): ActivityItem => ({
      id: `track-${t.id}`, at: t.at.toISOString(), type: t.kind === 'loop' ? 'pack' : 'library', title: t.title_en,
      where: t.kind === 'loop' ? t.target : pageName(t.target), result: t.state === 'passed' ? (t.live ? 'published' : 'passed') : t.state === 'taken_down' ? 'off' : 'dropped', reason: t.reason,
      play: { code: t.code, precheck: `/api/admin/library/tracks/${t.id}/precheck` },
      ...(t.state === 'passed' ? { undo: { label: 'Take down', path: `/api/admin/library/tracks/${t.id}/take-down`, reason: true } } : {}),
    })),
    ...pages.map((p): ActivityItem => ({
      id: `page-${p.page_id}`, at: (p.unpublished_at ?? p.published_at).toISOString(), type: 'library', title: pageName(p.page_id), where: 'Page', result: p.unpublished_at ? 'off' : 'published', reason: p.reason,
      ...(p.unpublished_at
        ? { undo: { label: 'Put back', path: `/api/admin/library/pages/${p.page_id}/publish`, reason: false } }
        : { url: `/library/${p.page_id}`, undo: { label: 'Take off', path: `/api/admin/library/pages/${p.page_id}/unpublish`, reason: true } }),
    })),
    ...packs.map((p): ActivityItem => ({
      id: `pack-${p.month}`, at: (p.unpublished_at ?? p.published_at).toISOString(), type: 'pack', title: `${themeOf(p.month).words.en.short}, ${p.month}`, where: `Pack, ${p.downloads} downloads`, result: p.unpublished_at ? 'off' : 'published', reason: p.reason,
      ...(p.unpublished_at
        ? { undo: { label: 'Put back', path: `/api/admin/loops/${p.month}/publish`, reason: false } }
        : { url: `/loops/${p.month}`, undo: { label: 'Take off', path: `/api/admin/loops/${p.month}/unpublish`, reason: true } }),
    })),
  ];
  items.sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
  return { items };
}
