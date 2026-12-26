// The come-back mail machine. Run from the hourly scan (email/jobs.ts). It finds the accounts that are due a mail
// and sends each mail once.
//
// The rules, all in this file (decide):
//   who an account made at or after `since` (SHAWARMA_COMEBACK_MAIL_SINCE, default COMEBACK_SINCE_DEFAULT) whose
//     "Email me about my track" is on (users.mail_consent). An account made before `since` never gets a mail, whatever
//     its switch says. Never the house's own accounts, the live check's, a deleted or suspended account, or an address
//     on the do-not-contact list.
//   track   the mail is about one track: the one kept from the home page, or one the person asked a change in (the
//           one worked on last). No such track: no mail.
//   when    hours are counted from the account's own sign-up time, as the Week 2 table counts them:
//             day 1   hours 24 to 72
//             day 3   hours 72 to 168; with a new version of the track when the caps allow it, else plain
//             day 7   hours 168 to 336, only to a person who used the link of an earlier mail
//           A mail goes only after 24 quiet hours (no work, no sign-in), and at least 24 hours after the mail before.
//   stop    the person came back and worked (a request, a saved version or a new track, at hour 24 or later): no
//           more mails, ever. Also: the switch turned off, a bounce or a spam complaint, 14 days after sign-up.
//   count   at most one mail of each kind: 3 in all, and at most 2 to a person who never used a link.
//           No more than MAX_MAILS_PER_DAY mails a day in all (the mail provider's room is shared with sign-in codes).
//   kill    a kind pauses itself when more than 2% of its mails led to an unsubscribe (counted from 50 mails), or
//           when a spam complaint came for 0.1% of them or more (so: any complaint, below 1,000 mails).
//           SHAWARMA_COMEBACK_MAIL_RESUME_AFTER=<ISO time> starts that count again after the operator looked.
//
// Once only: a row in comeback_mail (migration 059), unique per account and kind, is written before the mail is made
// or sent. Two servers (a deploy) or a retried job: one of them gets the row, the other sends nothing. A row is
// never taken again, so a mail that failed is not sent later (the next kind can still go).
//
// Off unless SHAWARMA_COMEBACK_MAIL=on. Off, or with email off (no RESEND_API_KEY), it writes nothing at all.
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Lang } from '@shawarma/shared';
import type { ClientOptions, StreamClient } from '../ai/agent';
import { runAgent } from '../ai/agent';
import type { UsageLedger } from '../ai/usage';
import type { AlertSender } from '../alerts';
import { issueLink, LINK_DAYS, linkUrl } from '../auth/laptopLink';
import { checkAllowance } from '../billing/allowance';
import { freeWeekOf } from '../billing/plans';
import { machineRefusal, type SpendLimits, type SpendReservations } from '../billing/spend';
import { inspect } from '../check/client';
import { tx, type Db, type Queryable } from '../db';
import { changeHoldUsd, TRY_MODEL } from '../demo/tryRoutes';
import { langOf } from '../i18n';
import { log } from '../log';
import { houseEmails } from '../operator/funnel';
import { setting, SETTINGS } from '../appSettings/store';
import type { ProjectStore } from '../projects/store';
import { COMEBACK_KINDS, renderComeback, VERSION_CHANGE, type ComebackKind, type ComebackVariant } from './comebackTemplates';
import type { Mailer } from './mailer';
import { versionsSentBack } from '../shares/pass';

export { COMEBACK_KINDS, type ComebackKind } from './comebackTemplates';


const HOUR = 3600e3;
const DAY = 24 * HOUR;
/** Each kind's hours after sign-up: [from, to). */
export const WINDOW_HOURS: Record<ComebackKind, readonly [number, number]> = { day1: [24, 72], day3: [72, 168], day7: [168, 336] };
/** Work at or after this hour is "came back and worked" (the Week 2 table's day 1). */
export const CAME_BACK_HOURS = 24;
/** No mail to a person who worked or signed in within this time. */
export const QUIET_MS = DAY;
/** At least this long between two come-back mails to one person. */
export const MIN_GAP_MS = DAY;
/** Nothing after this long since sign-up. */
export const LAST_MS = 14 * DAY;
/** Accounts made before this never get a come-back mail. */
export const COMEBACK_SINCE_DEFAULT = new Date(SETTINGS.comebackMailSince.default);
/** What the day-3 versions may cost per UTC day, all together (SHAWARMA_COMEBACK_VERSION_DAILY_USD). */
export const VERSION_DAILY_CAP_USD: number = SETTINGS.comebackVersionDailyUsd.default;
/** Mails per run, and new versions per run (each can take two minutes; the hourly job's lock is ten). */
export const MAX_MAILS_PER_RUN = 25;
/**
 * Mails per UTC day, all kinds together: the mail provider's daily room is shared with the sign-in codes, which must
 * never wait. A mail over this goes on a later day (each kind's hours are two days or more).
 */
