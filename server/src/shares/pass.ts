// "Pass the track" (migration 063). A friend changes a shared track on its page and sends it back; the maker hears
// the friend's version against their own and keeps one.
//
// The friend's side, by taps (no AI, $0): the page sends only TAPS (muted parts, swapped sounds, tempo:
// @shawarma/shared taps.ts), never code. The server makes the code from the shared track and the taps itself
// (applyTaps), checks that it plays (the check service's inspect, the check an AI change must pass), and only then
// stores it as the visitor's version. So the code that later runs in the maker's browser is the maker's own track
// with a few known rewrites, whoever sent the request.
//
// ONE version per visitor per shared track, by taps or by words (the typed AI change of demo/shareChange.ts), whichever
// is sent first: both write the same row (share_versions' unique pair), and a row with code is never written again.
//
// The maker's side: the versions of their track still on offer (made, not taken down by the operator, not reported
// by anyone, not answered yet), newest first, OFFER_MAX at most. "Keep theirs" saves the friend's code as a new
// version of the maker's track through the store's normal version path (History can restore the one before); "Keep
// mine" and "Report" take it off the list. The friend's version itself stays where it is, at its own address.
// What the maker is given of a friend: the code, the taps, and a public name only when the friend was signed in and
// has one. Never the words a friend typed (`request`).
import { applyTaps, cleanTaps, type Taps } from '@shawarma/shared';
import type { RateRule } from '../auth/limits';
import type { Queryable } from '../db';
import { log } from '../log';
import type { ProjectStore } from '../projects/store';
import type { VersionMeta } from '@shawarma/shared';
import { LIVE_SHARE, REPORT_REASON_MAX } from './shares';
import { VERSION_ID } from './versions';

/** Versions sent back by taps: per visitor (over all tracks), per address and per shared track, a day. Taps cost no money, but each one sent is a line in the maker's chat. */
export const TAP_SENDS_PER_VISITOR: RateRule = { limit: 5, windowSec: 24 * 3600 };
export const TAP_SENDS_PER_IP: RateRule = { limit: 10, windowSec: 24 * 3600 };
export const TAP_SENDS_PER_SHARE: RateRule = { limit: 20, windowSec: 24 * 3600 };
/** The pre-flight check of a tapped track, for browsers that need one before playing: per address, and from everyone. */
export const TAP_PRECHECK_IP_RULE: RateRule = { limit: 120, windowSec: 10 * 60 };
export const TAP_PRECHECK_ALL_RULE: RateRule = { limit: 600, windowSec: 10 * 60 };
/** The most versions the maker is shown for one track (the newest). */
export const OFFER_MAX = 5;
/** The message of the version "Keep theirs" saves (the app shows it in the page's language, history/HistoryTab.tsx). */
export const FRIEND_VERSION_MESSAGE = "a friend's version";

export type PassDecision = 'mine' | 'theirs' | 'reported';

/** The shared track with a friend's taps: the taps as the track takes them and the code they make; null when they do not fit it. */
export function tappedTrack(shareCode: string, raw: unknown): { taps: Taps; code: string } | null {
  const taps = cleanTaps(shareCode, raw);
  if (!taps) return null;
  const code = applyTaps(shareCode, taps);
  // taps that change nothing are not a version
  return code === null || code === shareCode ? null : { taps, code };
}

/**
 * Stores a visitor's version made by taps: a new row, or the code written onto this visitor's row that has none yet
 * (a typed change that failed). Null when the visitor has a version already, or the share is not public or not open
 * to changes any more: nothing is written then. Two tabs sending at the same moment: one writes.
 */
export async function saveTapVersion(db: Queryable, v: {
  id: string; shareId: string; visitorId: string; userId: string | null; taps: Taps; code: string; baseCode: string; now: Date;
}): Promise<string | null> {
  const r = await db.query<{ id: string }>(
    `insert into share_versions (id, share_id, visitor_id, user_id, request, chip, code, base_code, base_updated_at, tries, created_at, made_at, taps)
     select $1, s.id, $3, $4::uuid, '', null, $5, s.code, s.updated_at, 0, $7::timestamptz, $7::timestamptz, $6::jsonb
       from shares s where s.id = $2 and s.remix and s.code = $8 and ${LIVE_SHARE}
     on conflict (share_id, visitor_id) do update
       set code = excluded.code, made_at = excluded.made_at, taps = excluded.taps, request = '', chip = null,
           base_code = excluded.base_code, base_updated_at = excluded.base_updated_at, user_id = coalesce(excluded.user_id, share_versions.user_id)
       where share_versions.code is null
     returning id`,
    [v.id, v.shareId, v.visitorId, v.userId, v.code, JSON.stringify(v.taps), v.now, v.baseCode],
  );
  return r.rows[0]?.id ?? null;
}

