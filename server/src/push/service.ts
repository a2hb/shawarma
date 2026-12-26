// Push messages about your track (migration 074). Opt-in only: the app asks once, the browser asks for its
// permission only after the person taps yes, and only then does a subscription reach us (push/routes.ts). Off unless
// the VAPID keys are set (push/config.ts).
//
// WHAT is sent: only two real events, never anything else (no marketing, no reminders with no news):
//   friend   a friend changed your track and sent it back (shares/pass.ts notifyOwnerOfVersion calls friendChanged).
//            Words: the track's name (yours) and, only when the friend was signed in and has a public nickname, that
//            nickname; never the friend's words, never anyone's real name. Tapping it opens the track, where their
//            version waits.
//   free     your free changes are back (Free's week renews on Monday 00:00 UTC, billing/plans.ts freeWeekOf): only to
//            a person on Free who used ALL of last week's free changes and has not opened the app since the renewal,
//            once per week, within FREE_BACK_HOURS of the renewal. Run from the hourly scan (runFreeBack).
// LIMITS: at most MAX_PER_WEEK messages per person in any 7 days, all kinds together; one per event (the ledger row in
//   push_events is written before the message goes, so two servers in a deploy, or a retry, never send it twice); the
//   Settings switch per kind; quiet hours (allowedNow): 08:00 to 22:00 in the device's time zone, else in the account's
//   last known zone (another of its devices), else 09:00 to 18:00 at UTC+3. A friend's version that arrives in the quiet
//   hours waits: the hourly scan sends it later (within FRIEND_WAIT_HOURS), from the stored versions themselves.
// WHERE to: every subscribed device of the person. A device the push service no longer knows (404/410) is deleted.
//   Only the push services of the browsers themselves are ever called (PUSH_HOSTS): an endpoint anywhere else is
//   refused when it is stored and again before a send, so a subscription can never make this server call another host.
import { freeWeekOf, FREE_TASTE } from '../billing/plans';
import { effectivePlan, readSubscription } from '../billing/allowance';
import { tx, type Db, type Queryable } from '../db';
import { langOf } from '../i18n';
import { log } from '../log';
import type { Lang } from '@shawarma/shared';
import { pushOn, type PushConfig } from './config';
import { setting } from '../appSettings/store';
import { encryptPayload, vapidAuthorization } from './webpush';

export type PushKind = 'friend' | 'free';
export const PUSH_KINDS: readonly PushKind[] = ['friend', 'free'];
/** At most this many push messages per person in any 7 days, all kinds together. */
export const MAX_PER_WEEK = 2;
/** The free-changes message goes only this long after the Monday renewal. */
export const FREE_BACK_HOURS = 36;
/** A friend's version that waited for the quiet hours to end is still sent this long after it arrived; later, not. */
export const FRIEND_WAIT_HOURS = 24;
/** Devices per account: a new one past this replaces the one seen longest ago. */
export const MAX_DEVICES = 10;
/** How long one push request may take. */
export const SEND_TIMEOUT_MS = 10_000;
/** How long the push service keeps a message for a device that is off (seconds). */
export const MESSAGE_TTL_SEC = 2 * 24 * 3600;

const HOUR = 3600e3;
const DAY = 24 * HOUR;

/** The push services of the browsers (Chrome/Android/Opera/Samsung: Google; Safari/iPhone: Apple; Firefox: Mozilla; Edge: Microsoft). */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/,
  /^web\.push\.apple\.com$/, /^[a-z0-9-]+\.push\.apple\.com$/,
  /^updates\.push\.services\.mozilla\.com$/, /^push\.services\.mozilla\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/,
];

/** An endpoint we may store and call: https, a browser's push service, no port, no user name, at most 1024 characters. */
export function pushEndpointAllowed(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== 'string' || endpoint.length > 1024) return false;
  let u: URL;
  try { u = new URL(endpoint); } catch { return false; }
  return u.protocol === 'https:' && !u.port && !u.username && !u.password && PUSH_HOSTS.some((h) => h.test(u.hostname));
}

