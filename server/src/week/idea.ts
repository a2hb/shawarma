// This week's idea and this week's track.
//
// The idea: one a week, the same for everyone, in English and Saudi Arabic. The owner writes it in the admin area
// (week_ideas, migration 064); for a week he wrote none, it is the next one of the list in the repo
// (studio/shared/src/weekIdea.ts). No AI writes an idea. The week is the free changes' week: Monday 00:00 UTC.
//
// The track: a tap on the idea makes a new track through the chat, like any first request. The app then marks that
// track as the person's track for the week (week_tracks: one per person and week), so the app can show "Your track
// for this week" in the chip's place and the admin can count them.
import { ideaWeekOf, isWeekKey, listIdeaFor, tidyIdea, type WeekIdea } from '@shawarma/shared';
import type { Queryable } from '../db';

export class WeekIdeaError extends Error {}

/** What an idea may hold: letters and digits of any script, spaces and plain punctuation. Never markup. */
const IDEA_TEXT = /^[\p{L}\p{M}\p{N} ,'’\-&!?:،؟]+$/u;

export interface IdeaNow { week: string; idea: WeekIdea; source: 'owner' | 'list'; /** ISO time: the next Monday 00:00 UTC. */ nextAt: string }

/** The owner's idea for the week `key`, or null when he wrote none. */
export async function ownerIdea(db: Queryable, key: string): Promise<WeekIdea | null> {
  const r = await db.query<WeekIdea>('select en, ar from week_ideas where week = $1::date', [key]);
  return r.rows[0] ? { en: r.rows[0].en, ar: r.rows[0].ar } : null;
}

/** The idea of the week `key`: the owner's, else the list's. */
export async function ideaForWeek(db: Queryable, key: string): Promise<{ idea: WeekIdea; source: 'owner' | 'list' }> {
  const own = await ownerIdea(db, key);
  return own ? { idea: own, source: 'owner' } : { idea: listIdeaFor(key), source: 'list' };
}

/** The idea of the week that holds `now`. */
export async function ideaNow(db: Queryable, now: Date): Promise<IdeaNow> {
  const week = ideaWeekOf(now);
  return { week: week.key, ...(await ideaForWeek(db, week.key)), nextAt: week.end.toISOString() };
}

/** Writes the owner's idea for a week (both languages), or takes it away (`null`: the list's idea shows again). */
export async function setWeekIdea(db: Queryable, key: string, idea: WeekIdea | null, by: string): Promise<WeekIdea | null> {
  if (!isWeekKey(key)) throw new WeekIdeaError('That is not a week: give the date of its Monday.');
  if (!idea) {
    await db.query('delete from week_ideas where week = $1::date', [key]);
    return null;
  }
  const tidy = { en: tidyIdea(idea.en), ar: tidyIdea(idea.ar) };
  if (!tidy.en || !tidy.ar) throw new WeekIdeaError('An idea needs both languages: English and Arabic.');
  if (!IDEA_TEXT.test(tidy.en) || !IDEA_TEXT.test(tidy.ar)) throw new WeekIdeaError('An idea is plain words: letters, digits, spaces and commas only.');
  await db.query(
    `insert into week_ideas (week, en, ar, updated_at, updated_by) values ($1::date, $2, $3, now(), $4)
     on conflict (week) do update set en = excluded.en, ar = excluded.ar, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    [key, tidy.en, tidy.ar, by.slice(0, 200)]);
  return tidy;
}

export interface WeekTrack { /** The track's id in the app (its slug). */ id: string; name: string }

/** The track the person made from the idea of the week `key` (not one in the trash), or null. */
export async function weekTrackOf(db: Queryable, userId: string, key: string): Promise<WeekTrack | null> {
  const r = await db.query<WeekTrack>(
    `select p.slug as id, p.name from week_tracks w join projects p on p.id = w.project_id
     where w.user_id = $1 and w.week = $2::date and p.owner_id = $1 and p.trashed_at is null`, [userId, key]);
  return r.rows[0] ?? null;
}

/** The person already has a track for the week (one per person and week). */
export class WeekMadeError extends Error {}

/**
 * Marks a NEW track as the person's track for the week, inside the transaction that makes it (ProjectStore.create,
 * under the owner's lock: two tabs make one). One per person and week: while the week's track is there, a second is
 * refused (WeekMadeError); when it is gone (in the trash), the mark moves to the new one, and the old one, if it
 * comes back, is an ordinary track.
 *
 * This is the only place a mark is written, and only for a track made in the same breath: a track that exists can
 * never be turned into a week's track. The mark matters: the plan's count of tracks leaves a week's track out
 * (http/hosted.ts projectCount), this week and later. So a Free account keeps 3 tracks of its own plus one per
 * weekly idea, and nothing else (the agent API, a remix, a copy) can make an uncounted track.
 */
export const weekTrackMark = (userId: string, key: string, now: Date) => ({
  async inTx(c: Queryable, projectUuid: string): Promise<void> {
    const there = await c.query(
      `select 1 from week_tracks w join projects p on p.id = w.project_id where w.user_id = $1 and w.week = $2::date and p.trashed_at is null`, [userId, key]);
    if (there.rowCount) throw new WeekMadeError('made');
    await c.query(
      `insert into week_tracks (user_id, week, project_id, created_at) values ($1, $2::date, $3, $4)
       on conflict (user_id, week) do update set project_id = excluded.project_id, created_at = excluded.created_at`,
      [userId, key, projectUuid, now]);
  },
});

/**
 * How many people made the track of the week `key`: a marked track that is still there and whose first change was
 * kept (a second version: until then it is the simple beat the request started from). Not the house's accounts.
 */
export async function madeThisWeek(db: Queryable, key: string, house: readonly string[] = []): Promise<number> {
  const r = await db.query<{ n: number }>(
    `select count(*)::int as n from week_tracks w join projects p on p.id = w.project_id join users u on u.id = w.user_id
     where w.week = $1::date and p.trashed_at is null and u.deleted_at is null
       and not (lower(u.email::text) = any($2::text[]))
       and (select count(*) from versions v where v.project_id = p.id) >= 2`, [key, house.map((e) => e.toLowerCase())]);
  return r.rows[0].n;
}
