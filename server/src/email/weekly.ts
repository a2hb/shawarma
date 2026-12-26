// The weekly mail: this week's idea, once a week, to the people the come-back machine may mail and who showed they
// want the mails. It runs from the hourly scan, just before the come-back machine (comebackRoutes.ts), and uses that
// machine's ledger.
//
// The rules, all in this file (decideWeekly):
//   switch  off unless SHAWARMA_COMEBACK_MAIL=on AND SHAWARMA_WEEKLY_MAIL=on. With either off, or with email off,
//           it reads nothing and writes nothing.
//   when    Mondays only, in UTC (the day the free changes come back, at 00:00 UTC), from WEEKLY_FROM_HOUR_UTC on:
//           not in the middle of the night for the Gulf. A mail that did not go on Monday does not go that week.
//   words   only a yes given under the tick's words that say "one idea a week" (users.mail_consent_version at or
//           after WEEKLY_MAIL_CONSENT_VERSION): a yes under older words gets the come-back mails and never this one.
//   who     the come-back machine's people: "Email me about my track" is on, the account was made at or after the
//           machine's `since`, not the house's or a test account, not deleted or suspended, not on the
//           do-not-contact list, no bounce and no spam complaint, and it has a track.
//           And only a person who engaged: used the link of an earlier mail, or came back and worked at least once
//           (work at hour 24 or later). Never a person who never engaged.
//   not     in the account's first 7 days (those belong to the come-back series); within 24 hours of another
//           mail (never two mails in one day); to a person who worked or signed in within 24 hours.
//   once    one row per person and week in the ledger (kind `weekly:<the Monday's date>`), written before the
//           mail is made. Two servers, or a retried job: one of them gets the row. A row is never taken again.
//   place   on its Monday it goes in the place of a come-back mail that is due: it runs first, and the come-back
//           machine sends nothing in the 7 days after a weekly mail (comeback.ts decide, WEEKLY_REPLACES_MS).
//   stop    the switch turned off, a bounce or a complaint (the come-back rules), and a person who let
//           WEEKLY_UNANSWERED_MAX weekly mails in a row go by: no link used and no work since the first of them.
//   count   at most WEEKLY_MAX_PER_DAY a day (inside the machine's MAX_MAILS_PER_DAY, so the come-back series
//           keeps room on a Monday) and MAX_MAILS_PER_RUN a run. The people it did not reach come first next week.
import { ideaWeekOf, WEEKLY_MAIL_CONSENT_VERSION, type Lang } from '@shawarma/shared';
import { issueLink, LINK_DAYS, linkUrl } from '../auth/laptopLink';
import { setting } from '../appSettings/store';
import { tx, type Db, type Queryable } from '../db';
import { langOf } from '../i18n';
import { log } from '../log';
import { houseEmails } from '../operator/funnel';
import { gapFilled, libraryNames } from '../operator/issues';
import { ideaForWeek, madeThisWeek } from '../week/idea';
import {
  ACT_SQL, alertOnce, alertOver, CAME_BACK_HOURS, freeForMail, isWeeklyKind, killed, latest, mailsOf, MAX_MAILS_PER_DAY, MAX_MAILS_PER_RUN, MIN_GAP_MS, QUIET_MS, TEST_DOMAIN, trackOf,
  unsubscribeUrl, utcDay, WEEKLY_PREFIX, type ComebackConfig, type ComebackDeps, type KindStats, type MailRow,
} from './comeback';
import { renderWeekly } from './weeklyTemplates';

const HOUR = 3600e3;
const DAY = 24 * HOUR;
/** The first hour of a Monday (UTC) the mail may go: 05:00 UTC is 08:00 in Riyadh. */
export const WEEKLY_FROM_HOUR_UTC = 5;
/** An account's first days belong to the come-back series. */
export const WEEKLY_FIRST_DAYS = 7;
/** Weekly mails per UTC day; the rest of the machine's daily room (MAX_MAILS_PER_DAY) stays for the come-back series. */
export const WEEKLY_MAX_PER_DAY = 20;
/** This many weekly mails in a row with no link used and no work since: no more. */
export const WEEKLY_UNANSWERED_MAX = 4;

/** The ledger kind of the weekly mail of the week `key`. */
export const weeklyKind = (key: string) => `${WEEKLY_PREFIX}${key}`;

export interface WeeklyConfig { on: boolean }

