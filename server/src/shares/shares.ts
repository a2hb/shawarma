// Shared songs: a public page per song (/s/<id>) that plays a snapshot of the song for anyone, and "Remix in
// Shawarma", which copies it into the visitor's account. One row per project; stopping keeps the row and its id, so
// sharing again brings the same link back.
//  - The page plays `code`, saved when the song was shared or last updated, never the live project.
//  - The maker is shown by a nickname. The app never asks for one first: the first share gives the account a made-up
//    default name (defaultName.ts, "Quiet Fox 27"), which the person may change. Pages shared by an older phone page
//    (noNickname) with no name say no maker. The agent API still asks for a nickname.
//  - Remixing is on by default, with a switch per song. A remix starts with a comment crediting the song.
//  - Safety: 20 new shares per person a day, a report link (operator alert), an admin take-down. Pages
//    stay out of search engines until a song has INDEX_AFTER_PLAYS plays.
import { randomInt } from 'node:crypto';
import type { RateRule } from '../auth/limits';
import { tx, type Db, type Queryable } from '../db';
import { ConflictError, numberedName, type ProjectStore } from '../projects/store';
import { giveDefaultName } from './defaultName';
import { queueShareAudio } from '../render/shareAudio';
import { someoneFor, type SomeoneFor } from '@shawarma/shared';

export const SHARES_PER_DAY = 20;
/** A page may be indexed after this many plays (each visitor counted once a day) ... */
export const INDEX_AFTER_PLAYS = 25;
/** ... and once it has been shared this many days: plays alone (anyone can send them) never make a new page indexable. */
export const INDEX_AFTER_DAYS = 7;
/** Public prechecks that reach the check service (a cached answer does not count), per IP. */
export const PRECHECK_IP_RULE: RateRule = { limit: 30, windowSec: 10 * 60 };
/** The same, from everyone together: the check service is shared with the people making tracks. */
export const PRECHECK_ALL_RULE: RateRule = { limit: 300, windowSec: 10 * 60 };
/** Reports per IP (a visitor reports one track once a day; see REPORT_ONCE_RULE). */
export const REPORT_IP_RULE: RateRule = { limit: 10, windowSec: 60 * 60 };
/** One play and one report per visitor (IP) per track per day. */
export const PLAY_ONCE_RULE: RateRule = { limit: 1, windowSec: 24 * 60 * 60 };
export const REPORT_ONCE_RULE: RateRule = { limit: 1, windowSec: 24 * 60 * 60 };
export const REPORT_REASON_MAX = 500;
const ID_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';   // no l, o, 0, 1
const ID_LENGTH = 6;
export const SHARE_ID = /^[a-km-np-z2-9]{6,12}$/;

export class ShareError extends Error {
  constructor(message: string, readonly status: 400 | 403 | 404 | 409 | 429, readonly code: string) { super(message); }
}