export const MAX_MAILS_PER_DAY = 30;
export const MAX_VERSIONS_PER_RUN = 3;
export const KILL_UNSUBSCRIBE_SHARE = 0.02;
export const KILL_MIN_SENT = 50;
export const KILL_COMPLAINT_SHARE = 0.001;
/** The live check's throwaway accounts: never people. */
export const TEST_DOMAIN = '%@shawarma.invalid';
/** The ledger kind of a weekly mail (email/weekly.ts): `weekly:<the Monday's date>`, one row per person and week. */
export const WEEKLY_PREFIX = 'weekly:';
export const isWeeklyKind = (kind: string) => kind.startsWith(WEEKLY_PREFIX);
/** No come-back mail this long after a weekly mail: the weekly mail takes its place. */
export const WEEKLY_REPLACES_MS = 7 * DAY;
/**
 * What an unsubscribe link can name: a come-back kind, a named test's last-day mail (email/testEnd.ts, migration 068; it
 * shares the ledger, the day's room and the one-click unsubscribe header), or the weekly mail (its ledger rows are
 * `weekly:<the Monday's date>`; its link names no week).
 */
export type MailKind = ComebackKind | 'test_end' | 'weekly';
export const MAIL_KINDS: readonly MailKind[] = [...COMEBACK_KINDS, 'test_end', 'weekly'];

export interface ComebackConfig {
  on: boolean;
  since: Date;
  versionDailyCapUsd: number;
  resumeAfter: Date | null;
}

/**
 * The machine's switch and bounds: Admin, Settings (Messages, Budgets), else the environment as before (only the exact
 * word "on" turns it on), else the defaults (appSettings/registry.ts).
 */
export function comebackConfig(env: NodeJS.ProcessEnv = process.env): ComebackConfig {
  return {
    on: setting('comebackMail', env),
    since: setting('comebackMailSince', env) ?? COMEBACK_SINCE_DEFAULT,
    versionDailyCapUsd: setting('comebackVersionDailyUsd', env),
    resumeAfter: setting('comebackMailResumeAfter', env),
  };
}

// ---- who is due ------------------------------------------------------------------------------------------------

/** A row of the ledger. `kind`: day1, day3, day7, a named test's `test_end`, or a weekly mail's `weekly:<the Monday's date>` (email/weekly.ts). */
export interface MailRow { kind: string; status: string; sentAt: Date | null; openedAt: Date | null; bouncedAt: Date | null; complainedAt: Date | null }

/** What the machine knows about one account when it decides. */
export interface Facts {
  createdAt: Date;
  consent: boolean;
  /** Deleted, suspended, a house or test account, or on the do-not-contact list. */
  excluded: boolean;
  hasTrack: boolean;
  /** The person worked at hour 24 or later. */
  cameBack: boolean;
  /** The newest work or sign-in. */
  lastSeenAt: Date | null;
  mails: readonly MailRow[];
}

export type SkipReason =
  | 'consent_off' | 'before_ship' | 'excluded' | 'bounced' | 'complained' | 'too_new' | 'too_old' | 'came_back' | 'no_track'
  | 'already' | 'gap' | 'not_quiet' | 'never_opened' | 'paused' | 'weekly';
/** `wait`: the same account may be due at a later run; otherwise this kind (or every kind) is over for it. */
export type Decision = { send: ComebackKind } | { skip: SkipReason; wait: boolean };

const skip = (reason: SkipReason, wait = false): Decision => ({ skip: reason, wait });

/** The kind whose hours hold `ageMs` (time since sign-up), or null before hour 24 and from day 14. */
export function kindAt(ageMs: number): ComebackKind | null {
  for (const k of COMEBACK_KINDS) if (ageMs >= WINDOW_HOURS[k][0] * HOUR && ageMs < WINDOW_HOURS[k][1] * HOUR) return k;
  return null;
}

/** Whether a mail goes to this account now, and which one. The one place the rules are. */
export function decide(f: Facts, cfg: Pick<ComebackConfig, 'since'>, now: Date, paused: ReadonlySet<ComebackKind> = new Set()): Decision {
  if (!f.consent) return skip('consent_off');
  if (f.createdAt < cfg.since) return skip('before_ship');
  if (f.excluded) return skip('excluded');
  if (f.mails.some((m) => m.complainedAt)) return skip('complained');
  if (f.mails.some((m) => m.bouncedAt)) return skip('bounced');
  const age = now.getTime() - f.createdAt.getTime();
  if (age < WINDOW_HOURS.day1[0] * HOUR) return skip('too_new', true);
  if (age >= LAST_MS) return skip('too_old');
  if (f.cameBack) return skip('came_back');
  if (!f.hasTrack) return skip('no_track', true);
  const kind = kindAt(age);
  if (!kind) return skip('too_old');
  // one row per kind, whatever became of it: a mail that failed is not sent again
  if (f.mails.some((m) => m.kind === kind)) return skip('already', true);
  if (paused.has(kind)) return skip('paused', true);
  // day 7 only to a person who used an earlier mail's link: never a third mail to someone who never clicked
  if (kind === 'day7' && !f.mails.some((m) => m.openedAt && m.kind !== 'test_end')) return skip('never_opened');
  const lastSent = Math.max(0, ...f.mails.map((m) => m.sentAt?.getTime() ?? 0));
  if (lastSent && now.getTime() - lastSent < MIN_GAP_MS) return skip('gap', true);
  // the weekly mail (email/weekly.ts) takes the place of a come-back mail: none in the 7 days after one
  if (f.mails.some((m) => isWeeklyKind(m.kind) && m.sentAt && now.getTime() - m.sentAt.getTime() < WEEKLY_REPLACES_MS)) return skip('weekly', true);
  if (f.lastSeenAt && now.getTime() - f.lastSeenAt.getTime() < QUIET_MS) return skip('not_quiet', true);
  return { send: kind };
}