/** The weekly mail's own switch (Settings: Weekly mail; else SHAWARMA_WEEKLY_MAIL=on). The come-back switch must be on as well. */
export function weeklyConfig(env: NodeJS.ProcessEnv = process.env): WeeklyConfig {
  return { on: setting('weeklyMail', env) };
}

/** Whether the weekly mail may go at `now`: a Monday in UTC, from the morning hour on. */
export const isMailDay = (now: Date) => now.getUTCDay() === 1 && now.getUTCHours() >= WEEKLY_FROM_HOUR_UTC;

/** What the machine knows about one account when it decides. */
export interface WeeklyFacts {
  createdAt: Date;
  consent: boolean;
  /** The version of the tick's words the yes was given under (users.mail_consent_version; null: none stored). */
  consentVersion: string | null;
  /** Deleted, suspended, a house or test account, or on the do-not-contact list. */
  excluded: boolean;
  hasTrack: boolean;
  /** The person worked at hour 24 or later, at least once. */
  cameBack: boolean;
  /** The newest work (a request, a saved version, a new track). */
  lastWorkAt: Date | null;
  /** The newest work or sign-in. */
  lastSeenAt: Date | null;
  mails: readonly MailRow[];
}

export type WeeklySkip =
  | 'not_monday' | 'too_early' | 'consent_off' | 'old_words' | 'before_ship' | 'excluded' | 'complained' | 'bounced' | 'no_track' | 'first_week' | 'never_engaged'
  | 'already' | 'paused' | 'gone_quiet' | 'gap' | 'not_quiet';
/** `send`: the week (its Monday's date) whose mail goes now. */
export type WeeklyDecision = { send: string } | { skip: WeeklySkip };

/** Whether the weekly mail goes to this account now. The one place the rules are. */
export function decideWeekly(f: WeeklyFacts, cfg: Pick<ComebackConfig, 'since'>, now: Date, paused = false): WeeklyDecision {
  if (now.getUTCDay() !== 1) return { skip: 'not_monday' };
  if (now.getUTCHours() < WEEKLY_FROM_HOUR_UTC) return { skip: 'too_early' };
  if (!f.consent) return { skip: 'consent_off' };
  // a yes under words that did not say "one idea a week" is a yes to the come-back mails only
  if (!f.consentVersion || f.consentVersion < WEEKLY_MAIL_CONSENT_VERSION) return { skip: 'old_words' };
  if (f.createdAt < cfg.since) return { skip: 'before_ship' };
  if (f.excluded) return { skip: 'excluded' };
  if (f.mails.some((m) => m.complainedAt)) return { skip: 'complained' };
  if (f.mails.some((m) => m.bouncedAt)) return { skip: 'bounced' };
  if (!f.hasTrack) return { skip: 'no_track' };
  if (now.getTime() - f.createdAt.getTime() < WEEKLY_FIRST_DAYS * DAY) return { skip: 'first_week' };
  // never to a person who never engaged (a named test's last-day mail is a service notice: its link used is not
  // an answer to the mails about the track, the same as for day 7 in comeback.ts)
  if (!f.cameBack && !f.mails.some((m) => m.openedAt && m.kind !== 'test_end')) return { skip: 'never_engaged' };
  const week = ideaWeekOf(now).key;
  // one row per week, whatever became of it
  if (f.mails.some((m) => m.kind === weeklyKind(week))) return { skip: 'already' };
  if (paused) return { skip: 'paused' };
  // the newest weekly mails in a row that got no answer: no link used, no work after
  const weekly = f.mails.filter((m) => isWeeklyKind(m.kind) && m.sentAt).sort((a, b) => b.sentAt!.getTime() - a.sentAt!.getTime());
  let unanswered = 0;
  for (const m of weekly) {
    if (m.openedAt || (f.lastWorkAt && f.lastWorkAt > m.sentAt!)) break;
    unanswered += 1;
  }
  if (unanswered >= WEEKLY_UNANSWERED_MAX) return { skip: 'gone_quiet' };
  const lastSent = Math.max(0, ...f.mails.map((m) => m.sentAt?.getTime() ?? 0));
  if (lastSent && now.getTime() - lastSent < MIN_GAP_MS) return { skip: 'gap' };
  if (f.lastSeenAt && now.getTime() - f.lastSeenAt.getTime() < QUIET_MS) return { skip: 'not_quiet' };
  return { send: week };
}

// ---- the numbers ---------------------------------------------------------------------------------------------------

export type WeeklyStats = Omit<KindStats, 'kind' | 'withVersion'> & { kind: 'weekly' };

