import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test, vi } from 'vitest';
import { useKit } from '../testkit';
import { ConflictError, NotFoundError, wavDuration, writeAtomic } from './store';
import { tempDir } from '../testing/tmp';

const kit = useKit();
const setup = () => ({ store: kit().store, me: kit().owner.id });

/** A minimal 16-bit PCM WAV header + `frames` of silence. */
function wav(frames: number, sampleRate = 48000, channels = 2, bits = 16): Buffer {
  const block = channels * bits / 8;
  const b = Buffer.alloc(44 + frames * block);
  b.write('RIFF', 0); b.writeUInt32LE(36 + frames * block, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(channels, 22);
  b.writeUInt32LE(sampleRate, 24); b.writeUInt32LE(sampleRate * block, 28); b.writeUInt16LE(block, 32); b.writeUInt16LE(bits, 34);
  b.write('data', 36); b.writeUInt32LE(frames * block, 40);
  return b;
}

test('writeAtomic replaces the file and leaves no temp file behind', async () => {
  const root = await tempDir('wa-');
  const f = path.join(root, 'a.txt');
  await fs.writeFile(f, 'old');
  await writeAtomic(f, 'new');
  expect(await fs.readFile(f, 'utf8')).toBe('new');
  expect(await fs.readdir(root)).toEqual(['a.txt']);
});

test('writeAtomic: a failed write keeps the old file intact and cleans up', async () => {
  const root = await tempDir('wa-');
  const f = path.join(root, 'song.strudel.js');
  await fs.writeFile(f, 'old song');
  const spy = vi.spyOn(fs, 'rename').mockRejectedValueOnce(Object.assign(new Error('boom'), { code: 'EIO' }));
  await expect(writeAtomic(f, 'new song')).rejects.toThrow('boom');
  spy.mockRestore();
  expect(await fs.readFile(f, 'utf8')).toBe('old song');
  expect(await fs.readdir(root)).toEqual(['song.strudel.js']);
});

test('duplicate copies song and versions under "<name> copy", numbered when taken', async () => {
  const { store, me } = setup();
  const p = await store.create(me, 'Night Drive', 's("bd")');
  await store.saveVersion(me, p.id, 's("bd sd")', 'ai', 'add snare');
  await store.appendChat(me, p.id, { role: 'user', text: 'hi' });
  const d = await store.duplicate(me, p.id);
  expect(d).toMatchObject({ id: 'night-drive-copy', name: 'Night Drive copy' });
  expect(await store.readCode(me, d.id)).toBe('s("bd sd")');
  expect(await store.listVersions(me, d.id)).toEqual(await store.listVersions(me, p.id));   // same ids, sources, messages
  expect(await store.readChat(me, d.id)).toEqual([]);   // the chat stays with the original
  const d2 = await store.duplicate(me, p.id);
  expect(d2).toMatchObject({ id: 'night-drive-copy-2', name: 'Night Drive copy 2' });
  expect((await store.list(me)).map((x) => x.id).sort()).toEqual(['night-drive', 'night-drive-copy', 'night-drive-copy-2']);
  // a version saved to the copy continues its numbering
  expect((await store.saveVersion(me, d.id, 'x', 'manual', 'm')).id).toMatch(/^0003-/);
});

test('duplicate with an explicit name: taken → ConflictError, unknown project → NotFoundError', async () => {
  const { store, me } = setup();
  const p = await store.create(me, 'one', 's("bd")');
  await store.create(me, 'two', 's("bd")');
  await expect(store.duplicate(me, p.id, 'two')).rejects.toBeInstanceOf(ConflictError);
  await expect(store.duplicate(me, 'ghost')).rejects.toBeInstanceOf(NotFoundError);
  const d = await store.duplicate(me, p.id, 'Three!');
  expect(d).toMatchObject({ id: 'three', name: 'Three!' });
});

test('remove moves the project to the trash (kept in the database) and drops it from the list', async () => {
  const { store, me } = setup();
  const p = await store.create(me, 'gone', 's("bd")');
  const { trashed } = await store.remove(me, p.id);
  expect(trashed).toMatch(/^gone-\d{4}-/);
  expect(await store.list(me)).toEqual([]);
  const rows = (await kit().db.query(`select code, trashed_at from projects where slug = 'gone'`)).rows;
  expect(rows).toEqual([{ code: 's("bd")', trashed_at: expect.any(Date) }]);
  await expect(store.readCode(me, p.id)).rejects.toBeInstanceOf(NotFoundError);
  await expect(store.remove(me, p.id)).rejects.toBeInstanceOf(NotFoundError);
  // the same name can be created again (a new project; the trashed one stays as it was)
  expect((await store.create(me, 'gone')).id).toBe('gone');
  expect(await store.readCode(me, 'gone')).toBe('note("c e g").s("piano")');
  expect((await store.listVersions(me, 'gone')).map((v) => v.message)).toEqual(['initial']);
});

test('listExports groups wav/mp3/small by stem, newest first, with sizes and WAV duration, mirrored into the table', async () => {
  const { store, me } = setup();
  const p = await store.create(me, 'demo', 's("bd")');
  const dir = await store.exportsDir(me, p.id);
  expect(dir.startsWith(kit().root + path.sep)).toBe(true);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'old.wav'), wav(48000 * 2));
  await fs.writeFile(path.join(dir, 'old.mp3'), Buffer.alloc(10));
  await fs.utimes(path.join(dir, 'old.wav'), new Date(1e12), new Date(1e12));
  await fs.utimes(path.join(dir, 'old.mp3'), new Date(1e12), new Date(1e12));
  await fs.writeFile(path.join(dir, 'new.wav'), wav(24000));
  await fs.writeFile(path.join(dir, 'new.mp3'), Buffer.alloc(5));
  await fs.writeFile(path.join(dir, 'new-small.mp3'), Buffer.alloc(3));
  await fs.writeFile(path.join(dir, '.0123456789abcdef0123456789abcdef-new.wav'), 'leftover');
  await fs.writeFile(path.join(dir, 'notes.txt'), 'ignored');
  const list = await store.listExports(me, p.id);
  expect(list.map((e) => e.name)).toEqual(['new', 'old']);
  expect(list[0].files).toEqual([
    { kind: 'wav', file: 'new.wav', bytes: 44 + 24000 * 4 },
    { kind: 'mp3', file: 'new.mp3', bytes: 5 },
    { kind: 'small', file: 'new-small.mp3', bytes: 3 },
  ]);
  expect(list[0].durationSec).toBeCloseTo(0.5, 6);
  expect(list[1].durationSec).toBeCloseTo(2, 6);
  const { id: uuid } = await store.info(me, p.id);
  const rows = (await kit().db.query('select stem, kind, key, bytes, duration_sec, created_at from exports order by stem, kind')).rows;
  expect(rows.map((r) => [r.stem, r.kind, r.bytes])).toEqual([['new', 'mp3', 5], ['new', 'small', 3], ['new', 'wav', 44 + 24000 * 4], ['old', 'mp3', 10], ['old', 'wav', 44 + 48000 * 2 * 4]]);
  expect(rows[2].key).toBe(`users/${me}/projects/${uuid}/exports/new.wav`);
  expect(rows[2].duration_sec).toBeCloseTo(0.5, 6);
  expect(rows[4].created_at.getTime()).toBe(1e12);
  await store.removeExport(me, p.id, 'new');
  expect((await store.listExports(me, p.id)).map((e) => e.name)).toEqual(['old']);
  expect((await kit().db.query('select distinct stem from exports')).rows).toEqual([{ stem: 'old' }]);
  await expect(store.removeExport(me, p.id, 'new')).rejects.toBeInstanceOf(NotFoundError);
});

