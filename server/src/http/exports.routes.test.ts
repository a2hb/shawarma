import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { beforeEach, expect, test } from 'vitest';
import { ProjectStore } from '../projects/store';
import { useKit } from '../testkit';
import { fakeClient, until } from '../ai/fake';
import { MemoryKeyStore } from '../ai/keystore';
import { createApp, type AppDeps } from './routes';

const kit = useKit();
let root: string;
let uploads: string;
const GB = 1024 ** 3;
const plenty = async () => ({ bavail: 100 * GB, bsize: 1 });
const mk = (extra: Partial<AppDeps['uploads']> = {}) => createApp({
  ...kit().deps(),
  client: fakeClient([]),
  keys: new MemoryKeyStore(),
  verifyKey: async () => {},
  appPorts: [5173],
  serverPort: 8787,
  uploads: { dir: uploads, statfs: plenty, ...extra },
});
let app: ReturnType<typeof mk>;
beforeEach(async () => {
  root = kit().root;
  uploads = path.join(root, '.cache', 'uploads');
  app = mk();
});

const json = (body: object, method = 'POST') => ({ method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
/** The demo project's folder in the file store (set by `project`). */
let demoDir = '';
const project = async (a = app) => {
  const id = (await (await a.request('/api/projects', json({ name: 'demo' }))).json()).id as string;
  demoDir = await kit().dir(id);
  return id;
};
const start = (id: string, name = 'song', a = app) => a.request(`/api/projects/${id}/exports/start`, json({ name }));
const startId = async (id: string, name = 'song', a = app) => {
  const r = await start(id, name, a);
  expect(r.status).toBe(200);
  return (await r.json()).uploadId as string;
};
const put = (id: string, uid: string, offset: number, body: BodyInit, a = app) =>
  a.request(`/api/projects/${id}/exports/${uid}/f32?offset=${offset}`, { method: 'PUT', body, duplex: 'half' } as RequestInit);
const finish = (id: string, uid: string, extra: object = {}, a = app) =>
  a.request(`/api/projects/${id}/exports/${uid}/finish`, json({ format: 'f32', sampleRate: 48000, channels: 2, ...extra }));
const exportsDir = () => path.join(demoDir, 'exports');
const ls = async (d: string) => (await fs.readdir(d).catch(() => [] as string[])).sort();

function sine(sec: number, amp = 1.6) {
  const frames = Math.round(48000 * sec);
  const f = new Float32Array(frames * 2);
  for (let i = 0; i < frames; i++) { f[2 * i] = Math.sin(i * 0.05) * amp; f[2 * i + 1] = Math.sin(i * 0.07) * 0.4; }
  return Buffer.from(f.buffer);
}

test('chunked float32 export: start, offset-checked appends, levelled to -14 LUFS under -1 dBFS, temp removed', async () => {
  const id = await project();
  const uid = await startId(id, 'chunky');
  expect(uid).toMatch(/^[0-9a-f]{32}$/);
  expect(await ls(uploads)).toEqual([uid]);                 // the temp file is named by the upload id
  const data = sine(1.5);
  const cut = [0, 1000, 70_000, data.length];               // 4-byte aligned pieces, not frame aligned
  for (let i = 0; i < cut.length - 1; i++) {
    const r = await put(id, uid, cut[i], data.subarray(cut[i], cut[i + 1]));
    expect(r.status).toBe(200);
    expect((await r.json()).size).toBe(cut[i + 1]);
    if (i === 0) {
      const dup = await put(id, uid, 8, data.subarray(8, 16)); // stale offset: refused with the current size
      expect(dup.status).toBe(409);
      expect((await dup.json()).size).toBe(1000);
    }
  }
  expect((await put(id, uid, -1, 'x')).status).toBe(400);
  expect((await put(id, uid, 6, 'x')).status).toBe(400);
  expect((await app.request(`/api/projects/${id}/exports/${uid}/finish`, json({ small: true }))).status).toBe(400);
  const fin = await finish(id, uid, { small: true });
  expect(fin.status).toBe(200);
  const r = await fin.json();
  // a loud tone (peaks at +4 dBFS) is turned down to -14 LUFS: its peak lands well under the -1 dBFS ceiling
  expect(r.peakDb).toBeLessThanOrEqual(-1);
  expect(r.peakDb).toBeGreaterThan(-14);
  expect(r.wav).toBe('chunky.wav');   // a file name, never a server path
  const out = await fs.readFile(path.join(exportsDir(), r.wav));
  expect(out.readUInt16LE(34)).toBe(24);
  // the sound, then the credit line's LIST/INFO chunk (exports.credit.test.ts)
  expect(out.readUInt32LE(40)).toBe(72_000 * 2 * 3);
  expect(out.subarray(44 + 72_000 * 2 * 3, 44 + 72_000 * 2 * 3 + 4).toString('latin1')).toBe('LIST');
  expect(r.small).toMatchObject({ kbps: 320, channels: 2, fits: true, path: 'chunky-small.mp3' });
  expect(await ls(exportsDir())).toEqual(['chunky-small.mp3', 'chunky.mp3', 'chunky.wav']);
  // the finished export is in the exports table too
  expect((await kit().db.query(`select stem, kind from exports order by kind`)).rows).toEqual([{ stem: 'chunky', kind: 'mp3' }, { stem: 'chunky', kind: 'small' }, { stem: 'chunky', kind: 'wav' }]);
  expect(await ls(uploads)).toEqual([]);
  // the upload is consumed: finishing or appending again is 404
  expect((await finish(id, uid)).status).toBe(404);
  expect((await put(id, uid, 0, 'xxxx')).status).toBe(404);
  // without small: no small copy
  const u2 = await startId(id, 'plain');
  await put(id, u2, 0, data);
  expect((await (await finish(id, u2)).json()).small).toBeUndefined();
});

test('concurrent exports get their own upload ids and temp files, even for the same name', async () => {
  const id = await project();
  const [a, b] = await Promise.all([startId(id), startId(id)]);
  expect(a).not.toBe(b);
  expect(await ls(uploads)).toEqual([a, b].sort());
  const loud = sine(0.5, 2), quiet = sine(0.25, 0.5);
  await Promise.all([put(id, a, 0, loud), put(id, b, 0, quiet)]);
  expect((await fs.stat(path.join(uploads, a))).size).toBe(loud.length);
  expect((await fs.stat(path.join(uploads, b))).size).toBe(quiet.length);
  // aborting one leaves the other intact
  expect((await app.request(`/api/projects/${id}/exports/${b}`, { method: 'DELETE' })).status).toBe(200);
  expect(await ls(uploads)).toEqual([a]);
  const r = await (await finish(id, a)).json();
  expect((await fs.readFile(path.join(exportsDir(), r.wav))).readUInt32LE(40)).toBe((loud.length / 4) * 3);
  // an upload id belongs to its project
  await app.request('/api/projects', json({ name: 'other' }));
  const c = await startId('other');
  expect((await put(id, c, 0, 'xxxx')).status).toBe(404);
  expect((await app.request(`/api/projects/${id}/exports/not-an-id/f32?offset=0`, { method: 'PUT', body: 'xxxx' })).status).toBe(400);
});

test('one request per upload at a time: a second PUT while one streams is 409', async () => {
  const id = await project();
  const uid = await startId(id);
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  // read only when the server reads it (highWaterMark 0): `reading` says the first PUT is streaming
  let reading = false;
  const slow = new ReadableStream<Uint8Array>({
    async pull(ctl) { reading = true; ctl.enqueue(new Uint8Array(8)); await gate; ctl.close(); },
  }, { highWaterMark: 0 });
  const first = put(id, uid, 0, slow as any);
  await until(() => reading);
  expect((await put(id, uid, 0, 'xxxx')).status).toBe(409);
  expect((await finish(id, uid)).status).toBe(409);
  release();
  expect((await first).status).toBe(200);
  expect((await put(id, uid, 8, 'xxxx')).status).toBe(200);
});

test('a body that breaks off mid-upload (client gone) deletes the temp file', async () => {
  const id = await project();
  const uid = await startId(id);
  let sent = 0;
  const broken = new ReadableStream<Uint8Array>({
    pull(ctl) { if (sent++ < 3) ctl.enqueue(new Uint8Array(4096)); else ctl.error(new Error('socket hang up')); },
  });
  const r = await put(id, uid, 0, broken as any);
  expect(r.status).toBe(500);
  expect(await ls(uploads)).toEqual([]);
  expect((await put(id, uid, 0, 'xxxx')).status).toBe(404);
});

test('at most two uploads at once (429); finished/aborted ones free their slot', async () => {
  const id = await project();
  const a = await startId(id);
  await startId(id);
  const third = await start(id);
  expect(third.status).toBe(429);
  expect(await ls(uploads)).toHaveLength(2);
  await app.request(`/api/projects/${id}/exports/${a}`, { method: 'DELETE' });
  await startId(id);
});

test('uploads idle for an hour are swept on the next start; old orphans too, fresh ones kept', async () => {
  let t = Date.now();
  const a2 = mk({ now: () => t });
  const id = await project(a2);
  const stale = await startId(id, 'song', a2);
  const busy = await startId(id, 'song', a2);
  await fs.mkdir(uploads, { recursive: true });
  const orphanOld = path.join(uploads, 'f'.repeat(32));
  const orphanNew = path.join(uploads, 'e'.repeat(32));
  await fs.writeFile(orphanOld, 'x');
  await fs.writeFile(orphanNew, 'x');
  const old = new Date(Date.now() - 2 * 3600_000);
  await fs.utimes(orphanOld, old, old);
  t += 30 * 60_000;
  await put(id, busy, 0, 'xxxx', a2);                        // activity keeps `busy` alive
  t += 31 * 60_000;                                          // `stale` now idle > 1 h, `busy` 31 min
  await fs.utimes(orphanNew, t / 1000, t / 1000);
  await startId(id, 'song', a2);
  const left = await ls(uploads);
  expect(left).not.toContain(stale);
  expect(left).not.toContain(path.basename(orphanOld));
  expect(left).toContain(busy);
  expect(left).toContain(path.basename(orphanNew));
  expect((await put(id, stale, 0, 'xxxx', a2)).status).toBe(404);
});

test('start refuses with 507 when less than 2 GB is free (statfs injected)', async () => {
  const a2 = mk({ statfs: async () => ({ bavail: 1000n, bsize: 4096n }) });
  const id = await project(a2);
  const r = await start(id, 'song', a2);
  expect(r.status).toBe(507);
  expect((await r.json()).error).toMatch(/free disk space/);
  expect(await ls(uploads)).toEqual([]);
});

test('export names: at most 100 chars, no leading dot, safe characters only: 400, never 500 or a path', async () => {
  app = mk({ maxConcurrent: 10 });
  const id = await project();
  for (const name of ['', '.hidden', '..', 'a/b', '../x', 'x'.repeat(101), 'a b', 'a\\b', 'a\u0000b']) {
    const r = await start(id, name);
    expect(r.status, JSON.stringify(name)).toBe(400);
    const { error } = await r.json();
    expect(error).not.toContain(root);
    expect(error).not.toContain(os.tmpdir());
  }
  expect((await app.request(`/api/projects/${id}/exports/start`, json({ name: 5 }))).status).toBe(400);
  expect((await app.request(`/api/projects/${id}/exports/start`, json({}))).status).toBe(200);   // no name: derived
  for (const name of ['x'.repeat(100), 'song.v2', 'mix_-1', 'şarkı-1']) expect((await start(id, name)).status, name).toBe(200);
});

test('a failing WAV write is a clean 507/500; the temp upload and partial outputs are removed', async () => {
  const diskFull = () => new Writable({ write(_c, _e, cb) { cb(Object.assign(new Error(`ENOSPC: no space left on device, write '${root}/x'`), { code: 'ENOSPC' })); } });
  const a2 = mk({ createWriteStream: diskFull });
  const id = await project(a2);
  const uid = await startId(id, 'song', a2);
  await put(id, uid, 0, sine(0.1), a2);
  const r = await finish(id, uid, {}, a2);
  expect(r.status).toBe(507);
  expect((await r.json()).error).toMatch(/disk is full/);
  expect(await ls(uploads)).toEqual([]);
  expect(await ls(exportsDir())).toEqual([]);
  // unwritable exports dir: a 500 without absolute paths, nothing left behind (root, as in CI, may write
  // anywhere: that part needs a normal user)
  if (process.getuid?.() === 0) return;
  const u2 = await startId(id);
  await put(id, u2, 0, sine(0.1));
  await fs.chmod(exportsDir(), 0o500);
  try {
    const r2 = await finish(id, u2);
    expect(r2.status).toBe(500);
    const { error } = await r2.json();
    expect(error).toMatch(/could not write the WAV: EACCES/);
    expect(error).not.toContain(root);
  } finally {
    await fs.chmod(exportsDir(), 0o755);
  }
  expect(await ls(uploads)).toEqual([]);
  expect(await ls(exportsDir())).toEqual([]);
});

test('missing ffmpeg is a 500 with a clear message and leaves no files', async () => {
  const id = await project();
  const uid = await startId(id);
  await put(id, uid, 0, sine(0.1));
  const oldPath = process.env.PATH;
  process.env.PATH = '';
  try {
    const res = await finish(id, uid);
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe('ffmpeg not found on PATH');
  } finally {
    process.env.PATH = oldPath;
  }
  expect(await ls(exportsDir())).toEqual([]);
  expect(await ls(uploads)).toEqual([]);
});

test('export upload limits: oversized declared chunk is 413 before reading; start/finish stay JSON', async () => {
  const id = await project();
  const uid = await startId(id);
  const res = await app.request(`/api/projects/${id}/exports/${uid}/f32?offset=0`, { method: 'PUT', body: 'x', headers: { 'content-length': String(64 * 1024 * 1024 + 1) } });
  expect(res.status).toBe(413);
  expect((await app.request(`/api/projects/${id}/exports/start`, { method: 'POST', body: '{"name":"a"}', headers: { 'content-type': 'text/plain' } })).status).toBe(415);
  expect((await app.request(`/api/projects/${id}/exports/${uid}/finish`, { method: 'POST', body: '{}', headers: { 'content-type': 'text/plain' } })).status).toBe(415);
});

test('parallel starts cannot overrun the cap: 6 at once, exactly 2 succeed', async () => {
  // a slow statfs widens the window between the check and the registration
  const a2 = mk({ statfs: async () => { await new Promise((r) => setTimeout(r, 30)); return { bavail: 100 * GB, bsize: 1 }; } });
  const id = await project(a2);
  const rs = await Promise.all(Array.from({ length: 6 }, () => start(id, 'song', a2)));
  expect(rs.map((r) => r.status).sort()).toEqual([200, 200, 429, 429, 429, 429]);
  expect(await ls(uploads)).toHaveLength(2);
  // a refused statfs releases its slot
  let fail = true;
  const a3 = mk({ statfs: async () => { if (fail) throw Object.assign(new Error('EIO'), { code: 'EIO' }); return { bavail: 100 * GB, bsize: 1 }; } });
  const id3 = id;                                              // same projects root
  for (let i = 0; i < 3; i++) expect((await start(id3, 'song', a3)).status).toBe(500);
  fail = false;
  expect((await start(id3, 'song', a3)).status).toBe(200);
});

test('an upload that is still converting keeps its slot', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  // the WAV write blocks until released: the finish request is "converting"
  let writing = false;
  const slow = () => new Writable({ write(_c, _e, cb) { writing = true; void gate.then(() => cb()); } });
  const a2 = mk({ createWriteStream: slow });
  const id = await project(a2);
  const u1 = await startId(id, 'song', a2);
  await startId(id, 'song', a2);
  await put(id, u1, 0, sine(0.01), a2);
  const fin = finish(id, u1, {}, a2);
  await until(() => writing);
  expect((await start(id, 'song', a2)).status).toBe(429);     // 1 uploading + 1 converting
  release();
  await fin;
  expect((await start(id, 'song', a2)).status).toBe(200);
});

test('imported projects with folder-name ids (spaces, leading dot, no letters) export under a derived safe name', async () => {
  const { defaultExportName } = await import('./exports');
  expect(defaultExportName('My Song!')).toBe('my-song');
  expect(defaultExportName('.hidden beats')).toBe('hidden-beats');
  expect(defaultExportName('!!!')).toBe('song');
  expect(defaultExportName('x'.repeat(300))).toHaveLength(64);
  for (const folder of ['My Song!', '.hidden beats', '!!!']) {
    // the importer keeps an old folder name as the project id
    await kit().db.query(`insert into projects (owner_id, slug, name, code) values ($1, $2, $2, 's("bd")')`, [kit().owner.id, folder]);
    const id = encodeURIComponent(folder);
    const r = await app.request(`/api/projects/${id}/exports/start`, json({}));
    expect(r.status, folder).toBe(200);
    const { uploadId } = await r.json();
    await put(id, uploadId, 0, sine(0.05));
    const fin = await finish(id, uploadId);
    expect(fin.status, folder).toBe(200);
    expect(path.basename((await fin.json()).wav), folder).toBe(`${defaultExportName(folder)}.wav`);
  }
});

test('half-written export files older than an hour are swept (server start, and on an export start for the project)', async () => {
  const { sweepAllExportLeftovers } = await import('./exports');
  const id = await project();
  const dir = exportsDir();
  await fs.mkdir(dir, { recursive: true });
  const old = new Date(Date.now() - 2 * 3600_000);
  const files = {
    oldWav: `.${'a'.repeat(32)}-song.wav`, oldMp3: `.${'b'.repeat(32)}-song-small.mp3`,
    fresh: `.${'c'.repeat(32)}-song.wav`, mine: 'song.wav', other: '.notes.txt',
  };
  const seed = async () => {
    for (const f of Object.values(files)) await fs.writeFile(path.join(dir, f), 'x');
    for (const f of [files.oldWav, files.oldMp3, files.mine, files.other]) await fs.utimes(path.join(dir, f), old, old);
  };
  await seed();
  // server start: every project's exports/ dir
  const other = path.join(root, 'users', 'someone', 'projects', 'other', 'exports');
  await fs.mkdir(other, { recursive: true });
  await fs.writeFile(path.join(other, files.oldWav), 'x');
  await fs.utimes(path.join(other, files.oldWav), old, old);
  expect((await sweepAllExportLeftovers(root)).sort()).toEqual([files.oldWav, files.oldMp3, files.oldWav].sort());
  expect(await ls(dir)).toEqual([files.other, files.fresh, files.mine].sort());
  expect(await ls(other)).toEqual([]);
  // export start for the project
  await seed();
  await startId(id);
  expect(await ls(dir)).toEqual([files.other, files.fresh, files.mine].sort());
});

test('names the store would refuse (a..b, trailing dot) are 400 up front; a throwing finish still frees its slot', async () => {
  const id = await project();
  for (const name of ['a..b', 'a..b', 'song.', 'x...y']) expect((await start(id, name)).status, name).toBe(400);
  await startId(id);
  await startId(id);                                            // both slots still free
  // a finish that throws (here: the store refuses the path) answers an error and releases its slot
  class Picky extends ProjectStore { override async exportPath(o: string, i: string, f: string): Promise<string> { if (f.startsWith('boom')) throw new Error('refused'); return super.exportPath(o, i, f); } }
  const a2 = createApp({
    ...kit().deps(), store: new Picky(kit().db, kit().files), client: fakeClient([]), keys: new MemoryKeyStore(),
    verifyKey: async () => {}, appPorts: [5173], serverPort: 8787, uploads: { dir: path.join(root, 'up2'), statfs: plenty },
  });
  for (let i = 0; i < 2; i++) {
    const u = await startId(id, 'boom', a2);
    await put(id, u, 0, sine(0.01), a2);
    expect((await finish(id, u, {}, a2)).status).toBe(500);
  }
  await startId(id, 'fine', a2);
  await startId(id, 'fine', a2);                                // no slot leaked
  expect(await ls(path.join(root, 'up2'))).toHaveLength(2);
});

test('a chunked body without Content-Length is counted while streaming: over 64 MB is 413 and the temp file goes', async () => {
  const { EXPORT_CHUNK_LIMIT } = await import('./guard');
  const id = await project();
  const uid = await startId(id);
  const MB = new Uint8Array(1024 * 1024);
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(ctl) { if (sent > EXPORT_CHUNK_LIMIT + 2 * MB.length) ctl.close(); else { sent += MB.length; ctl.enqueue(MB); } },
  });
  const req = new Request(`http://localhost/api/projects/${id}/exports/${uid}/f32?offset=0`, { method: 'PUT', body, duplex: 'half' } as RequestInit);
  expect(req.headers.get('content-length')).toBeNull();          // nothing declared up front
  const r = await app.request(req);
  expect(r.status).toBe(413);
  expect((await r.json()).error).toMatch(/larger than 67108864 bytes/);
  expect(await ls(uploads)).toEqual([]);                          // temp deleted
  expect((await put(id, uid, 0, 'xxxx')).status).toBe(404);       // the upload is gone
  // a chunk just under the cap is fine
  const u2 = await startId(id);
  expect((await put(id, u2, 0, new Uint8Array(EXPORT_CHUNK_LIMIT))).status).toBe(200);
}, 60_000);

