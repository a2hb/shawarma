import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { Context, Hono } from 'hono';
import type { AppEnv } from '../auth/context';
import type { SampleTokenClaims } from '../auth/sessions';
import type { ProjectStore } from '../projects/store';
import { PayloadTooLargeError, streamToFile } from './exports';
import { hostAllowed } from './guard';

// A project's own samples: <project folder>/samples/<folder>/<file> in the file store, one folder per sound
// (`s("<folder>")`, files are its variants `:0..n` in name order), plus a generated strudel.json.
//
//   GET    /api/projects/:id/samples                    list (also refreshes strudel.json)
//   PUT    /api/projects/:id/samples/:folder/:file      raw audio body (wav/mp3/ogg/flac, checked by content)
//   DELETE /api/projects/:id/samples/:folder/:file      one file
//   DELETE /api/projects/:id/samples/:folder            a whole folder
//   GET    /samples/<token>/:id/strudel.json            the sample map, for the song runtime
//   GET    /samples/<token>/:id/:folder/:file           a sample file, for the song runtime
//
// The song runtime is an opaque-origin sandbox: its fetches carry `Origin: null`, which the API guard
// refuses (and which any sandboxed page on any website also sends). So the files are served outside
// /api, read-only, only to local Host headers, under a random token minted when the server starts. The
// app learns the token from the (origin-checked) list route; another website cannot guess it. In hosted
// mode the token is per user, signed and expiring (auth/sessions.ts sampleTokens), and it alone decides
// whose files are served: a token for one user never reaches another user's projects. The app's tokens also
// name the one project they were made for and the person's token epoch ("Sign out everywhere" ends them).
//
// An upload is streamed to a temp file (never held in memory), one at a time per person; the storage limit is
// checked with the declared size before the body is read, and again with the real size before it lands.
//
// The files on disk are the truth for listings; each listing also mirrors them into the samples table.

export const SAMPLE_MAX_BYTES = 25 * 1024 * 1024;
export const SAMPLE_MAX_FILES = 500;
const AUDIO_TYPES: Record<string, string> = { '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.flac': 'audio/flac' };
export const SAMPLE_EXTENSIONS = Object.keys(AUDIO_TYPES);
const MAP_FILE = 'strudel.json';

/** The raw upload route (exempt from the API's JSON content-type rule and 1 MB body cap; it has its own). */
export const isSampleUpload = (method: string, p: string) => method === 'PUT' && /^\/api\/projects\/[^/]+\/samples\/[^/]+\/[^/]+$/.test(p);

const FOLDER = /^[a-z][a-z0-9_]{0,39}$/;
/** Sample file names: letters and digits of any script (Arabic too), "_" and "-", and an audio extension. */
const FILE = /^[\p{L}\p{N}][\p{L}\p{N}_-]{0,79}\.(wav|mp3|ogg|flac)$/u;

const fold = (s: string) => s.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase();
/** Lower case, accents off Latin letters ("Café" -> "cafe"), every other script kept as it is (NFC). */
const foldName = (s: string) => s.normalize('NFKD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC').toLowerCase();

/**
 * A folder (= sound) name usable as `s("…")`: lower-case letters, digits and `_`, starting with a letter
 * ("My Kicks!" -> "my_kicks"). Null when nothing usable is left.
 */
export function safeFolderName(raw: string): string | null {
  const s = fold(raw).replace(/[^a-z0-9]+/g, '_').replace(/^[_0-9]+|_+$/g, '').slice(0, 40).replace(/_+$/, '');
  return FOLDER.test(s) ? s : null;
}

/** The sample file extension of a name (".wav", ...), or null for any other. */
export const sampleExtension = (raw: string): string | null => {
  const ext = path.extname(raw).toLowerCase();
  return ext in AUDIO_TYPES ? ext : null;
};

/**
 * A file name with an allowed audio extension ("Kick 01.WAV" -> "kick-01.wav", "طبلة.wav" stays "طبلة.wav"):
 * letters and digits of any script are kept. Null when unusable (no letter or digit left: the upload route then
 * picks a free "sample-<n>" name).
 */
