// Projects on Postgres: song code, versions, chat and the model conversation are rows; audio files
// (samples, exports) live in the file store under the project's own folder
// (`users/<ownerId>/projects/<projectId>/`). Every method takes the owner's user id first and only
// ever touches that owner's projects: another owner's project is simply "not found".
//
// Ids in URLs are per-owner slugs (`projects.slug`), unique among the owner's live projects.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type pg from 'pg';
import type { ProjectSummary, VersionMeta } from '@shawarma/shared';
import { tx, type Db, type Queryable } from '../db';
import { projectKey, type LocalFileStore } from '../files';

/** Parse JSON Lines, skipping blank and corrupt lines (e.g. a write cut short by a crash). */
export function parseJsonl(text: string): unknown[] {
  const out: unknown[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* skip corrupt line */ }
  }
  return out;
}

/**
 * Writes a file atomically: the data goes to a temp file next to it, which is then renamed over the
 * target, so a crash mid-write leaves either the old file or the new one, never a truncated one.
 */
export async function writeAtomic(file: string, data: string | Uint8Array): Promise<void> {
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  try {
    await fs.writeFile(tmp, data);
    await fs.rename(tmp, file);
  } catch (e) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
}

export class InvalidIdError extends Error {}
export class NotFoundError extends Error {}
export class ConflictError extends Error {}

/** A refusal of a new project by the plan's limit, as the app shows it (HTTP 402). */
export interface ProjectRefusal { error: string; code: string; canUpgrade?: boolean }
/** A new project (create, duplicate, restore) refused by the plan's project limit (HTTP 402). */
export class ProjectLimitError extends Error {
  constructor(public refusal: ProjectRefusal) { super(refusal.error); }
}
/** Counts someone's projects against their plan, on the transaction it is given; null when one more fits. */
/** `restoring`: the uuid of the project that comes back from the trash (absent for a new one). */
export type NewProjectLimit = (q: Queryable, owner: string, restoring?: string) => Promise<ProjectRefusal | null>;

/** A save based on a version that is no longer the newest one (HTTP 409). */
export class StaleVersionError extends Error {
  constructor(readonly headVersionId: string | null) {
    super('This project was saved from somewhere else (another tab?) since you loaded it. Reload the project to get the newest version; your code is still in the editor, so copy anything you want to keep first.');
  }
}

/**
 * Project id (slug) for a display name: lower-case letters and digits of any script, runs of
 * anything else collapsed to "-", accents dropped ("Café Night!" → "cafe-night"). Empty when the
 * name has no letter or digit.
 */
export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/, '');
}

/** Longest display name of a project. */
export const NAME_MAX = 100;

/**
 * `base` numbered `n` ("base 2"), shortened so that the number survives in its slug (slugs stop at 64
 * characters) and the name stays within NAME_MAX. n = 1 is `base` itself (cut to NAME_MAX).
 */
export function numberedName(base: string, n: number): string {
  const chars = Array.from(base.trim());
  if (n === 1) return chars.slice(0, NAME_MAX).join('').trimEnd();
  const tail = ` ${n}`;
  let cut = chars.slice(0, NAME_MAX - tail.length);
  while (cut.length && !slugify(`${cut.join('')}${tail}`).endsWith(`-${n}`)) cut = cut.slice(0, -1);
  const head = cut.join('').trimEnd();
  return head ? `${head}${tail}` : `${chars.slice(0, NAME_MAX - tail.length).join('').trimEnd()}${tail}`;
}

/** Ids and file names never look like paths (imported projects keep their old folder names as ids). */
function safe(part: string) {
  if (!part || part === '.' || part === '..' || /[\\/\0]|\.\./.test(part)) throw new InvalidIdError(`invalid id: ${part}`);
  return part;
}

/** Version id as the file-based store named them: 4-digit sequence number + creation time. */
export const versionId = (seq: number, createdAt: Date) => `${String(seq).padStart(4, '0')}-${createdAt.toISOString().replace(/[:.]/g, '-')}`;

