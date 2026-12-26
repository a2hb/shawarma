// The Week 2 table of the admin view: the product's goal number, per sign-up week. The goal is the share of new
// accounts that work on a track on days 7 to 13 after they signed up. One row per sign-up week, with the steps
// before it (first request, first sound, first kept change, came back on days 1 to 6), why turns ended and the asks
// for a voice (operator/voiceAsks.ts).
//
// The rules, all in this file:
//  - Weeks are 7 UTC days, counted from WEEK2_ANCHOR (the day the counting started). Every sign-up before it is
//    one row, the baseline.
//  - A person's days are counted from their own sign-up time: day 0 is the first 24 hours, so days 1 to 6 are
//    hours 24 to 168 and days 7 to 13 are hours 168 to 336 (the start is inside, the end is not). No time zone can
//    move a person from one day to the next.
//  - "Worked" = the person sent a chat request, saved a version (their own edit or a kept change), or started a
//    track. Opening the app is not work.
//  - A turn = one chat request (a message added while a reply runs belongs to that reply's turn). It ended "cut"
//    when its reply is partial, is only an error line, or was never saved; "limit" when it used the last free
//    change (account_moments, written by the server); "left" when its reply was whole and the person did nothing
//    more for LEFT_AFTER_MS. Each turn counts once: cut, then limit, then left. Other turns went on normally.
//  - The house's own accounts (the admins, SHAWARMA_HOUSE_EMAILS) and the live check's account are left out, as in
//    the funnel.
// People are counted; no chat text is read here.
import type { Queryable } from '../db';
import { houseEmails } from './funnel';
import { CUT_SQL, TURN_SETTLE_MS, type VoiceAskKind, type VoiceAskOutcome } from './voiceAsks';

/** The first day of the first counted sign-up week (UTC). Sign-ups before it are the baseline row. */
export const WEEK2_ANCHOR = new Date('2026-11-10T00:00:00Z');
const HOUR = 3600e3;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
/** Days 1 to 6 and days 7 to 13, in hours after sign-up: [from, to). */
export const BACK_HOURS = [24, 168] as const;
export const WEEK2_HOURS = [168, 336] as const;
/** A whole reply with nothing from the person for this long after it: the person left. */
export const LEFT_AFTER_MS = 30 * 60 * 1000;
/** Test accounts (`.invalid` never receives mail): never counted as people. */
const TEST_DOMAIN = '%@shawarma.invalid';
const MAX_WEEKS = 52;
const MAX_ASKS = 50;

export interface Week2Row {
  /** "baseline", or the week's first day (YYYY-MM-DD, UTC). */
  key: string;
  baseline: boolean;
  /** First and last day of the week (YYYY-MM-DD, UTC); the baseline has no first day, and its `to` is the day before the anchor. */
  from: string | null;
  to: string;
  signups: number;
  /** People who sent at least one chat request. */
  firstRequest: number;
  /** People who heard a track play in the app; null when this was not logged yet in the row's time. */
  firstSound: number | null;
  /** People who kept at least one change from the chat. */
  firstKept: number;
  /** Worked on days 1 to 6. `open`: accounts that have not finished day 6 yet. */
  cameBack: { people: number; open: number };
  /**
   * The goal. `full`: accounts whose days 7 to 13 are over; `worked`: how many of those worked in them.
   * `started`: accounts that have reached day 7; `workedSoFar`: accounts (of all) that worked in days 7 to 13 so far.
   * `opensAt` / `closesAt`: when the first account reaches day 7 and when the last one finishes day 13.
   */
  week2: { worked: number; full: number; workedSoFar: number; started: number; opensAt: string | null; closesAt: string | null };
  /** All turns of the row's people. `limit` is null when it was not logged yet in the row's time. */
  turnEnds: { turns: number; cut: number; limit: number | null; left: number };
  voiceAsks: number;
}

export interface Week2Report {
  now: string;
  anchor: string;
  /** When first sound and the limit began to be logged (migration 056). */
  loggingSince: string;
  cards: {
    baseline: { worked: number; full: number };
    /** The newest week whose every account has finished day 13; null when there is none yet. */
    newestFull: { key: string; worked: number; full: number } | null;
    signups4w: number;
    voiceAsks4w: number;
  };
  /** Newest week first, the baseline last. */
  rows: Week2Row[];
  /** The asks for a voice, newest first (at most 50). `week` is the asker's row key. */
  asks: { at: string; userId: string; week: string; kind: VoiceAskKind; outcome: VoiceAskOutcome | null; usedInstead: string }[];
  /** People (not house) for whom the app showed the limit card, and who opened the upgrade dialog, since loggingSince. */
  limitCard: { shown: number; upgradeTapped: number };
  /**
   * People (not house) who shared a track at least once (a row in `shares`, also one stopped later), beside the people
   * who kept a change: the "Share this track" line shows after a kept change. All time, up to `now`.
   */
  shared: { people: number; kept: number };
}

