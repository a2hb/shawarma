// A friend's version of a shared track (migration 062 `share_versions`). A friend who opens /s/<id> may change the
// track once with no account ("Change it and send it back"); the maker's track is never touched, and the friend's
// version is a row beside the share, with its own page /s/<id>/v/<version id>.
//  - One row per visitor (the signed `sh_visitor` cookie) per shared track: the unique pair is the rule "one free
//    change per visitor per shared track". `tries` counts the model turns started (CHANGE_TRIES at most), `code` is
//    written once. The routes, the money and the limits are demo/shareChange.ts (the home page's free-change machinery).
//  - A version is public only while its share is (LIVE_SHARE: not stopped, not taken down, maker active, project not
//    in the trash) and it was not itself taken down. "Stop sharing" deletes the versions (shares.ts stopSharing); a
//    deleted project or account takes them with the share (cascade).
//  - `request` is words a stranger typed. It is given only to the visitor who typed it and (later, the maker's
//    "pass the track" screen) to the maker: never on the public page. Whoever shows it must escape it.
//  - Version pages are never indexed.
import { cleanTaps, type Taps } from '@shawarma/shared';
import type { Queryable } from '../db';
import { numberedName, ConflictError, type ProjectStore } from '../projects/store';
import { LIVE_SHARE, remixHeader, REPORT_REASON_MAX, SHARE_ID, ShareError } from './shares';

export const VERSION_ID = /^[a-z0-9]{12}$/;
/** The longest change a friend may type (the home page's free change takes the same). */
export const VERSION_REQUEST_MAX = 200;

/** A change as it is stored: one line, no control characters, at most VERSION_REQUEST_MAX. */
export const cleanRequest = (raw: string): string =>
  raw.normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, VERSION_REQUEST_MAX);

export interface VersionRow {
  id: string; share_id: string; visitor_id: string; user_id: string | null; request: string; chip: string | null; code: string | null;
  base_code: string; base_updated_at: Date; tries: number; reports: number; created_at: Date; made_at: Date | null; taken_down_at: Date | null;
  /** Migration 063 (shares/pass.ts): the taps that made it, and the maker's answer. */
  taps?: unknown; decision?: string | null;
}

/** A friend's version as its page plays it. */
export interface PublicVersion {
  id: string;
  shareId: string;
  /** The shared track's name and maker (the version has no name of its own). */
  name: string;
  maker: string | null;
  code: string;
  madeAt: string;
  /** The cookie that made it: the routes use it to say "yours", and never send it. */
  visitorId: string;
  request: string;
  chip: string | null;
  /** Made by taps, with no AI (shares/pass.ts): what was tapped, read against the track it was made from; else null. */
  taps: Taps | null;
}

/** This visitor's row for a shared track (made or not), or null. */
export async function versionOf(db: Queryable, shareId: string, visitorId: string): Promise<VersionRow | null> {
  const r = await db.query<VersionRow>('select * from share_versions where share_id = $1 and visitor_id = $2', [shareId, visitorId]);
  return r.rows[0] ?? null;
}

/**
 * A version that can be seen: made, not taken down, its share public, and made from the track as it is shared NOW.
 * After the maker updates the shared track, a version made from the older one is not public any more (it can hold
 * what the maker took out); it stays on the maker's own list (pass.ts). Null otherwise (the page says 404).
 */
export async function publicVersion(db: Queryable, shareId: string, id: string): Promise<PublicVersion | null> {
  if (!SHARE_ID.test(shareId) || !VERSION_ID.test(id)) return null;
  const r = await db.query<VersionRow & { name: string; nickname: string | null }>(
    `select v.*, s.name, (select nickname from users u where u.id = s.owner_id) as nickname
       from share_versions v join shares s on s.id = v.share_id
      where v.id = $2 and v.share_id = $1 and v.code is not null and v.taken_down_at is null and v.base_code = s.code and ${LIVE_SHARE}`,
    [shareId, id],
  );
  const v = r.rows[0];
  if (!v || v.code === null || !v.made_at) return null;
  return { id: v.id, shareId: v.share_id, name: v.name, maker: v.nickname, code: v.code, madeAt: v.made_at.toISOString(), visitorId: v.visitor_id, request: v.request, chip: v.chip, taps: v.taps ? cleanTaps(v.base_code, v.taps) : null };
}

/**
 * Takes one model turn of this visitor's change to a shared track, in the database, before the model is called: makes
 * the visitor's row (tries 1) or counts one more try on a row with no code yet and tries left. Null when there is no
 * turn to take (the change is made already, the tries are used, or the share is not public any more). Tabs, reloads
 * and two servers cannot start more than `maxTries` turns between them.
 */
