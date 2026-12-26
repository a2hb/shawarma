// Moves projects from the file-based layout (~/ShawarmaProjects/<id>/: song.strudel.js, project.json,
// versions/NNNN-<time>.json + .strudel.js, chat.jsonl, history.json, samples/, exports/) into the database and file
// store, for one user. Idempotent: a project whose id the user already has is skipped.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ensureUser } from '../auth/context';
import { tx, type Db } from '../db';
import { projectKey, type LocalFileStore } from '../files';
import { scanSampleFolders } from '../http/samples';
import { ProjectStore, parseJsonl, slugify } from './store';

export interface ImportSummary {
  user: string;
  imported: { id: string; name: string; versions: number; chat: number; samples: number; exports: number }[];
  skipped: { folder: string; reason: string }[];
}

const SONG_FILES = ['song.strudel.js', 'message.txt'];   // message.txt: the oldest projects
const CHAT_ROLES = new Set(['user', 'assistant', 'proposal', 'decision', 'card']);
/** Folders the file-based store kept for itself: deleted projects and half-made duplicates. */
const isStoreFolder = (name: string) => name === '.trash' || name.startsWith('.trash-staging-');

const readText = (file: string) => fs.readFile(file, 'utf8').catch(() => null);
const validDate = (s: unknown): Date | null => {
  const d = typeof s === 'string' ? new Date(s) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
};

/** Project id for a folder: its own name (old URLs keep working) unless that could read as a path. */
function idFor(folder: string): string | null {
  if (folder && folder !== '.' && folder !== '..' && !/[\\/\0]|\.\./.test(folder) && folder.length <= 200) return folder;
  return slugify(folder) || null;
}

interface Version { seq: number; code: string; source: 'ai' | 'manual'; message: string; createdAt: Date }

async function readVersions(dir: string): Promise<Version[]> {
  const vdir = path.join(dir, 'versions');
  const names = (await fs.readdir(vdir).catch(() => [] as string[])).filter((f) => f.endsWith('.json')).sort();
  const out: Version[] = [];
  const used = new Set<number>();
  for (const f of names) {
    const base = f.slice(0, -'.json'.length);
    let meta: { createdAt?: unknown; source?: unknown; message?: unknown } = {};
    try { meta = JSON.parse((await readText(path.join(vdir, f))) ?? ''); } catch { continue; }
    const code = await readText(path.join(vdir, `${base}.strudel.js`));
    if (code === null) continue;
    const st = await fs.stat(path.join(vdir, f));
    let seq = Number(/^(\d+)-/.exec(base)?.[1] ?? NaN);
    if (!Number.isSafeInteger(seq) || seq < 1 || used.has(seq)) seq = Math.max(0, ...used) + 1;
    used.add(seq);
    out.push({
      seq, code,
      source: meta.source === 'ai' ? 'ai' : 'manual',
      message: typeof meta.message === 'string' ? meta.message : '',
      createdAt: validDate(meta.createdAt) ?? st.mtime,
    });
  }
  return out.sort((a, b) => a.seq - b.seq);
}

/** Copies a folder's regular files (not dot files), keeping their modification times. */
async function copyTree(from: string, to: string): Promise<number> {
  let n = 0;
  for (const e of await fs.readdir(from, { withFileTypes: true }).catch(() => [])) {
    if (e.name.startsWith('.')) continue;
    const src = path.join(from, e.name);
    if (e.isDirectory()) n += await copyTree(src, path.join(to, e.name));
    else if (e.isFile()) {
      await fs.mkdir(to, { recursive: true });
      await fs.copyFile(src, path.join(to, e.name));
      const st = await fs.stat(src);
      await fs.utimes(path.join(to, e.name), st.atime, st.mtime);
      n++;
    }
  }
  return n;
}