test('a failed move into place removes only what this finish moved; an older export it did not replace stays', async () => {
  let failOn = '';
  const a2 = mk({ rename: async (from, to) => { if (path.basename(to) === failOn) throw Object.assign(new Error('EXDEV'), { code: 'EXDEV' }); await fs.rename(from, to); } });
  const id = await project(a2);
  // an earlier export of the same name, with a small copy
  const u0 = await startId(id, 'song', a2);
  await put(id, u0, 0, sine(0.1), a2);
  expect((await finish(id, u0, { small: true }, a2)).status).toBe(200);
  const before = Object.fromEntries(await Promise.all(['song.wav', 'song.mp3', 'song-small.mp3'].map(async (f) => [f, (await fs.stat(path.join(exportsDir(), f))).mtimeMs])));
  // the MP3 cannot be moved: the WAV this finish already moved is removed, the old MP3 and small copy stay
  failOn = 'song.mp3';
  const u1 = await startId(id, 'song', a2);
  await put(id, u1, 0, sine(0.2), a2);
  const r = await finish(id, u1, { small: true }, a2);
  expect(r.status).toBe(500);
  expect((await r.json()).error).toMatch(/could not move the export into place: EXDEV/);
  expect(await ls(exportsDir())).toEqual(['song-small.mp3', 'song.mp3']);
  expect((await fs.stat(path.join(exportsDir(), 'song.mp3'))).mtimeMs).toBe(before['song.mp3']);
  expect((await fs.stat(path.join(exportsDir(), 'song-small.mp3'))).mtimeMs).toBe(before['song-small.mp3']);
  expect(await ls(uploads)).toEqual([]);
  // nothing moved yet when the first move fails: everything old stays
  failOn = 'song.wav';
  const u2 = await startId(id, 'song', a2);
  await put(id, u2, 0, sine(0.2), a2);
  expect((await finish(id, u2, {}, a2)).status).toBe(500);
  expect(await ls(exportsDir())).toEqual(['song-small.mp3', 'song.mp3']);
});

