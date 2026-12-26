// The plan gate: what one person may download of a track, and where they may use it. The ONE place that answers it for
// the app's downloads (http/exports.ts), the API and agents (agentApi/, render/), the parts pack and the game files.
//
//   const gate = await planGate(db, userId, { slug });          // or { projectId }
//   gate.files.layers                                           // may they have the layers?
//   const no = await fileRefusal(db, userId, 'layers', { slug }); if (no) return c.json(no, 402);
//   const got = await takeFile(db, userId, 'layers', { slug }); // when the file is ready: counts it; got.ok or got.refusal
//
// Free: 3 MP3s a month (the calendar month, UTC) with the credit in the file's tags. WAV, OGG, layers and parts come
// with Pro and Studio, their trial included. A track paid for once ("Take this track") has its MP3, WAV and OGG.
// Accounts from before downloads moved to Pro (users.keeps_free_export) keep MP3 and WAV without a count.
//
// The count is per inbox, not per account (operator/emailHistory.ts personAddress), and is taken when the file lands:
// a download that fails costs nothing. The same version of a track again is the same download.
import { createHash } from 'node:crypto';
import { CREDIT_LINE, type RightsTier } from '@shawarma/shared';
import { tx, type Db, type Queryable } from '../db';
import { fingerprintSql, trialUsed } from '../operator/emailHistory';
import { effectivePlan, onTrial, readSubscription } from './allowance';
import { givePlaceBack, passFor, takePlace } from './passes';
import { FREE_MP3, TRIAL, type PlanId } from './plans';

export type FileKind = 'mp3' | 'wav' | 'ogg' | 'layers' | 'parts';
/** A refusal the app shows (402): the message, its code, and whether to offer Pro's checkout. */
export interface FileRefusal { error: string; code: 'pro_export' | 'pro_parts' | 'free_mp3'; canUpgrade: true }

export interface FreeMp3 {
  /** MP3s a month on Free. */
  total: number;
  left: number;
  /** When the next ones come: the first of next month, 00:00 UTC. */
  renewsAt: Date;
  /** This version of the track was downloaded this month already: it can be downloaded again without counting. */
  again: boolean;
}

export interface PlanGate {
  plan: PlanId;
  trial: boolean;
  /** Why the files are open: the plan, an account from before downloads moved to Pro, a payment for this track, a game pass (billing/passes.ts), or Free's own. */
  via: 'plan' | 'kept' | 'track' | 'pass' | 'free';
  files: Record<FileKind, boolean>;
  /** Whose rule on where it may be used the download carries (shared/rights.ts). */
  use: RightsTier;
  /** Whether the credit line must stay in the file. */
  credit: 'needed' | 'optional';
  /** Free's count; null where MP3s are not counted. */
  mp3: FreeMp3 | null;
}

export interface GateTrack { slug?: string; projectId?: string; /** The code being downloaded (default: the newest version). */ code?: string; now?: Date }

const ALL: Record<FileKind, boolean> = { mp3: true, wav: true, ogg: true, layers: true, parts: true };
const codeHash = (code: string) => createHash('sha256').update(code, 'utf8').digest('hex');
const monthOf = (now: Date) => ({
  key: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10),
  end: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)),
});

/** This person's live track, with whether they paid for it once, and its newest code. */
async function trackFor(db: Queryable, userId: string, o: GateTrack): Promise<{ id: string; taken: boolean; code: string } | null> {
  if (!o.slug && !o.projectId) return null;
  const r = await db.query<{ id: string; taken: boolean; code: string | null }>(
    `select p.id, exists (select 1 from track_purchases tp where tp.project_id = p.id and tp.user_id = p.owner_id and tp.refunded_at is null and not tp.extra) as taken,
            (select v.code from versions v where v.project_id = p.id order by v.seq desc limit 1) as code
       from projects p where p.owner_id = $1 and p.trashed_at is null and ${o.projectId ? 'p.id::text' : 'p.slug'} = $2`,
    [userId, o.projectId ?? o.slug]);
  const row = r.rows[0];
  return row ? { id: row.id, taken: row.taken, code: o.code ?? row.code ?? '' } : null;
}