// ---- the unsubscribe link --------------------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sign = (secret: string, userId: string, kind: string) => createHmac('sha256', secret).update(`comeback-unsubscribe\n${userId}\n${kind}`).digest('base64url');

/** The signed token of a mail's unsubscribe link: the account, the mail kind and an HMAC (SESSION_SECRET). It does not expire. */
export const unsubscribeToken = (secret: string, userId: string, kind: MailKind) => `${userId}.${kind}.${sign(secret, userId, kind)}`;

/** Whose token it is, or null when it was not signed by this server (or is changed in any part). */
export function readUnsubscribeToken(secret: string, token: string | undefined): { userId: string; kind: MailKind } | null {
  const [userId, kind, mac, ...rest] = (token ?? '').split('.');
  if (rest.length || !userId || !mac || !UUID.test(userId) || !(MAIL_KINDS as readonly string[]).includes(kind)) return null;
  const a = Buffer.from(mac);
  const b = Buffer.from(sign(secret, userId, kind));
  return a.length === b.length && timingSafeEqual(a, b) ? { userId, kind: kind as MailKind } : null;
}

export const UNSUBSCRIBE_PATH = '/auth/mail/unsubscribe';
export const unsubscribeUrl = (publicUrl: string, secret: string, userId: string, kind: MailKind) =>
  `${publicUrl.replace(/\/$/, '')}${UNSUBSCRIBE_PATH}?t=${unsubscribeToken(secret, userId, kind)}`;

/**
 * Turns the account's "Email me about my track" off, with the time. `off`: this call turned it off (the mail that
 * led to it is marked); `already`: it was off; `gone`: no such account.
 */
export async function unsubscribe(db: Queryable, userId: string, kind: MailKind, via: 'link' | 'one_click', now: Date): Promise<'off' | 'already' | 'gone'> {
  const off = await db.query('update users set mail_consent = false, mail_consent_at = $2 where id = $1 and mail_consent', [userId, now]);
  if (!off.rowCount) return (await db.query('select 1 from users where id = $1', [userId])).rowCount ? 'already' : 'gone';
  if (kind === 'weekly') {
    // the weekly mails' link names no week: the newest weekly mail the person got is the one that led here
    await db.query(
      `update comeback_mail set unsubscribed_at = $2, unsubscribed_via = $3
       where id = (select id from comeback_mail where user_id = $1 and kind like '${WEEKLY_PREFIX}%' and status = 'sent' order by sent_at desc limit 1)
         and unsubscribed_at is null`, [userId, now, via]);
    return 'off';
  }
  await db.query(
    `update comeback_mail set unsubscribed_at = $3, unsubscribed_via = $4 where user_id = $1 and kind = $2 and unsubscribed_at is null`,
    [userId, kind, now, via]);
  return 'off';
}

/**
 * The link of a mail was used to sign in (auth/laptopLink.ts): the mail counts as opened (the weekly mail has two
 * links, either one counts). No tracking picture exists.
 * Answers the id of the new version the mail carried (the day-3 mail), so the track opens with it as a preview;
 * null for a plain mail, and for a link that is not a come-back mail's.
 */
export async function markComebackOpened(db: Queryable, linkId: number, now: Date): Promise<string | null> {
  await db.query('update comeback_mail set opened_at = $2 where (link_id = $1 or link2_id = $1) and opened_at is null', [linkId, now]);
  const r = await db.query<{ proposal_id: string | null }>(`select proposal_id from comeback_mail where link_id = $1 and variant = 'version' and status = 'sent'`, [linkId]);
  const id = r.rows[0]?.proposal_id;
  return id && /^[A-Za-z0-9_-]{1,80}$/.test(id) ? id : null;
}

/**
 * The mail provider's report about a mail (the Resend webhook): a bounce or a spam complaint, found by the mail's
 * provider id. Either stops every later mail to the account (decide); a complaint also turns the switch off.
 */
export async function recordMailEvent(db: Queryable, providerId: string, what: 'bounced' | 'complained', now: Date): Promise<boolean> {
  const col = what === 'bounced' ? 'bounced_at' : 'complained_at';
  const r = await db.query<{ user_id: string }>(`update comeback_mail set ${col} = coalesce(${col}, $2) where provider_id = $1 returning user_id`, [providerId, now]);
  if (!r.rows[0]) return false;
  if (what === 'complained') await db.query('update users set mail_consent = false, mail_consent_at = $2 where id = $1 and mail_consent', [r.rows[0].user_id, now]);
  return true;
}