test('an export without a small copy removes a stale small copy of the same name', async () => {
  const id = await project();
  const u0 = await startId(id);
  await put(id, u0, 0, sine(0.1));
  expect((await (await finish(id, u0, { small: true })).json()).small).toBeDefined();
  expect(await ls(exportsDir())).toEqual(['song-small.mp3', 'song.mp3', 'song.wav']);
  const u1 = await startId(id);
  await put(id, u1, 0, sine(0.1));
  const r = await (await finish(id, u1, { small: false })).json();
  expect(r.small).toBeUndefined();
  expect(await ls(exportsDir())).toEqual(['song.mp3', 'song.wav']);
  // other names are not touched
  await fs.writeFile(path.join(exportsDir(), 'other-small.mp3'), 'x');
  const u2 = await startId(id);
  await put(id, u2, 0, sine(0.1));
  await finish(id, u2);
  expect(await ls(exportsDir())).toEqual(['other-small.mp3', 'song.mp3', 'song.wav']);
});

test('two finishes of the same export name never overlap: the second gets 409 and its upload stays usable', async () => {
  let release!: () => void;
  let gate = new Promise<void>((r) => { release = r; });
  let writing = 0;
  const slow = () => new Writable({ write(c, _e, cb) { writing++; void gate.then(() => cb()); } });
  const a2 = mk({ createWriteStream: slow, maxConcurrent: 4 });
  const id = await project(a2);
  const [u1, u2, other] = [await startId(id, 'song', a2), await startId(id, 'song', a2), await startId(id, 'other', a2)];
  for (const u of [u1, u2, other]) await put(id, u, 0, sine(0.01), a2);
  const first = finish(id, u1, {}, a2);
  await until(() => writing > 0);
  const second = await finish(id, u2, {}, a2);
  expect(second.status).toBe(409);
  expect((await second.json()).error).toMatch(/"song" is being written/);
  // another name is not blocked
  const third = finish(id, other, {}, a2);
  release();
  expect((await first).status).toBe(500);                         // the slow fake stream writes nothing real
  await third;
  // the refused upload was not consumed: once the first is done it finishes normally
  gate = Promise.resolve();
  const again = await finish(id, u2, {}, a2);
  expect(again.status).not.toBe(409);
  expect(again.status).not.toBe(404);
});

