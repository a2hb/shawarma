// The library pages' and the loop packs' publishing, public reading and the owner's undo. The machines
// (library/machine.ts) decide by the automatic checks and publish by themselves:
//
//   a page   with LIBRARY_MIN_TRACKS or more passed tracks.
//   a pack   with all LOOP_SLOTS loops passed and their WAVs in the file store. The zip is made once, at publish time, and
//            stored; the download serves it. Where the owner once answered "loops may not be given free to everyone"
//            (loop_pack_terms), no pack is published.
// The owner's undo, never needed for anything to go on:
//   Take down   a passed track leaves its page (a report). A page left with fewer than LIBRARY_MIN_TRACKS passed
//               tracks is no longer served; a pack missing a loop is no longer served.
//   Take off / Put back   a whole page or pack (a reason is needed to take it off). The machine never puts one back.
// Only published pages and packs, and only their passed tracks, are ever served. Every word on a page ships in the
// repo (studio/shared/src/library.ts); the database adds only which tracks, their code and their counts.
import {
  isPackMonth, LIBRARY_MIN_TRACKS, LIBRARY_PAGES, LIBRARY_SLOTS, libraryPageById, LOOP_SLOTS, themeOf, type ArabicPicks, type Lang,
} from '@shawarma/shared';
import { tx, type Db, type Queryable } from '../db';
import type { FileStore } from '../files';
import { packFileKey, type MachineChecks, type MachineKind } from './machine';
import { makeZip, ZIP_NAME } from './zip';

export const REASON_MAX = 200;
export const TRACK_ID = /^[a-z0-9]{12}$/;

export class LibraryError extends Error {
  constructor(message: string, readonly status: 400 | 404 | 409, readonly code: string) { super(message); }
}

interface Row {
  id: string; kind: MachineKind; target: string; slot: number; request_en: string; request_ar: string; title_en: string; title_ar: string;
  code: string; checks: MachineChecks; cost_usd: string | number; made_on: string; seconds: string | number | null; bpm: string | number | null;
  file_key: string | null; file_bytes: string | number | null; state: 'waiting' | 'passed' | 'rejected' | 'taken_down'; reason: string | null;
  decided_at: Date | null; plays: number; make_own: number; created_at: Date;
}
const COLUMNS = `id, kind, target, slot, request_en, request_ar, title_en, title_ar, code, checks, cost_usd, to_char(made_on, 'YYYY-MM-DD') as made_on,
  seconds, bpm, file_key, file_bytes, state, reason, decided_at, plays, make_own, created_at`;
const num = (v: string | number | null) => (v === null ? null : Number(v));

// ---- public reading --------------------------------------------------------------------------------------------------

/** A track as a public page plays it: both languages (the page picks), its code and its plays. No checks, no cost. */
export interface PublicTrack {
  id: string; slot: number; title: Record<Lang, string>; request: Record<Lang, string>; code: string; plays: number;
  /** Loops: bars, tempo and length. */
  bars?: number; bpm?: number | null; seconds?: number | null;
  /** Arabic mode's picks the track was made with: "Make your own from this" opens with them. Absent: not Arabic. */
  arabic?: ArabicPicks;
}
const publicTrackOf = (r: Row, bars?: number): PublicTrack => ({
  id: r.id, slot: r.slot, title: { en: r.title_en, ar: r.title_ar }, request: { en: r.request_en, ar: r.request_ar }, code: r.code, plays: r.plays,
  ...(r.kind === 'loop' ? { bars, bpm: num(r.bpm), seconds: num(r.seconds) } : { seconds: r.checks?.length?.seconds ?? null }),
  ...(r.kind === 'library' && r.checks?.arabic?.picks ? { arabic: r.checks.arabic.picks } : {}),
});