export function safeFileName(raw: string): string | null {
  if (/[\\/\0]/.test(raw)) return null;
  const ext = sampleExtension(raw);
  if (!ext) return null;
  const stem = [...foldName(raw.slice(0, -ext.length)).replace(/[^\p{L}\p{N}_]+/gu, '-').replace(/^[-_]+|-+$/g, '')].slice(0, 80).join('').replace(/-+$/, '');
  const name = `${stem}${ext}`;
  return stem && FILE.test(name) ? name : null;
}

/** Whether the bytes look like the format the extension claims (magic numbers). */
export function sniffAudio(head: Uint8Array, ext: string): boolean {
  const ascii = (o: number, n: number) => String.fromCharCode(...head.subarray(o, o + n));
  switch (ext) {
    case '.wav': return head.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WAVE';
    case '.ogg': return head.length >= 4 && ascii(0, 4) === 'OggS';
    case '.flac': return head.length >= 4 && ascii(0, 4) === 'fLaC';
    case '.mp3': return head.length >= 3 && (ascii(0, 3) === 'ID3' || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0));
    default: return false;
  }
}

export interface SampleFolder { name: string; files: { name: string; size: number }[] }

/** Variant order: natural sort, so kick2 comes before kick10. */
const byName = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });

/** strudel.json for the folders: `{ "<folder>": ["<folder>/<file>", …] }` (paths relative to the map). */
export function buildStrudelJson(folders: readonly SampleFolder[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const f of folders.toSorted((a, b) => byName(a.name, b.name))) {
    if (!FOLDER.test(f.name)) continue;
    const files = f.files.map((x) => x.name).filter((n) => FILE.test(n)).sort(byName);
    if (files.length) out[f.name] = files.map((n) => `${encodeURIComponent(f.name)}/${encodeURIComponent(n)}`);
  }
  return out;
}

export type ScannedFolder = { name: string; files: { name: string; size: number; mtimeMs: number }[] };

/** The sample folders and files in a samples dir (valid names only, natural order); [] when it is missing. */
export async function scanSampleFolders(dir: string): Promise<ScannedFolder[]> {
  const folders: ScannedFolder[] = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (!e.isDirectory() || !FOLDER.test(e.name)) continue;
    const files: ScannedFolder['files'] = [];
    for (const f of await fs.readdir(path.join(dir, e.name), { withFileTypes: true }).catch(() => [])) {
      if (!f.isFile() || !FILE.test(f.name)) continue;
      const st = await fs.stat(path.join(dir, e.name, f.name)).catch(() => null);
      if (st) files.push({ name: f.name, size: st.size, mtimeMs: st.mtimeMs });
    }
    if (files.length) folders.push({ name: e.name, files: files.sort((a, b) => byName(a.name, b.name)) });
  }
  return folders.sort((a, b) => byName(a.name, b.name));
}

class SampleError extends Error {
  constructor(readonly status: 400 | 404 | 409 | 413 | 415 | 429, message: string) { super(message); }
}

/** Unscoped sample tokens (no project in them) are taken only when they live this long at most (render tokens). */
export const UNSCOPED_TOKEN_MAX_MS = 31 * 60 * 1000;

export interface SampleRouteOptions {
  /** This server's port: the song runtime fetches the files from http://127.0.0.1:<port>/samples/… */
  serverPort: number;
  maxBytes?: number;
  maxFiles?: number;
  /** Fixed token (tests); default: random per server start. */
  token?: string;
  /**
   * Hosted mode: per-user signed, expiring tokens instead of the one server token. The song runtime's
   * fetches carry no cookies (opaque origin), so the token alone says whose files are asked for.
   */
  tokens?: {
    issue(userId: string, scope?: { project?: string; epoch?: number }): string;
    verify(token: string): string | null;
    /** What the token says (project, epoch, expiry); without it every token counts as unscoped. */
    claims?(token: string): SampleTokenClaims | null;
    /** The person's current token epoch; without it the epoch is not checked. */
    epoch?(userId: string): Promise<number>;
  };
  /** Where the runtime fetches the files from (default http://127.0.0.1:<serverPort>). */
  origin?: string;
  /** Hosted mode: PUBLIC_URL's host, answered besides localhost. */
  publicHost?: string;
  /**
   * Storage limits (hosted mode): called before a file of `bytes` is written (replacing one of
   * `replacing` bytes, 0 for a new file); returns a message to refuse it with, or null.
   */
  quota?: (owner: string, projectId: string, bytes: number, replacing: number, folders: ScannedFolder[]) => Promise<string | null>;
}

