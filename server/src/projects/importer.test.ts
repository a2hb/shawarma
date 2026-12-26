import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { main } from '../cli';
import { useKit } from '../testkit';
import { importFolder } from './importer';
import { tempDir } from '../testing/tmp';

const kit = useKit();

/** A ~/ShawarmaProjects-style folder as the file-based store wrote it. */
async function oldFolder(): Promise<string> {
  const root = await tempDir('old-projects-');
  const w = async (rel: string, data: string | Buffer, mtime?: Date) => {
    const f = path.join(root, rel);
    await fs.mkdir(path.dirname(f), { recursive: true });
    await fs.writeFile(f, data);
    if (mtime) await fs.utimes(f, mtime, mtime);
  };
  // a full project
  const v1 = '0001-2026-10-01T10-00-00-000Z';
  const v2 = '0002-2026-10-02T11-30-00-500Z';
  await w('night-drive/project.json', JSON.stringify({ name: 'Night Drive', createdAt: '2026-10-01T10:00:00.000Z' }));
  await w(`night-drive/versions/${v1}.strudel.js`, 's("bd")');
  await w(`night-drive/versions/${v1}.json`, JSON.stringify({ id: v1, createdAt: '2026-10-01T10:00:00.000Z', source: 'manual', message: 'initial' }));
  await w(`night-drive/versions/${v2}.strudel.js`, 's("bd sd")');
  await w(`night-drive/versions/${v2}.json`, JSON.stringify({ id: v2, createdAt: '2026-10-02T11:30:00.500Z', source: 'ai', message: 'add snare' }));
  await w('night-drive/song.strudel.js', 's("bd sd")', new Date('2026-10-02T11:30:00.500Z'));
  await w('night-drive/chat.jsonl', [
    { at: '2026-10-02T11:00:00.000Z', role: 'user', text: 'add a snare', selection: null },
    { at: '2026-10-02T11:00:05.000Z', role: 'assistant', text: 'Added a snare.' },
    { at: '2026-10-02T11:30:00.500Z', role: 'decision', proposalId: 'p1', status: 'accepted', versionId: v2, previousVersionId: v1 },
  ].map((e) => JSON.stringify(e)).join('\n') + '\n{"role":"assist\n');
  await w('night-drive/history.json', JSON.stringify({ messages: [{ role: 'user', content: 'hi' }], requests: [{ at: 0, text: 'hi' }] }));
  await w('night-drive/samples/kick/a.wav', 'RIFF....WAVE');
  await w('night-drive/samples/strudel.json', JSON.stringify({ kick: ['kick/a.wav'] }));
  await w('night-drive/exports/night-drive.mp3', Buffer.alloc(10), new Date('2026-10-03T00:00:00.000Z'));
  await w('night-drive/exports/.0123456789abcdef0123456789abcdef-x.wav', 'leftover');
  // a hand-made folder: no project.json, no versions, a corrupt meta elsewhere, the oldest file name
  await w('My Old Song/song.strudel.js', 'note("c")');
  await w('legacy/message.txt', 's("hh")');
  await w('legacy/project.json', '{corrupt');
  // not projects
  await w('.trash/gone-2026/song.strudel.js', 'x');
  await w('notes/readme.txt', 'x');
  return root;
}