const CHAT_ROLES = new Set(['user', 'assistant', 'proposal', 'decision', 'card']);
const VERSION_SOURCES = new Set(['ai', 'manual']);
const PG_UNIQUE = '23505';
const isUnique = (e: unknown) => (e as { code?: string })?.code === PG_UNIQUE;

/** A project row as the store knows it (`id` is the uuid, `slug` the URL id). */
export interface ProjectRow { id: string; ownerId: string; slug: string; name: string; codeRev: number; updatedAt: string }

export interface ExportFile { kind: 'wav' | 'mp3' | 'small' | 'mp4' | 'zip'; file: string; bytes: number }
export interface ExportEntry { name: string; createdAt: string; durationSec: number | null; files: ExportFile[] }
export interface ModelHistory { messages: unknown[]; requests: { at: number; text: string }[]; abortedTail?: boolean }
/** A sample file found on disk, for the samples table mirror. */
export interface SampleFile { sound: string; file: string; bytes: number; mtimeMs: number }

const SAMPLE_MIME: Record<string, string> = { '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.flac': 'audio/flac' };

export class ProjectStore {
  /** `maxVersions`: versions kept per project; older ones are dropped as new ones are saved (default: all). */
  constructor(private db: Db, private files: LocalFileStore, private opts: { maxVersions?: number } = {}) {}

  private limit: NewProjectLimit | null = null;
  /** The plan's project limit (hosted): every new project (create, duplicate, restore) is checked against it. */
  limitNewProjects(limit: NewProjectLimit | null): void { this.limit = limit; }

  /**
   * Runs `fn` (which adds one live project) in a transaction that holds the owner's lock and checks the plan's
   * limit first, so the app, the agent API, remixes and restores can't all pass the count at the same moment.
   */
  private async newProject<T>(owner: string, fn: (c: pg.PoolClient) => Promise<T>, o: { restoring?: string; uncounted?: boolean } = {}): Promise<T> {
    return tx(this.db, async (c) => {
      await c.query('select pg_advisory_xact_lock(hashtext($1))', [`projects:${owner}`]);
      // `uncounted`: a track the plan's count leaves out (a week's track, week/idea.ts), so the limit is not asked
      const refused = this.limit && !o.uncounted ? await this.limit(c, owner, o.restoring) : null;
      if (refused) throw new ProjectLimitError(refused);
      return fn(c);
    });
  }

  // ---- lookups ---------------------------------------------------------------------------------------

  private async row(owner: string, id: string, q: Queryable = this.db, lock = false): Promise<ProjectRow & { code: string }> {
    safe(id);
    const r = await q.query(
      `select id, owner_id, slug, name, code, code_rev, updated_at from projects
       where owner_id = $1 and slug = $2 and trashed_at is null${lock ? ' for update' : ''}`,
      [owner, id],
    );
    const p = r.rows[0];
    if (!p) throw new NotFoundError('That track was not found.');
    return { id: p.id, ownerId: p.owner_id, slug: p.slug, name: p.name, code: p.code, codeRev: p.code_rev, updatedAt: p.updated_at.toISOString() };
  }

  /** The project's row (uuid, slug, name, code revision); NotFoundError for an unknown or another owner's project. */
  async info(owner: string, id: string): Promise<ProjectRow> {
    const { code: _, ...p } = await this.row(owner, id);
    return p;
  }

  private dirKey(owner: string, projectUuid: string) { return projectKey(owner, projectUuid); }

  // ---- projects --------------------------------------------------------------------------------------

  async list(owner: string): Promise<ProjectSummary[]> {
    const r = await this.db.query(
      `select slug, name, updated_at, group_id, pinned_at from projects where owner_id = $1 and trashed_at is null order by updated_at desc, slug`,
      [owner],
    );
    return r.rows.map((p) => ({
      id: p.slug, name: p.name, updatedAt: p.updated_at.toISOString(),
      ...(p.group_id ? { groupId: p.group_id } : {}), ...(p.pinned_at ? { pinnedAt: p.pinned_at.toISOString() } : {}),
    }));
  }