/** What this person may download (of this track, when one is given), and where they may use it. */
export async function planGate(db: Queryable, userId: string, o: GateTrack = {}): Promise<PlanGate> {
  const now = o.now ?? new Date();
  const row = await readSubscription(db, userId);
  const plan = effectivePlan(row, now);
  const trial = onTrial(row, now);
  if (plan !== 'free') return { plan, trial, via: 'plan', files: { ...ALL }, use: plan, credit: 'optional', mp3: null };
  const track = await trackFor(db, userId, o);
  if (track?.taken) return { plan, trial, via: 'track', files: { ...ALL, layers: false, parts: false }, use: 'track', credit: 'optional', mp3: null };
  // a game pass: every file of its tracks; one more track while it has a place (its use is one project's, as a track's is)
  if (track && await passFor(db, userId, track.id)) return { plan, trial, via: 'pass', files: { ...ALL }, use: 'track', credit: 'optional', mp3: null };
  const kept = (await db.query<{ keeps: boolean }>('select keeps_free_export as keeps from users where id = $1', [userId])).rows[0]?.keeps ?? false;
  if (kept) return { plan, trial, via: 'kept', files: { mp3: true, wav: true, ogg: false, layers: false, parts: false }, use: 'free', credit: 'needed', mp3: null };
  const month = monthOf(now);
  const used = (await db.query<{ n: number; times: number | null }>(
    `select count(*)::int as n, max(d.times) filter (where d.project_id::text = $3 and d.code_hash = $4)::int as times
       from free_downloads d join users u on d.email_hash = ${fingerprintSql('u.email')} where u.id = $1 and d.month = $2::date`,
    [userId, month.key, track?.id ?? '', track ? codeHash(track.code) : ''])).rows[0];
  const mp3: FreeMp3 = { total: FREE_MP3.perMonth, left: Math.max(0, FREE_MP3.perMonth - used.n), renewsAt: month.end, again: used.times !== null && used.times < FREE_MP3.sameVersion };
  // a version downloaded as often as it may be is not a new download either: it waits for the next month, or a change
  const worn = used.times !== null && !mp3.again;
  return { plan, trial, via: 'free', files: { mp3: mp3.again || (mp3.left > 0 && !worn), wav: false, ogg: false, layers: false, parts: false }, use: 'free', credit: 'needed', mp3 };
}

/** Why this kind of file of this track is refused, or null when they may have it. */
export async function fileRefusal(db: Queryable, userId: string, kind: FileKind, o: GateTrack = {}): Promise<FileRefusal | null> {
  const gate = await planGate(db, userId, o);
  if (gate.files[kind]) return null;
  const Offer = await trialUsed(db, userId) ? 'Upgrade to Pro' : `Start a ${TRIAL.days}-day free trial of Pro`;
  if (kind === 'parts') return { error: `The parts pack is part of Pro. ${Offer} to get each part as its own file.`, code: 'pro_parts', canUpgrade: true };
  if (kind !== 'mp3' || !gate.mp3) {
    return { error: `Free downloads are MP3. ${Offer} for WAV, game files and parts.`, code: 'pro_export', canUpgrade: true };
  }
  return gate.mp3.left > 0
    ? { error: `You downloaded this version ${FREE_MP3.sameVersion} times this month. Use the file you have, or change the track first.`, code: 'free_mp3', canUpgrade: true }
    : { error: `You've used your ${FREE_MP3.perMonth} free MP3 downloads for this month. ${FREE_MP3.perMonth} more come next month. ${Offer} to download now. Sharing the track and its video for TikTok stay free.`, code: 'free_mp3', canUpgrade: true };
}