/** The ids of the published library pages, in the list's order, with their passed track counts. */
export async function publishedPages(db: Queryable): Promise<{ id: string; tracks: number; publishedAt: string }[]> {
  const rows = (await db.query<{ page_id: string; published_at: Date; tracks: number }>(
    `select p.page_id, p.published_at, (select count(*)::int from machine_tracks t where t.kind = 'library' and t.target = p.page_id and t.state = 'passed') as tracks
     from library_pages p where p.unpublished_at is null`)).rows;
  // a page that lost tracks to a take-down below the floor is not public (never thin)
  const ok = new Map(rows.filter((r) => r.tracks >= LIBRARY_MIN_TRACKS).map((r) => [r.page_id, r]));
  return LIBRARY_PAGES.filter((p) => ok.has(p.id)).map((p) => ({ id: p.id, tracks: ok.get(p.id)!.tracks, publishedAt: ok.get(p.id)!.published_at.toISOString() }));
}

/** A published library page's tracks (passed, by slot), or null: not in the list, not published, too few tracks. */
export async function publicPage(db: Queryable, id: string): Promise<{ id: string; tracks: PublicTrack[]; publishedAt: string } | null> {
  if (!libraryPageById(id)) return null;
  const pub = (await db.query<{ published_at: Date }>('select published_at from library_pages where page_id = $1 and unpublished_at is null', [id])).rows[0];
  if (!pub) return null;
  const tracks = (await db.query<Row>(`select ${COLUMNS} from machine_tracks where kind = 'library' and target = $1 and state = 'passed' order by slot`, [id])).rows;
  if (tracks.length < LIBRARY_MIN_TRACKS) return null;
  return { id, tracks: tracks.map((t) => publicTrackOf(t)), publishedAt: pub.published_at.toISOString() };
}

export interface PublicPack { month: string; theme: string; loops: PublicTrack[]; zipBytes: number; files: number; publishedAt: string }

/** The published packs, newest first. */
export async function publishedPacks(db: Queryable): Promise<{ month: string; theme: string; publishedAt: string }[]> {
  const rows = (await db.query<{ month: string; theme: string; published_at: Date; loops: number }>(
    `select p.month, p.theme, p.published_at, (select count(*)::int from machine_tracks t where t.kind = 'loop' and t.target = p.month and t.state = 'passed') as loops
     from loop_packs p where p.unpublished_at is null order by p.month desc`)).rows;
  return rows.filter((r) => r.loops >= LOOP_SLOTS).map((r) => ({ month: r.month, theme: r.theme, publishedAt: r.published_at.toISOString() }));
}

/** A published pack with its 8 loops, or null. */
export async function publicPack(db: Queryable, month: string): Promise<PublicPack | null> {
  if (!isPackMonth(month)) return null;
  const p = (await db.query<{ theme: string; zip_bytes: string; files: number; published_at: Date }>(
    'select theme, zip_bytes, files, published_at from loop_packs where month = $1 and unpublished_at is null', [month])).rows[0];
  if (!p) return null;
  const loops = (await db.query<Row>(`select ${COLUMNS} from machine_tracks where kind = 'loop' and target = $1 and state = 'passed' order by slot`, [month])).rows;
  if (loops.length < LOOP_SLOTS) return null;
  const bars = themeOf(month).bars;
  return { month, theme: p.theme, loops: loops.map((l) => publicTrackOf(l, bars[l.slot])), zipBytes: Number(p.zip_bytes), files: p.files, publishedAt: p.published_at.toISOString() };
}

/** A passed track on a page or pack that is public now (play, "Make your own", the pre-flight check). */
export async function publicTrackById(db: Queryable, id: string): Promise<PublicTrack | null> {
  if (!TRACK_ID.test(id)) return null;
  const r = (await db.query<Row>(`select ${COLUMNS} from machine_tracks where id = $1 and state = 'passed'`, [id])).rows[0];
  if (!r) return null;
  const view = r.kind === 'library' ? await publicPage(db, r.target) : await publicPack(db, r.target);
  return view ? publicTrackOf(r) : null;
}