  /** Pins a track to the top of the sidebar, or unpins it. */
  async setPinned(owner: string, slug: string, pinned: boolean): Promise<void> {
    const r = await this.db.query('update projects set pinned_at = $3 where owner_id = $1 and slug = $2 and trashed_at is null',
      [owner, slug, pinned ? new Date() : null]);
    if (!r.rowCount) throw new NotFoundError('That track was not found.');
  }

  /**
   * The id is a slug of the name (see slugify); the name itself is kept for display. `first`: how the first
   * version is recorded (default a manual "initial"; the API's songs are AI versions).
   */
  async create(owner: string, name: string, code = 'note("c e g").s("piano")', first: { source: 'ai' | 'manual'; message: string } = { source: 'manual', message: 'initial' },
    /**
     * A track the plan's count leaves out. `inTx` runs in the same transaction, under the owner's lock, with the new
     * project's uuid: it says whether the track may be made (by throwing) and records why it is not counted.
     */
    uncounted?: { inTx(c: pg.PoolClient, projectUuid: string): Promise<void> },
  ): Promise<ProjectSummary> {
    const display = name.trim();
    const id = slugify(display);
    if (!id) throw new InvalidIdError(`invalid project name: ${JSON.stringify(name)} (needs at least one letter or digit)`);
    safe(id);
    const createdAt = new Date();
    try {
      await this.newProject(owner, async (c) => {
        const p = await c.query(
          `insert into projects (owner_id, slug, name, code, created_at, updated_at) values ($1, $2, $3, $4, $5, $5) returning id`,
          [owner, id, display, code, createdAt],
        );
        await this.insertVersion(c, p.rows[0].id, 1, code, first.source, first.message, createdAt);
        await uncounted?.inTx(c, p.rows[0].id);
      }, { uncounted: Boolean(uncounted) });
    } catch (e) {
      throw isUnique(e) ? new ConflictError(`project already exists: ${id}`) : e;
    }
    return { id, name: display, updatedAt: createdAt.toISOString() };
  }

  /** Change a project's display name (the id stays the same, so nothing else moves). */
  async rename(owner: string, id: string, name: string): Promise<ProjectSummary> {
    const display = name.trim();
    if (!display || display.length > 100) throw new InvalidIdError('a project name needs 1-100 characters');
    safe(id);
    const r = await this.db.query(
      `update projects set name = $3 where owner_id = $1 and slug = $2 and trashed_at is null returning updated_at`,
      [owner, id, display],
    );
    if (!r.rows[0]) throw new NotFoundError('That track was not found.');
    return { id, name: display, updatedAt: r.rows[0].updated_at.toISOString() };
  }

  async readCode(owner: string, id: string): Promise<string> {
    return (await this.row(owner, id)).code;
  }

  /** A display name not yet taken: `base`, else `base 2`, `base 3`… (compared by id, i.e. slug; see numberedName). */
  private async freeName(owner: string, base: string): Promise<string> {
    for (let n = 1; n < 1000; n++) {
      const name = numberedName(base, n);
      const id = slugify(name);
      if (!id) continue;
      const taken = await this.db.query('select 1 from projects where owner_id = $1 and slug = $2 and trashed_at is null', [owner, id]);
      if (!taken.rowCount) return name;
    }
    throw new ConflictError(`no free project name for ${JSON.stringify(base)}`);
  }

  /**
   * Copies a project (song and versions) under `name`, default "<name> copy" (numbered when taken).
   * Chat, samples and exports stay with the original.
   */
  async duplicate(owner: string, id: string, name?: string): Promise<ProjectSummary> {
    const from = await this.row(owner, id);
    const display = name?.trim() ? name.trim() : await this.freeName(owner, `${from.name} copy`);
    if (display.length > 100) throw new InvalidIdError('a project name needs 1-100 characters');
    const newId = slugify(display);
    if (!newId) throw new InvalidIdError(`invalid project name: ${JSON.stringify(display)} (needs at least one letter or digit)`);
    safe(newId);
    const createdAt = new Date();
    try {
      await this.newProject(owner, async (c) => {
        const p = await c.query(
          `insert into projects (owner_id, slug, name, code, created_at, updated_at) values ($1, $2, $3, $4, $5, $5) returning id`,
          [owner, newId, display, from.code, createdAt],
        );
        await c.query(
          `insert into versions (project_id, seq, code, source, message, proposal_id, name, created_at)
           select $2, seq, code, source, message, proposal_id, name, created_at from versions where project_id = $1`,
          [from.id, p.rows[0].id],
        );
      });
    } catch (e) {
      throw isUnique(e) ? new ConflictError(`project already exists: ${newId}`) : e;
    }
    return { id: newId, name: display, updatedAt: createdAt.toISOString() };
  }