test('import moves projects, versions, chat, history, samples and exports in; a second run skips them', async () => {
  const { db, files, store, owner } = kit();
  const folder = await oldFolder();
  const lines: string[] = [];
  const s = await importFolder(db, files, folder, 'owner@localhost', (l) => lines.push(l));
  expect(s.imported.map((p) => p.id).sort()).toEqual(['My Old Song', 'legacy', 'night-drive']);
  expect(s.skipped).toEqual([{ folder: 'notes', reason: 'no song.strudel.js' }]);
  expect(lines).toHaveLength(3);

  const me = owner.id;
  expect((await store.list(me)).map((p) => [p.id, p.name]).sort()).toEqual([['My Old Song', 'My Old Song'], ['legacy', 'legacy'], ['night-drive', 'Night Drive']]);
  expect(await store.readCode(me, 'night-drive')).toBe('s("bd sd")');
  const versions = await store.listVersions(me, 'night-drive');
  expect(versions).toEqual([
    { id: '0001-2026-10-01T10-00-00-000Z', createdAt: '2026-10-01T10:00:00.000Z', source: 'manual', message: 'initial', n: 1 },
    { id: '0002-2026-10-02T11-30-00-500Z', createdAt: '2026-10-02T11:30:00.500Z', source: 'ai', message: 'add snare', n: 2 },
  ]);
  expect(await store.headVersionId(me, 'night-drive')).toBe('0002-2026-10-02T11-30-00-500Z');
  expect(await store.readVersion(me, 'night-drive', '0001-2026-10-01T10-00-00-000Z')).toBe('s("bd")');
  const chat = await store.readChat(me, 'night-drive');
  expect(chat).toHaveLength(3);
  expect(chat[0]).toEqual({ at: '2026-10-02T11:00:00.000Z', role: 'user', text: 'add a snare', selection: null });
  expect(chat[2]).toMatchObject({ role: 'decision', versionId: '0002-2026-10-02T11-30-00-500Z' });
  expect(await store.readModelHistory(me, 'night-drive')).toEqual({ messages: [{ role: 'user', content: 'hi' }], requests: [{ at: 0, text: 'hi' }] });
  expect((await store.list(me)).find((p) => p.id === 'night-drive')!.updatedAt).toBe('2026-10-02T11:30:00.500Z');
  // samples and exports: files in the file store, rows in the tables
  expect(await store.sampleNames(me, 'night-drive')).toEqual(['kick']);
  const dir = await store.projectDir(me, 'night-drive');
  expect(await fs.readFile(path.join(dir, 'samples', 'kick', 'a.wav'), 'utf8')).toBe('RIFF....WAVE');
  expect(JSON.parse(await fs.readFile(path.join(dir, 'samples', 'strudel.json'), 'utf8'))).toEqual({ kick: ['kick/a.wav'] });
  expect(await store.listExports(me, 'night-drive')).toEqual([{ name: 'night-drive', createdAt: '2026-10-03T00:00:00.000Z', durationSec: null, files: [{ kind: 'mp3', file: 'night-drive.mp3', bytes: 10 }] }]);
  expect(await fs.readdir(path.join(dir, 'exports'))).toEqual(['night-drive.mp3']);   // no leftovers copied
  expect((await db.query('select count(*)::int as n from samples')).rows[0].n).toBe(1);
  expect((await db.query('select count(*)::int as n from exports')).rows[0].n).toBe(1);
  // hand-made folders: one version made from the song
  expect(await store.readCode(me, 'legacy')).toBe('s("hh")');
  expect((await store.listVersions(me, 'My Old Song')).map((v) => v.message)).toEqual(['imported']);

  // idempotent
  const again = await importFolder(db, files, folder, 'owner@localhost');
  expect(again.imported).toEqual([]);
  expect(again.skipped.map((k) => k.folder).sort()).toEqual(['My Old Song', 'legacy', 'night-drive', 'notes']);
  expect((await db.query('select count(*)::int as n from versions')).rows[0].n).toBe(4);
  expect((await db.query('select count(*)::int as n from chat_entries')).rows[0].n).toBe(3);
});

test('the CLI: `import <folder> --user <email>` imports for that user (created when new); bad usage exits 2', async () => {
  const { db, files, store } = kit();
  const folder = await oldFolder();
  const out: string[] = [];
  const ctx = { db: async () => db, files, cwd: path.dirname(folder), out: (l: string) => out.push(l) };
  expect(await main(['import', path.basename(folder), '--user', 'new@example.com'], ctx)).toBe(0);
  expect(out.at(-1)).toBe('Imported 3 project(s) for new@example.com; skipped 1.');
  const user = (await db.query(`select id from users where email = 'new@example.com'`)).rows[0].id;
  expect((await store.list(user)).length).toBe(3);
  expect((await store.list(kit().owner.id)).length).toBe(0);
  expect(await main(['import', folder], ctx)).toBe(2);
  expect(await main(['nope'], ctx)).toBe(1);
  expect(await main(['import', '/does/not/exist', '--user', 'a@b.c'], ctx)).toBe(1);
  expect(out.at(-1)).toMatch(/is not a folder/);
});
