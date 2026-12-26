import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { createZip, isZipName, openZipMember, readZip } from './zipWriter';
import { tempDir } from '../testing/tmp';

let dir: string;
beforeEach(async () => { dir = await tempDir('zip-test-'); });
afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }); });

test('a zip of files and bytes reads back whole, names in any script, and the system unzip agrees', async () => {
  const big = Buffer.alloc(3 * 1024 * 1024 + 17);
  for (let i = 0; i < big.length; i++) big[i] = (i * 31) & 0xff;
  await fs.writeFile(path.join(dir, 'big.bin'), big);
  const file = path.join(dir, 'pack.zip');
  const z = await createZip(file);
  const a = await z.add('drums.wav', path.join(dir, 'big.bin'));
  await z.add('دربوكة.wav', Buffer.from('arabic name'));
  await z.add('credits.txt', new TextEncoder().encode('hello\r\n'));
  await z.add('empty.txt', new Uint8Array(0));
  const done = await z.finish();
  expect(a).toMatchObject({ name: 'drums.wav', bytes: big.length });
  expect(done.members.map((m) => m.name)).toEqual(['drums.wav', 'دربوكة.wav', 'credits.txt', 'empty.txt']);
  expect(done.bytes).toBe((await fs.stat(file)).size);
  const back = await readZip(file);
  expect(back.map((m) => m.name)).toEqual(['drums.wav', 'دربوكة.wav', 'credits.txt', 'empty.txt']);
  expect(back[0].data.equals(big)).toBe(true);
  expect(back[1].data.toString()).toBe('arabic name');
  expect(back[3].data.length).toBe(0);
  // the system's own unzip tests every member (macOS and Linux have it; skipped where it is missing)
  try { execFileSync('unzip', ['-v'], { stdio: 'ignore' }); } catch { return; }
  const out = execFileSync('unzip', ['-t', file]).toString();
  expect(out).toMatch(/No errors detected/);
});

test('a name with a path, a hidden name or a second file of the same name is refused; abort removes the file', async () => {
  for (const bad of ['../x.wav', '/b.wav', 'a/', 'a/b/c.wav', 'a/../b.wav', 'a/.b', 'a\\b.wav', '.hidden', '', 'x..y', 'a\0b']) expect(isZipName(bad)).toBe(false);
  expect(isZipName('tavern-night-loop.wav')).toBe(true);
  expect(isZipName('web/track.json')).toBe(true);
  const file = path.join(dir, 'p.zip');
  const z = await createZip(file);
  await z.add('a.txt', Buffer.from('1'));
  await expect(z.add('A.TXT', Buffer.from('2'))).rejects.toThrow(/already/);
  await expect(z.add('../a.txt', Buffer.from('2'))).rejects.toThrow(/not a file name/);
  await expect(z.add('gone.wav', path.join(dir, 'missing.bin'))).rejects.toThrow();
  await z.abort();
  await expect(fs.stat(file)).rejects.toThrow();
});

test('one file comes out of a zip alone', async () => {
  const file = path.join(dir, 'one.zip');
  const z = await createZip(file);
  await z.add('music/a.wav', Buffer.alloc(300_000, 7));
  await z.add('web/ملف.json', new TextEncoder().encode('{"a":1}'));
  await z.finish();
  const read = async (n: string) => { const m = await openZipMember(file, n); if (!m) return null; const b: Buffer[] = []; for await (const c of m.stream) b.push(c as Buffer); const all = Buffer.concat(b); expect(all.length).toBe(m.bytes); return all; };
  expect((await read('web/ملف.json'))!.toString()).toBe('{"a":1}');
  expect((await read('music/a.wav'))!.equals(Buffer.alloc(300_000, 7))).toBe(true);
  expect(await read('music/b.wav')).toBeNull();
});