// ---- publishing and the undo ----------------------------------------------------------------------------------------------

const tidy = (reason: string | undefined) => (reason ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, REASON_MAX);

/** Take down: a passed track leaves its page or pack (a report). Needs a reason. */
export async function takeDownTrack(db: Db, id: string, by: string, reason: string | undefined, now: Date): Promise<void> {
  const why = tidy(reason);
  if (why.length < 2) throw new LibraryError('Say why in one line: a reason is needed to take it down.', 400, 'reason_needed');
  const r = await db.query(`update machine_tracks set state = 'taken_down', reason = $2, decided_by = $3, decided_at = $4 where id = $1 and state = 'passed'`, [id, why, by, now]);
  if (!r.rowCount) throw new LibraryError('Only a passed track can be taken down.', 409, 'not_passed');
}

/** Pages of the list with enough passed tracks and no page row (never published, never taken off). */
export async function unpublishedPagesReady(db: Queryable): Promise<string[]> {
  const rows = (await db.query<{ id: string }>(
    `select t.target as id from machine_tracks t where t.kind = 'library' and t.state = 'passed'
       and not exists (select 1 from library_pages p where p.page_id = t.target) group by t.target having count(*) >= $1 order by t.target`, [LIBRARY_MIN_TRACKS])).rows;
  return rows.map((r) => r.id).filter((id) => libraryPageById(id));
}

/** Put back a page that was taken off. */
export async function putBackPage(db: Db, id: string, by: string, now: Date): Promise<void> {
  if (!(await db.query('select 1 from library_pages where page_id = $1 and unpublished_at is not null', [id])).rowCount) throw new LibraryError('Only a page that was taken off can be put back.', 409, 'not_off');
  await publishPage(db, id, by, now);
}

/** Publish page: needs LIBRARY_MIN_TRACKS passed tracks. Publishing again after an unpublish puts it back. */
export async function publishPage(db: Db, id: string, by: string, now: Date): Promise<void> {
  if (!libraryPageById(id)) throw new LibraryError('No such library page.', 404, 'not_found');
  await tx(db, async (c) => {
    await c.query(`select pg_advisory_xact_lock(hashtext('library-page:' || $1))`, [id]);
    const n = (await c.query<{ n: number }>(`select count(*)::int as n from machine_tracks where kind = 'library' and target = $1 and state = 'passed'`, [id])).rows[0].n;
    if (n < LIBRARY_MIN_TRACKS) throw new LibraryError(`A page needs ${LIBRARY_MIN_TRACKS} passed tracks before it is published (it has ${n}).`, 409, 'too_few_tracks');
    await c.query(
      `insert into library_pages (page_id, published_at, published_by) values ($1, $2, $3)
       on conflict (page_id) do update set published_at = excluded.published_at, published_by = excluded.published_by, unpublished_at = null, unpublished_by = null, reason = null`,
      [id, now, by]);
  });
}

/** Unpublish page: it leaves the site (404). Needs a reason. Its tracks stay passed. */
export async function unpublishPage(db: Db, id: string, by: string, reason: string | undefined, now: Date): Promise<void> {
  const why = tidy(reason);
  if (why.length < 2) throw new LibraryError('Say why in one line: a reason is needed to take a page off.', 400, 'reason_needed');
  const r = await db.query(`update library_pages set unpublished_at = $2, unpublished_by = $3, reason = $4 where page_id = $1 and unpublished_at is null`, [id, now, by, why]);
  if (!r.rowCount) throw new LibraryError('This page is not published.', 409, 'not_published');
}

// ---- loop packs ----------------------------------------------------------------------------------------------------

/** The owner said once that loops may not be given free to everyone: a standing no. */
async function packsRefused(db: Queryable): Promise<boolean> {
  const r = (await db.query<{ free_to_everyone: boolean }>('select free_to_everyone from loop_pack_terms where id = 1')).rows[0];
  return r?.free_to_everyone === false;
}