export async function claimVersionTurn(db: Queryable, v: {
  id: string; shareId: string; visitorId: string; userId: string | null; request: string; chip: string | null; maxTries: number; now: Date;
}): Promise<{ id: string; tries: number; baseCode: string } | null> {
  const r = await db.query<{ id: string; tries: number; base_code: string }>(
    `insert into share_versions (id, share_id, visitor_id, user_id, request, chip, base_code, base_updated_at, tries, created_at)
     select $1, s.id, $3, $4::uuid, $5, $6::text, s.code, s.updated_at, 1, $8::timestamptz from shares s where s.id = $2 and s.remix and ${LIVE_SHARE}
     on conflict (share_id, visitor_id) do update
       set tries = share_versions.tries + 1, request = excluded.request, chip = excluded.chip,
           base_code = excluded.base_code, base_updated_at = excluded.base_updated_at, user_id = coalesce(excluded.user_id, share_versions.user_id)
       where share_versions.code is null and share_versions.tries < $7
     returning id, tries, base_code`,
    [v.id, v.shareId, v.visitorId, v.userId, v.request, v.chip, v.maxTries, v.now],
  );
  const row = r.rows[0];
  return row ? { id: row.id, tries: row.tries, baseCode: row.base_code } : null;
}

/** What a turn cost, on the version's row (whether or not the change was made). */
export async function addVersionCost(db: Queryable, id: string, usd: number): Promise<void> {
  if (usd > 0) await db.query('update share_versions set cost_usd = cost_usd + $2 where id = $1', [id, usd]);
}

/**
 * Writes the changed track, once, and only while the share is still public (the maker may have stopped sharing while
 * the model worked: the row is gone then, and nothing is written). True when this call wrote it.
 */
export async function saveVersion(db: Queryable, id: string, code: string, now: Date): Promise<boolean> {
  const r = await db.query(
    `update share_versions v set code = $2, made_at = $3
      where v.id = $1 and v.code is null and exists (select 1 from shares s where s.id = v.share_id and ${LIVE_SHARE})`,
    [id, code, now],
  );
  return Boolean(r.rowCount);
}

/** A report of a friend's version: kept with the share's reports (the operator's list shows the newest), counted on both. */
export async function reportVersion(db: Queryable, shareId: string, id: string, reason: string): Promise<boolean> {
  if (!(await publicVersion(db, shareId, id))) return false;
  await db.query('insert into share_reports (share_id, version_id, reason) values ($1, $2, $3)',
    [shareId, id, `[version ${id}] ${reason.trim().slice(0, REPORT_REASON_MAX) || '(no reason given)'}`.slice(0, REPORT_REASON_MAX + 30)]);
  await db.query('update share_versions set reports = reports + 1 where id = $1', [id]);
  await db.query('update shares set reports = reports + 1 where id = $1', [shareId]);
  return true;
}

/** The operator takes one friend's version down (or puts it back); the maker's track stays. */
export async function takeDownVersion(db: Queryable, id: string, admin: string, down: boolean, now = new Date()): Promise<boolean> {
  if (!VERSION_ID.test(id)) return false;
  const r = await db.query<{ share_id: string; owner_id: string }>(
    `update share_versions v set taken_down_at = $2, taken_down_by = $3 from shares s
      where v.id = $1 and s.id = v.share_id returning v.share_id, s.owner_id`,
    [id, down ? now : null, down ? admin : null],
  );
  if (!r.rows[0]) return false;
  await db.query('insert into admin_audit (admin_email, action, target_user_id, detail) values ($1, $2, $3, $4)',
    [admin, down ? 'share_version_take_down' : 'share_version_restore', r.rows[0].owner_id, JSON.stringify({ share: r.rows[0].share_id, version: id })]);
  return true;
}

/**
 * "Keep my version": copies a friend's version into `userId`'s projects as "<name> remix" (numbered if taken), its
 * first line crediting the maker's track, like a remix of the track itself. The caller checks the project limit.
 */
export async function remixVersion(db: Queryable, store: ProjectStore, userId: string, shareId: string, id: string): Promise<{ id: string; name: string }> {
  const v = await publicVersion(db, shareId, id);
  if (!v) throw new ShareError('This track isn\'t shared any more.', 404, 'not_found');
  const remix = await db.query<{ remix: boolean }>('select remix from shares where id = $1', [shareId]);
  if (!remix.rows[0]?.remix) throw new ShareError('The maker turned remixing off for this track.', 403, 'remix_off');
  const code = remixHeader(v.name, v.maker, v.shareId) + v.code;
  const base = `${v.name} remix`.slice(0, 80);
  for (let n = 1; n <= 50; n++) {
    try {
      const created = await store.create(userId, numberedName(base, n), code);
      await db.query('update shares set remixes = remixes + 1 where id = $1', [shareId]);
      return { id: created.id, name: created.name };
    } catch (e) {
      if (!(e instanceof ConflictError)) throw e;
    }
  }
  throw new ShareError('You already have many remixes of this track. Rename or delete one first.', 409, 'name_taken');
}
