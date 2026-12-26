import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { LocalFileStore, projectKey, resolveFilesRoot } from './index';
import { tempDir } from '../testing/tmp';

test('put/read/stat/remove under a root; keys cannot leave it', async () => {
  const root = await tempDir('files-');
  const files = new LocalFileStore(root);
  const key = `${projectKey('u1', 'p1')}/exports/song.wav`;
  await files.put(key, 'RIFF');
  expect((await files.read(key)).toString()).toBe('RIFF');
  expect(await files.stat(key)).toMatchObject({ size: 4 });
  expect(files.path(key)).toBe(path.join(root, 'users', 'u1', 'projects', 'p1', 'exports', 'song.wav'));
  expect(await fs.readdir(path.dirname(files.path(key)))).toEqual(['song.wav']);   // no temp files left
  await files.remove(key);
  expect(await files.stat(key)).toBeNull();
  await files.put(`${projectKey('u1', 'p1')}/samples/kick/a.wav`, 'x');
  await files.removePrefix(projectKey('u1', 'p1'));
  expect(await fs.readdir(path.join(root, 'users', 'u1', 'projects'))).toEqual([]);
  for (const bad of ['', '../x', 'a/../../x', 'a//b', '/abs', 'a/./b']) expect(() => files.path(bad)).toThrow(/invalid file key/);
});

test('the root is SHAWARMA_DATA_DIR, default ~/ShawarmaData/files', () => {
  expect(resolveFilesRoot({})).toBe(path.join(os.homedir(), 'ShawarmaData', 'files'));
  expect(resolveFilesRoot({ SHAWARMA_DATA_DIR: '/tmp/x' })).toBe('/tmp/x');
});