// ---- storage quota, per-person and global limits, shutdown ----

const room = (bytes: number) => async () => ({ bytes, error: 'No room for this export.', code: 'storage_limit', canUpgrade: true });

test('storage quota while uploading: the WAV the upload becomes must fit; past it the upload is dropped with the reason', async () => {
  const data = sine(1);                                         // 384000 bytes of f32 -> a 288044-byte WAV
  const a = mk({ room: room(200_000) });
  const id = await project(a);
  const uid = await startId(id, 'song', a);
  const r = await put(id, uid, 0, data, a);
  expect(r.status).toBe(413);
  expect(await r.json()).toEqual({ error: 'No room for this export.', code: 'storage_limit', canUpgrade: true });
  expect(await ls(uploads)).toEqual([]);
  expect((await put(id, uid, 0, data, a)).status).toBe(404);   // gone

  // in pieces: the running count is what matters
  const b = mk({ room: room(250_000) });
  const uid2 = await startId(id, 'song', b);
  expect((await put(id, uid2, 0, data.subarray(0, 200_000), b)).status).toBe(200);   // a 150044-byte WAV so far
  expect((await put(id, uid2, 200_000, data.subarray(200_000), b)).status).toBe(413);
});

test('storage quota at finish: the real WAV and MP3 sizes must fit, else nothing is written', async () => {
  const data = sine(1);
  let bytes = 300_000;                                           // the WAV fits, the WAV plus its MP3 does not
  const a = mk({ room: async () => ({ bytes, error: 'No room for this export.', code: 'storage_limit' }) });
  const id = await project(a);
  const uid = await startId(id, 'song', a);
  expect((await put(id, uid, 0, data, a)).status).toBe(200);
  const r = await finish(id, uid, {}, a);
  expect(r.status).toBe(413);
  expect(await r.json()).toEqual({ error: 'No room for this export.', code: 'storage_limit' });
  expect(await ls(exportsDir())).toEqual([]);
  expect(await ls(uploads)).toEqual([]);
  // with room: written
  bytes = 10_000_000;
  const uid2 = await startId(id, 'song', a);
  await put(id, uid2, 0, data, a);
  expect((await finish(id, uid2, {}, a)).status).toBe(200);
  expect(await ls(exportsDir())).toEqual(['song.mp3', 'song.wav']);
});

