// "One track a week by email": people without an account ask on /daily or /library with
// their address only. The rules, all here:
//   ask       double opt-in. One confirmation mail per address a day, a day's cap for everyone together; the answer on the
//             page is the same for a new address, one on the list and one that may not be mailed. Not confirmed: the row
//             goes after 7 days. A bounced or complaining address is never mailed again.
//   weekly    Mondays from 05:00 UTC (the other weekly mail's hours): the daily track of the last 7 days with the most
//             plays, one "Make your own", the week's idea. No new track in the week: no mail. Once per person and week.
//   one mail  a person who also has an account and got a mail about their own track (this week's idea, or anything in the
//             last 24 hours) does not get this one; the weekly idea mail leaves out who got this one (email/weekly.ts).
//   stop      the link in every mail, signed out, one tap; the address is deleted at once and only its fingerprint stays.
//             A bounce or a spam complaint does the same (email/comebackRoutes.ts, the provider's reports).
//   switch    Settings, Messages: "Weekly track mail". Off without a mail key, or without the webhook secret (bounces
//             would never be known).
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { askQuery, dailyDayOf, ideaWeekOf, localePath, type ArabicPicks, type Lang } from '@shawarma/shared';
import type { AlertSender } from '../alerts';
import { setting } from '../appSettings/store';
import { tx, type Db, type Queryable } from '../db';
import { publicDailyById } from '../daily/store';
import { alertOnce, alertOver } from '../email/comeback';
import type { Mailer } from '../email/mailer';
import { isMailDay } from '../email/weekly';
import { langOf } from '../i18n';
import { enqueue, type JobHandlers } from '../jobs/queue';
import { log } from '../log';
import { emailFingerprint } from '../operator/emailHistory';
import { ideaForWeek } from '../week/idea';
import { renderConfirm, renderWeekTrack } from './templates';

const DAY = 24 * 3600e3;
export const CONFIRM_JOB = 'track_mail_confirm';
export const CONFIRM_PATH = '/auth/mail/confirm';
export const STOP_PATH = '/auth/mail/stop';
export const PENDING_DAYS = 7;
export const MAX_PER_RUN = 50;
const MAX_TRIES = 3;
/** Two spam complaints in 90 days that are more than 3 in 1,000 mails: no weekly mail until they are older than that. */
const COMPLAINTS_MAX = 2;
const COMPLAINT_SHARE = 0.003;

export interface TrackMailConfig { on: boolean; confirmsPerDay: number; mailsPerDay: number }
export const trackMailConfig = (env: NodeJS.ProcessEnv = process.env): TrackMailConfig =>
  ({ on: setting('trackMail', env), confirmsPerDay: setting('trackMailConfirmsPerDay', env), mailsPerDay: setting('trackMailPerDay', env) });

export interface TrackMailDeps { db: Db; mailer: Mailer; config: TrackMailConfig; publicUrl: string; sessionSecret: string; webhookSecret: string | null; now: () => Date; alert?: AlertSender }
export type AskPage = 'daily' | 'library';

export const trackMailOn = (d: Pick<TrackMailDeps, 'config' | 'mailer' | 'webhookSecret'>) => d.config.on && d.mailer.enabled && Boolean(d.webhookSecret);

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const sign = (secret: string, id: string) => createHmac('sha256', secret).update(`track-mail-stop\n${id}`).digest('base64url');
export const stopToken = (secret: string, id: string) => `${id}.${sign(secret, id)}`;
export function readStopToken(secret: string, token: string | undefined): string | null {
  const m = /^([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})$/.exec(token ?? '');
  if (!m) return null;
  return timingSafeEqual(Buffer.from(m[2]), Buffer.from(sign(secret, m[1]))) ? m[1] : null;
}

/** Takes an ask. Says nothing about the address: the caller answers the same whatever happened here. */
export async function askTrackMail(d: TrackMailDeps, address: string, lang: Lang, page: AskPage): Promise<void> {
  const now = d.now();
  await tx(d.db, async (c) => {
    // (one at a time, so the day's cap holds for everyone together)
    await c.query(`select pg_advisory_xact_lock(hashtext('track-mail-ask'))`);
    const today = (await c.query<{ n: number }>(`select count(*)::int as n from mail_subscribers where asked_at > $1`, [new Date(now.getTime() - DAY)])).rows[0].n;
    if (today >= d.config.confirmsPerDay) { log.warn('track mail: the day\'s confirmations are used up', { today }); return; }
    if ((await c.query('select 1 from operator_mail_dnc where address = $1', [address])).rowCount) return;
    const r = await c.query<{ id: string }>(
      `insert into mail_subscribers as s (address, address_hash, lang, page, created_at, asked_at) values ($1, $2, $3, $4, $5, $5)
       on conflict (address_hash) do update set address = excluded.address, lang = excluded.lang, page = excluded.page, status = 'pending', asked_at = excluded.asked_at,
         confirmed_at = null, stopped_at = null, stop_reason = null, token_hash = null
       where s.asked_at <= $6 and (s.status = 'pending' or (s.status = 'stopped' and s.stop_reason in ('unsubscribed', 'account_deleted')))
       returning id`,
      [address, emailFingerprint(address), lang, page, now, new Date(now.getTime() - DAY)]);
    if (r.rows[0]) await enqueue(c, CONFIRM_JOB, { id: r.rows[0].id });
  });
}