// ---- the numbers -----------------------------------------------------

export interface KindStats {
  kind: ComebackKind;
  sent: number;
  /** Of the sent ones: with a new version (day 3). */
  withVersion: number;
  /** The mail's sign-in link was used. */
  opened: number;
  unsubscribed: number;
  bounced: number;
  complained: number;
  failed: number;
  /** People who worked on a track after the mail was sent. */
  workedAfter: number;
  paused: 'unsubscribes' | 'complaints' | null;
}

export interface ComebackReport { on: boolean; /** The switch is on but the machine is held off: why. */ blocked?: 'no_webhook_secret'; mailOn: boolean; since: string; versionDailyCapUsd: number; versionSpentTodayUsd: number; kinds: KindStats[] }

export function killed(s: Pick<KindStats, 'sent' | 'unsubscribed' | 'complained'>): KindStats['paused'] {
  if (s.complained > 0 && s.complained / Math.max(1, s.sent) >= KILL_COMPLAINT_SHARE) return 'complaints';
  if (s.sent >= KILL_MIN_SENT && s.unsubscribed / s.sent > KILL_UNSUBSCRIBE_SHARE) return 'unsubscribes';
  return null;
}

export const ACT_SQL = `(
  select p.owner_id as user_id, c.created_at as at from chat_entries c join projects p on p.id = c.project_id where c.role = 'user'
  union all select p.owner_id, v.created_at from versions v join projects p on p.id = v.project_id
  union all select owner_id, created_at from projects)`;

/** Per kind: how many mails went, were opened. */
export async function comebackStats(db: Queryable, resumeAfter: Date | null = null): Promise<KindStats[]> {
  const r = await db.query<{ kind: ComebackKind; sent: number; with_version: number; opened: number; unsubscribed: number; bounced: number; complained: number; failed: number; worked: number; k_sent: number; k_unsub: number; k_compl: number }>(
    `with act as ${ACT_SQL}
     select m.kind,
       count(*) filter (where m.status = 'sent')::int as sent,
       count(*) filter (where m.status = 'sent' and m.variant = 'version')::int as with_version,
       count(*) filter (where m.opened_at is not null)::int as opened,
       count(*) filter (where m.unsubscribed_at is not null)::int as unsubscribed,
       count(*) filter (where m.bounced_at is not null)::int as bounced,
       count(*) filter (where m.complained_at is not null)::int as complained,
       count(*) filter (where m.status = 'failed')::int as failed,
       count(*) filter (where m.status = 'sent' and exists (select 1 from act a where a.user_id = m.user_id and a.at > m.sent_at))::int as worked,
       count(*) filter (where m.status = 'sent' and ($1::timestamptz is null or m.sent_at > $1))::int as k_sent,
       count(*) filter (where m.unsubscribed_at is not null and ($1::timestamptz is null or m.sent_at > $1))::int as k_unsub,
       count(*) filter (where m.complained_at is not null and ($1::timestamptz is null or m.sent_at > $1))::int as k_compl
     from comeback_mail m where m.kind = any($2::text[]) group by m.kind`, [resumeAfter, COMEBACK_KINDS]);
  return COMEBACK_KINDS.map((kind) => {
    const x = r.rows.find((row) => row.kind === kind);
    return {
      kind, sent: x?.sent ?? 0, withVersion: x?.with_version ?? 0, opened: x?.opened ?? 0, unsubscribed: x?.unsubscribed ?? 0,
      bounced: x?.bounced ?? 0, complained: x?.complained ?? 0, failed: x?.failed ?? 0, workedAfter: x?.worked ?? 0,
      paused: x ? killed({ sent: x.k_sent, unsubscribed: x.k_unsub, complained: x.k_compl }) : null,
    };
  });
}

export const utcDay = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

/** What the day-3 versions cost so far today (UTC), all together. */
export async function versionSpentToday(db: Queryable, now: Date): Promise<number> {
  const r = await db.query<{ usd: number }>(
    'select coalesce(sum(version_cost_usd), 0)::float8 as usd from comeback_mail where created_at >= $1 and created_at <= $2', [utcDay(now), now]);
  return r.rows[0].usd;
}

export async function comebackReport(db: Queryable, cfg: ComebackConfig, mailOn: boolean, now: Date, blocked?: ComebackReport['blocked']): Promise<ComebackReport> {
  return {
    on: cfg.on, ...(blocked ? { blocked } : {}), mailOn, since: cfg.since.toISOString(), versionDailyCapUsd: cfg.versionDailyCapUsd,
    versionSpentTodayUsd: await versionSpentToday(db, now), kinds: await comebackStats(db, cfg.resumeAfter),
  };
}

// ---- the day-3 version -------------------------------------------------------------------------------------------