/**
 * Tells the maker that a friend sent a version back. In the app: the version is on the maker's list from here (the
 * line in the track's chat, the dot in My tracks), and the row says when (`notified_at`). By mail: no mail of its own
 * (no new mail kind); the come-back machine's day-7 mail, when it is on and due for this maker anyway, adds one line
 * from the versions marked here (versionsSentBack below). A push of a later release hooks in HERE: it gets who to
 * tell and about what, once (null when the maker was told already, or the version is not one to tell about).
 */
export async function notifyOwnerOfVersion(db: Queryable, versionId: string, now = new Date()): Promise<{ ownerId: string; shareId: string; projectId: string; versionId: string } | null> {
  const r = await db.query<{ owner_id: string; share_id: string; project_id: string }>(
    `update share_versions v set notified_at = $2 from shares s
      where v.id = $1 and s.id = v.share_id and v.code is not null and v.notified_at is null and v.taken_down_at is null and ${LIVE_SHARE}
      returning s.owner_id, v.share_id, s.project_id`,
    [versionId, now],
  );
  const row = r.rows[0];
  if (!row) return null;
  const told = { ownerId: row.owner_id, shareId: row.share_id, projectId: row.project_id, versionId };
  // the push message "Your track was changed" (push/service.ts friendChanged), when push is on: never holds up the friend
  if (versionListener) {
    const fn = versionListener;
    void Promise.resolve().then(() => fn(told)).catch((e) => log.warn('push (friend) failed', { err: e }));
  }
  return told;
}

type VersionListener = (v: { ownerId: string; shareId: string; projectId: string; versionId: string }) => unknown;
let versionListener: VersionListener | null = null;
/** Who else hears of a version the maker was told about (createApp sets it, null: nobody). */
export function onOwnerNotified(fn: VersionListener | null): void { versionListener = fn; }

/**
 * The come-back machine's day-7 mail (email/comeback.ts) says "a friend changed it and sent a version back" from
 * this: how many friends' versions of the track (by its project id) the maker was told about above and can still
 * answer in the app. 0: the mail leaves the line out. A version answered, reported or taken down is not counted, so
 * the mail never names something its button would not show.
 */
export async function versionsSentBack(db: Queryable, projectId: string): Promise<number> {
  const r = await db.query<{ n: number }>(
    `select count(*)::int as n from share_versions v join shares s on s.id = v.share_id
      where s.project_id = $1 and v.notified_at is not null and ${ON_OFFER}`, [projectId]);
  return r.rows[0]?.n ?? 0;
}

/** A friend's version as the maker's app gets it. */
export interface OfferedVersion {
  id: string;
  madeAt: string;
  /** The friend's version, and the shared track it was made from. */
  code: string;
  baseCode: string;
  /** The taps that made it; null: a change typed in words. */
  taps: Taps | null;
  /** The friend's public name, only when they were signed in and have one. */
  by: string | null;
  seen: boolean;
}

/** What makes a friend's version one the maker is shown: made, not taken down, not reported, not answered; its share public. */
export const ON_OFFER = `v.code is not null and v.made_at is not null and v.taken_down_at is null and v.reports = 0 and v.decision is null and ${LIVE_SHARE}`;
const OWNED = 'p.owner_id = $1 and p.slug = $2 and p.trashed_at is null';

interface OfferRow { id: string; made_at: Date; code: string; base_code: string; taps: unknown; by: string | null; seen_at: Date | null }
const offered = (r: OfferRow): OfferedVersion => ({
  id: r.id, madeAt: r.made_at.toISOString(), code: r.code, baseCode: r.base_code,
  // the taps are read again against the track they were made from: only what that track offers ever leaves here
  taps: r.taps ? cleanTaps(r.base_code, r.taps) : null,
  by: r.by, seen: Boolean(r.seen_at),
});

/** The friends' versions of the maker's track that are on offer, newest first (OFFER_MAX at most), and how many more there are. */
export async function offeredVersions(db: Queryable, owner: string, slug: string): Promise<{ versions: OfferedVersion[]; more: number }> {
  const r = await db.query<OfferRow & { total: number }>(
    `select v.id, v.made_at, v.code, v.base_code, v.taps, v.seen_at, count(*) over ()::int as total,
            (select u.nickname from users u where u.id = v.user_id and u.suspended_at is null and u.deleted_at is null) as by
       from share_versions v join shares s on s.id = v.share_id join projects p on p.id = s.project_id
      where ${OWNED} and ${ON_OFFER}
      order by v.made_at desc, v.id limit ${OFFER_MAX}`,
    [owner, slug],
  );
  return { versions: r.rows.map(offered), more: Math.max(0, (r.rows[0]?.total ?? 0) - r.rows.length) };
}