  /**
   * Deletes a project by moving it to the trash (`trashed_at`): it leaves the list, its id is free
   * again, and its rows and files stay until they are purged. A shared track stops being shared (its page
   * is gone, and the versions friends sent back are deleted); after a restore the owner shares it again by hand, with
   * the same link.
   */
  async remove(owner: string, id: string): Promise<{ trashed: string }> {
    safe(id);
    const at = new Date();
    return tx(this.db, async (c) => {
      const r = await c.query(
        `update projects set trashed_at = $3 where owner_id = $1 and slug = $2 and trashed_at is null returning id`,
        [owner, id, at],
      );
      if (!r.rows[0]) throw new NotFoundError('That track was not found.');
      await c.query('update shares set stopped_at = coalesce(stopped_at, $2) where project_id = $1', [r.rows[0].id, at]);
      // the friends' versions go with the page, as at Stop sharing (shares/shares.ts stopSharing): a restore and a new
      // share bring the link back, never them
      await c.query('delete from share_versions where share_id in (select id from shares where project_id = $1)', [r.rows[0].id]);
      return { trashed: `${id}-${at.toISOString().replace(/[:.]/g, '-')}` };
    });
  }

  // ---- trash ----------------------------------------------------------------------------------------

  /** Projects in the trash (newest first), with the bytes of their samples and exports. */
  async listTrash(owner: string): Promise<{ uuid: string; slug: string; name: string; trashedAt: string; bytes: number }[]> {
    const r = await this.db.query(
      `select p.id, p.slug, p.name, p.trashed_at,
         (coalesce((select sum(bytes) from samples where project_id = p.id), 0)
          + coalesce((select sum(bytes) from exports where project_id = p.id), 0))::float8 as bytes
       from projects p where p.owner_id = $1 and p.trashed_at is not null order by p.trashed_at desc`,
      [owner],
    );
    return r.rows.map((p) => ({ uuid: p.id, slug: p.slug, name: p.name, trashedAt: p.trashed_at.toISOString(), bytes: p.bytes }));
  }

  private async trashed(owner: string, uuid: string): Promise<{ id: string; slug: string; name: string }> {
    if (!/^[0-9a-f-]{36}$/i.test(uuid)) throw new InvalidIdError(`invalid id: ${uuid}`);
    const r = await this.db.query('select id, slug, name from projects where owner_id = $1 and id = $2 and trashed_at is not null', [owner, uuid]);
    if (!r.rows[0]) throw new NotFoundError('That project is not in the trash.');
    return r.rows[0];
  }

  /**
   * Brings a project back from the trash, with its own id (slug) and name when no live project took that id
   * meanwhile (links and drafts keep working, also after a rename). Else it comes back under a free name,
   * "<name> 2" (numbered like duplicates).
   */
  async restore(owner: string, uuid: string): Promise<ProjectSummary> {
    const p = await this.trashed(owner, uuid);
    const ownFree = !(await this.db.query('select 1 from projects where owner_id = $1 and slug = $2 and trashed_at is null', [owner, p.slug])).rowCount;
    const name = ownFree ? p.name : await this.freeName(owner, p.name);
    const slug = ownFree ? p.slug : slugify(name) || p.slug;
    try {
      const r = await this.newProject(owner, (c) => c.query(
        'update projects set trashed_at = null, slug = $3, name = $4 where owner_id = $1 and id = $2 and trashed_at is not null returning updated_at',
        [owner, uuid, slug, name],
      ), { restoring: uuid });
      if (!r.rows[0]) throw new NotFoundError('That project is not in the trash.');
      return { id: slug, name, updatedAt: r.rows[0].updated_at.toISOString() };
    } catch (e) {
      throw isUnique(e) ? new ConflictError(`project already exists: ${slug}`) : e;
    }
  }