/** The browser family from a user agent, in one word (stored with the subscription; nothing more of the user agent is kept). */
export function uaFamily(ua: string | undefined): 'chrome' | 'safari' | 'firefox' | 'edge' | 'samsung' | 'other' {
  const s = ua ?? '';
  if (/Edg(e|A|iOS)?\//.test(s)) return 'edge';
  if (/SamsungBrowser\//.test(s)) return 'samsung';
  if (/Firefox\/|FxiOS\//.test(s)) return 'firefox';
  if (/Chrome\/|CriOS\/|Chromium\//.test(s)) return 'chrome';
  if (/Safari\//.test(s)) return 'safari';
  return 'other';
}

/** An IANA time zone the runtime knows (from the browser's Intl), else null. */
export function cleanZone(zone: unknown): string | null {
  if (typeof zone !== 'string' || !zone || zone.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(zone)) return null;
  try { new Intl.DateTimeFormat('en', { timeZone: zone }); return zone; } catch { return null; }
}

const hourIn = (now: Date, zone: string) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: 'numeric', hourCycle: 'h23' }).format(now));

/** Whether a message may go now: 08:00 to 22:00 in `zone`; with no zone known, 09:00 to 18:00 at UTC+3. */
export function allowedNow(now: Date, zone: string | null): boolean {
  if (zone) {
    const h = hourIn(now, zone);
    return h >= 8 && h < 22;
  }
  const h = (now.getUTCHours() + 3) % 24;
  return h >= 9 && h < 18;
}

/** A message as the worker shows it (public/sw.js): its words, the page a tap opens, the ledger row (the tap counts it). */
export interface PushMessage { title: string; body: string; url: string; tag: string; lang: Lang; id?: number }

const WORDS: Record<Lang, { friend: (name: string, by: string | null) => { title: string; body: string }; free: (name: string | null, n: number) => { title: string; body: string } }> = {
  en: {
    friend: (name, by) => ({ title: 'Your track was changed', body: `${by ?? 'A friend'} changed “${name}” and sent it back. Hear before and after.` }),
    free: (name, n) => ({ title: `Your ${n} free changes are back`, body: name ? `Open “${name}” and make the next change.` : 'Open Shawarma and make the next change.' }),
  },
  ar: {
    friend: (name, by) => ({ title: 'لحنك تعدّل', body: `${by ?? 'صديق'} عدّل «${name}» ورجّعه لك. اسمع قبل وبعد.` }),
    free: (name, n) => ({ title: `رجعت تعديلاتك المجانية الـ${n}`, body: name ? `افتح «${name}» وسوّ التعديل الجاي.` : 'افتح شاورما وسوّ التعديل الجاي.' }),
  },
};

/** The words of a message: the person's own track name, and a friend's public nickname only when there is one. */
export function messageWords(lang: Lang, kind: PushKind, o: { name: string | null; by?: string | null }): { title: string; body: string } {
  const w = WORDS[lang] ?? WORDS.en;
  const name = o.name ? o.name.slice(0, 60) : null;
  return kind === 'friend' ? w.friend(name ?? '', o.by ? o.by.slice(0, 40) : null) : w.free(name, FREE_TASTE.replies);
}

/** The page a tap opens: the track in the person's language (the app's /open?song=, projects/openLink.ts). */
export const trackUrl = (lang: Lang, slug: string | null) =>
  `${lang === 'ar' ? '/ar' : ''}${slug ? `/open?song=${encodeURIComponent(slug)}` : '/'}`;

export interface PushDeps {
  db: Db;
  config: PushConfig;
  now(): Date;
  /** The push request (tests give a fake). */
  fetch?: typeof fetch;
}

export interface SubscriptionInput { endpoint: string; keys: { p256dh: string; auth: string }; timeZone?: string | null }

type SendResult = { claimed: false; why: 'off' | 'switch' | 'devices' | 'quiet' | 'week' | 'sent' } | { claimed: true; id: number; devices: number };

export class PushService {
  constructor(private readonly deps: PushDeps) {}
  /** Keys set, the worker not switched off, and the switch on (Admin, Settings: Push messages). */
  get on(): boolean { return pushOn(this.deps.config) && setting('pushMessages'); }
  get publicKey(): string | null { return this.on ? this.deps.config.keys!.publicKey : null; }

  /**
   * Stores (or refreshes) this device's subscription for `userId`, tied to the session that sent it. A device already
   * stored under another account moves to this one only when the request proves it holds that subscription: the same
   * two keys as stored. Anyone else who knows the address is refused ('taken'), and nothing changes.
   */
  async save(userId: string, sub: SubscriptionInput, meta: { userAgent?: string; sessionHash?: Buffer | null }): Promise<'saved' | 'taken'> {
    const zone = cleanZone(sub.timeZone);
    return tx(this.deps.db, async (q) => {
      const had = (await q.query<{ user_id: string; p256dh: string; auth: string }>(
        'select user_id, p256dh, auth from push_subscriptions where endpoint = $1 for update', [sub.endpoint])).rows[0];
      if (had && had.user_id !== userId && (had.p256dh !== sub.keys.p256dh || had.auth !== sub.keys.auth)) return 'taken' as const;
      await q.query(
        `insert into push_subscriptions (user_id, endpoint, p256dh, auth, ua_family, time_zone, session_hash, created_at, seen_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $8)
         on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
           ua_family = excluded.ua_family, time_zone = coalesce(excluded.time_zone, push_subscriptions.time_zone),
           session_hash = coalesce(excluded.session_hash, push_subscriptions.session_hash), seen_at = excluded.seen_at,
           created_at = case when push_subscriptions.user_id = excluded.user_id then push_subscriptions.created_at else excluded.created_at end`,
        [userId, sub.endpoint, sub.keys.p256dh, sub.keys.auth, uaFamily(meta.userAgent), zone, meta.sessionHash ?? null, this.deps.now()]);
      // the devices seen longest ago go past MAX_DEVICES
      await q.query(
        `delete from push_subscriptions where id in (
           select id from push_subscriptions where user_id = $1 order by seen_at desc, id desc offset ${MAX_DEVICES})`, [userId]);
      return 'saved' as const;
    });
  }

  /** "Turn off on this device" (or the browser unsubscribed): the one subscription goes. */
  async remove(userId: string, endpoint: string): Promise<boolean> {
    const n = (await this.deps.db.query('delete from push_subscriptions where user_id = $1 and endpoint = $2', [userId, endpoint])).rowCount ?? 0;
    if (n) await this.offEvent(userId, 'device');
    return n > 0;
  }

  async prefs(userId: string): Promise<{ friend: boolean; free: boolean }> {
    const r = await this.deps.db.query<{ push_friend: boolean; push_free: boolean }>('select push_friend, push_free from users where id = $1', [userId]);
    return { friend: r.rows[0]?.push_friend ?? true, free: r.rows[0]?.push_free ?? true };
  }

  async setPrefs(userId: string, next: Partial<Record<PushKind, boolean>>): Promise<{ friend: boolean; free: boolean }> {
    const before = await this.prefs(userId);
    await this.deps.db.query('update users set push_friend = coalesce($2, push_friend), push_free = coalesce($3, push_free) where id = $1',
      [userId, next.friend ?? null, next.free ?? null]);
    for (const k of PUSH_KINDS) if (before[k] && next[k] === false) await this.offEvent(userId, k);
    return this.prefs(userId);
  }

  /** This account's devices, for Settings ("this device": the one whose endpoint the page has). No keys. */
  async devices(userId: string): Promise<{ endpoint: string; family: string; createdAt: string }[]> {
    const r = await this.deps.db.query<{ endpoint: string; ua_family: string; created_at: Date }>(
      'select endpoint, ua_family, created_at from push_subscriptions where user_id = $1 order by seen_at desc', [userId]);
    return r.rows.map((x) => ({ endpoint: x.endpoint, family: x.ua_family, createdAt: x.created_at.toISOString() }));
  }

  /** The tap on a notification (the worker tells us): the only thing recorded about a message after it went. */
  async opened(userId: string, id: number): Promise<void> {
    if (!Number.isSafeInteger(id) || id <= 0) return;
    await this.deps.db.query(`update push_events set opened_at = $3 where id = $1 and user_id = $2 and event = 'sent' and opened_at is null`, [id, userId, this.deps.now()]);
  }

  private async offEvent(userId: string, kind: 'friend' | 'free' | 'device' | 'gone'): Promise<void> {
    await this.deps.db.query(`insert into push_events (user_id, event, kind, created_at) values ($1, 'off', $2, $3)`, [userId, kind, this.deps.now()]);
  }

  /**
   * Sends one message about one event to every device of `userId`, once: the person's switch for the kind, the quiet
   * hours, MAX_PER_WEEK and the once-only ledger are all checked inside one lock per person, so two at once can't both pass.
   */
  async sendOnce(userId: string, kind: PushKind, ref: string, make: (lang: Lang) => Promise<{ name: string | null; by?: string | null; slug: string | null } | null>): Promise<SendResult> {
    if (!this.on) return { claimed: false, why: 'off' };
    const now = this.deps.now();
    const lang = langOf((await this.deps.db.query<{ lang: string | null }>('select lang from users where id = $1', [userId])).rows[0]?.lang);
    // what it is about, first: an event that is no longer true (the version was answered) takes no place in the week
    const about = await make(lang);
    if (!about) return { claimed: false, why: 'sent' };
    const claim = await tx(this.deps.db, async (q) => {
      await q.query(`select pg_advisory_xact_lock(hashtext('push:' || $1::text))`, [userId]);
      const u = (await q.query<{ push_friend: boolean; push_free: boolean }>(
        'select push_friend, push_free from users where id = $1 and suspended_at is null', [userId])).rows[0];
      if (!u || !(kind === 'friend' ? u.push_friend : u.push_free)) return { why: 'switch' as const };
      // only devices whose session is still live (an expired one not swept yet gets nothing)
      const subs = (await q.query<{ time_zone: string | null }>(
        `select time_zone from push_subscriptions p where user_id = $1 and exists (select 1 from sessions x where x.id_hash = p.session_hash and x.user_id = p.user_id and x.expires_at > $2) order by seen_at desc, id desc`, [userId, now])).rows;
      if (!subs.length) return { why: 'devices' as const };
      // the device seen last decides; with no zone there, the account's last known zone (another device of it)
      const zone = cleanZone(subs[0].time_zone) ?? cleanZone(subs.find((s) => s.time_zone)?.time_zone);
      if (!allowedNow(now, zone)) return { why: 'quiet' as const };
      const week = (await q.query<{ n: number }>(
        `select count(*)::int as n from push_events where user_id = $1 and event = 'sent' and created_at > $2`, [userId, new Date(now.getTime() - 7 * DAY)])).rows[0].n;
      if (week >= MAX_PER_WEEK) return { why: 'week' as const };
      const row = await q.query<{ id: number }>(
        `insert into push_events (user_id, event, kind, ref, created_at) values ($1, 'sent', $2, $3, $4)
         on conflict (user_id, kind, ref) where event = 'sent' do nothing returning id`, [userId, kind, ref, now]);
      if (!row.rows[0]) return { why: 'sent' as const };
      return { id: Number(row.rows[0].id) };
    });
    if ('why' in claim) return { claimed: false, why: claim.why! };
    const msg: PushMessage = { ...messageWords(lang, kind, about), url: trackUrl(lang, about.slug), tag: kind, lang, id: claim.id };
    const devices = await this.deliver(userId, msg);
    await this.deps.db.query('update push_events set devices = $2 where id = $1', [claim.id, devices]);
    return { claimed: true, id: claim.id, devices };
  }

  /** The message to each device of `userId`; returns how many took it. A device the push service says is gone is deleted. */
  async deliver(userId: string, msg: PushMessage): Promise<number> {
    const keys = this.deps.config.keys;
    if (!keys) return 0;
    const subs = (await this.deps.db.query<{ id: number; endpoint: string; p256dh: string; auth: string }>(
      `select id, endpoint, p256dh, auth from push_subscriptions p where user_id = $1 and exists (select 1 from sessions x where x.id_hash = p.session_hash and x.user_id = p.user_id and x.expires_at > $2)`, [userId, this.deps.now()])).rows;
    const body = Buffer.from(JSON.stringify(msg));
    const f = this.deps.fetch ?? fetch;
    let ok = 0;
    for (const s of subs) {
      if (!pushEndpointAllowed(s.endpoint)) { await this.drop(userId, s.id); continue; }
      try {
        const res = await f(s.endpoint, {
          method: 'POST',
          headers: {
            TTL: String(MESSAGE_TTL_SEC), Urgency: 'normal', 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
            Authorization: vapidAuthorization(s.endpoint, keys, this.deps.config.subject, this.deps.now()),
          },
          body: new Uint8Array(encryptPayload(body, { p256dh: s.p256dh, auth: s.auth })),
          redirect: 'error',
          signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
        });
        if (res.status === 404 || res.status === 410) { await this.drop(userId, s.id); continue; }
        if (res.ok) {
          ok += 1;
          await this.deps.db.query('update push_subscriptions set last_ok_at = $2 where id = $1', [s.id, this.deps.now()]);
        } else {
          log.warn('push not taken', { status: res.status, family: new URL(s.endpoint).hostname });
        }
      } catch (e) {
        log.warn('push failed', { err: e, host: new URL(s.endpoint).hostname });
      }
    }
    return ok;
  }

  private async drop(userId: string, id: number): Promise<void> {
    const n = (await this.deps.db.query('delete from push_subscriptions where id = $1', [id])).rowCount ?? 0;
    if (n) await this.offEvent(userId, 'gone');
  }

  /** A friend sent a version of the owner's track back (shares/pass.ts notifyOwnerOfVersion). Quiet hours: the hourly scan sends it later. */
  async friendChanged(v: { ownerId: string; versionId: string }): Promise<SendResult> {
    const run = this.sendOnce(v.ownerId, 'friend', v.versionId, () => friendAbout(this.deps.db, v.versionId));
    this.running.add(run);
    try { return await run; } finally { this.running.delete(run); }
  }

  /** Resolves once every friend's message that is being sent now has finished (tests wait on this, never on a fixed time). */
  async idle(): Promise<void> {
    while (this.running.size) await Promise.allSettled([...this.running]);
  }
  private readonly running = new Set<Promise<SendResult>>();

  /**
   * The hourly scan: friends' versions that waited for the quiet hours (or a busy week) and are still on offer, then
   * the free-changes message of this week. Returns how many messages went.
   */
  async runHourly(): Promise<{ friend: number; free: number }> {
    // devices whose session ended by expiry (or that never had one): their subscription goes, push on or off
    await this.sweepEndedSessions();
    if (!this.on) return { friend: 0, free: 0 };
    const now = this.deps.now();
    let friend = 0;
    const waiting = await this.deps.db.query<{ id: string; owner_id: string }>(
      `select v.id, s.owner_id from share_versions v join shares s on s.id = v.share_id
        where v.notified_at > $1 and v.decision is null and v.taken_down_at is null and v.reports = 0
          and exists (select 1 from push_subscriptions p where p.user_id = s.owner_id)
          and not exists (select 1 from push_events e where e.user_id = s.owner_id and e.event = 'sent' and e.kind = 'friend' and e.ref = v.id)
        order by v.notified_at limit 200`, [new Date(now.getTime() - FRIEND_WAIT_HOURS * HOUR)]);
    for (const w of waiting.rows) {
      const r = await this.sendOnce(w.owner_id, 'friend', w.id, () => friendAbout(this.deps.db, w.id)).catch((e) => { log.warn('push (friend) failed', { err: e }); return null; });
      if (r?.claimed) friend += 1;
    }
    return { friend, free: await this.runFreeBack() };
  }

  /** Deletes the subscriptions whose session is gone or expired. Returns how many went. */
  async sweepEndedSessions(): Promise<number> {
    const r = await this.deps.db.query(
      `delete from push_subscriptions p where not exists (
         select 1 from sessions x where x.id_hash = p.session_hash and x.user_id = p.user_id and x.expires_at > $1)`, [this.deps.now()]);
    return r.rowCount ?? 0;
  }

  /** "Your free changes are back": see the top of this file for who gets it. */
  async runFreeBack(): Promise<number> {
    if (!this.on) return 0;
    const now = this.deps.now();
    const week = freeWeekOf(now);
    if (now.getTime() - week.start.getTime() > FREE_BACK_HOURS * HOUR) return 0;
    const last = freeWeekOf(new Date(week.start.getTime() - DAY)).key;
    const r = await this.deps.db.query<{ id: string }>(
      `select u.id from users u
        where u.push_free and u.suspended_at is null
          and u.free_taste_week = $1::date and u.free_taste_replies >= $2
          and exists (select 1 from push_subscriptions p where p.user_id = u.id)
          and not exists (select 1 from push_subscriptions p where p.user_id = u.id and p.seen_at >= $3)
          and not exists (select 1 from sessions s where s.user_id = u.id and s.last_seen_at >= $3)
          and not exists (select 1 from push_events e where e.user_id = u.id and e.event = 'sent' and e.kind = 'free' and e.ref = $4)
        limit 500`, [last, FREE_TASTE.replies, week.start, week.key]);
    let sent = 0;
    for (const { id } of r.rows) {
      // Free only (a trial, a paid plan or a grant has no weekly free changes)
      if (effectivePlan(await readSubscription(this.deps.db, id), now) !== 'free') continue;
      const res = await this.sendOnce(id, 'free', week.key, () => lastTrack(this.deps.db, id)).catch((e) => { log.warn('push (free) failed', { err: e }); return null; });
      if (res?.claimed) sent += 1;
    }
    return sent;
  }

  /** The admin's Push block (Week 2 tab). */
  async report(): Promise<PushReport> {
    const c = this.deps.config;
    const q = this.deps.db;
    const [subs, sent, off] = await Promise.all([
      q.query<{ devices: number; people: number }>('select count(*)::int as devices, count(distinct user_id)::int as people from push_subscriptions'),
      q.query<{ kind: PushKind; sent: number; opened: number; delivered: number }>(
        `select kind, count(*)::int as sent, count(opened_at)::int as opened, count(*) filter (where devices > 0)::int as delivered
           from push_events where event = 'sent' group by kind`),
      q.query<{ kind: string; n: number }>(`select kind, count(*)::int as n from push_events where event = 'off' group by kind`),
    ]);
    const by = (k: PushKind) => sent.rows.find((x) => x.kind === k) ?? { sent: 0, opened: 0, delivered: 0 };
    const offBy = (k: string) => off.rows.find((x) => x.kind === k)?.n ?? 0;
    return {
      on: pushOn(c) && setting('pushMessages'), why: c.workerOff ? 'worker-off' : !c.keys ? 'no-keys' : setting('pushMessages') ? null : 'switch-off',
      devices: subs.rows[0].devices, people: subs.rows[0].people,
      kinds: PUSH_KINDS.map((k) => ({ kind: k, ...by(k) })),
      turnedOff: { device: offBy('device'), friend: offBy('friend'), free: offBy('free') },
      gone: offBy('gone'),
    };
  }
}

export interface PushReport {
  on: boolean;
  why: 'no-keys' | 'worker-off' | 'switch-off' | null;
  devices: number;
  people: number;
  kinds: { kind: PushKind; sent: number; delivered: number; opened: number }[];
  turnedOff: { device: number; friend: number; free: number };
  gone: number;
}

/** The friend's version: the owner's track (name, slug) and the friend's public nickname when they have one. Null when it is no longer on offer. */
async function friendAbout(db: Queryable, versionId: string): Promise<{ name: string; slug: string; by: string | null } | null> {
  const r = await db.query<{ name: string; slug: string; by: string | null }>(
    `select p.name, p.slug,
            (select nullif(u.nickname, '') from users u where u.id = v.user_id and u.suspended_at is null) as by
       from share_versions v join shares s on s.id = v.share_id join projects p on p.id = s.project_id
      where v.id = $1 and v.decision is null and v.taken_down_at is null and v.reports = 0 and p.trashed_at is null`, [versionId]);
  return r.rows[0] ?? null;
}

/** The track the person worked on last (a tap opens it); the app's home when there is none. */
async function lastTrack(db: Queryable, userId: string): Promise<{ name: string | null; slug: string | null }> {
  const r = await db.query<{ name: string; slug: string }>(
    'select name, slug from projects where owner_id = $1 and trashed_at is null order by updated_at desc limit 1', [userId]);
  return r.rows[0] ?? { name: null, slug: null };
}

/** Sign-out on one device: its subscriptions go (the session that made them). */
export async function dropPushForSession(db: Queryable, sessionHash: Buffer): Promise<void> {
  await db.query('delete from push_subscriptions where session_hash = $1', [sessionHash]);
}