/** The maker saw these in the track's chat: the dot in My tracks goes. */
export async function markSeen(db: Queryable, owner: string, slug: string, ids: readonly string[], now = new Date()): Promise<void> {
  const clean = ids.filter((id) => VERSION_ID.test(id)).slice(0, 50);
  if (!clean.length) return;
  await db.query(
    `update share_versions v set seen_at = $4 from shares s join projects p on p.id = s.project_id
      where v.share_id = s.id and ${OWNED} and v.id = any($3::text[]) and v.seen_at is null`,
    [owner, slug, clean, now],
  );
}

/** For the dot in My tracks: the maker's tracks (by slug) with versions on offer they have not seen, and how many. */
export async function unseenByTrack(db: Queryable, owner: string): Promise<Record<string, number>> {
  const r = await db.query<{ slug: string; n: number }>(
    `select p.slug, count(*)::int as n
       from share_versions v join shares s on s.id = v.share_id join projects p on p.id = s.project_id
      where p.owner_id = $1 and p.trashed_at is null and v.seen_at is null and ${ON_OFFER}
      group by p.slug`,
    [owner],
  );
  return Object.fromEntries(r.rows.map((x) => [x.slug, x.n]));
}

/**
 * Takes the maker's answer for one version on offer, once: the row is claimed first, so two tabs (or a second tap)
 * cannot both answer. Null when it is not on offer (answered, hidden, gone, or not this maker's).
 */
async function claim(db: Queryable, owner: string, slug: string, id: string, decision: PassDecision, now: Date): Promise<{ code: string; shareId: string } | null> {
  if (!VERSION_ID.test(id)) return null;
  const r = await db.query<{ code: string; share_id: string }>(
    `update share_versions v set decision = $4, decided_at = $5, seen_at = coalesce(v.seen_at, $5) from shares s join projects p on p.id = s.project_id
      where v.id = $3 and v.share_id = s.id and ${OWNED} and ${ON_OFFER}
      returning v.code, v.share_id`,
    [owner, slug, id, decision, now],
  );
  return r.rows[0] ? { code: r.rows[0].code, shareId: r.rows[0].share_id } : null;
}

/** "Keep mine": the version leaves the maker's list. The friend's version stays at its address. */
export async function keepMine(db: Queryable, owner: string, slug: string, id: string, now = new Date()): Promise<boolean> {
  return Boolean(await claim(db, owner, slug, id, 'mine', now));
}

/**
 * "Keep theirs": the friend's code becomes a new version of the maker's track, through the store's normal version
 * path (saveVersionChecked: the stale check, the version list, History). No AI is called, so no free change is used.
 * A save that fails (the track was saved somewhere else meanwhile) gives the answer back: the version is on offer again.
 */
export async function keepTheirs(db: Queryable, store: ProjectStore, owner: string, slug: string, id: string, baseVersionId: string | null | undefined, now = new Date()):
Promise<{ version: VersionMeta; previousVersionId: string | null; code: string } | null> {
  const claimed = await claim(db, owner, slug, id, 'theirs', now);
  if (!claimed) return null;
  try {
    const { previousVersionId, ...version } = await store.saveVersionChecked(owner, slug, claimed.code, 'manual', FRIEND_VERSION_MESSAGE, baseVersionId);
    return { version, previousVersionId, code: claimed.code };
  } catch (e) {
    await db.query(`update share_versions set decision = null, decided_at = null where id = $1 and decision = 'theirs'`, [id]);
    throw e;
  }
}

/** The maker reports a version: it leaves their list, and the operator gets it with the track's other reports. */
export async function reportByOwner(db: Queryable, owner: string, slug: string, id: string, reason: string, now = new Date()): Promise<string | null> {
  const claimed = await claim(db, owner, slug, id, 'reported', now);
  if (!claimed) return null;
  await db.query('insert into share_reports (share_id, version_id, reason) values ($1, $2, $3)',
    [claimed.shareId, id, `[version ${id}, by the maker] ${reason.trim().slice(0, REPORT_REASON_MAX) || '(no reason given)'}`.slice(0, REPORT_REASON_MAX + 40)]);
  await db.query('update share_versions set reports = reports + 1 where id = $1', [id]);
  await db.query('update shares set reports = reports + 1 where id = $1', [claimed.shareId]);
  // the same visitor's other versions that wait on this maker's tracks leave the maker's lists too (one visitor has
  // one version per track, so these are versions of the maker's other tracks). They are not reported and stay at
  // their own addresses; nothing of another maker's is touched
  await db.query(
    `update share_versions v set decision = 'reported', decided_at = $3, seen_at = coalesce(v.seen_at, $3)
       from shares s
      where v.share_id = s.id and s.owner_id = $1 and v.id <> $2 and v.decision is null and v.code is not null
        and v.visitor_id = (select visitor_id from share_versions where id = $2)`,
    [owner, id, now]);
  return claimed.shareId;
}