/** Months with all their loops passed and no pack row (never published, never taken off). */
export async function unpublishedPacksReady(db: Queryable): Promise<string[]> {
  if (await packsRefused(db)) return [];
  return (await db.query<{ month: string }>(
    `select t.target as month from machine_tracks t where t.kind = 'loop' and t.state = 'passed'
       and not exists (select 1 from loop_packs p where p.month = t.target) group by t.target having count(*) >= $1 order by t.target`, [LOOP_SLOTS])).rows.map((r) => r.month);
}

/** Put back a pack that was taken off. */
export async function putBackPack(db: Db, files: FileStore, month: string, by: string, now: Date, o: { publicUrl: string; useLine: string }): Promise<void> {
  if (!(await db.query('select 1 from loop_packs where month = $1 and unpublished_at is not null', [month])).rowCount) throw new LibraryError('Only a pack that was taken off can be put back.', 409, 'not_off');
  await publishPack(db, files, month, by, now, o);
}

/** A loop's file name in the zip: its slot and its English name, letters and digits only ("01-dune-drums.wav"). */
export const loopFileName = (slot: number, name: string) => `${String(slot + 1).padStart(2, '0')}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'loop'}.wav`;

/** The zip's note: what is inside, the machine label, the right-to-use sentence the Terms give and where they are. */
export function packNote(month: string, loops: { slot: number; title: string; request: string; bpm: number | null; bars: number }[], publicUrl: string, useLine: string): string {
  return [
    `Shawarma loop pack, ${month}: ${themeOf(month).words.en.short}`,
    '',
    "Made by Shawarma's machine. Each loop passed its sound checks before it went into the pack.",
    '',
    ...loops.map((l) => `${loopFileName(l.slot, l.title)}  ${l.bars} bars${l.bpm ? `, ${Math.round(l.bpm)} BPM` : ''}: ${l.request}`),
    '',
    `Where you may use them (the Terms): ${useLine}`,
    `Full terms: ${publicUrl.replace(/\/+$/, '')}/terms#use-by-plan`,
    '',
  ].join('\n');
}

/**
 * Publish pack: all LOOP_SLOTS loops passed and their WAVs present. A loop whose WAV is gone is dropped, so the machine
 * makes it again. The zip (8 WAVs and a note) is made once and stored; a second publish of a published pack is refused.
 */