/** The weekly mails, all weeks together: sent, opened. */
export async function weeklyStats(db: Queryable, resumeAfter: Date | null = null): Promise<WeeklyStats> {
  const r = await db.query<{ sent: number; opened: number; unsubscribed: number; bounced: number; complained: number; failed: number; worked: number; k_sent: number; k_unsub: number; k_compl: number }>(
    `with act as ${ACT_SQL}
     select
       count(*) filter (where m.status = 'sent')::int as sent,
       count(*) filter (where m.opened_at is not null)::int as opened,
       count(*) filter (where m.unsubscribed_at is not null)::int as unsubscribed,
       count(*) filter (where m.bounced_at is not null)::int as bounced,
       count(*) filter (where m.complained_at is not null)::int as complained,
       count(*) filter (where m.status = 'failed')::int as failed,
       count(*) filter (where m.status = 'sent' and exists (select 1 from act a where a.user_id = m.user_id and a.at > m.sent_at))::int as worked,
       count(*) filter (where m.status = 'sent' and ($1::timestamptz is null or m.sent_at > $1))::int as k_sent,
       count(*) filter (where m.unsubscribed_at is not null and ($1::timestamptz is null or m.sent_at > $1))::int as k_unsub,
       count(*) filter (where m.complained_at is not null and ($1::timestamptz is null or m.sent_at > $1))::int as k_compl
     from comeback_mail m where m.kind like '${WEEKLY_PREFIX}%'`, [resumeAfter]);
  const x = r.rows[0];
  return {
    kind: 'weekly', sent: x.sent, opened: x.opened, unsubscribed: x.unsubscribed, bounced: x.bounced, complained: x.complained, failed: x.failed,
    workedAfter: x.worked, paused: killed({ sent: x.k_sent, unsubscribed: x.k_unsub, complained: x.k_compl }),
  };
}

export interface WeeklyReport extends WeeklyStats { /** Both switches are on (and the machine is not held off). */ on: boolean; /** The weekly mail's own switch. */ ownSwitch: boolean; week: string; idea: { en: string; ar: string }; madeThisWeek: number }

/** The admin's Mail block: the weekly mail as one more kind, and how many made this week's track. */
export async function weeklyReport(db: Queryable, cfg: ComebackConfig, weekly: WeeklyConfig, now: Date, house: readonly string[]): Promise<WeeklyReport> {
  const week = ideaWeekOf(now).key;
  return {
    ...(await weeklyStats(db, cfg.resumeAfter)), on: cfg.on && weekly.on, ownSwitch: weekly.on, week,
    idea: (await ideaForWeek(db, week)).idea, madeThisWeek: await madeThisWeek(db, week, house),
  };
}

// ---- the news line -------------------------------------------------------------------------------------------------

/**
 * The one line of news that is about this person: a sound they asked for that the library lacked then and has now
 * (sound_gaps, logged by the chat; the newest such ask), and that no mail told them yet. Null: no news line.
 * `library`: every sound name the library has; null (it cannot be asked now): no news.
 */
export async function newsFor(db: Queryable, userId: string, library: Set<string> | null): Promise<string | null> {
  if (!library) return null;
  const asks = await db.query<{ sound: string }>(
    `select g.sound from sound_gaps g
     where g.user_id = $1 and g.kind = 'sound'
       and not exists (select 1 from comeback_mail m where m.user_id = $1 and lower(m.news) = lower(g.sound))
     group by g.sound order by max(g.created_at) desc limit 20`, [userId]);
  const names = libraryNames(library);
  return asks.rows.find((g) => gapFilled(g.sound, names))?.sound ?? null;
}

// ---- the run -------------------------------------------------------------------------------------------------------

export interface WeeklyDeps extends ComebackDeps {
  /** The weekly mail's own switch; absent: off. */
  weekly?: WeeklyConfig;
  /** Every sound name the library has, for the news line (absent or null: no news line). */
  library?: () => Promise<Set<string> | null>;
}

export interface WeeklyRunResult { sent: number; failed: number }

const PAUSED_KEY = 'paused:weekly';

/**
 * Takes a weekly mail's row: the one write that lets a server send it. Under the come-back machine's own day lock
 * (comeback.ts claimMail) it counts today's rows: no more than MAX_MAILS_PER_DAY of every kind together, and no more
 * than WEEKLY_MAX_PER_DAY weekly ones, also when two servers run at once (a deploy). Answers the row's id; null when
 * the account's row for this week exists already; `full` when the day has no room left.
 */
