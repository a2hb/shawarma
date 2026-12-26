// The daily track's public reading and the owner's one action. The machine (daily/machine.ts) passes a track by
// itself and gives it the next free day from today (UTC): one track a day.
//
//   Take down   a passed track leaves the site (a report, or the owner does not like it): its day stays taken, so no other
//               track appears on a day that was already public, and the public page of that day answers 404.
//   A day with nothing passed: /daily keeps the latest passed track (the day before, or earlier).
// Only passed tracks of today or earlier are ever served: a track passed for tomorrow is not public before tomorrow.
import { dailyAddDays, dailyDayOf, type ArabicPicks, type Lang } from '@shawarma/shared';
import type { Db, Queryable } from '../db';
import type { DailyChecks } from './machine';

export const REASON_MAX = 200;
/** "Yesterday and before": how many earlier tracks a page lists. */
export const EARLIER = 14;
/** The admin's calendar: today and the next days. */
export const CALENDAR_DAYS = 7;
export const DAILY_ID = /^[a-z0-9]{12}$/;

export class DailyError extends Error {
  constructor(message: string, readonly status: 400 | 404 | 409, readonly code: string) { super(message); }
}

interface Row {
  id: string; request_id: string; request_en: string; request_ar: string; title_en: string; title_ar: string; code: string;
  checks: DailyChecks; cost_usd: string | number; made_on: Date | string; state: 'waiting' | 'passed' | 'rejected' | 'taken_down';
  day: Date | string | null; reason: string | null; decided_by: string | null; decided_at: Date | null;
  plays: number; make_own: number; reports: number; created_at: Date;
}
const ymd = (d: Date | string | null): string | null => (d === null ? null : typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10));
const COLUMNS = `id, request_id, request_en, request_ar, title_en, title_ar, code, checks, cost_usd, to_char(made_on, 'YYYY-MM-DD') as made_on, state,
  to_char(day, 'YYYY-MM-DD') as day, reason, decided_by, decided_at, plays, make_own, reports, created_at`;

/** A daily track as the public page plays it: both languages (the page picks), no checks, no cost. */
export interface PublicDaily {
  id: string; day: string; title: Record<Lang, string>; request: Record<Lang, string>; code: string; plays: number;
  /** Arabic mode's picks the track was made with: "Make your own from this" opens with them. Absent: not Arabic. */
  arabic?: ArabicPicks;
}
/** One line of "Yesterday and before". */
export interface EarlierDaily { id: string; day: string; title: Record<Lang, string>; request: Record<Lang, string>; code: string }

const publicOf = (r: Row): PublicDaily => ({
  id: r.id, day: ymd(r.day)!, title: { en: r.title_en, ar: r.title_ar }, request: { en: r.request_en, ar: r.request_ar }, code: r.code, plays: r.plays,
  ...(r.checks?.arabic?.picks ? { arabic: r.checks.arabic.picks } : {}),
});

/**
 * The public daily track: the one of `date`, or with no date the newest passed track of today or before (a day with
 * nothing passed keeps the one before). Null when there is none: a date with no track, a future date, a track taken down.
 */
export async function publicDaily(db: Queryable, now: Date, date?: string): Promise<PublicDaily | null> {
  const today = dailyDayOf(now);
  if (date !== undefined && date > today) return null;
  const r = date === undefined
    ? await db.query<Row>(`select ${COLUMNS} from daily_tracks where state = 'passed' and day <= $1::date order by day desc limit 1`, [today])
    : await db.query<Row>(`select ${COLUMNS} from daily_tracks where state = 'passed' and day = $1::date and day <= $2::date`, [date, today]);
  return r.rows[0] ? publicOf(r.rows[0]) : null;
}

/** "Yesterday and before": the passed tracks before `day`, newest first. */
export async function earlierDaily(db: Queryable, day: string, n = EARLIER): Promise<EarlierDaily[]> {
  const r = await db.query<Row>(`select ${COLUMNS} from daily_tracks where state = 'passed' and day < $1::date order by day desc limit $2`, [day, n]);
  return r.rows.map((x) => { const p = publicOf(x); return { id: p.id, day: p.day, title: p.title, request: p.request, code: p.code }; });
}