/** Words kept for Shawarma itself: a nickname made only of these (any case, spacing or look-alike letters) is refused. */
const RESERVED_CORE = ['shawarma', 'official', 'admin', 'administrator', 'support', 'team', 'staff', 'moderator', 'system', 'help'];
const RESERVED_FILL = ['the', 'studio', 'real', 'app', 'mod', 'hq'];
const LOOKALIKE: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's', 'l': 'i' };
const fold = (s: string) => s.normalize('NFKC').toLowerCase();
const compact = (s: string) => Array.from(fold(s).replace(/[\s._'\-\p{M}]+/gu, ''), (ch) => LOOKALIKE[ch] ?? ch).join('');
const RESERVED_WORDS = [...RESERVED_CORE, ...RESERVED_FILL].map(compact);
const RESERVED_CORE_SET = new Set(RESERVED_CORE.map(compact));

/** The nickname is made only of words kept for Shawarma ("Shawarma", "SH4WARMA official", "the team"). */
export function reservedNickname(name: string): boolean {
  const s = compact(name);
  // can s be split into reserved words, at least one of them a core word?
  const best: (boolean | null)[] = new Array(s.length + 1).fill(null);   // reachable, and whether a core word was used
  best[0] = false;
  for (let i = 0; i < s.length; i++) {
    if (best[i] === null) continue;
    for (const w of RESERVED_WORDS) {
      if (!s.startsWith(w, i)) continue;
      const core = best[i] || RESERVED_CORE_SET.has(w);
      if (best[i + w.length] !== true) best[i + w.length] = core;
    }
  }
  return best[s.length] === true;
}

/** A nickname as it may be shown: 2 to 24 letters, digits, spaces, dots, dashes or underscores, starting with a letter or digit; else null. */
export function cleanNickname(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
  return /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._'-]{1,23}$/u.test(s) ? s : null;
}

export function newShareId(): string {
  let id = '';
  for (let i = 0; i < ID_LENGTH; i++) id += ID_ALPHABET[randomInt(ID_ALPHABET.length)];
  return id;
}

/** One line of text safe inside a `//` comment. */
const oneLine = (s: string) => s.replace(/[\r\n\u2028\u2029]+/g, ' ').trim().slice(0, 80);

/** The first line of a remix: who it credits, and where the original lives. */
export function remixHeader(name: string, maker: string | null, id: string): string {
  return `// remix of "${oneLine(name)}"${maker ? ` by ${oneLine(maker)}` : ''}: shawarma.example/s/${id}\n`;
}

/** What the owner sees in the Share box. */
export interface OwnShare {
  id: string;
  shared: boolean;
  remix: boolean;
  plays: number;
  remixes: number;
  /** Versions friends made of it on its page and sent back (share_versions with code, not taken down). */
  versions: number;
  /** The shared copy equals the project's saved code (no "Update shared song" needed). */
  upToDate: boolean;
  takenDown: boolean;
  updatedAt: string;
}

/** What the public page gets. */
export interface PublicShare {
  id: string;
  name: string;
  code: string;
  maker: string | null;
  remix: boolean;
  plays: number;
  remixes: number;
  createdAt: string;
  updatedAt: string;
  /** Search engines may index the page (enough plays). */
  indexable: boolean;
  /** "A track for someone" (migration 075): the occasion and who it is for, two fixed values; absent for any other track. */
  for?: SomeoneFor;
}

interface Row {
  id: string; project_id: string; owner_id: string; name: string; code: string; remix: boolean; plays: number; remixes: number; reports: number;
  created_at: Date; updated_at: Date; stopped_at: Date | null; taken_down_at: Date | null;
  for_occasion?: string | null; for_relation?: string | null;
}

const own = (r: Row, projectCode: string, versions = 0): OwnShare => ({
  id: r.id, shared: !r.stopped_at && !r.taken_down_at, remix: r.remix, plays: r.plays, remixes: r.remixes, versions,
  upToDate: r.code === projectCode, takenDown: Boolean(r.taken_down_at), updatedAt: r.updated_at.toISOString(),
});

export async function nicknameOf(db: Queryable, userId: string): Promise<string | null> {
  const r = await db.query<{ nickname: string | null }>('select nickname from users where id = $1', [userId]);
  return r.rows[0]?.nickname ?? null;
}

/**
 * Sets the maker's nickname: a clean one (cleanNickname), not kept for Shawarma (reservedNickname) and not used by
 * another maker (compared without case). Two people asking for one name at the same moment: the lock on the name
 * lets only one have it.
 */
export async function setNickname(db: Queryable, userId: string, raw: unknown): Promise<string> {
  const nickname = cleanNickname(raw);
  if (!nickname) throw new ShareError('A nickname is 2 to 24 letters or digits (spaces, dots and dashes are fine).', 400, 'nickname_invalid');
  if (reservedNickname(nickname)) throw new ShareError('That nickname is kept for Shawarma. Pick another one.', 400, 'nickname_reserved');
  const key = fold(nickname);
  const save = async (q: Queryable) => {
    await q.query(`select pg_advisory_xact_lock(hashtext('nickname:' || $1::text))`, [key]);
    const taken = await q.query('select 1 from users where id <> $1 and lower(normalize(nickname, NFKC)) = $2 limit 1', [userId, key]);
    if (taken.rowCount) throw new ShareError('Another maker uses that nickname. Pick another one.', 409, 'nickname_taken');
    await q.query('update users set nickname = $2 where id = $1', [userId, nickname]);
  };
  // a pool: one transaction, so the lock covers the check and the write; a client is already in one
  if (!('release' in db)) await tx(db as Db, save);
  else await save(db);
  return nickname;
}

async function projectRow(db: Queryable, owner: string, slug: string): Promise<{ uuid: string; name: string; code: string }> {
  const r = await db.query<{ id: string; name: string; code: string }>(
    'select id, name, code from projects where owner_id = $1 and slug = $2 and trashed_at is null', [owner, slug],
  );
  if (!r.rows[0]) throw new ShareError('Project not found.', 404, 'not_found');
  return { uuid: r.rows[0].id, name: r.rows[0].name, code: r.rows[0].code };
}

/** The Share box's state for a project (null: never shared). */
export async function ownShare(db: Queryable, owner: string, slug: string): Promise<OwnShare | null> {
  const p = await projectRow(db, owner, slug);
  const r = await db.query<Row>('select * from shares where project_id = $1', [p.uuid]);
  return r.rows[0] ? own(r.rows[0], p.code, await versionCount(db, r.rows[0].id)) : null;
}

/** The friends' versions of a shared track that can be seen (made, and not taken down). */
export async function versionCount(db: Queryable, shareId: string): Promise<number> {
  const r = await db.query<{ n: number }>('select count(*)::int as n from share_versions where share_id = $1 and code is not null and taken_down_at is null', [shareId]);
  return r.rows[0]?.n ?? 0;
}

/**
 * A share of this project would be refused as taken down: its own page was, or its saved code is a copy of a track
 * that was (takenDownCode). The app then offers no "Share this track" under a kept change.
 */
export async function shareBlocked(db: Queryable, owner: string, slug: string): Promise<boolean> {
  const p = await projectRow(db, owner, slug);
  const r = await db.query('select 1 from shares where project_id = $1 and taken_down_at is not null', [p.uuid]);
  return Boolean(r.rowCount) || takenDownCode(db, p.code);
}

/**
 * Shares the project's saved code (or shares it again after Stop sharing, same link). Needs a nickname, unless
 * `defaultName` or `noNickname` (an older phone page: no name at all). `update` only refreshes a song that is shared
 * now.
 */
export async function shareProject(db: Queryable, owner: string, slug: string, opts: { update?: boolean; noNickname?: boolean; defaultName?: boolean; now?: Date } = {}): Promise<OwnShare> {
  const now = opts.now ?? new Date();
  const named = Boolean(opts.defaultName) && !opts.noNickname;
  if (!opts.noNickname && !named && !(await nicknameOf(db, owner))) throw new ShareError('Pick a nickname first: it shows on the track page.', 409, 'nickname_required');
  // the day's count and the insert run in one transaction under the owner's lock, so many first shares at the same
  // moment (app and agent API together) can't all pass the count (same pattern as projects:<owner>).
  const share = async (q: Queryable): Promise<OwnShare> => {
    await q.query(`select pg_advisory_xact_lock(hashtext('shares:' || $1::text))`, [owner]);
    const p = await projectRow(q, owner, slug);
    const existing = (await q.query<Row>('select * from shares where project_id = $1', [p.uuid])).rows[0];
    if (existing?.taken_down_at || await takenDownCode(q, p.code)) throw new ShareError('This track was taken down after a report and can\'t be shared again. Write to us if you think that was a mistake.', 403, 'taken_down');
    if (opts.update && (!existing || existing.stopped_at)) throw new ShareError('This track isn\'t shared right now.', 409, 'not_shared');
    // the default name, in this transaction: a share that is refused below (the day's limit) leaves no name behind
    const name = async () => { if (named) await giveDefaultName(q, owner); };
    if (existing) {
      // a made-up name comes with a NEW share: a share that is live (made by an older page with no name, now updated
      // or tapped again) keeps what its page shows until the person shares fresh or sets a name themselves
      if (existing.stopped_at) await name();
      // shared again after it was stopped (Stop sharing, or the trash): no friend's version of the earlier sharing
      // comes back. Both of those delete them; this also takes one written at the very moment of the stop
      if (existing.stopped_at) await q.query('delete from share_versions where share_id = $1', [existing.id]);
      const r = await q.query<Row>(
        'update shares set code = $2, name = $3, stopped_at = null, updated_at = $4 where id = $1 returning *',
        [existing.id, p.code, p.name, now],
      );
      // the embed player's MP3 of the shared code (render/shareAudio.ts)
      await queueShareAudio(q, existing.id);
      return own(r.rows[0], p.code, await versionCount(q, existing.id));
    }
    const today = await q.query<{ n: number }>(
      'select count(*)::int as n from shares where owner_id = $1 and created_at > $2', [owner, new Date(now.getTime() - 24 * 3600 * 1000)],
    );
    if (today.rows[0].n >= SHARES_PER_DAY) throw new ShareError(`You can share ${SHARES_PER_DAY} new tracks a day. Try again tomorrow.`, 429, 'share_limit');
    await name();
    for (let attempt = 0; attempt < 8; attempt++) {
      // a savepoint: a clash on the id must not abort the whole transaction
      await q.query('savepoint share_id');
      try {
        const r = await q.query<Row>(
          `insert into shares (id, project_id, owner_id, name, code, created_at, updated_at) values ($1, $2, $3, $4, $5, $6, $6) returning *`,
          [newShareId(), p.uuid, owner, p.name, p.code, now],
        );
        await q.query('release savepoint share_id');
        await queueShareAudio(q, r.rows[0].id);
        return own(r.rows[0], p.code);
      } catch (e) {
        await q.query('rollback to savepoint share_id');
        if ((e as { code?: string }).code !== '23505') throw e;
        // a clash on the id: draw another; on the project (the lock makes this rare): share the row that is there now
        if ((e as { constraint?: string }).constraint === 'shares_project_id_key') return share(q);
      }
    }
    throw new Error('could not find a free share id');
  };
  // a pool: one transaction, so the lock covers the count and the insert; a client is already in one
  return 'release' in db ? share(db) : tx(db as Db, share);
}

/**
 * The code was taken down already, on another share (a duplicate of the project, a paste into a new one, or another
 * account): the same code with any spacing. A take-down is of the track, not of one link.
 */
async function takenDownCode(db: Queryable, code: string): Promise<boolean> {
  const r = await db.query(
    `select 1 from shares where taken_down_at is not null and md5(regexp_replace(code, '\\s+', '', 'g')) = md5(regexp_replace($1, '\\s+', '', 'g')) limit 1`,
    [code],
  );
  return Boolean(r.rowCount);
}

export async function stopSharing(db: Queryable, owner: string, slug: string, now = new Date()): Promise<OwnShare | null> {
  const p = await projectRow(db, owner, slug);
  const r = await db.query<Row>('update shares set stopped_at = coalesce(stopped_at, $2) where project_id = $1 returning *', [p.uuid, now]);
  // the friends' versions go with the page: sharing again brings the link back, not them. A change being made at this
  // moment finds its row gone and is dropped (demo/shareChange.ts).
  if (r.rows[0]) await db.query('delete from share_versions where share_id = $1', [r.rows[0].id]);
  return r.rows[0] ? own(r.rows[0], p.code) : null;
}

export async function setRemix(db: Queryable, owner: string, slug: string, remix: boolean): Promise<OwnShare> {
  const p = await projectRow(db, owner, slug);
  const r = await db.query<Row>('update shares set remix = $2 where project_id = $1 returning *', [p.uuid, remix]);
  if (!r.rows[0]) throw new ShareError('This track isn\'t shared.', 409, 'not_shared');
  return own(r.rows[0], p.code, await versionCount(db, r.rows[0].id));
}

/** What makes a share public: not stopped or taken down, its maker active, its project not in the trash. */
export const LIVE_SHARE = `s.stopped_at is null and s.taken_down_at is null
  and exists (select 1 from users u where u.id = s.owner_id and u.suspended_at is null and u.deleted_at is null)
  and exists (select 1 from projects p where p.id = s.project_id and p.trashed_at is null)`;

/** A song page's song; null when the id is unknown, sharing was stopped, it was taken down, or its project is in the trash. */
export async function publicShare(db: Queryable, id: string, now = new Date()): Promise<PublicShare | null> {
  if (!SHARE_ID.test(id)) return null;
  const r = await db.query<Row & { nickname: string | null }>(
    `select s.*, (select nickname from users u where u.id = s.owner_id) as nickname from shares s where s.id = $1 and ${LIVE_SHARE}`,
    [id],
  );
  const s = r.rows[0];
  if (!s) return null;
  const days = (now.getTime() - s.created_at.getTime()) / (24 * 3600 * 1000);
  const forWhom = someoneFor(s.for_occasion, s.for_relation);
  return {
    id: s.id, name: s.name, code: s.code, maker: s.nickname, remix: s.remix, plays: s.plays, remixes: s.remixes,
    // a page that says who it is for ("Made for my mum · Birthday") is never indexed
    createdAt: s.created_at.toISOString(), updatedAt: s.updated_at.toISOString(), indexable: !forWhom && s.plays >= INDEX_AFTER_PLAYS && days >= INDEX_AFTER_DAYS,
    ...(forWhom ? { for: forWhom } : {}),
  };
}

/**
 * "A track for someone": the line above the title of a track shared now, from two fixed values (the route checks
 * them against the lists, the database again). The share keeps it through updates and a share again after Stop
 * sharing. Not shared now: 409.
 */
export async function setShareFor(db: Queryable, owner: string, slug: string, f: SomeoneFor): Promise<SomeoneFor> {
  const p = await projectRow(db, owner, slug);
  const r = await db.query('update shares set for_occasion = $2, for_relation = $3 where project_id = $1 and stopped_at is null and taken_down_at is null', [p.uuid, f.occasion, f.relation]);
  if (!r.rowCount) throw new ShareError('This track isn\'t shared right now.', 409, 'not_shared');
  return f;
}

/** One play of a public share (the route counts each visitor once a day). */
export async function countPlay(db: Queryable, id: string): Promise<void> {
  if (!SHARE_ID.test(id)) return;
  await db.query(`update shares s set plays = plays + 1 where s.id = $1 and ${LIVE_SHARE}`, [id]);
}

export async function reportShare(db: Queryable, id: string, reason: string): Promise<boolean> {
  const s = await publicShare(db, id);
  if (!s) return false;
  await db.query('insert into share_reports (share_id, reason) values ($1, $2)', [id, reason.trim().slice(0, REPORT_REASON_MAX) || '(no reason given)']);
  await db.query('update shares set reports = reports + 1 where id = $1', [id]);
  return true;
}

/**
 * Copies a shared song into `userId`'s projects, as "<name> remix" (numbered if taken), its first line
 * crediting the original. Returns the new project's id (slug). The caller checks the project limit.
 */
export async function remixShare(db: Queryable, store: ProjectStore, userId: string, id: string): Promise<{ id: string; name: string }> {
  const s = await publicShare(db, id);
  if (!s) throw new ShareError('This track isn\'t shared any more.', 404, 'not_found');
  if (!s.remix) throw new ShareError('The maker turned remixing off for this track.', 403, 'remix_off');
  const code = remixHeader(s.name, s.maker, s.id) + s.code;
  const base = `${s.name} remix`.slice(0, 80);
  for (let n = 1; n <= 50; n++) {
    try {
      // numberedName: a long name keeps its number inside the 64-character id
      const created = await store.create(userId, numberedName(base, n), code);
      await db.query('update shares set remixes = remixes + 1 where id = $1', [id]);
      return { id: created.id, name: created.name };
    } catch (e) {
      if (!(e instanceof ConflictError)) throw e;
    }
  }
  throw new ShareError('You already have many remixes of this track. Rename or delete one first.', 409, 'name_taken');
}

// ---- operator -------------------------------------------------------------------------------------------

export interface AdminShare {
  id: string; name: string; ownerEmail: string; maker: string | null; plays: number; remixes: number; reports: number;
  createdAt: string; live: boolean; takenDown: boolean; lastReport: string | null;
  /** A friend's version of it that was reported and is still up (the newest): the operator may take that one down alone. */
  reportedVersion: string | null;
}

/** Shared songs, reported ones first, then the newest. */
export async function listShares(db: Queryable, limit = 100, ownerId: string | null = null): Promise<AdminShare[]> {
  const r = await db.query<Row & { email: string; nickname: string | null; last_report: string | null; reported_version: string | null }>(
    `select s.*, u.email, u.nickname,
            (select reason from share_reports x where x.share_id = s.id order by x.id desc limit 1) as last_report,
            (select x.version_id from share_reports x join share_versions v on v.id = x.version_id
              where x.share_id = s.id and v.taken_down_at is null order by x.id desc limit 1) as reported_version
     from shares s join users u on u.id = s.owner_id
     where $2::uuid is null or s.owner_id = $2
     order by (s.reports > 0 and s.taken_down_at is null) desc, s.created_at desc limit $1`,
    [limit, ownerId],
  );
  return r.rows.map((s) => ({
    id: s.id, name: s.name, ownerEmail: s.email, maker: s.nickname, plays: s.plays, remixes: s.remixes, reports: s.reports,
    createdAt: s.created_at.toISOString(), live: !s.stopped_at && !s.taken_down_at, takenDown: Boolean(s.taken_down_at), lastReport: s.last_report, reportedVersion: s.reported_version,
  }));
}

export async function takeDown(db: Queryable, id: string, admin: string, down: boolean, now = new Date()): Promise<boolean> {
  const r = await db.query<{ owner_id: string }>(
    down ? 'update shares set taken_down_at = $2, taken_down_by = $3 where id = $1 returning owner_id' : 'update shares set taken_down_at = null, taken_down_by = null where id = $1 returning owner_id',
    down ? [id, now, admin] : [id],
  );
  if (!r.rows[0]) return false;
  await db.query('insert into admin_audit (admin_email, action, target_user_id, detail) values ($1, $2, $3, $4)',
    [admin, down ? 'share_take_down' : 'share_restore', r.rows[0].owner_id, JSON.stringify({ share: id })]);
  return true;
}
