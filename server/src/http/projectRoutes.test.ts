import fs from 'node:fs/promises';
import path from 'node:path';
import { Hono } from 'hono';
import { beforeEach, expect, test } from 'vitest';
import type { AppEnv } from '../auth/context';
import type { ProjectStore } from '../projects/store';
import { useKit } from '../testkit';
import { fakeClient } from '../ai/fake';
import { MemoryKeyStore } from '../ai/keystore';
import { createApp } from './routes';
import { RevealUnsupportedError, registerProjectRoutes } from './projectRoutes';
import { parseRange } from './exportsList';

const kit = useKit();
let store: ProjectStore;
let owner: string;
let app: ReturnType<typeof createApp>;
beforeEach(async () => {
  ({ store } = kit());
  owner = kit().owner.id;
  app = createApp({
    ...kit().deps(),
    client: fakeClient([]),
    keys: new MemoryKeyStore(null),
    verifyKey: async () => {},
    appPorts: [5173],
    serverPort: 8787,
  });
});
const json = (body: object, method = 'POST') => ({ method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });

test('duplicate and delete over HTTP', async () => {
  await store.create(owner, 'Demo', 's("bd")');
  const d = await (await app.request('/api/projects/demo/duplicate', json({}))).json();
  expect(d).toMatchObject({ id: 'demo-copy', name: 'Demo copy' });
  expect((await app.request('/api/projects/demo/duplicate', json({ name: 'Demo copy' }))).status).toBe(409);
  expect((await app.request('/api/projects/demo/duplicate', json({ name: 5 }))).status).toBe(400);
  expect((await app.request('/api/projects/ghost/duplicate', json({}))).status).toBe(404);
  const del = await app.request('/api/projects/demo', { method: 'DELETE' });
  expect(del.status).toBe(200);
  expect((await del.json()).trashed).toMatch(/^demo-/);
  expect((await (await app.request('/api/projects')).json()).map((p: { id: string }) => p.id)).toEqual(['demo-copy']);
  expect((await app.request('/api/projects/demo', { method: 'DELETE' })).status).toBe(404);
  expect((await app.request('/api/projects/..', { method: 'DELETE' })).status).not.toBe(200);
});

test('a cross-site page cannot delete a project', async () => {
  await store.create(owner, 'keep', 's("bd")');
  const r = await app.request('/api/projects/keep', { method: 'DELETE', headers: { origin: 'https://evil.example' } });
  expect(r.status).toBe(403);
  expect(await store.readCode(owner, 'keep')).toBe('s("bd")');
});

test('export list, streaming with Range, and delete', async () => {
  await store.create(owner, 'song', 's("bd")');
  const dir = await store.exportsDir(owner, 'song');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'song.mp3'), Buffer.from('0123456789'));
  const list = await (await app.request('/api/projects/song/export-files')).json();
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({ name: 'song', files: [{ kind: 'mp3', file: 'song.mp3', bytes: 10 }] });
  // the listing is mirrored into the exports table
  expect((await kit().db.query('select stem, kind, bytes from exports')).rows).toEqual([{ stem: 'song', kind: 'mp3', bytes: 10 }]);

  const full = await app.request('/api/projects/song/export-files/song.mp3');
  expect(full.status).toBe(200);
  expect(full.headers.get('content-type')).toBe('audio/mpeg');
  expect(await full.text()).toBe('0123456789');
  const part = await app.request('/api/projects/song/export-files/song.mp3', { headers: { range: 'bytes=2-4' } });
  expect(part.status).toBe(206);
  expect(part.headers.get('content-range')).toBe('bytes 2-4/10');
  expect(await part.text()).toBe('234');
  expect((await app.request('/api/projects/song/export-files/song.mp3', { headers: { range: 'bytes=20-' } })).status).toBe(416);
  expect((await app.request('/api/projects/song/export-files/missing.mp3')).status).toBe(404);
  expect((await app.request('/api/projects/song/export-files/song.strudel.js')).status).toBe(400);
  expect((await app.request('/api/projects/song/export-files/..%2Fsong.strudel.js')).status).toBe(400);

  expect((await app.request('/api/projects/song/export-files/song', { method: 'DELETE' })).status).toBe(200);
  expect(await fs.readdir(dir)).toEqual([]);
  expect((await kit().db.query('select * from exports')).rows).toEqual([]);
  expect((await app.request('/api/projects/song/export-files/song', { method: 'DELETE' })).status).toBe(404);
});

test('reveal: project folder or a known export file; unsupported platforms get 501', async () => {
  await store.create(owner, 'song', 's("bd")');
  const dir = await kit().dir('song');
  await fs.mkdir(path.join(dir, 'exports'));
  await fs.writeFile(path.join(dir, 'exports', 'song.wav'), 'x');
  const revealed: string[] = [];
  const bare = new Hono<AppEnv>();
  bare.use('*', async (c, next) => { c.set('user', kit().owner); await next(); });
  bare.onError((e, c) => c.json({ error: e.message }, (e as { name?: string }).constructor.name === 'NotFoundError' ? 404 : 500));
  registerProjectRoutes(bare, { store, files: kit().files, reveal: async (p) => { revealed.push(p); } });
  const r1 = await bare.request('/api/projects/song/reveal', json({}));
  expect(r1.status).toBe(200);
  expect((await r1.json()).path).toBe(path.relative(kit().root, dir));   // relative to the file store, never absolute
  expect((await bare.request('/api/projects/song/reveal', json({ file: 'song.wav' }))).status).toBe(200);
  expect(revealed).toEqual([dir, path.join(dir, 'exports', 'song.wav')]);
  expect((await bare.request('/api/projects/song/reveal', json({ file: 'other.wav' }))).status).toBe(404);
  expect((await bare.request('/api/projects/song/reveal', json({ file: '.hidden.wav' }))).status).toBe(400);
  expect((await bare.request('/api/projects/song/reveal', json({ path: '/etc' }))).status).toBe(400);

  const unsupported = new Hono<AppEnv>();
  unsupported.use('*', async (c, next) => { c.set('user', kit().owner); await next(); });
  registerProjectRoutes(unsupported, { store, reveal: async () => { throw new RevealUnsupportedError('Reveal in Finder only works on macOS'); } });
  const r = await unsupported.request('/api/projects/song/reveal', json({}));
  expect(r.status).toBe(501);
  expect((await r.json()).error).toMatch(/macOS/);
});

test('parseRange', () => {
  expect(parseRange(undefined, 10)).toBeNull();
  expect(parseRange('bytes=0-', 10)).toEqual({ start: 0, end: 9 });
  expect(parseRange('bytes=-3', 10)).toEqual({ start: 7, end: 9 });
  expect(parseRange('bytes=5-100', 10)).toEqual({ start: 5, end: 9 });
  expect(parseRange('bytes=10-', 10)).toBe('invalid');
  expect(parseRange('bytes=4-2', 10)).toBe('invalid');
  expect(parseRange('items=0-1', 10)).toBe('invalid');
});