/** Sends the confirmation (its own job, so the page answers as fast for every address). The token is only in the mail. */
export function trackMailJobs(d: TrackMailDeps): JobHandlers {
  return {
    [CONFIRM_JOB]: async (payload: { id: string }) => {
      if (!trackMailOn(d)) return;
      const token = randomBytes(32).toString('base64url');
      const s = (await d.db.query<{ address: string; lang: string; asked_at: Date }>(
        `update mail_subscribers set token_hash = $2 where id = $1 and status = 'pending' returning address, lang, asked_at`, [String(payload?.id ?? ''), sha256(token)])).rows[0];
      if (!s) return;
      const kind = `confirm:${s.asked_at.toISOString()}`;
      // sent already for this ask (a job that ran again after a crash): not twice
      const claimed = await d.db.query(
        `insert into mail_subscriber_sends as x (subscriber_id, kind, created_at) values ($1, $2, $3)
         on conflict (subscriber_id, kind) do update set status = 'sending', attempts = x.attempts + 1 where x.status <> 'sent' and x.attempts < $4 returning 1`, [payload.id, kind, d.now(), MAX_TRIES]);
      if (!claimed.rowCount) return;
      const lang = langOf(s.lang);
      const r = await d.mailer.sendTo(s.address, renderConfirm(`${d.publicUrl.replace(/\/$/, '')}${CONFIRM_PATH}?t=${token}`, lang), `track-confirm/${sha256(token).slice(0, 40)}`);
      await d.db.query(`update mail_subscriber_sends set status = $3, provider_id = $4, sent_at = case when $3 = 'sent' then $5::timestamptz end where subscriber_id = $1 and kind = $2`,
        [payload.id, kind, r.error ? 'failed' : 'sent', r.id ?? null, d.now()]);
      if (r.error) throw new Error(`track mail confirmation not sent: ${r.error}`);
    },
  };
}

/** The ask a confirmation link belongs to (its token's hash is stored); null: no such link, or it is too old. */
export async function confirmLink(db: Queryable, token: string | undefined, now: Date): Promise<{ id: string; lang: Lang; status: string } | null> {
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const r = (await db.query<{ id: string; lang: string; status: string }>(
    `select id, lang, status from mail_subscribers where token_hash = $1 and status <> 'stopped' and (status = 'confirmed' or asked_at > $2)`, [sha256(token), new Date(now.getTime() - PENDING_DAYS * DAY)])).rows[0];
  return r ? { ...r, lang: langOf(r.lang) } : null;
}
export const confirmSubscriber = (db: Queryable, id: string, now: Date) =>
  db.query(`update mail_subscribers set status = 'confirmed', confirmed_at = $2 where id = $1 and status = 'pending'`, [id, now]);

/** Stops the mails to a person: the address goes, its fingerprint stays. */
export async function stopSubscriber(db: Queryable, id: string, reason: 'unsubscribed' | 'bounced' | 'complained' | 'account_deleted', now: Date): Promise<Lang | null> {
  const r = await db.query<{ lang: string }>(
    `update mail_subscribers set status = 'stopped', address = null, stopped_at = coalesce(stopped_at, $3),
       stop_reason = case when stop_reason in ('bounced', 'complained') then stop_reason else $2 end where id = $1 returning lang`, [id, reason, now]);
  return r.rows[0] ? langOf(r.rows[0].lang) : null;
}

/** The mail provider's report about one of these mails: the address stops at once. False: not one of these mails. */
export async function trackMailEvent(db: Queryable, providerId: string, what: 'bounced' | 'complained', now: Date): Promise<boolean> {
  const r = await db.query<{ subscriber_id: string }>(
    `update mail_subscriber_sends set complained_at = case when $2 = 'complained' then coalesce(complained_at, $3::timestamptz) else complained_at end where provider_id = $1 returning subscriber_id`, [providerId, what, now]);
  if (!r.rows[0]) return false;
  await stopSubscriber(db, r.rows[0].subscriber_id, what, now);
  return true;
}

/** An account that is deleted takes its address off this list too. */
export async function stopAddress(db: Queryable, address: string, now = new Date()): Promise<void> {
  const r = await db.query<{ id: string }>(`select id from mail_subscribers where address_hash = $1 and status <> 'stopped'`, [emailFingerprint(address)]);
  if (r.rows[0]) await stopSubscriber(db, r.rows[0].id, 'account_deleted', now);
}

/** Asks never confirmed go after 7 days, with their address. */
export async function purgePending(db: Queryable, now: Date): Promise<number> {
  return (await db.query(`delete from mail_subscribers where status = 'pending' and asked_at <= $1`, [new Date(now.getTime() - PENDING_DAYS * DAY)])).rowCount ?? 0;
}