export async function publishPack(db: Db, files: FileStore, month: string, by: string, now: Date, o: { publicUrl: string; useLine: string }): Promise<{ bytes: number; files: number }> {
  if (!isPackMonth(month)) throw new LibraryError('No such pack.', 404, 'not_found');
  if (await packsRefused(db)) throw new LibraryError('Loops may not be given free to everyone (your earlier answer): no pack is published.', 409, 'terms_no');
  // a loop whose WAV is gone is dropped while the pack was never published: its slot is made again
  const kept = (await db.query<{ id: string; file_key: string | null }>(
    `select id, file_key from machine_tracks t where kind = 'loop' and target = $1 and state = 'passed' and not exists (select 1 from loop_packs p where p.month = t.target)`, [month])).rows;
  for (const l of kept) {
    if (l.file_key && await files.read(l.file_key).then(() => true, () => false)) continue;
    await db.query(`update machine_tracks set state = 'rejected', reason = 'Its audio file is missing', decided_by = 'checks', decided_at = $2, file_key = null, file_bytes = null where id = $1 and state = 'passed'`, [l.id, now]);
  }
  return tx(db, async (c) => {
    await c.query(`select pg_advisory_xact_lock(hashtext('loop-pack:' || $1))`, [month]);
    const had = (await c.query<{ unpublished_at: Date | null }>('select unpublished_at from loop_packs where month = $1', [month])).rows[0];
    if (had && had.unpublished_at === null) throw new LibraryError('This pack is published already.', 409, 'published');
    const loops = (await c.query<Row>(`select ${COLUMNS} from machine_tracks where kind = 'loop' and target = $1 and state = 'passed' order by slot`, [month])).rows;
    if (loops.length < LOOP_SLOTS) throw new LibraryError(`A pack needs all ${LOOP_SLOTS} loops passed before it is published (it has ${loops.length}).`, 409, 'too_few_loops');
    const bars = themeOf(month).bars;
    const entries: { name: string; data: Buffer }[] = [];
    for (const l of loops) {
      const data = l.file_key ? await files.read(l.file_key).catch(() => null) : null;
      if (!data) throw new LibraryError(`The audio of "${l.title_en}" is missing.`, 409, 'file_missing');
      const name = loopFileName(l.slot, l.title_en);
      if (!ZIP_NAME.test(name)) throw new LibraryError('A loop has a name the zip cannot hold.', 409, 'bad_name');
      entries.push({ name, data });
    }
    const note = packNote(month, loops.map((l) => ({ slot: l.slot, title: l.title_en, request: l.request_en, bpm: num(l.bpm), bars: bars[l.slot] })), o.publicUrl, o.useLine);
    entries.push({ name: 'README.txt', data: Buffer.from(note, 'utf8') });
    const zip = makeZip(entries, now);
    const key = packFileKey(month);
    await files.put(key, zip);
    await c.query(
      `insert into loop_packs (month, theme, published_at, published_by, file_key, zip_bytes, files) values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (month) do update set theme = excluded.theme, published_at = excluded.published_at, published_by = excluded.published_by, file_key = excluded.file_key,
         zip_bytes = excluded.zip_bytes, files = excluded.files, unpublished_at = null, unpublished_by = null, reason = null`,
      [month, themeOf(month).id, now, by, key, zip.length, entries.length]);
    return { bytes: zip.length, files: entries.length };
  });
}

export async function unpublishPack(db: Db, month: string, by: string, reason: string | undefined, now: Date): Promise<void> {
  const why = tidy(reason);
  if (why.length < 2) throw new LibraryError('Say why in one line: a reason is needed to take a pack off.', 400, 'reason_needed');
  const r = await db.query('update loop_packs set unpublished_at = $2, unpublished_by = $3, reason = $4 where month = $1 and unpublished_at is null', [month, now, by, why]);
  if (!r.rowCount) throw new LibraryError('This pack is not published.', 409, 'not_published');
}

/** The stored zip of a published pack: its file key and size, or null. */
export async function packZip(db: Queryable, month: string): Promise<{ key: string; bytes: number } | null> {
  if (!isPackMonth(month)) return null;
  if (!(await publicPack(db, month))) return null;
  const r = (await db.query<{ file_key: string; zip_bytes: string }>('select file_key, zip_bytes from loop_packs where month = $1', [month])).rows[0];
  return r ? { key: r.file_key, bytes: Number(r.zip_bytes) } : null;
}

// ---- the admin's view ----------------------------------------------------------------------------------------------

export interface AdminTrack {
  id: string; kind: MachineKind; target: string; slot: number; title: string; request: string; code: string; checks: MachineChecks; costUsd: number;
  madeOn: string; state: Row['state']; reason: string | null; decidedAt: string | null; plays: number; makeOwn: number; seconds: number | null; bpm: number | null; fileBytes: number | null;
}
const adminOf = (r: Row): AdminTrack => ({
  id: r.id, kind: r.kind, target: r.target, slot: r.slot, title: r.title_en, request: r.request_en, code: r.code, checks: r.checks, costUsd: Number(r.cost_usd),
  madeOn: r.made_on, state: r.state, reason: r.reason, decidedAt: r.decided_at ? r.decided_at.toISOString() : null, plays: r.plays, makeOwn: r.make_own,
  seconds: num(r.seconds), bpm: num(r.bpm), fileBytes: num(r.file_bytes),
});