export function registerSampleRoutes(app: Hono<AppEnv>, store: ProjectStore, opts: SampleRouteOptions) {
  const token = opts.token ?? randomBytes(16).toString('hex');
  const maxBytes = opts.maxBytes ?? SAMPLE_MAX_BYTES;
  const maxFiles = opts.maxFiles ?? SAMPLE_MAX_FILES;
  /** A project of the signed-in user: its samples folder (NotFoundError / InvalidIdError otherwise). */
  type Project = { owner: string; id: string; dir: string };
  const project = async (c: Context<AppEnv>): Promise<Project> => {
    const owner = c.get('user').id;
    const id = c.req.param('id') ?? '';
    return { owner, id, dir: await store.samplesDir(owner, id) };
  };
  /** One mutation (and map rewrite) at a time per project. */
  const locks = new Map<string, Promise<unknown>>();
  const serial = <T>(p: Project, fn: () => Promise<T>): Promise<T> => {
    const id = p.dir;
    const run = (locks.get(id) ?? Promise.resolve()).then(fn, fn);
    const tail = run.catch(() => {});
    locks.set(id, tail);
    void tail.then(() => { if (locks.get(id) === tail) locks.delete(id); });
    return run;
  };

  const scan = (p: Project) => scanSampleFolders(p.dir);
  /** Hosted: the token for this project's runtime: this project only, and the person's current token epoch. */
  const appToken = async (p: Project) => {
    const t = opts.tokens!;
    const project = (await store.info(p.owner, p.id)).id;
    const epoch = t.epoch ? await t.epoch(p.owner) : undefined;
    return t.issue(p.owner, { project, ...(epoch !== undefined ? { epoch } : {}) });
  };
  /** People with an upload arriving now: one at a time each (the next one waits for no body: 429). */
  const uploading = new Set<string>();
  const tooBig = () => new SampleError(413, `That file is larger than ${Math.round(maxBytes / 1024 / 1024)} MB. Trim or compress it, then upload it again.`);
  /** A free "sample-<n>" name in `dir` for a file whose name kept no letter or digit. */
  const freeName = async (dir: string, ext: string) => {
    const taken = new Set(await fs.readdir(dir).catch(() => [] as string[]));
    for (let n = 1; ; n++) if (!taken.has(`sample-${n}${ext}`)) return `sample-${n}${ext}`;
  };

  /** Rewrites strudel.json when it differs from the folders on disk; returns the listing. */
  async function refresh(p: Project) {
    const folders = await scan(p);
    const dir = p.dir;
    await store.mirrorSamples(p.owner, p.id, folders.flatMap((f) => f.files.map((x) => ({ sound: f.name, file: x.name, bytes: x.size, mtimeMs: x.mtimeMs }))));
    const map = JSON.stringify(buildStrudelJson(folders), null, 2) + '\n';
    const current = await fs.readFile(path.join(dir, MAP_FILE), 'utf8').catch(() => null);
    if (current !== map && (folders.length || current !== null)) {
      await fs.mkdir(dir, { recursive: true });
      const tmp = path.join(dir, `.${MAP_FILE}.${randomBytes(4).toString('hex')}`);
      await fs.writeFile(tmp, map);
      await fs.rename(tmp, path.join(dir, MAP_FILE));
    }
    const hash = createHash('sha1');
    for (const f of folders) for (const x of f.files) hash.update(`${f.name}/${x.name}:${x.size}:${x.mtimeMs}\n`);
    return {
      folders: folders.map((f) => ({ name: f.name, files: f.files.map(({ name, size }) => ({ name, size })) })),
      mapUrl: `${opts.origin ?? `http://127.0.0.1:${opts.serverPort}`}/samples/${opts.tokens ? await appToken(p) : token}/${encodeURIComponent(p.id)}/${MAP_FILE}`,
      version: hash.digest('hex').slice(0, 12),
      limits: { maxBytes, maxFiles, extensions: SAMPLE_EXTENSIONS },
    };
  }

  const fail = (c: Context, e: unknown) => {
    if (e instanceof SampleError) return c.json({ error: e.message }, e.status);
    throw e;
  };
  const names = (c: Context) => {
    const folder = c.req.param('folder') ?? '';
    const file = c.req.param('file');
    if (!FOLDER.test(folder)) throw new SampleError(400, `"${folder}" is not a valid sample folder name (lower-case letters, digits and _, starting with a letter).`);
    if (file !== undefined && !FILE.test(file)) throw new SampleError(400, `"${file}" is not a valid sample file name.`);
    return { folder, file };
  };

  app.get('/api/projects/:id/samples', async (c) => {
    const p = await project(c);
    return c.json(await serial(p, () => refresh(p)));
  });

  app.put('/api/projects/:id/samples/:folder/:file', async (c) => {
    let owner: string | null = null;
    let tmp: string | null = null;
    try {
      const p = await project(c);
      const folder = safeFolderName(c.req.param('folder'));
      if (!folder) throw new SampleError(400, 'Give the sample a folder name with at least one letter, e.g. "kick".');
      const raw = c.req.param('file');
      const ext = sampleExtension(raw);
      if (!ext) throw new SampleError(415, `Only ${SAMPLE_EXTENSIONS.join(', ')} files can be added as samples.`);
      if (/[\\/\0]/.test(raw)) throw new SampleError(400, `"${raw}" is not a valid sample file name.`);
      const named = safeFileName(raw);   // null: no letter or digit left, a free "sample-<n>" name is picked
      const declared = Number(c.req.header('content-length') ?? NaN);
      if (Number.isFinite(declared) && declared > maxBytes) throw tooBig();
      // one upload per person at a time: the rest wait for nothing and hold no bytes
      if (uploading.has(p.owner)) throw new SampleError(429, 'You are already adding a sample. Wait for it to finish, then try again.');
      owner = p.owner;
      uploading.add(owner);
      const dir = path.join(p.dir, folder);
      // before any byte is read: the file count, and the storage left for the size the request declares
      {
        const folders = await scan(p);
        const existing = named ? await fs.stat(path.join(dir, named)).catch(() => null) : null;
        if (!existing && folders.reduce((n, f) => n + f.files.length, 0) >= maxFiles) throw new SampleError(409, `This project already has ${maxFiles} samples. Delete some before adding more.`);
        if (Number.isFinite(declared)) {
          const refused = await opts.quota?.(p.owner, p.id, declared, existing?.size ?? 0, folders);
          if (refused) throw new SampleError(413, refused);
        }
      }
      // the body goes to a temp file in the samples folder, counted as it arrives (never kept in memory)
      await fs.mkdir(p.dir, { recursive: true });
      tmp = path.join(p.dir, `.upload-${randomBytes(6).toString('hex')}`);
      let head = Buffer.alloc(0);
      let size: number;
      try {
        size = await streamToFile(c.req.raw.body, tmp, { limit: maxBytes, onData: (b) => { if (head.length < 16) head = Buffer.concat([head, b.subarray(0, 16 - head.length)]); } });
      } catch (e) {
        if (e instanceof PayloadTooLargeError) throw tooBig();
        throw e;
      }
      if (size === 0) throw new SampleError(400, 'The file is empty.');
      if (!sniffAudio(head, ext)) throw new SampleError(415, `"${raw}" does not look like a ${ext.slice(1).toUpperCase()} file. Save it again as WAV, MP3, OGG or FLAC.`);
      const upload = tmp;
      return c.json(await serial(p, async () => {
        await fs.mkdir(dir, { recursive: true });
        const file = named ?? await freeName(dir, ext);
        const target = path.join(dir, file);
        const existing = await fs.stat(target).catch(() => null);
        const folders = await scan(p);
        if (!existing) {
          const count = folders.reduce((n, f) => n + f.files.length, 0);
          if (count >= maxFiles) throw new SampleError(409, `This project already has ${maxFiles} samples. Delete some before adding more.`);
        }
        // the real size, checked while this person has no other upload running (one at a time, above)
        const refused = await opts.quota?.(p.owner, p.id, size, existing?.size ?? 0, folders);
        if (refused) throw new SampleError(413, refused);
        await fs.rename(upload, target);
        return { ...(await refresh(p)), added: { folder, file } };
      }));
    } catch (e) { return fail(c, e); }
    finally {
      if (tmp) await fs.rm(tmp, { force: true }).catch(() => {});
      if (owner) uploading.delete(owner);
    }
  });

  app.delete('/api/projects/:id/samples/:folder/:file', async (c) => {
    try {
      const p = await project(c);
      const { folder, file } = names(c);
      return c.json(await serial(p, async () => {
        const dir = path.join(p.dir, folder);
        const gone = await fs.rm(path.join(dir, file!)).then(() => true, () => false);
        if (!gone) throw new SampleError(404, `There is no sample ${folder}/${file}.`);
        await fs.rmdir(dir).catch(() => {}); // only when now empty
        return refresh(p);
      }));
    } catch (e) { return fail(c, e); }
  });

  app.delete('/api/projects/:id/samples/:folder', async (c) => {
    try {
      const p = await project(c);
      const { folder } = names(c);
      return c.json(await serial(p, async () => {
        const dir = path.join(p.dir, folder);
        if (!(await fs.stat(dir).catch(() => null))?.isDirectory()) throw new SampleError(404, `There is no sample folder ${folder}.`);
        await fs.rm(dir, { recursive: true });
        return refresh(p);
      }));
    } catch (e) { return fail(c, e); }
  });

  // ---- files for the song runtime (outside /api: see the top of this file) ----
  const tokenOk = (t: string) => {
    const a = Buffer.from(t);
    const b = Buffer.from(token);
    return a.length === b.length && timingSafeEqual(a, b);
  };
  const serve = async (c: Context<AppEnv>, rel: string[]) => {
    if (!hostAllowed(c.req.header('host') ?? new URL(c.req.url).host, opts.publicHost)) return c.text('forbidden host', 403);
    let owner: string;
    let scope: SampleTokenClaims | null = null;
    if (opts.tokens) {
      // hosted: the signed token names the user (no session: the runtime sends no cookies)
      const tok = c.req.param('token') ?? '';
      scope = opts.tokens.claims ? opts.tokens.claims(tok) : ((who) => (who ? { userId: who, project: null, epoch: null } : null))(opts.tokens.verify(tok));
      if (!scope) return c.text('not found', 404);
      // a token without a project opens every project of its person: only short-lived ones (renders) are taken
      if (!scope.project && !(scope.expiresAt !== undefined && scope.expiresAt - Date.now() <= UNSCOPED_TOKEN_MAX_MS)) return c.text('not found', 404);
      if (scope.epoch !== null && opts.tokens.epoch && (await opts.tokens.epoch(scope.userId)) !== scope.epoch) return c.text('not found', 404);
      owner = scope.userId;
    } else {
      if (!tokenOk(c.req.param('token') ?? '')) return c.text('not found', 404);
      owner = c.get('user').id;
    }
    let root: string;
    try {
      const id = c.req.param('id') ?? '';
      if (scope?.project && (await store.info(owner, id)).id !== scope.project) return c.text('not found', 404);
      root = await store.samplesDir(owner, id);
    } catch { return c.text('not found', 404); }
    const file = path.resolve(root, ...rel);
    if (!file.startsWith(path.resolve(root) + path.sep)) return c.text('not found', 404);
    const st = await fs.lstat(file).catch(() => null);
    if (!st?.isFile()) return c.text('not found', 404);
    c.header('Access-Control-Allow-Origin', '*');
    c.header('Cross-Origin-Resource-Policy', 'cross-origin');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Content-Type', rel.length === 1 ? 'application/json' : AUDIO_TYPES[path.extname(file)] ?? 'application/octet-stream');
    c.header('Content-Length', String(st.size));
    c.header('Cache-Control', 'no-cache');
    if (c.req.method === 'HEAD') return c.body(null, 200);
    return c.body(Readable.toWeb(createReadStream(file)) as ReadableStream, 200);
  };
  app.on(['GET', 'HEAD'], `/samples/:token/:id/${MAP_FILE}`, (c) => serve(c, [MAP_FILE]));
  app.on(['GET', 'HEAD'], '/samples/:token/:id/:folder/:file', (c) => {
    const folder = c.req.param('folder');
    const file = c.req.param('file');
    if (!FOLDER.test(folder) || !FILE.test(file)) return c.text('not found', 404);
    return serve(c, [folder, file]);
  });
}