  /** Deletes a project in the trash for good: its rows and its files (which stop counting toward storage). */
  async deleteForever(owner: string, uuid: string): Promise<void> {
    const p = await this.trashed(owner, uuid);
    // the trash check and the delete in one statement: a restore in between keeps the project (and its files)
    const r = await this.db.query('delete from projects where owner_id = $1 and id = $2 and trashed_at is not null', [owner, p.id]);
    if (!r.rowCount) throw new NotFoundError('That project is not in the trash.');
    await this.files.removePrefix(this.dirKey(owner, p.id));
  }

  // ---- versions --------------------------------------------------------------------------------------

  private async insertVersion(c: Queryable, projectUuid: string, seq: number, code: string, source: string, message: string, createdAt: Date) {
    await c.query(
      `insert into versions (project_id, seq, code, source, message, created_at) values ($1, $2, $3, $4, $5, $6)`,
      [projectUuid, seq, code, source, message, createdAt],
    );
  }

  private async head(c: Queryable, projectUuid: string): Promise<{ seq: number; id: string } | null> {
    const r = await c.query('select seq, created_at from versions where project_id = $1 order by seq desc limit 1', [projectUuid]);
    return r.rows[0] ? { seq: r.rows[0].seq, id: versionId(r.rows[0].seq, r.rows[0].created_at) } : null;
  }

  async saveVersion(owner: string, id: string, code: string, source: 'ai' | 'manual', message: string): Promise<VersionMeta> {
    const { previousVersionId: _, ...meta } = await this.saveVersionChecked(owner, id, code, source, message);
    return meta;
  }

  /**
   * saveVersion, but only while `baseVersionId` is still the newest version (undefined: no check), so a
   * second tab or a stale card cannot overwrite newer work. Throws StaleVersionError otherwise. The
   * project row is locked for the check and the write, so concurrent saves cannot interleave.
   */
  async saveVersionChecked(owner: string, id: string, code: string, source: 'ai' | 'manual', message: string, baseVersionId?: string | null): Promise<VersionMeta & { previousVersionId: string | null }> {
    if (!VERSION_SOURCES.has(source)) throw new InvalidIdError(`invalid version source: ${source}`);
    return tx(this.db, async (c) => {
      const p = await this.row(owner, id, c, true);
      const head = await this.head(c, p.id);
      const headId = head?.id ?? null;
      if (baseVersionId !== undefined && baseVersionId !== headId) throw new StaleVersionError(headId);
      const createdAt = new Date();
      const seq = (head?.seq ?? 0) + 1;
      await this.insertVersion(c, p.id, seq, code, source, message, createdAt);
      // named versions are the ones the user marked to keep: never pruned
      if (this.opts.maxVersions) await c.query('delete from versions where project_id = $1 and seq <= $2 and name is null', [p.id, seq - this.opts.maxVersions]);
      await c.query('update projects set code = $2, code_rev = code_rev + 1, updated_at = $3 where id = $1', [p.id, code, createdAt]);
      return { id: versionId(seq, createdAt), createdAt: createdAt.toISOString(), source, message, previousVersionId: headId };
    });
  }

  async listVersions(owner: string, id: string): Promise<VersionMeta[]> {
    const p = await this.row(owner, id);
    const r = await this.db.query('select seq, source, message, name, created_at from versions where project_id = $1 order by seq', [p.id]);
    return r.rows.map((v) => ({
      id: versionId(v.seq, v.created_at), createdAt: v.created_at.toISOString(), source: v.source, message: v.message, n: v.seq,
      ...(v.name ? { name: v.name } : {}),
    }));
  }