async function claimWeekly(db: Db, m: { userId: string; kind: string; lang: Lang; projectId: string; now: Date }): Promise<number | null | 'full'> {
  return tx(db, async (c) => {
    await c.query(`select pg_advisory_xact_lock(hashtext('comeback-mail-day'))`);
    const day = (await c.query<{ everything: number; weekly: number }>(
      `select count(*)::int as everything, count(*) filter (where kind like '${WEEKLY_PREFIX}%')::int as weekly from comeback_mail where created_at >= $1 and created_at <= $2`,
      [utcDay(m.now), m.now])).rows[0];
    if (day.everything >= MAX_MAILS_PER_DAY || day.weekly >= WEEKLY_MAX_PER_DAY) return 'full';
    const r = await c.query<{ id: number }>(
      `insert into comeback_mail (user_id, kind, lang, project_id, created_at) values ($1, $2, $3, $4, $5)
       on conflict (user_id, kind) do nothing returning id`, [m.userId, m.kind, m.lang, m.projectId, m.now]);
    return r.rows[0]?.id ?? null;
  });
}

interface Candidate { id: string; email: string; lang: string | null; words: string | null; created_at: Date; last_work: Date | null; came_back: boolean; last_session: Date | null; dnc: boolean }

/**
 * One run: every account that is due gets this week's mail, once. Safe to run from two servers at the same time.
 * `signal`: the worker is stopping (a deploy); no new mail is started.
 */
