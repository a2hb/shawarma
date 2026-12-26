// Counts and structured values; the reports are people's own words, sent to us on purpose. Nobody is named: no
// email, no user id.
import { SHAWARMA_EFFECTS, SOUND_ALIASES } from '@shawarma/shared';
import type { Queryable } from '../db';

// Words that only say what kind of thing was asked for: "conga drum" is a conga, "ney flute" a ney.
const KIND_WORDS = new Set(['a', 'an', 'the', 'drum', 'drums', 'sound', 'sounds', 'sample', 'samples', 'instrument', 'flute', 'effect']);
const singular = (w: string) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
const words = (s: string) => s.toLowerCase().trim().split(/[\s_-]+/).filter(Boolean);

/** The names a gap could go by in the library: the whole phrase (joined, plurals made singular) and without kind words. */
function gapNames(sound: string): string[] {
  const all = words(sound).map(singular);
  const core = words(sound).filter((w) => !KIND_WORDS.has(w)).map(singular);
  return [...new Set([all, core].filter((ws) => ws.length).flatMap((ws) => [ws.join('_'), ws.join(' '), ws.join('')]))];
}

/**
 * What the library answers to: every sound name, the name without `gm_`, and each family (`bongo` for bongo_high),
 * plus Shawarma's own effects under each word people use for them (`portamento` is the glide), and the other words
 * for a sound the library has (SOUND_ALIASES: "rainfall" and «مطر» are `rain`).
 */
export function libraryNames(sounds: Set<string>): Set<string> {
  const names = new Set<string>();
  for (const raw of sounds) {
    const n = raw.toLowerCase();
    names.add(n);
    names.add(n.replace(/^gm_/, ''));
    names.add(n.split('_')[0]);
  }
  for (const [name, aliases] of Object.entries(SHAWARMA_EFFECTS)) for (const a of [name, ...aliases]) names.add(a.toLowerCase());
  for (const [name, aliases] of Object.entries(SOUND_ALIASES)) if (sounds.has(name)) for (const a of aliases) names.add(a.toLowerCase());
  return names;
}

/** Whether a logged gap is now in the library (`library`: every sound name, from the check service). */
export function gapFilled(sound: string, library: Set<string>): boolean {
  return gapNames(sound).some((n) => library.has(n));
}

/** `library` is every sound name the library has. Without it (the check service is down) every gap shows. */
export async function userIssues(db: Queryable, days: number, now = new Date(), library?: Set<string> | null) {
  const since = new Date(now.getTime() - days * 864e5);
  const q = async <T>(sql: string) => (await db.query<T & Record<string, unknown>>(sql, [since])).rows;
  const [gaps, turns, issues, several, replies, decisions, reports] = await Promise.all([
    q<{ sound: string; kind: string; asks: number; people: number; used: string[] }>(
      `select sound, kind, count(*)::int as asks, count(distinct user_id)::int as people,
              coalesce(array_agg(distinct used_instead order by used_instead) filter (where used_instead <> ''), '{}') as used
         from sound_gaps where created_at >= $1 group by 1, 2 order by people desc, asks desc, sound limit 40`),
    q<{ turns: number; unhappy: number; people: number; repeats: number; undone: number }>(
      `select count(*)::int as turns, count(*) filter (where unhappy)::int as unhappy,
              count(distinct user_id) filter (where unhappy)::int as people,
              count(*) filter (where repeat)::int as repeats, count(*) filter (where undone)::int as undone
         from route_events where created_at >= $1`),
    q<{ issue: string; n: number }>(
      `select coalesce(issue, 'unknown') as issue, count(*)::int as n from route_events where created_at >= $1 and unhappy group by 1 order by 2 desc`),
    q<{ n: number }>(
      `select count(*)::int as n from (select project_id from route_events where created_at >= $1 and unhappy group by 1 having count(*) >= 2) s`),
    q<{ failed: number }>(
      `select count(*) filter (where body->>'text' like '[error]%')::int as failed from chat_entries where created_at >= $1 and role = 'assistant'`),
    q<{ rejected: number; accepted: number }>(
      `select count(*) filter (where body->>'status' = 'rejected')::int as rejected, count(*) filter (where body->>'status' = 'accepted')::int as accepted
         from chat_entries where created_at >= $1 and role = 'decision'`),
    q<{ at: Date; page: string; text: string }>(
      `select created_at as at, page, left(text, 1500) as text from user_reports where created_at >= $1 order by created_at desc limit 30`),
  ]);
  const t = turns[0];
  const lib = library ? libraryNames(library) : null;
  return {
    days,
    soundGaps: gaps.filter((g) => !lib || !gapFilled(g.sound, lib)).map((g) => ({ sound: g.sound, kind: g.kind, asks: g.asks, people: g.people, usedInstead: g.used })),
    frustration: {
      turns: t.turns, unhappy: t.unhappy, people: t.people, repeats: t.repeats, undone: t.undone,
      byIssue: Object.fromEntries(issues.map((i) => [i.issue, i.n])),
      songsWithSeveral: several[0].n,
      failedReplies: replies[0].failed,
      rejectedChanges: decisions[0].rejected, acceptedChanges: decisions[0].accepted,
    },
    reports: reports.map((r) => ({ at: r.at.toISOString(), page: r.page, text: r.text })),
  };
}
