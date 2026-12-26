// Old builds' assets stay loadable after a release: the archive keeps them 30 days from their last use, and
// the app answers a missing /assets/* file from it (pages loaded or stored before the release still work).
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { useKit } from '../testkit';
import { fakeClient } from '../ai/fake';
import { MemoryKeyStore } from '../ai/keystore';
import { archiveAssets, archivedFile, KEEP_DAYS } from './assetArchive';
import { createApp } from './routes';
import { tempDir } from '../testing/tmp';

const kit = useKit();
let root: string;
const build = async (name: string, files: Record<string, string>) => {
  const dist = path.join(root, name);
  await fs.mkdir(path.join(dist, 'assets'), { recursive: true });
  await fs.writeFile(path.join(dist, 'index.html'), '<!doctype html><title>app</title>');
  await fs.writeFile(path.join(dist, 'runtime.html'), '<!doctype html><title>runtime</title>');
  for (const [f, body] of Object.entries(files)) await fs.writeFile(path.join(dist, 'assets', f), body);
  return dist;
};
beforeEach(async () => { root = await tempDir('archive-'); });

test('each build adds its assets; files unused for 30 days are dropped, the current build\'s never', async () => {
  const archive = path.join(root, 'archive');
  const t0 = new Date('2026-10-01T00:00:00Z');
  const v1 = await build('v1', { 'site-old.js': 'v1', 'shared-x.js': 'same' });
  expect(await archiveAssets(v1, archive, t0)).toEqual({ copied: 2, pruned: 0 });
  const t1 = new Date(t0.getTime() + 10 * 864e5);
  const v2 = await build('v2', { 'site-new.js': 'v2', 'shared-x.js': 'same' });
  expect(await archiveAssets(v2, archive, t1)).toEqual({ copied: 1, pruned: 0 });
  expect((await fs.readdir(archive)).sort()).toEqual(['shared-x.js', 'site-new.js', 'site-old.js']);
  // 30 days after v1 was last used: its own file goes, the one v2 still uses stays
  const t2 = new Date(t0.getTime() + (KEEP_DAYS + 1) * 864e5);
  expect(await archiveAssets(v2, archive, t2)).toEqual({ copied: 0, pruned: 1 });
  expect((await fs.readdir(archive)).sort()).toEqual(['shared-x.js', 'site-new.js']);
});

test('only plain names inside the archive are looked up', () => {
  expect(archivedFile('/a', '/assets/site-abc.js')).toBe(path.join('/a', 'site-abc.js'));
  for (const bad of ['/assets/../secret', '/assets/.hidden', '/assets/a/b.js', '/other/x.js', '/assets/']) expect(archivedFile('/a', bad)).toBeNull();
});

test('a page from before the release still loads its old chunk; a file in no build is still a 404', async () => {
  const archive = path.join(root, 'archive');
  await archiveAssets(await build('v1', { 'demo-old.js': 'export const v = 1' }), archive);
  const dist = await build('v2', { 'demo-new.js': 'export const v = 2' });
  await archiveAssets(dist, archive);
  const app = createApp({
    ...kit().deps(), client: fakeClient([]), keys: new MemoryKeyStore(), verifyKey: async () => {},
    appPorts: [5173], serverPort: 8890, appDist: dist, assetArchive: archive,
  });
  const H = { host: 'localhost:8890' };
  const old = await app.request('/assets/demo-old.js', { headers: H });
  expect(old.status).toBe(200);
  expect(await old.text()).toBe('export const v = 1');
  expect(old.headers.get('cache-control')).toContain('immutable');
  expect(old.headers.get('content-type')).toMatch(/javascript/);
  expect((await app.request('/assets/demo-new.js', { headers: H })).status).toBe(200);
  expect((await app.request('/assets/never-built.js', { headers: H })).status).toBe(404);
});