/** The week's track: of the public daily tracks of the last 7 days, the one with the most plays (the newest of equals). */
export async function trackOfWeek(db: Queryable, now: Date) {
  const today = dailyDayOf(now);
  const r = await db.query<{ id: string }>(
    `select id from daily_tracks where state = 'passed' and day <= $1::date and day > $1::date - 7 order by plays desc, day desc limit 1`, [today]);
  return r.rows[0] ? publicDailyById(db, r.rows[0].id, now) : null;
}

/** One run of the hourly scan: the pending asks that are too old go, and on a Monday the week's mail goes out. */
export async function runTrackMail(d: TrackMailDeps, o: { signal?: AbortSignal } = {}): Promise<{ sent: number; failed: number }> {
  const out = { sent: 0, failed: 0 };
  const now = d.now();
  await purgePending(d.db, now);
  if (!trackMailOn(d) || !isMailDay(now)) return out;
  const { db } = d;
  const week = ideaWeekOf(now).key;
  const kind = `week:${week}`;
  const bad = (await db.query<{ sent: number; complained: number }>(
    `select count(*) filter (where status = 'sent')::int as sent, count(*) filter (where complained_at is not null)::int as complained from mail_subscriber_sends where created_at > $1`, [new Date(now.getTime() - 90 * DAY)])).rows[0];
  if (bad.complained >= COMPLAINTS_MAX && bad.complained / Math.max(1, bad.sent) > COMPLAINT_SHARE) {
    await alertOnce(db, 'paused:track-mail', 'complaints', async () => d.alert?.('The weekly track mail is paused: too many spam complaints in the last 90 days.', { title: 'Weekly track mail paused' }));
    return out;
  }
  await alertOver(db, 'paused:track-mail');
  const today = (await db.query<{ n: number }>(`select count(*)::int as n from mail_subscriber_sends where kind like 'week:%' and created_at > $1`, [new Date(now.getTime() - DAY)])).rows[0].n;
  const room = Math.min(MAX_PER_RUN, d.config.mailsPerDay - today);
  if (room <= 0) return out;
  const best = await trackOfWeek(db, now);
  if (!best) return out;   // no new track this week: nothing to send
  const { idea } = await ideaForWeek(db, week);
  const people = await db.query<{ id: string; address: string; lang: string }>(
    `select s.id, s.address, s.lang from mail_subscribers s
     where s.status = 'confirmed' and s.confirmed_at <= $2
       and not exists (select 1 from mail_subscriber_sends x where x.subscriber_id = s.id and x.kind = $1 and not (x.status = 'failed' and x.attempts < ${MAX_TRIES}))
       and not exists (select 1 from operator_mail_dnc n where n.address = lower(s.address))
       and not exists (select 1 from users u join comeback_mail m on m.user_id = u.id where person_address(u.email::text) = person_address(s.address)
                       and (m.kind = 'weekly:' || $3 or m.sent_at > $4))
     order by s.confirmed_at limit $5`, [kind, now, week, new Date(now.getTime() - DAY), room]);
  const base = d.publicUrl.replace(/\/$/, '');
  const utm = 'utm_source=weekly';
  for (const p of people.rows) {
    if (o.signal?.aborted) break;
    // the row first: only the server that wrote it sends; and still on the list at this moment
    const claimed = await db.query(
      `insert into mail_subscriber_sends as x (subscriber_id, kind, created_at) select id, $2, $3 from mail_subscribers where id = $1 and status = 'confirmed'
       on conflict (subscriber_id, kind) do update set status = 'sending', attempts = x.attempts + 1 where x.status = 'failed' and x.attempts < ${MAX_TRIES} returning 1`, [p.id, kind, now]);
    if (!claimed.rowCount) continue;
    const lang = langOf(p.lang);
    const ask = (words: string, arabic?: ArabicPicks) => `${base}${localePath(lang, '/')}${askQuery(words, arabic)}&${utm}`;
    const r = await d.mailer.sendTo(p.address, renderWeekTrack({
      title: best.title[lang], request: best.request[lang], plays: best.plays, idea,
      playUrl: `${base}${localePath(lang, `/daily/${best.day}`)}?${utm}`, makeUrl: ask(best.request[lang], best.arabic), ideaUrl: ask(idea[lang]),
      unsubscribeUrl: `${base}${STOP_PATH}?t=${stopToken(d.sessionSecret, p.id)}`,
    }, lang), `track-week/${p.id}/${week}`);
    await db.query(`update mail_subscriber_sends set status = $3, provider_id = coalesce($4, provider_id), sent_at = case when $3 = 'sent' then $5::timestamptz end where subscriber_id = $1 and kind = $2`,
      [p.id, kind, r.error ? 'failed' : 'sent', r.id ?? null, now]);
    if (r.error) { out.failed += 1; log.warn('weekly track mail not sent', { error: r.error }); } else out.sent += 1;
  }
  if (out.sent || out.failed) log.info('weekly track mails', { week, ...out });
  return out;
}