export async function importFolder(db: Db, files: LocalFileStore, folder: string, email: string, log: (line: string) => void = () => {}): Promise<ImportSummary> {
  const root = path.resolve(folder);
  const st = await fs.stat(root).catch(() => null);
  if (!st?.isDirectory()) throw new Error(`${root} is not a folder`);
  const user = await ensureUser(db, email);
  const store = new ProjectStore(db, files);
  const summary: ImportSummary = { user: user.email, imported: [], skipped: [] };

  const entries = (await fs.readdir(root, { withFileTypes: true })).filter((e) => e.isDirectory() && !isStoreFolder(e.name)).map((e) => e.name).sort();
  for (const name of entries) {
    const dir = path.join(root, name);
    let songFile: string | null = null;
    for (const f of SONG_FILES) if (await fs.stat(path.join(dir, f)).then((s) => s.isFile(), () => false)) { songFile = path.join(dir, f); break; }
    if (!songFile) { summary.skipped.push({ folder: name, reason: 'no song.strudel.js' }); continue; }
    const id = idFor(name);
    if (!id) { summary.skipped.push({ folder: name, reason: 'the folder name has no letter or digit' }); continue; }
    const taken = await db.query('select 1 from projects where owner_id = $1 and slug = $2 and trashed_at is null', [user.id, id]);
    if (taken.rowCount) { summary.skipped.push({ folder: name, reason: `already imported (project id "${id}")` }); continue; }

    const code = (await readText(songFile)) ?? '';
    const songStat = await fs.stat(songFile);
    let meta: { name?: unknown; createdAt?: unknown } = {};
    try { meta = JSON.parse((await readText(path.join(dir, 'project.json'))) ?? ''); } catch { /* missing or corrupt: the folder name */ }
    const display = typeof meta?.name === 'string' && meta.name.trim() ? meta.name.trim().slice(0, 100) : name;
    const createdAt = validDate(meta?.createdAt) ?? songStat.birthtime ?? songStat.mtime;
    const versions = await readVersions(dir);
    if (!versions.length) versions.push({ seq: 1, code, source: 'manual', message: 'imported', createdAt: songStat.mtime });
    const chat = parseJsonl((await readText(path.join(dir, 'chat.jsonl'))) ?? '')
      .filter((e): e is { role: string; at?: unknown } => Boolean(e) && typeof e === 'object' && CHAT_ROLES.has((e as { role?: unknown }).role as string));
    let history: unknown = null;
    try { history = JSON.parse((await readText(path.join(dir, 'history.json'))) ?? ''); } catch { /* none */ }

    // files first (into the new project's own folder), then every row in one transaction
    const uuid = randomUUID();
    const key = projectKey(user.id, uuid);
    await copyTree(path.join(dir, 'samples'), files.path(`${key}/samples`));   // strudel.json too
    await copyTree(path.join(dir, 'exports'), files.path(`${key}/exports`));
    try {
      await tx(db, async (c) => {
        await c.query(
          `insert into projects (id, owner_id, slug, name, code, code_rev, created_at, updated_at) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [uuid, user.id, id, display, code, versions.length, createdAt, songStat.mtime],
        );
        for (const v of versions) {
          await c.query(
            `insert into versions (project_id, seq, code, source, message, created_at) values ($1, $2, $3, $4, $5, $6)`,
            [uuid, v.seq, v.code, v.source, v.message, v.createdAt],
          );
        }
        for (const { role, ...body } of chat) {
          await c.query('insert into chat_entries (project_id, role, body, created_at) values ($1, $2, $3, $4)', [uuid, role, JSON.stringify(body), validDate(body.at) ?? songStat.mtime]);
        }
        if (history && typeof history === 'object') await c.query('insert into model_histories (project_id, body) values ($1, $2)', [uuid, JSON.stringify(history)]);
      });
    } catch (e) {
      await files.removePrefix(key).catch(() => {});
      throw new Error(`could not import ${name}: ${(e as Error).message}`, { cause: e });
    }
    // the samples and exports tables, from the copied files
    const scanned = await scanSampleFolders(files.path(`${key}/samples`));
    await store.mirrorSamples(user.id, id, scanned.flatMap((f) => f.files.map((x) => ({ sound: f.name, file: x.name, bytes: x.size, mtimeMs: x.mtimeMs }))));
    const samples = scanned.reduce((n, f) => n + f.files.length, 0);
    const exports = (await store.listExports(user.id, id)).reduce((n, e) => n + e.files.length, 0);
    summary.imported.push({ id, name: display, versions: versions.length, chat: chat.length, samples, exports });
    log(`imported ${name} as "${display}" (${versions.length} versions, ${chat.length} chat lines, ${samples} samples, ${exports} export files)`);
  }
  return summary;
}