export async function adminTracks(db: Queryable, kind: MachineKind): Promise<AdminTrack[]> {
  return (await db.query<Row>(`select ${COLUMNS} from machine_tracks where kind = $1 and state = 'passed' order by target, slot`, [kind])).rows.map(adminOf);
}
export async function adminDecided(db: Queryable, kind: MachineKind, n = 40): Promise<AdminTrack[]> {
  return (await db.query<Row>(`select ${COLUMNS} from machine_tracks where kind = $1 and state <> 'waiting' order by decided_at desc nulls last limit $2`, [kind, n])).rows.map(adminOf);
}
export async function adminTrackCode(db: Queryable, id: string): Promise<string | null> {
  return (await db.query<{ code: string }>('select code from machine_tracks where id = $1', [id])).rows[0]?.code ?? null;
}

/** Each library page with its slots, its passed count and whether it is published. */
export async function adminPages(db: Queryable, tracks: AdminTrack[]) {
  const pub = new Map((await db.query<{ page_id: string; published_at: Date; unpublished_at: Date | null }>('select page_id, published_at, unpublished_at from library_pages')).rows.map((r) => [r.page_id, r]));
  return LIBRARY_PAGES.map((p) => {
    const mine = tracks.filter((t) => t.target === p.id);
    const passed = mine.filter((t) => t.state === 'passed').length;
    const row = pub.get(p.id);
    return {
      id: p.id, title: p.words.en.title, use: p.use, sound: p.sound,
      words: { lede: p.words.en.lede, tempo: p.words.en.tempo, instruments: p.words.en.instruments, faq: p.words.en.faq, asks: p.words.en.asks, titleAr: p.words.ar.title },
      slots: Array.from({ length: LIBRARY_SLOTS }, (_, slot) => ({ slot, name: p.words.en.tracks[slot].name, track: mine.find((t) => t.slot === slot) ?? null })),
      passed,
      published: Boolean(row && !row.unpublished_at && passed >= LIBRARY_MIN_TRACKS),
      publishedAt: row && !row.unpublished_at ? row.published_at.toISOString() : null,
      canPutBack: Boolean(row?.unpublished_at) && passed >= LIBRARY_MIN_TRACKS,
    };
  });
}

/** The pack of `month` for the admin: its theme, its 8 slots, whether it is published, its downloads. */
export async function adminPack(db: Queryable, month: string, tracks: AdminTrack[]) {
  const theme = themeOf(month);
  const mine = tracks.filter((t) => t.target === month);
  const row = (await db.query<{ published_at: Date; unpublished_at: Date | null; downloads: number; zip_bytes: string; files: number }>(
    'select published_at, unpublished_at, downloads, zip_bytes, files from loop_packs where month = $1', [month])).rows[0];
  const passed = mine.filter((t) => t.state === 'passed').length;
  return {
    month, theme: theme.id, name: theme.words.en.short,
    slots: Array.from({ length: LOOP_SLOTS }, (_, slot) => ({ slot, name: theme.words.en.loops[slot].name, bars: theme.bars[slot], track: mine.find((t) => t.slot === slot) ?? null })),
    passed,
    published: Boolean(row && !row.unpublished_at), downloads: row?.downloads ?? 0, zipBytes: row ? Number(row.zip_bytes) : null,
    canPutBack: Boolean(row?.unpublished_at) && passed >= LOOP_SLOTS,
  };
}

/** Every pack ever published: month, downloads (the stop rule: 3 packs under 20 downloads each). */
export async function packDownloads(db: Queryable): Promise<{ month: string; downloads: number; published: boolean }[]> {
  return (await db.query<{ month: string; downloads: number; unpublished_at: Date | null }>('select month, downloads, unpublished_at from loop_packs order by month')).rows
    .map((r) => ({ month: r.month, downloads: r.downloads, published: r.unpublished_at === null }));
}