/** Every public day (today or before, not taken down), newest first: the sitemap. */
export async function publicDays(db: Queryable, now: Date, n = 1000): Promise<string[]> {
  const r = await db.query<{ day: string }>(
    `select to_char(day, 'YYYY-MM-DD') as day from daily_tracks where state = 'passed' and day <= $1::date order by day desc limit $2`, [dailyDayOf(now), n]);
  return r.rows.map((x) => x.day);
}

/** A public track by id (play, report, the pre-flight check): passed, of today or before. */
export async function publicDailyById(db: Queryable, id: string, now: Date): Promise<PublicDaily | null> {
  if (!DAILY_ID.test(id)) return null;
  const r = await db.query<Row>(`select ${COLUMNS} from daily_tracks where id = $1 and state = 'passed' and day <= $2::date`, [id, dailyDayOf(now)]);
  return r.rows[0] ? publicOf(r.rows[0]) : null;
}

/** The first day from today with no daily track on it (a day once public stays taken, even after a take-down). */
export async function nextFreeDay(c: Queryable, now: Date): Promise<string> {
  const taken = new Set((await c.query<{ day: string }>(
    `select to_char(day, 'YYYY-MM-DD') as day from daily_tracks where day >= $1::date`, [dailyDayOf(now)])).rows.map((r) => r.day));
  let d = dailyDayOf(now);
  while (taken.has(d)) d = dailyAddDays(d, 1);
  return d;
}

const tidy = (reason: string | undefined) => (reason ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, REASON_MAX);

/** Take down: a passed track leaves the site; its day stays taken. Needs a reason. */
export async function takeDownDaily(db: Db, id: string, by: string, reason: string | undefined, now: Date): Promise<void> {
  const why = tidy(reason);
  if (why.length < 2) throw new DailyError('Say why in one line: a reason is needed to take it down.', 400, 'reason_needed');
  const r = await db.query(`update daily_tracks set state = 'taken_down', reason = $2, decided_by = $3, decided_at = $4 where id = $1 and state = 'passed'`, [id, why, by, now]);
  if (!r.rowCount) throw new DailyError('Only a passed track can be taken down.', 409, 'not_passed');
}

// ---- the admin's tab -----------------------------------------------------------------------------------------------

export interface AdminDaily {
  id: string; title: string; request: string; code: string; checks: DailyChecks; costUsd: number; madeOn: string;
  state: Row['state']; day: string | null; reason: string | null; decidedAt: string | null; plays: number; makeOwn: number; reports: number;
}
const adminOf = (r: Row): AdminDaily => ({
  id: r.id, title: r.title_en, request: r.request_en, code: r.code, checks: r.checks, costUsd: Number(r.cost_usd), madeOn: ymd(r.made_on)!,
  state: r.state, day: ymd(r.day), reason: r.reason, decidedAt: r.decided_at ? r.decided_at.toISOString() : null,
  plays: r.plays, makeOwn: r.make_own, reports: r.reports,
});

/** The decided tracks, newest first: passed, dropped by the checks (with why), taken down. */
export async function decidedDaily(db: Queryable, n = 60): Promise<AdminDaily[]> {
  return (await db.query<Row>(`select ${COLUMNS} from daily_tracks where state <> 'waiting' order by decided_at desc nulls last, created_at desc limit $1`, [n])).rows.map(adminOf);
}

/** Today and the next days: the track on each, or none (a day with none keeps the one before it on the public page). */
export async function dailyCalendar(db: Queryable, now: Date, days = CALENDAR_DAYS): Promise<{ day: string; track: { id: string; title: string; state: string } | null }[]> {
  const today = dailyDayOf(now);
  const last = dailyAddDays(today, days - 1);
  const rows = (await db.query<{ id: string; title_en: string; state: string; day: string }>(
    `select id, title_en, state, to_char(day, 'YYYY-MM-DD') as day from daily_tracks where day between $1::date and $2::date`, [today, last])).rows;
  return Array.from({ length: days }, (_, i) => {
    const day = dailyAddDays(today, i);
    const r = rows.find((x) => x.day === day);
    return { day, track: r ? { id: r.id, title: r.title_en, state: r.state } : null };
  });
}