  /** Names a version (an empty name clears it). */
  async renameVersion(owner: string, id: string, vid: string, name: string): Promise<void> {
    safe(vid);
    const p = await this.row(owner, id);
    const seq = Number(/^(\d+)-/.exec(vid)?.[1] ?? NaN);
    const clean = name.replace(/\s+/g, ' ').trim().slice(0, 80);
    const r = Number.isSafeInteger(seq)
      ? await this.db.query('update versions set name = $3 where project_id = $1 and seq = $2 returning seq, created_at', [p.id, seq, clean || null])
      : { rows: [] as pg.QueryResultRow[] };
    const v = r.rows[0];
    if (!v || versionId(v.seq, v.created_at) !== vid) throw new NotFoundError(`version not found: ${vid}`);
  }

  async readVersion(owner: string, id: string, vid: string): Promise<string> {
    safe(vid);
    const p = await this.row(owner, id);
    const seq = Number(/^(\d+)-/.exec(vid)?.[1] ?? NaN);
    const r = Number.isSafeInteger(seq)
      ? await this.db.query('select seq, code, created_at from versions where project_id = $1 and seq = $2', [p.id, seq])
      : { rows: [] as pg.QueryResultRow[] };
    const v = r.rows[0];
    if (!v || versionId(v.seq, v.created_at) !== vid) throw new NotFoundError(`version not found: ${vid}`);
    return v.code;
  }

  /** Id of the newest version, or null when the project has none. */
  async headVersionId(owner: string, id: string): Promise<string | null> {
    return (await this.head(this.db, (await this.row(owner, id)).id))?.id ?? null;
  }

  // ---- chat and the model conversation ---------------------------------------------------------------

  /** One chat line: `{ role, ...fields }`, stored with the time it was written (`at`). */
  async appendChat(owner: string, id: string, entry: object): Promise<void> {
    const { role, ...rest } = entry as { role?: unknown };
    if (typeof role !== 'string' || !CHAT_ROLES.has(role)) throw new InvalidIdError(`invalid chat role: ${String(role)}`);
    const p = await this.row(owner, id);
    const at = new Date();
    await this.db.query('insert into chat_entries (project_id, role, body, created_at) values ($1, $2, $3, $4)', [p.id, role, JSON.stringify({ at: at.toISOString(), ...rest }), at]);
  }

  async readChat(owner: string, id: string): Promise<object[]> {
    const p = await this.row(owner, id);
    const r = await this.db.query('select role, body from chat_entries where project_id = $1 order by id', [p.id]);
    return r.rows.map(({ role, body }) => {
      const { at, ...rest } = body as { at?: string };
      return { at, role, ...rest };
    });
  }

  /** The stored model conversation, or null when missing or not in the expected shape. */
  async readModelHistory(owner: string, id: string): Promise<ModelHistory | null> {
    const p = await this.row(owner, id);
    const h = (await this.db.query('select body from model_histories where project_id = $1', [p.id])).rows[0]?.body;
    if (!h || !Array.isArray(h.messages) || !Array.isArray(h.requests)) return null;
    return { messages: h.messages, requests: h.requests, ...(h.abortedTail ? { abortedTail: true } : {}) };
  }

  async writeModelHistory(owner: string, id: string, history: object): Promise<void> {
    const p = await this.row(owner, id);
    await this.db.query(
      `insert into model_histories (project_id, body, updated_at) values ($1, $2, now())
       on conflict (project_id) do update set body = excluded.body, updated_at = now()`,
      [p.id, JSON.stringify(history)],
    );
  }

  // ---- files: the project folder, samples, exports ---------------------------------------------------

  /** The project's folder in the file store (created when missing), e.g. for "Reveal in Finder". */
  async projectDir(owner: string, id: string): Promise<string> {
    const p = await this.row(owner, id);
    const dir = this.files.path(this.dirKey(owner, p.id));
    await fs.mkdir(dir, { recursive: true });
    return dir;
  }

  /** The project's samples folder (one sub-folder per sound); may not exist yet. */
  async samplesDir(owner: string, id: string): Promise<string> {
    const p = await this.row(owner, id);
    return this.files.path(`${this.dirKey(owner, p.id)}/samples`);
  }

  /** The project's exports folder; may not exist yet. */
  async exportsDir(owner: string, id: string): Promise<string> {
    const p = await this.row(owner, id);
    return this.files.path(`${this.dirKey(owner, p.id)}/exports`);
  }