export async function runWeeklyMail(d: WeeklyDeps, o: { signal?: AbortSignal } = {}): Promise<WeeklyRunResult> {
  const out: WeeklyRunResult = { sent: 0, failed: 0 };
  const cfg = d.config;
  // either switch off, or email off: nothing is read and nothing is written
  if (!cfg.on || !d.weekly?.on || !d.mailer.enabled) return out;
  const now = d.now?.() ?? new Date();
  if (!isMailDay(now)) return out;
  const { db } = d;
  const week = ideaWeekOf(now).key;
  const kind = weeklyKind(week);
  const house = [...(d.house?.() ?? houseEmails())];
  // the people who may be due: the come-back machine's people, past their first week, who engaged, with no row for
  // this week. Those the mail has not reached for the longest come first (a day's cap leaves the rest for next week)
  const people = await db.query<Candidate>(
    `with act as ${ACT_SQL}
     select u.id, u.email::text as email, u.lang, u.mail_consent_version as words, u.created_at,
       (select max(a.at) from act a where a.user_id = u.id and a.at <= $1) as last_work,
       exists (select 1 from act a where a.user_id = u.id and a.at <= $1 and a.at >= u.created_at + interval '${CAME_BACK_HOURS} hours') as came_back,
       (select max(greatest(s.created_at, s.last_seen_at)) from sessions s where s.user_id = u.id) as last_session,
       exists (select 1 from operator_mail_dnc x where x.address = lower(u.email::text)) as dnc
     from users u
     where u.mail_consent and u.mail_consent_version >= $7 and u.deleted_at is null and u.suspended_at is null
       and u.created_at >= $2 and u.created_at <= $3
       and not (lower(u.email::text) = any($4::text[])) and u.email::text not like $5
       and not exists (select 1 from comeback_mail m where m.user_id = u.id and m.kind = $6)
       -- got this week's track by email already (trackMail/): never two weekly mails to one person
       and not exists (select 1 from mail_subscribers s join mail_subscriber_sends x on x.subscriber_id = s.id
                       where x.kind = replace($6, '${WEEKLY_PREFIX}', 'week:') and x.status <> 'failed' and person_address(s.address) = person_address(u.email::text))
       and (exists (select 1 from comeback_mail m where m.user_id = u.id and m.opened_at is not null and m.kind <> 'test_end')
         or exists (select 1 from act a where a.user_id = u.id and a.at <= $1 and a.at >= u.created_at + interval '${CAME_BACK_HOURS} hours'))
     order by (select max(m.sent_at) from comeback_mail m where m.user_id = u.id and m.kind like '${WEEKLY_PREFIX}%') asc nulls first, u.created_at`,
    [now, cfg.since, new Date(now.getTime() - WEEKLY_FIRST_DAYS * DAY), house, TEST_DOMAIN, kind, WEEKLY_MAIL_CONSENT_VERSION]);
  if (!people.rows.length) return out;

  const stats = await weeklyStats(db, cfg.resumeAfter);
  if (stats.paused) {
    const why = stats.paused;
    const told = await alertOnce(db, PAUSED_KEY, why, async () => d.alert?.(`The weekly mail is paused: ${why}. Look at the admin view's Week 2 tab.`, { title: 'Weekly mail paused' }));
    if (told) log.warn('weekly mail paused by its kill rule', { why });
    return out;
  }
  await alertOver(db, PAUSED_KEY);

  const room = MAX_MAILS_PER_RUN;
  const { idea } = await ideaForWeek(db, week);
  const library = d.library ? await d.library().catch(() => null) : null;
  let mails = 0;
  for (const u of people.rows) {
    if (o.signal?.aborted || mails >= room) break;
    const track = await trackOf(db, u.id);
    const facts: WeeklyFacts = {
      createdAt: u.created_at, consent: true, consentVersion: u.words, excluded: u.dnc, hasTrack: Boolean(track), cameBack: u.came_back,
      lastWorkAt: u.last_work, lastSeenAt: latest(u.last_work, u.last_session), mails: await mailsOf(db, u.id),
    };
    const what = decideWeekly(facts, cfg, now);
    if (!('send' in what) || !track) continue;
    const lang: Lang = langOf(u.lang);
    // the row first: only the server that wrote it goes on (unique per account and kind; the kind holds the week).
    // The same write takes the day's room, so two servers together stay inside the daily caps
    const claim = await claimWeekly(db, { userId: u.id, kind, lang, projectId: track.id, now });
    if (claim === 'full') break;
    if (claim === null) continue;
    const id = claim;
    mails += 1;
    const end = (status: 'sent' | 'failed' | 'skipped', reason: string | null, more: { linkId?: number; link2Id?: number; providerId?: string | null; news?: string | null } = {}) =>
      db.query(
        `update comeback_mail set status = $2, reason = $3, link_id = coalesce($4, link_id), link2_id = coalesce($5, link2_id), provider_id = coalesce($6, provider_id),
           news = coalesce($7, news), sent_at = case when $2 = 'sent' then $8 else sent_at end where id = $1`,
        [id, status, reason?.slice(0, 300) ?? null, more.linkId ?? null, more.link2Id ?? null, more.providerId ?? null, more.news ?? null, now]);
    try {
      // the answer may have changed since the scan: read it again just before the send
      const still = await db.query('select 1 from users where id = $1 and mail_consent and mail_consent_version >= $2 and deleted_at is null and suspended_at is null', [u.id, WEEKLY_MAIL_CONSENT_VERSION]);
      if (!still.rowCount) { await end('skipped', 'consent_off'); continue; }
      const free = await freeForMail(db, u.id, now);
      const news = await newsFor(db, u.id, library);
      // two one-time sign-in links by the present link rules: the button's (it carries the week, so the app makes
      // the week's track once the person is in) and the one that opens the person's own track
      const make = await issueLink(db, d.sessionSecret, u.email, { projectId: track.slug }, track.name, now);
      const play = await issueLink(db, d.sessionSecret, u.email, { projectId: track.slug }, track.name, now);
      const data = {
        idea, week, makeUrl: `${linkUrl(d.publicUrl, make.token, lang)}&week=${week}`, track: { title: track.name, url: linkUrl(d.publicUrl, play.token, lang) },
        days: LINK_DAYS, unsubscribeUrl: unsubscribeUrl(d.publicUrl, d.sessionSecret, u.id, 'weekly'), free: free ? { total: free.total, left: free.left } : null, news,
      };
      const logKind = 'comeback_weekly';
      const r = await d.mailer.sendRendered(u.id, logKind, week, (l) => renderWeekly(data, l));
      if (r === 'sent') {
        const p = await db.query<{ provider_id: string | null }>('select provider_id from email_log where user_id = $1 and kind = $2 and period_key = $3', [u.id, logKind, week]);
        await end('sent', null, { linkId: make.id, link2Id: play.id, providerId: p.rows[0]?.provider_id ?? null, news });
        out.sent += 1;
      } else {
        await end(r === 'skipped' ? 'skipped' : 'failed', r, { linkId: make.id, link2Id: play.id });
        out.failed += 1;
      }
    } catch (e) {
      out.failed += 1;
      log.warn('weekly mail failed', { err: e });
      await end('failed', (e as Error).message || String(e)).catch(() => {});
    }
  }
  if (mails) log.info('weekly mails', { week, sent: out.sent, failed: out.failed });
  return out;
}