const day = (d: Date) => d.toISOString().slice(0, 10);

interface Person { id: string; at: number; week: number }
interface Entry { user_id: string; project_id: string; role: string; at: Date; steered: boolean; cut: boolean }
interface Turn { user: string; at: number; replies: number; cut: boolean; replyEnd: number; limit: boolean }

/** The chat entries of some people as turns, oldest first per person. */
function turnsOf(entries: Entry[]): Map<string, Turn[]> {
  const open = new Map<string, Turn>();   // by project
  const byUser = new Map<string, Turn[]>();
  for (const e of entries) {
    if (e.role === 'user') {
      if (e.steered) continue;
      const t: Turn = { user: e.user_id, at: e.at.getTime(), replies: 0, cut: false, replyEnd: 0, limit: false };
      open.set(e.project_id, t);
      byUser.set(e.user_id, [...(byUser.get(e.user_id) ?? []), t]);
      continue;
    }
    const t = open.get(e.project_id);
    if (!t) continue;
    t.replies += 1;
    t.cut ||= e.cut;
    t.replyEnd = Math.max(t.replyEnd, e.at.getTime());
  }
  for (const list of byUser.values()) list.sort((a, b) => a.at - b.at);
  return byUser;
}

/**
 * The report at `now`. `loggingSince` is read from the database (week2_state) unless given. Reads only: the voice
 * log is brought up to date by its own functions before this (see the route).
 */