  async exportPath(owner: string, id: string, file: string): Promise<string> {
    safe(file);
    return path.join(await this.exportsDir(owner, id), file);
  }

  /** Sound names from the project's samples folder (one sub-folder per sound). */
  async sampleNames(owner: string, id: string): Promise<string[]> {
    const entries = await fs.readdir(await this.samplesDir(owner, id), { withFileTypes: true }).catch(() => []);
    return entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name);
  }

  /** Brings the samples table in line with the sample files found on disk (the files are the truth). */
  async mirrorSamples(owner: string, id: string, found: readonly SampleFile[]): Promise<void> {
    const p = await this.row(owner, id);
    const base = this.dirKey(owner, p.id);
    await tx(this.db, async (c) => {
      await c.query('select pg_advisory_xact_lock(hashtext($1))', [`samples:${p.id}`]);
      await c.query(`delete from samples where project_id = $1 and not ((sound_name || '/' || file_name) = any($2::text[]))`, [p.id, found.map((f) => `${f.sound}/${f.file}`)]);
      if (!found.length) return;
      await c.query(
        `insert into samples (project_id, sound_name, file_name, key, bytes, mime, created_at)
         select $1::uuid, * from unnest($2::text[], $3::text[], $4::text[], $5::int[], $6::text[], $7::timestamptz[])
         on conflict (project_id, sound_name, file_name) do update set key = excluded.key, bytes = excluded.bytes, mime = excluded.mime, created_at = excluded.created_at`,
        [
          p.id, found.map((f) => f.sound), found.map((f) => f.file), found.map((f) => `${base}/samples/${f.sound}/${f.file}`),
          found.map((f) => f.bytes), found.map((f) => SAMPLE_MIME[path.extname(f.file)] ?? 'application/octet-stream'), found.map((f) => new Date(f.mtimeMs)),
        ],
      );
    });
  }

  /**
   * Finished exports (newest first), grouped by file stem: the WAV, the MP3 and the optional small copy.
   * Read from the exports folder (the files are the truth) and mirrored into the exports table. The scan and
   * the mirror run under one per-project lock, so a listing that read the folder before a new file arrived
   * cannot drop that file's row after a newer listing wrote it.
   */
  async listExports(owner: string, id: string): Promise<ExportEntry[]> {
    const p = await this.row(owner, id);
    const dir = this.files.path(`${this.dirKey(owner, p.id)}/exports`);
    const byStem = new Map<string, ExportEntry>();
    await tx(this.db, async (c) => {
      await c.query('select pg_advisory_xact_lock(hashtext($1))', [`exports:${p.id}`]);
      const names = await fs.readdir(dir).catch(() => [] as string[]);
      const rows: ExportRow[] = [];
      for (const [file, stem, kind] of exportFiles(names)) {
        const st = await fs.stat(path.join(dir, file)).catch(() => null);
        if (!st?.isFile()) continue;
        const e = byStem.get(stem) ?? { name: stem, createdAt: st.mtime.toISOString(), durationSec: null, files: [] };
        e.files.push({ kind, file, bytes: st.size });
        if (st.mtime.toISOString() > e.createdAt) e.createdAt = st.mtime.toISOString();
        const durationSec = kind === 'wav' ? await wavDuration(path.join(dir, file)).catch(() => null) : null;
        if (kind === 'wav') e.durationSec = durationSec;
        byStem.set(stem, e);
        rows.push({ stem, kind, file, bytes: st.size, at: st.mtime, durationSec });
      }
      await this.mirrorExports(c, p.id, this.dirKey(owner, p.id), rows);
    });
    const order = { wav: 0, mp3: 1, small: 2, mp4: 3, zip: 4 } as const;
    for (const e of byStem.values()) e.files.sort((a, b) => order[a.kind] - order[b.kind]);
    return [...byStem.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /** Mirrors the scanned export files into the exports table (the caller holds the project's exports lock). */
  private async mirrorExports(c: Queryable, projectUuid: string, base: string, rows: ExportRow[]) {
    await c.query(`delete from exports where project_id = $1 and not ((stem || '/' || kind) = any($2::text[]))`, [projectUuid, rows.map((r) => `${r.stem}/${r.kind}`)]);
    if (!rows.length) return;
    await c.query(
      `insert into exports (project_id, stem, kind, key, bytes, duration_sec, created_at)
       select $1::uuid, * from unnest($2::text[], $3::text[], $4::text[], $5::bigint[], $6::float8[], $7::timestamptz[])
       on conflict (project_id, stem, kind) do update set key = excluded.key, bytes = excluded.bytes, duration_sec = excluded.duration_sec, created_at = excluded.created_at`,
      [projectUuid, rows.map((r) => r.stem), rows.map((r) => r.kind), rows.map((r) => `${base}/exports/${r.file}`), rows.map((r) => r.bytes), rows.map((r) => r.durationSec), rows.map((r) => r.at)],
    );
  }

  /** Deletes every file of one export (by stem). */
  async removeExport(owner: string, id: string, name: string): Promise<void> {
    const entry = (await this.listExports(owner, id)).find((e) => e.name === name);
    if (!entry) throw new NotFoundError(`export not found: ${name}`);
    for (const f of entry.files) await fs.rm(await this.exportPath(owner, id, f.file), { force: true });
    await this.listExports(owner, id);   // the table follows the files
  }
}

interface ExportRow { stem: string; kind: ExportFile['kind']; file: string; bytes: number; at: Date; durationSec: number | null }

/**
 * Export files by stem and kind, sorted by name (dot files are leftovers). An export is `<stem>.wav` + `<stem>.mp3`
 * (+ `<stem>-small.mp3`), or `<stem>.mp4`, or a parts pack `<stem>.zip`. A stem may itself end in "-small" (a track called "Beach Small"), so
 * `<x>-small.mp3` is the small copy of `<x>` only when `<x>-small.wav` is not there and `<x>` has its own WAV or MP3.
 */
export function exportFiles(names: readonly string[]): [file: string, stem: string, kind: ExportFile['kind']][] {
  const have = new Set(names);
  const out: [string, string, ExportFile['kind']][] = [];
  for (const file of names.toSorted()) {
    if (file.startsWith('.')) continue;   // finish leftovers and temp files
    const m = /^(.+)(\.mp3|\.wav|\.mp4|\.zip)$/.exec(file);
    if (!m) continue;
    const [, stem, ext] = m;
    // a parts pack is an export of its own, named by its whole file name: never one of an audio export's files
    if (ext === '.zip') { out.push([file, file, 'zip']); continue; }
    const small = ext === '.mp3' ? /^(.+)-small$/.exec(stem)?.[1] : undefined;
    if (small !== undefined && !have.has(`${stem}.wav`) && (have.has(`${small}.wav`) || have.has(`${small}.mp3`))) out.push([file, small, 'small']);
    else out.push([file, stem, ext === '.wav' ? 'wav' : ext === '.mp3' ? 'mp3' : 'mp4']);
  }
  return out;
}

/** Duration of a PCM WAV from its header (fmt byte rate and data chunk size). */
export async function wavDuration(file: string): Promise<number | null> {
  const fh = await fs.open(file, 'r');
  try {
    const head = Buffer.alloc(4096);
    const { bytesRead } = await fh.read(head, 0, head.length, 0);
    const buf = head.subarray(0, bytesRead);
    if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') return null;
    let byteRate = 0;
    for (let off = 12; off + 8 <= buf.length;) {
      const tag = buf.toString('ascii', off, off + 4);
      const size = buf.readUInt32LE(off + 4);
      if (tag === 'fmt ' && off + 16 <= buf.length) byteRate = buf.readUInt32LE(off + 8 + 8);
      if (tag === 'data') {
        if (!byteRate) return null;
        // a data size of 0 or past the end (streamed header) falls back to the file's own length
        const st = await fh.stat();
        const avail = st.size - (off + 8);
        const bytes = size > 0 && size <= avail ? size : avail;
        return bytes / byteRate;
      }
      off += 8 + size + (size % 2);
    }
    return null;
  } finally {
    await fh.close();
  }
}
