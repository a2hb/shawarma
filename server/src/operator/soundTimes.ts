// First sound fast: the two times of a reply as the person lived them, for the admin view's Week 2 tab. The app
// measures them (only it knows when sound started) and sends them once per reply that ended with a kept change; the
// report gives medians, for new tracks and for changes. No text and no track are kept (migration 070).
import { z } from 'zod';
import type { Queryable } from '../db';
import { houseEmails } from './funnel';
import { hitRate } from '../auth/limits';

/** The longest time taken as true: a reply is ended by the server after 5 minutes (config.ts REPLY_LIMIT_MS). */
export const SOUND_TIME_MAX_MS = 600_000;
/** The most rows one account adds in a UTC day (a person keeps a few dozen changes a day at most). */
export const SOUND_TIMES_PER_DAY = 30;
/** The report looks back this many days. */
export const SOUND_TIMES_DAYS = 28;

const ms = z.number().int().min(0).max(SOUND_TIME_MAX_MS);
export const soundTimesBody = z.object({
  newTrack: z.boolean(),
  firstSoundMs: ms.nullable(),
  finishedMs: ms,
  steps: z.number().int().min(0).max(100),
}).strict();
export type SoundTimes = z.infer<typeof soundTimesBody>;

/**
 * Keeps one reply's times. False when the account already has its day's fill (nothing is written). The day's count is
 * ONE atomic statement (rate_limits' upsert, a window of one UTC day), so requests at the same moment cannot pass it.
 */
export async function recordSoundTimes(db: Queryable, userId: string, t: SoundTimes, at?: Date): Promise<boolean> {
  const when = at ?? new Date();
  const day = await hitRate(db, `soundTimesDay:${userId}`, { limit: SOUND_TIMES_PER_DAY, windowSec: 24 * 60 * 60 }, when);
  if (!day.ok) return false;
  await db.query(
    `insert into reply_sound_times (user_id, new_track, first_sound_ms, finished_ms, steps, created_at)
     values ($1::uuid, $2::boolean, $3::integer, $4::integer, $5::smallint, $6::timestamptz)`,
    [userId, t.newTrack, t.firstSoundMs, t.finishedMs, t.steps, when]);
  return true;
}

export interface SoundTimesGroup {
  /** Replies with a kept change. */
  replies: number;
  /** Of those, the ones where something played because of the request. */
  heard: number;
  /** Median time to the first sound (of `heard`), and to the kept change (of `replies`); null with no rows. */
  firstSoundMedianMs: number | null;
  finishedMedianMs: number | null;
  /** How many of `heard` had their first sound in under 10 seconds. */
  under10s: number;
}
export interface SoundTimesReport { days: number; newTracks: SoundTimesGroup; changes: SoundTimesGroup }

const EMPTY: SoundTimesGroup = { replies: 0, heard: 0, firstSoundMedianMs: null, finishedMedianMs: null, under10s: 0 };

/** The medians of the last SOUND_TIMES_DAYS days, the house's own accounts and the live check's left out. */
export async function soundTimesReport(db: Queryable, now: Date = new Date(), house: ReadonlySet<string> = houseEmails()): Promise<SoundTimesReport> {
  // the medians are of each person's own median (one account's many replies weigh as one person); the counts are of replies
  const r = await db.query<{ new_track: boolean; replies: number; heard: number; first: number | null; finished: number | null; under: number }>(
    `with t as (
       select t.* from reply_sound_times t join users u on u.id = t.user_id
        where t.created_at > $1::timestamptz - make_interval(days => $2) and t.created_at <= $1::timestamptz
          and not (lower(u.email) = any($3::text[])) and u.email not like '%@shawarma.invalid'
     ), per as (
       select new_track, user_id,
              count(*)::int as replies,
              count(first_sound_ms)::int as heard,
              (percentile_cont(0.5) within group (order by first_sound_ms) filter (where first_sound_ms is not null))::float8 as first,
              (percentile_cont(0.5) within group (order by finished_ms))::float8 as finished,
              (count(*) filter (where first_sound_ms < 10000))::int as under
         from t group by new_track, user_id
     )
     select new_track,
            sum(replies)::int as replies,
            sum(heard)::int as heard,
            (percentile_cont(0.5) within group (order by first) filter (where first is not null))::float8 as first,
            (percentile_cont(0.5) within group (order by finished))::float8 as finished,
            sum(under)::int as under
       from per group by new_track`,
    [now, SOUND_TIMES_DAYS, [...house]]);
  const group = (newTrack: boolean): SoundTimesGroup => {
    const g = r.rows.find((x) => x.new_track === newTrack);
    return g ? { replies: g.replies, heard: g.heard, firstSoundMedianMs: g.first === null ? null : Math.round(g.first), finishedMedianMs: g.finished === null ? null : Math.round(g.finished), under10s: g.under } : { ...EMPTY };
  };
  return { days: SOUND_TIMES_DAYS, newTracks: group(true), changes: group(false) };
}