export async function week2Report(
  db: Queryable, now: Date = new Date(), house: ReadonlySet<string> = houseEmails(),
  o: { anchor?: Date; loggingSince?: Date } = {},
): Promise<Week2Report> {
  const anchor = (o.anchor ?? WEEK2_ANCHOR).getTime();
  const at = now.getTime();
  const loggingSince = o.loggingSince
    ?? (await db.query<{ t: Date }>('select logging_since as t from week2_state')).rows[0]?.t ?? now;
  const users = await db.query<{ id: string; at: Date }>(
    `select id, created_at as at from users
      where created_at <= $1 and not (lower(email) = any($2::text[])) and email not like $3 order by created_at`,
    [now, [...house], TEST_DOMAIN]);
  const people: Person[] = users.rows.map((u) => ({ id: u.id, at: u.at.getTime(), week: Math.floor((u.at.getTime() - anchor) / WEEK) }));
  const ids = people.map((p) => p.id);
  const hours = (h: number) => `u.created_at + interval '${h} hours'`;
  const [facts, entries, actions, moments, asks, askList, sharers] = await Promise.all([
    db.query<{ id: string; requested: boolean; kept: boolean; sound: boolean; back: boolean; week2: boolean; asks: number }>(
      `with act as (
         select p.owner_id as user_id, c.created_at as at from chat_entries c join projects p on p.id = c.project_id where c.role = 'user'
         union all select p.owner_id, v.created_at from versions v join projects p on p.id = v.project_id
         union all select owner_id, created_at from projects
       )
       select u.id,
         exists (select 1 from chat_entries c join projects p on p.id = c.project_id where p.owner_id = u.id and c.role = 'user' and c.created_at <= $2) as requested,
         (exists (select 1 from versions v join projects p on p.id = v.project_id where p.owner_id = u.id and v.source = 'ai' and v.created_at <= $2)
           or exists (select 1 from chat_entries c join projects p on p.id = c.project_id
                       where p.owner_id = u.id and c.role = 'decision' and c.body->>'status' = 'accepted' and c.created_at <= $2)) as kept,
         exists (select 1 from account_moments m where m.user_id = u.id and m.kind = 'first_sound' and m.created_at <= $2) as sound,
         exists (select 1 from act a where a.user_id = u.id and a.at <= $2 and a.at >= ${hours(BACK_HOURS[0])} and a.at < ${hours(BACK_HOURS[1])}) as back,
         exists (select 1 from act a where a.user_id = u.id and a.at <= $2 and a.at >= ${hours(WEEK2_HOURS[0])} and a.at < ${hours(WEEK2_HOURS[1])}) as week2,
         (select count(*) from voice_asks v where v.user_id = u.id and v.created_at <= $2)::int as asks
       from users u where u.id = any($1::uuid[])`,
      [ids, now]),
    db.query<Entry>(
      `select p.owner_id as user_id, c.project_id, c.role, c.created_at as at,
              coalesce((c.body->>'steered')::boolean, false) as steered, ${CUT_SQL.replace(/\b(body|role)\b/g, 'c.$1')} as cut
         from chat_entries c join projects p on p.id = c.project_id
        where p.owner_id = any($1::uuid[]) and c.role in ('user', 'assistant', 'proposal') and c.created_at <= $2 order by c.id`,
      [ids, now]),
    // what a person does by hand, to tell "left" from "went on": requests (also the added ones), own versions, new tracks
    db.query<{ user_id: string; at: Date }>(
      `select p.owner_id as user_id, c.created_at as at from chat_entries c join projects p on p.id = c.project_id
        where p.owner_id = any($1::uuid[]) and c.role = 'user' and c.created_at <= $2
       union all select p.owner_id, v.created_at from versions v join projects p on p.id = v.project_id
        where p.owner_id = any($1::uuid[]) and v.source <> 'ai' and v.created_at <= $2
       union all select owner_id, created_at from projects where owner_id = any($1::uuid[]) and created_at <= $2`,
      [ids, now]),
    db.query<{ user_id: string; kind: string; at: Date }>(
      `select user_id, kind, created_at as at from account_moments
        where user_id = any($1::uuid[]) and kind in ('limit_reached', 'limit_shown', 'upgrade_tapped') and created_at <= $2 order by id`,
      [ids, now]),
    db.query<{ n: number }>(
      'select count(*)::int as n from voice_asks where user_id = any($1::uuid[]) and created_at <= $2 and created_at > $3',
      [ids, now, new Date(at - 4 * WEEK)]),
    db.query<{ at: Date; user_id: string; kind: VoiceAskKind; outcome: VoiceAskOutcome | null; used_instead: string }>(
      `select created_at as at, user_id, kind, outcome, used_instead from voice_asks
        where user_id = any($1::uuid[]) and created_at <= $2 order by created_at desc, id desc limit ${MAX_ASKS}`,
      [ids, now]),
    db.query<{ n: number }>('select count(distinct owner_id)::int as n from shares where owner_id = any($1::uuid[]) and created_at <= $2', [ids, now]),
  ]);
  const fact = new Map(facts.rows.map((f) => [f.id, f]));
  const turns = turnsOf(entries.rows);
  const acted = new Map<string, number[]>();
  for (const a of actions.rows) acted.set(a.user_id, [...(acted.get(a.user_id) ?? []), a.at.getTime()]);
  const seen = { limit_shown: new Set<string>(), upgrade_tapped: new Set<string>() };
  for (const m of moments.rows) {
    if (m.kind === 'limit_shown' || m.kind === 'upgrade_tapped') { seen[m.kind].add(m.user_id); continue; }
    // the turn that used the last free change: the person's newest request at that time
    const t = (turns.get(m.user_id) ?? []).filter((x) => x.at <= m.at.getTime()).at(-1);
    if (t) t.limit = true;
  }

  const firstWeek = Math.max(0, Math.floor((at - anchor) / WEEK) - MAX_WEEKS + 1);
  const lastWeek = Math.floor((at - anchor) / WEEK);
  const weeks: number[] = [];
  for (let w = lastWeek; w >= firstWeek; w--) weeks.push(w);
  const keyOf = (w: number) => (w < 0 ? 'baseline' : day(new Date(anchor + w * WEEK)));
  const row = (w: number | 'baseline'): Week2Row => {
    const base = w === 'baseline';
    const mine = people.filter((p) => (base ? p.week < 0 : p.week === w));
    const end = base ? anchor : anchor + ((w as number) + 1) * WEEK;
    const logged = end > loggingSince.getTime();
    const count = (f: (p: Person) => boolean | undefined) => mine.filter((p) => f(p)).length;
    const full = mine.filter((p) => at >= p.at + WEEK2_HOURS[1] * HOUR);
    const ends = { turns: 0, cut: 0, limit: 0, left: 0 };
    for (const p of mine) {
      const did = acted.get(p.id) ?? [];
      for (const t of turns.get(p.id) ?? []) {
        ends.turns += 1;
        if (t.cut || (t.replies === 0 && at - t.at > TURN_SETTLE_MS)) ends.cut += 1;
        else if (t.limit) ends.limit += 1;
        else if (t.replies > 0 && at - t.replyEnd > LEFT_AFTER_MS && !did.some((x) => x > t.replyEnd && x <= t.replyEnd + LEFT_AFTER_MS)) ends.left += 1;
      }
    }
    return {
      key: base ? 'baseline' : keyOf(w as number),
      baseline: base,
      from: base ? null : day(new Date(anchor + (w as number) * WEEK)),
      to: day(new Date(end - DAY)),
      signups: mine.length,
      firstRequest: count((p) => fact.get(p.id)?.requested),
      firstSound: logged ? count((p) => fact.get(p.id)?.sound) : null,
      firstKept: count((p) => fact.get(p.id)?.kept),
      cameBack: { people: count((p) => fact.get(p.id)?.back), open: count((p) => at < p.at + BACK_HOURS[1] * HOUR) },
      week2: {
        worked: full.filter((p) => fact.get(p.id)?.week2).length,
        full: full.length,
        workedSoFar: count((p) => fact.get(p.id)?.week2),
        started: count((p) => at >= p.at + WEEK2_HOURS[0] * HOUR),
        opensAt: mine.length ? new Date(Math.min(...mine.map((p) => p.at)) + WEEK2_HOURS[0] * HOUR).toISOString() : null,
        closesAt: mine.length ? new Date(Math.max(...mine.map((p) => p.at)) + WEEK2_HOURS[1] * HOUR).toISOString() : null,
      },
      turnEnds: { turns: ends.turns, cut: ends.cut, limit: logged ? ends.limit : null, left: ends.left },
      voiceAsks: mine.reduce((n, p) => n + (fact.get(p.id)?.asks ?? 0), 0),
    };
  };
  const rows = [...weeks.map((w) => row(w)), row('baseline')];
  const baseline = rows[rows.length - 1];
  const newest = rows.find((r) => !r.baseline && r.signups > 0 && r.week2.full === r.signups);
  const weekOf = new Map(people.map((p) => [p.id, keyOf(p.week)]));
  return {
    now: now.toISOString(),
    anchor: new Date(anchor).toISOString(),
    loggingSince: loggingSince.toISOString(),
    cards: {
      baseline: { worked: baseline.week2.worked, full: baseline.week2.full },
      newestFull: newest ? { key: newest.key, worked: newest.week2.worked, full: newest.week2.full } : null,
      signups4w: people.filter((p) => p.at > at - 4 * WEEK).length,
      voiceAsks4w: asks.rows[0].n,
    },
    rows,
    asks: askList.rows.map((a) => ({ at: a.at.toISOString(), userId: a.user_id, week: weekOf.get(a.user_id) ?? 'baseline', kind: a.kind, outcome: a.outcome, usedInstead: a.used_instead })),
    limitCard: { shown: seen.limit_shown.size, upgradeTapped: seen.upgrade_tapped.size },
    shared: { people: sharers.rows[0].n, kept: people.filter((p) => fact.get(p.id)?.kept).length },
  };
}