test('samples: names come from the samples folder; mirrorSamples keeps the table in line with the files', async () => {
  const { store, me } = setup();
  const p = await store.create(me, 'demo', 's("bd")');
  expect(await store.sampleNames(me, p.id)).toEqual([]);
  const dir = await store.samplesDir(me, p.id);
  await fs.mkdir(path.join(dir, 'kick'), { recursive: true });
  expect(await store.sampleNames(me, p.id)).toEqual(['kick']);
  await store.mirrorSamples(me, p.id, [{ sound: 'kick', file: 'a.wav', bytes: 3, mtimeMs: 1e12 }, { sound: 'kick', file: 'b.mp3', bytes: 4, mtimeMs: 1e12 }]);
  await store.mirrorSamples(me, p.id, [{ sound: 'kick', file: 'b.mp3', bytes: 5, mtimeMs: 1e12 }]);
  const { id: uuid } = await store.info(me, p.id);
  expect((await kit().db.query('select sound_name, file_name, key, bytes, mime from samples')).rows).toEqual([
    { sound_name: 'kick', file_name: 'b.mp3', key: `users/${me}/projects/${uuid}/samples/kick/b.mp3`, bytes: 5, mime: 'audio/mpeg' },
  ]);
});

test('wavDuration handles 24-bit and non-WAV files', async () => {
  const f = path.join(await tempDir('wd-'), 'x.wav');
  await fs.writeFile(f, wav(9600, 48000, 2, 24));
  expect(await wavDuration(f)).toBeCloseTo(0.2, 6);
  await fs.writeFile(f, 'not a wav');
  expect(await wavDuration(f)).toBeNull();
});