export type VersionResult = { code: string; summary: string[]; proposalId: string; costUsd: number } | { code: null; costUsd: number; why: string };
/** Makes a new version of `code`; `code: null` when it could not (no budget, the model failed, the result does not play). */
export type MakeVersion = (who: { userId: string; code: string }, signal?: AbortSignal) => Promise<VersionResult>;

const VERSION_PREFACE = 'This person made this track in Shawarma. Make this one change to the track below and keep everything else as it is, '
  + 'using only the sounds the track already uses or the built-in sounds. Make it in one go and keep your words to one short sentence.';
const VERSION_TIMEOUT_MS = 120_000;

export interface VersionDeps {
  db: Queryable;
  ledger: UsageLedger;
  reservations: SpendReservations;
  limits: SpendLimits;
  now: () => Date;
  /** The model client for the company's key, or null when there is no key. */
  client: (opts?: ClientOptions) => Promise<StreamClient | null>;
  /** The product's own "it plays" check (default: the check service). */
  plays?: (code: string, user: string) => Promise<boolean>;
}

/**
 * The cheap path a visitor's free change takes (demo/tryRoutes.ts): the same model and bounds (TRY_MODEL). The cost
 * is booked under the machine's own kind (`machine`, migration 065): not the visitors' (their daily budget is
 * theirs) and not the person's (no free change is used and no allowance is touched). It is bounded by the
 * machine's own daily cap (claimMail takes the room in the database before a version is made) and by the backstop
 * over everyone not paying, with its hold counted while it is made.
 */
export function versionMaker(d: VersionDeps): MakeVersion {
  const plays = d.plays ?? (async (code, user) => (await inspect(code, { user })).ok);
  let n = 0;
  return async (who, signal) => {
    const hold = `comeback:${++n}`;
    const holdUsd = changeHoldUsd(who.code.length);
    const client = await d.client({ thread: {} });
    if (!client) return { code: null, costUsd: 0, why: 'no key' };
    const refused = await machineRefusal(d.db, d.limits, hold, d.now(), { estimateUsd: holdUsd, reservations: d.reservations });
    if (refused) return { code: null, costUsd: 0, why: `budget ${refused}` };
    d.reservations.set(hold, holdUsd, null);
    const ac = new AbortController();
    const stop = () => ac.abort();
    signal?.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(stop, VERSION_TIMEOUT_MS);
    let spent = 0;
    let made: { code: string; summary: string[]; id: string } | null = null;
    try {
      if (signal?.aborted) throw new Error('stopped');
      await runAgent(
        { code: who.code, selection: null, message: VERSION_CHANGE.ask, history: [], deep: false, inspectReport: null, preface: VERSION_PREFACE },
        {
          client,
          model: TRY_MODEL.model, effort: TRY_MODEL.effort, maxRounds: TRY_MODEL.maxRounds, maxTokens: TRY_MODEL.maxTokens,
          checkUser: 'comeback',
          signal: ac.signal,
          usage: {
            record: async (model, u) => {
              const cost = await d.ledger.record(null, null, model, u, { audience: 'machine', visitorId: 'comeback-mail' });
              spent += cost;
              d.reservations.set(hold, Math.max(0, holdUsd - spent), null);
              return cost;
            },
            spentToday: async () => spent,
            // bounded by the rounds and tokens above, inside the hold taken for this version
            assertUnderCap: async () => {},
          },
          requestAnalysis: async () => { throw new Error('listening is not available here'); },
          // only a finished change whose code plays: not a part of a cut reply, not one whose check failed
          emit: (e) => { if (e.type === 'proposal') made = e.partial || e.check || !e.code.trim() ? null : { code: e.code, summary: e.summary, id: e.id }; },
        },
      );
    } catch (e) {
      made = null;
      log.warn('come-back version failed', { err: e });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      d.reservations.clear(hold);
    }
    const v = made as { code: string; summary: string[]; id: string } | null;   // set inside emit
    if (!v || v.code === who.code) return { code: null, costUsd: spent, why: 'no change' };
    // the product's own check, once more on exactly what the person would get: a check that cannot run is a no
    const ok = await plays(v.code, 'comeback').catch(() => false);
    if (!ok) return { code: null, costUsd: spent, why: 'does not play' };
    return { code: v.code, summary: v.summary, proposalId: v.id, costUsd: spent };
  };
}

/** What the chat says next to the version waiting there (the person may open the track without the mail). */
const VERSION_NOTE: Record<Lang, string> = {
  en: `A new version of your track, made for you: ${VERSION_CHANGE.long.en}. Play it here. Keeping it does not use a free change.`,
  ar: `سوّينا لك نسخة جديدة من لحنك: ${VERSION_CHANGE.long.ar}. شغّلها من هنا. وإذا خلّيتها ما تنحسب من تعديلاتك المجانية.`,
};

/**
 * This week's free changes as a mail says them (null on a paid plan). `again`: the person used free changes in an
 * earlier week and has all of this week's, so "It is a new week: you have 5 free changes again." is true for them
 * (only the day-7 mail says it). Someone who never used one has had 5 all along: the plain count.
 */