export const MOMENT_KINDS = ['first_sound', 'limit_reached', 'limit_shown', 'upgrade_tapped'] as const;
export type MomentKind = typeof MOMENT_KINDS[number];
/** What the app itself may send (POST /api/me/moments); limit_reached is the server's own. */
export const CLIENT_MOMENTS = ['first_sound', 'limit_shown', 'upgrade_tapped'] as const;

/**
 * Records a moment of an account. first_sound is kept once per account; limit_shown and upgrade_tapped at most
 * once per account per UTC day (the app may send them on every page load); limit_reached every time.
 */
export async function recordMoment(db: Queryable, userId: string, kind: MomentKind, at?: Date): Promise<boolean> {
  const r = await db.query(
    `insert into account_moments (user_id, kind, created_at)
     select $1::uuid, $2::text, coalesce($3::timestamptz, now())
      where $2::text not in ('first_sound', 'limit_shown', 'upgrade_tapped') or not exists (
        select 1 from account_moments m where m.user_id = $1::uuid and m.kind = $2::text
           and ($2::text = 'first_sound' or (m.created_at at time zone 'utc')::date = (coalesce($3::timestamptz, now()) at time zone 'utc')::date))
     on conflict do nothing`,
    [userId, kind, at ?? null]);
  return (r.rowCount ?? 0) > 0;
}