export type Taken = { ok: true; mp3: FreeMp3 | null; /** Gives the download back (the file did not land after all). */ undo: () => Promise<void> } | { ok: false; refusal: FileRefusal };

/**
 * Counts one file at the moment it is ready: Free's MP3 of the month, or the track's place on a game pass. Nothing to count
 * with a plan or a track paid for.
 * One person at a time, whatever the account, the app or the key: two downloads that finish together never both take
 * the last one.
 */
export async function takeFile(db: Db, userId: string, kind: FileKind, o: GateTrack & ({ slug: string } | { projectId: string })): Promise<Taken> {
  const now = o.now ?? new Date();
  return tx(db, async (c): Promise<Taken> => {
    const hash = (await c.query<{ h: string }>(`select ${fingerprintSql('email')} as h from users where id = $1`, [userId])).rows[0]?.h;
    await c.query(`select pg_advisory_xact_lock(hashtext('free-mp3:' || $1::text))`, [hash ?? userId]);
    const gate = await planGate(c, userId, o);
    if (!gate.files[kind]) return { ok: false, refusal: (await fileRefusal(c, userId, kind, o))! };
    if (gate.via === 'pass') {
      const id = (await trackFor(c, userId, o))!.id;
      const { added } = await takePlace(c, userId, id, now);
      return { ok: true, mp3: null, undo: async () => { if (added !== null) await givePlaceBack(db, added, id); } };
    }
    if (!gate.mp3) return { ok: true, mp3: null, undo: async () => {} };
    const track = await trackFor(c, userId, o);
    if (!track || !hash) return { ok: false, refusal: { error: 'That track was not found.', code: 'free_mp3', canUpgrade: true } };
    const key = [hash, monthOf(now).key, track.id, codeHash(track.code)];
    await c.query(
      `insert into free_downloads (email_hash, month, project_id, code_hash, created_at) values ($1, $2::date, $3, $4, $5)
       on conflict (email_hash, month, project_id, code_hash) do update set times = free_downloads.times + 1`, [...key, now]);
    return {
      ok: true, mp3: (await planGate(c, userId, o)).mp3,
      undo: () => tx(db, async (d) => {
        const same = 'email_hash = $1 and month = $2::date and project_id = $3 and code_hash = $4';
        await d.query(`delete from free_downloads where ${same} and times <= 1`, key);
        await d.query(`update free_downloads set times = times - 1 where ${same} and times > 1`, key);
      }),
    };
  });
}

/** One MP3 of the track (takeFile). */
export const takeMp3 = (db: Db, userId: string, o: GateTrack & ({ slug: string } | { projectId: string })) => takeFile(db, userId, 'mp3', o);

/** Counts older than two months go (they are no use after their month). Returns how many. */
export async function purgeFreeDownloads(db: Queryable, now = new Date()): Promise<number> {
  return (await db.query('delete from free_downloads where month < $1::date', [new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 10)])).rowCount ?? 0;
}

/**
 * What a file our render worker made (the API and agents, render/index.ts) carries and costs: on Free the credit is in
 * its tags and it counts as one of the month's MP3s, exactly as a download in the app. A WAV that was allowed when it was
 * asked for and is not now (the plan ended meanwhile) is refused when it lands.
 */
export const renderDownload = (db: Db) => async (row: { owner: string; projectId: string; code: string; format: 'mp3' | 'wav' }) => {
  const o = { projectId: row.projectId, code: row.code };
  const gate = await planGate(db, row.owner, o);
  const who = gate.credit === 'needed'
    ? (await db.query<{ title: string; artist: string | null }>('select p.name as title, u.nickname as artist from projects p join users u on u.id = p.owner_id where p.id = $1', [row.projectId])).rows[0]
    : undefined;
  return {
    meta: who ? { ...who, comment: CREDIT_LINE } : null,
    take: (): Promise<Taken> => takeFile(db, row.owner, row.format, o),
  };
};