export async function freeForMail(db: Queryable, userId: string, now: Date): Promise<{ total: number; left: number; again: boolean } | null> {
  const free = (await checkAllowance(db, userId, now)).freeReplies;
  if (!free) return null;
  const before = free.left >= free.total
    && (await db.query('select 1 from users where id = $1 and free_taste_replies > 0 and free_taste_week < $2::date', [userId, freeWeekOf(now).key])).rowCount;
  return { total: free.total, left: free.left, again: Boolean(before) };
}

// ---- the run -----------------------------------------------------------------------------------------------------

export interface ComebackDeps {
  db: Db;
  mailer: Mailer;
  store: ProjectStore;
  publicUrl: string;
  sessionSecret: string;
  config: ComebackConfig;
  now?: () => Date;
  /** The house's own accounts (default: SHAWARMA_ADMIN_EMAILS and SHAWARMA_HOUSE_EMAILS). */
  house?: () => ReadonlySet<string>;
  /** Makes the day-3 version; without it every day-3 mail is the plain one. */
  makeVersion?: MakeVersion;
  alert?: AlertSender;
}

export interface RunResult { sent: Record<ComebackKind, number>; versions: number; failed: number }

/**
 * Tells the operator something once: the first server to write the row sends the alert, every later run and every
 * other server finds the row and stays quiet (comeback_mail_alerts, migration 065). `over` removes the row, so the
 * next time the same thing happens it is told again.
 */
export async function alertOnce(db: Queryable, key: string, why: string, send: () => Promise<unknown>): Promise<boolean> {
  const r = await db.query('insert into comeback_mail_alerts (key, why) values ($1, $2) on conflict (key) do nothing', [key, why.slice(0, 300)]);
  if (!r.rowCount) return false;
  await send().catch((err) => log.warn('come-back mail alert not sent', { key, err }));
  return true;
}
export const alertOver = (db: Queryable, key: string) => db.query('delete from comeback_mail_alerts where key = $1', [key]);

/**
 * Takes a mail's row: the one write that lets a server send it. It also takes the day's room, so the daily caps hold
 * when two servers run at once (a deploy): under one lock it counts today's rows (no more than MAX_MAILS_PER_DAY),
 * and, when a version is wanted, today's version money with every hold still open (`holdUsd` stands in the row as
 * the version's cost until the real cost replaces it). Answers null when the account's row for this kind exists
 * already or the day is full; `version`: whether this mail may make a new version.
 */
async function claimMail(db: Db, m: { userId: string; kind: ComebackKind; lang: Lang; projectId: string; now: Date; holdUsd: number | null; capUsd: number }): Promise<{ id: number; version: boolean } | null> {
  return tx(db, async (c) => {
    await c.query(`select pg_advisory_xact_lock(hashtext('comeback-mail-day'))`);
    const day = (await c.query<{ n: number; usd: number }>(
      'select count(*)::int as n, coalesce(sum(version_cost_usd), 0)::float8 as usd from comeback_mail where created_at >= $1 and created_at <= $2', [utcDay(m.now), m.now])).rows[0];
    if (day.n >= MAX_MAILS_PER_DAY) return null;
    const version = m.holdUsd !== null && day.usd + m.holdUsd <= m.capUsd;
    const r = await c.query<{ id: number }>(
      `insert into comeback_mail (user_id, kind, lang, project_id, created_at, version_cost_usd) values ($1, $2, $3, $4, $5, $6)
       on conflict (user_id, kind) do nothing returning id`, [m.userId, m.kind, m.lang, m.projectId, m.now, version ? m.holdUsd : 0]);
    return r.rows[0] ? { id: r.rows[0].id, version } : null;
  });
}

interface Candidate { id: string; email: string; lang: string | null; created_at: Date; last_work: Date | null; came_back: boolean; last_session: Date | null; dnc: boolean }
export interface Track { id: string; slug: string; name: string; code: string; created_at: Date; plays: number | null }

/** The track a mail is about: kept from the home page, or one the person asked a change in; the one worked on last. */
export async function trackOf(db: Queryable, userId: string): Promise<Track | null> {
  const r = await db.query<Track>(
    `select p.id, p.slug, p.name, p.code, p.created_at,
       (select s.plays from shares s where s.project_id = p.id and s.stopped_at is null and s.taken_down_at is null) as plays
     from projects p
     where p.owner_id = $1 and p.trashed_at is null
       and (exists (select 1 from visitor_songs v where v.kept_by = $1 and v.kept_project = p.slug)
         or exists (select 1 from chat_entries c where c.project_id = p.id and c.role = 'user'))
     order by p.updated_at desc, p.created_at desc limit 1`, [userId]);
  return r.rows[0] ?? null;
}

export const mailsOf = async (db: Queryable, userId: string): Promise<MailRow[]> => (await db.query<MailRow>(
  `select kind, status, sent_at as "sentAt", opened_at as "openedAt", bounced_at as "bouncedAt", complained_at as "complainedAt"
   from comeback_mail where user_id = $1`, [userId])).rows;