test('the files an export replaces count as free room', async () => {
  const seen: number[] = [];
  const a = mk({ room: async (_o: string, replacing: number) => { seen.push(replacing); return { bytes: 10_000_000, error: 'x', code: 'storage_limit' }; } });
  const id = await project(a);
  for (let i = 0; i < 2; i++) {
    const uid = await startId(id, 'song', a);
    await put(id, uid, 0, sine(0.1), a);
    expect((await finish(id, uid, {}, a)).status).toBe(200);
  }
  expect(seen[0]).toBe(0);
  const existing = (await fs.stat(path.join(exportsDir(), 'song.wav'))).size + (await fs.stat(path.join(exportsDir(), 'song.mp3'))).size;
  expect(seen.at(-1)).toBe(existing);
});

test('one export per person at a time; an abandoned upload gives way after a minute; the global limit says busy', async () => {
  let t = 1_000_000;
  const a = mk({ maxPerUser: 1, maxConcurrent: 3, now: () => t });
  const id = await project(a);
  await startId(id, 'one', a);
  const second = await start(id, 'two', a);
  expect(second.status).toBe(429);
  expect(await second.json()).toEqual({ error: 'You already have a download running. Wait for it to finish, then try again.', code: 'export_busy' });
  // the first stopped arriving (tab closed): a minute later a new export replaces it
  t += 61_000;
  await startId(id, 'two', a);
  expect(await ls(uploads)).toHaveLength(1);

  // the server-wide limit
  const g = mk({ maxConcurrent: 1 });
  await startId(id, 'x', g);
  const busy = await start(id, 'y', g);
  expect(busy.status).toBe(429);
  expect(busy.headers.get('retry-after')).toBe('60');
  expect((await busy.json()).error).toBe('Shawarma is busy with other downloads right now. Try again in a minute.');
});

test('shutdown: new exports are refused, uploads still arriving are dropped, a conversion is waited for', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  let writing = false;
  const slow = () => new Writable({ write(_c, _e, cb) { writing = true; void gate.then(() => cb()); } });
  const a = mk({ createWriteStream: slow });
  const id = await project(a);
  const u1 = await startId(id, 'song', a);
  const u2 = await startId(id, 'other', a);
  await put(id, u1, 0, sine(0.01), a);
  const fin = finish(id, u1, {}, a);
  await until(() => writing);
  const drained = a.lifecycle.drain(5000);
  await new Promise((r) => setTimeout(r, 20));
  const refused = await start(id, 'late', a);
  expect(refused.status).toBe(503);
  expect((await refused.json()).code).toBe('restarting');
  expect((await put(id, u2, 0, sine(0.01), a)).status).toBe(404);    // dropped
  release();
  expect(await drained).toEqual({ chats: 0, exports: 1 });
  expect((await fin).status).not.toBe(503);
});