export const latest = (...ds: (Date | null)[]) => ds.reduce<Date | null>((a, b) => (b && (!a || b > a) ? b : a), null);

/**
 * One run: every account that is due gets its mail, once. Safe to run from two servers at the same time. `signal`:
 * the worker is stopping (a deploy); no new mail is started.
 */
export async function runComebackMail(d: ComebackDeps, o: { signal?: AbortSignal } = {}): Promise<RunResult> {
  const out: RunResult = { sent: { day1: 0, day3: 0, day7: 0 }, versions: 0, failed: 0 };
  const cfg = d.config;
  // off, or email off: nothing is read and nothing is written (a row written now would use the mail up for good)
  if (!cfg.on || !d.mailer.enabled) return out;
  const { db } = d;
  const now = d.now?.() ?? new Date();
  const house = [...(d.house?.() ?? houseEmails())];
  const people = await db.query<Candidate>(
    `with act as ${ACT_SQL}
     select u.id, u.email::text as email, u.lang, u.created_at,
       (select max(a.at) from act a where a.user_id = u.id and a.at <= $1) as last_work,
       exists (select 1 from act a where a.user_id = u.id and a.at <= $1 and a.at >= u.created_at + interval '${CAME_BACK_HOURS} hours') as came_back,
       (select max(greatest(s.created_at, s.last_seen_at)) from sessions s where s.user_id = u.id) as last_session,
       exists (select 1 from operator_mail_dnc x where x.address = lower(u.email::text)) as dnc
     from users u
     where u.mail_consent and u.deleted_at is null and u.suspended_at is null
       and u.created_at >= $2 and u.created_at <= $3 and u.created_at > $4
       and not (lower(u.email::text) = any($5::text[])) and u.email::text not like $6
     order by u.created_at`,
    [now, cfg.since, new Date(now.getTime() - WINDOW_HOURS.day1[0] * HOUR), new Date(now.getTime() - LAST_MS), house, TEST_DOMAIN]);
  if (!people.rows.length) return out;

  const paused = new Set<ComebackKind>();
  for (const s of await comebackStats(db, cfg.resumeAfter)) {
    // once per pause, from whichever server sees it first; when the pause is over the next one is told again
    if (!s.paused) { await alertOver(db, `paused:${s.kind}`); continue; }
    paused.add(s.kind);
    const why = s.paused;
    const told = await alertOnce(db, `paused:${s.kind}`, why, async () => d.alert?.(`Come-back mail "${s.kind}" is paused: ${why}. Look at the admin view's Week 2 tab.`, { title: 'Come-back mail paused' }));
    if (told) log.warn('come-back mail paused by its kill rule', { kind: s.kind, why });
  }

  // today's rows (UTC), whatever became of them: a second server counts the same rows
  const today = (await db.query<{ n: number }>('select count(*)::int as n from comeback_mail where created_at >= $1 and created_at <= $2', [utcDay(now), now])).rows[0].n;
  const room = Math.min(MAX_MAILS_PER_RUN, MAX_MAILS_PER_DAY - today);
  let mails = 0;
  for (const u of people.rows) {
    if (o.signal?.aborted || mails >= room) break;
    const track = await trackOf(db, u.id);
    const facts: Facts = {
      createdAt: u.created_at, consent: true, excluded: u.dnc, hasTrack: Boolean(track), cameBack: u.came_back,
      lastSeenAt: latest(u.last_work, u.last_session), mails: await mailsOf(db, u.id),
    };
    const what = decide(facts, cfg, now, paused);
    if (!('send' in what) || !track) continue;
    const kind = what.send;
    const lang = langOf(u.lang);
    // day 3 with a new version: only inside the machine's daily cap. When this run has made its share of versions
    // (they take time, not money), the person waits for the next run instead of getting the plain mail
    const holdUsd = changeHoldUsd(track.code.length);
    const wantsVersion = kind === 'day3' && Boolean(d.makeVersion) && !o.signal?.aborted
      && (await versionSpentToday(db, now)) + holdUsd <= cfg.versionDailyCapUsd;
    if (wantsVersion && out.versions >= MAX_VERSIONS_PER_RUN) continue;
    // the row first: only the server that wrote it goes on (unique per account and kind). The same write takes the
    // day's room for the mail and for the version's money, so two servers together stay inside the daily caps
    const claim = await claimMail(db, { userId: u.id, kind, lang, projectId: track.id, now, holdUsd: wantsVersion ? holdUsd : null, capUsd: cfg.versionDailyCapUsd });
    if (!claim) continue;
    const id = claim.id;
    const versionOk = claim.version;
    mails += 1;
    const end = (status: 'sent' | 'failed' | 'skipped', reason: string | null, more: { variant?: ComebackVariant; linkId?: number; providerId?: string | null } = {}) =>
      db.query(
        `update comeback_mail set status = $2, reason = $3, variant = coalesce($4, variant), link_id = coalesce($5, link_id), provider_id = coalesce($6, provider_id),
           sent_at = case when $2 = 'sent' then $7 else sent_at end where id = $1`,
        [id, status, reason?.slice(0, 300) ?? null, more.variant ?? null, more.linkId ?? null, more.providerId ?? null, now]);
    // the version this run stored in the track's chat; taken out again when no mail carries it after all
    let offered: { projectId: string; proposalId: string } | null = null;
    // the version's hold stands in the row until the real cost replaces it; a version that was never made cost nothing
    let held = versionOk;
    const takeBack = async () => {
      if (!offered) return;
      const o = offered;
      offered = null;
      await db.query(`delete from chat_entries where project_id = $1 and body->>'offer' = $2 and role in ('assistant', 'proposal')`, [o.projectId, o.proposalId]);
      await db.query('update comeback_mail set proposal_id = null where id = $1', [id]);
    };
    try {
      let variant: ComebackVariant = 'plain';
      if (versionOk && d.makeVersion) {
        out.versions += 1;
        const v = await d.makeVersion({ userId: u.id, code: track.code }, o.signal);
        // what it really cost takes the hold's place (0 when no model was called)
        await db.query('update comeback_mail set version_cost_usd = $2 where id = $1', [id, v.costUsd]);
        held = false;
        // still the track the version was made from: the person may have changed it in the two minutes this took
        const same = v.code !== null && (await db.query('select 1 from projects where id = $1 and code = $2 and trashed_at is null', [track.id, track.code])).rowCount;
        if (v.code !== null && same) {
          // The version waits in the track's chat as an OFFER. A machine-made change is never saved into a
          // person's track by itself: it carries no `lands` mark, so the app never keeps it on its own
          // (studio/app/src/chat/land.ts), and `offer` (its own id, on the note too) makes the app show its card:
          // Play, "Keep this version" and a quiet "No thanks", on a phone and a laptop. The mail's button opens the
          // track with it playing as a preview (markComebackOpened: /open?song=..&version=..), saved only by the
          // person's own tap. Keeping it is a save, not a chat reply: it uses no free change
          await d.store.appendChat(u.id, track.slug, { role: 'assistant', text: VERSION_NOTE[lang], offer: v.proposalId });
          await d.store.appendChat(u.id, track.slug, { role: 'proposal', id: v.proposalId, baseCode: track.code, code: v.code, summary: v.summary, offer: v.proposalId });
          offered = { projectId: track.id, proposalId: v.proposalId };
          await db.query('update comeback_mail set proposal_id = $2 where id = $1', [id, v.proposalId]);
          variant = 'version';
        } else if (v.code === null) {
          log.info('come-back version not made: the plain mail goes', { why: v.why });
        }
      }
      // the answer may have changed while the version was made: read it again just before the send
      const still = await db.query('select 1 from users where id = $1 and mail_consent and deleted_at is null and suspended_at is null', [u.id]);
      if (!still.rowCount) { await takeBack(); await end('skipped', 'consent_off', { variant }); continue; }
      const free = await freeForMail(db, u.id, now);
      const link = await issueLink(db, d.sessionSecret, u.email, { projectId: track.slug }, track.name, now);
      const data = {
        title: track.name, madeAt: track.created_at.toISOString(), url: linkUrl(d.publicUrl, link.token, lang), days: LINK_DAYS,
        unsubscribeUrl: unsubscribeUrl(d.publicUrl, d.sessionSecret, u.id, kind), free, variant, plays: track.plays ?? 0,
        // day 7 only: a friend's version of this track waits for the maker's answer (pass the track)
        sentBack: kind === 'day7' ? await versionsSentBack(db, track.id).catch(() => 0) : 0,
      };
      const logKind = `comeback_${kind}`;
      const r = await d.mailer.sendRendered(u.id, logKind, '', (l) => renderComeback(kind, data, l));
      if (r === 'sent') {
        const p = await db.query<{ provider_id: string | null }>(`select provider_id from email_log where user_id = $1 and kind = $2 and period_key = ''`, [u.id, logKind]);
        await end('sent', null, { variant, linkId: link.id, providerId: p.rows[0]?.provider_id ?? null });
        out.sent[kind] += 1;
      } else {
        // no mail tells the person of the version: it does not stay in their track
        await takeBack();
        await end(r === 'skipped' ? 'skipped' : 'failed', r, { variant, linkId: link.id });
        out.failed += 1;
      }
    } catch (e) {
      out.failed += 1;
      log.warn('come-back mail failed', { kind, err: e });
      if (held) await db.query('update comeback_mail set version_cost_usd = 0 where id = $1', [id]).catch(() => {});
      await takeBack().catch((err) => log.warn('could not take the unsent version back out', { err }));
      await end('failed', (e as Error).message || String(e)).catch(() => {});
    }
  }
  if (mails) log.info('come-back mails', { ...out.sent, versions: out.versions, failed: out.failed });
  return out;
}
