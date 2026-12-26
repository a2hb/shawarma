import fs from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from 'vitest';
import { LocalFileStore, projectKey } from '../files';
import { useKit } from '../testkit';
import { createGroup, projectNote, setSongGroup } from './groups';
import { purgeTrash } from './purge';
import { NotFoundError, numberedName, ProjectStore, slugify } from './store';

const kit = useKit();
const uuidOf = async (slug: string) => (await kit().db.query('select id from projects where owner_id = $1 and slug = $2 and trashed_at is null', [kit().owner.id, slug])).rows[0].id as string;

test("an export whose name ends in '-small' keeps its own MP3; the small copy of another export is still found", async () => {
  const k = kit();
  await k.store.create(k.owner.id, 'Beach Small');
  const dir = await k.store.exportsDir(k.owner.id, 'beach-small');
  await fs.mkdir(dir, { recursive: true });
  for (const f of ['beach-small.wav', 'beach-small.mp3', 'beach-small-small.mp3', 'night.wav', 'night.mp3', 'night-small.mp3']) await fs.writeFile(path.join(dir, f), 'x');
  const list = await k.store.listExports(k.owner.id, 'beach-small');
  const files = (name: string) => list.find((e) => e.name === name)?.files.map((f) => `${f.kind}:${f.file}`);
  expect(list.map((e) => e.name).sort()).toEqual(['beach-small', 'night']);
  expect(files('beach-small')).toEqual(['wav:beach-small.wav', 'mp3:beach-small.mp3', 'small:beach-small-small.mp3']);
  expect(files('night')).toEqual(['wav:night.wav', 'mp3:night.mp3', 'small:night-small.mp3']);
});

test('duplicate, restore and remix numbering work for long names (the slug cap is 64 characters)', async () => {
  const k = kit();
  const long = `${'Long name '.repeat(9)}end`;   // 93 characters
  const p = await k.store.create(k.owner.id, long);
  const a = await k.store.duplicate(k.owner.id, p.id);
  const b = await k.store.duplicate(k.owner.id, p.id);
  expect(new Set([p.id, a.id, b.id]).size).toBe(3);
  expect(b.id.length).toBeLessThanOrEqual(64);
  expect(a.id).toMatch(/-2$/);
  expect(b.id).toMatch(/-3$/);
  for (const n of [a.name, b.name]) expect(n.length).toBeLessThanOrEqual(100);
  // a 64-character slug that is trashed, then taken again, comes back numbered
  const sixtyFour = 'x'.repeat(70);
  const t = await k.store.create(k.owner.id, sixtyFour);
  const uuid = await uuidOf(t.id);
  await k.store.remove(k.owner.id, t.id);
  await k.store.create(k.owner.id, sixtyFour);
  const back = await k.store.restore(k.owner.id, uuid);
  expect(back.id).not.toBe(slugify(sixtyFour));
  expect(back.id.length).toBeLessThanOrEqual(64);
  // the number fits for a remix-style base too
  expect(slugify(numberedName('z'.repeat(80), 12))).toMatch(/^z{61}-12$/);
});

test('pruning old versions keeps the ones the user named', async () => {
  const k = kit();
  const store = new ProjectStore(k.db, k.files, { maxVersions: 3 });
  await store.create(k.owner.id, 'Keep');
  const versions = await store.listVersions(k.owner.id, 'keep');
  await store.renameVersion(k.owner.id, 'keep', versions[0].id, 'keeper');
  for (let i = 0; i < 5; i++) await store.saveVersion(k.owner.id, 'keep', `note("${i}")`, 'manual', `v${i}`);
  const left = await store.listVersions(k.owner.id, 'keep');
  expect(left.find((v) => v.n === 1)?.name).toBe('keeper');
  expect(left.filter((v) => !v.name)).toHaveLength(3);
});

test('duplicating a track keeps its version names', async () => {
  const k = kit();
  await k.store.create(k.owner.id, 'Named');
  await k.store.saveVersion(k.owner.id, 'named', 'note("d")', 'manual', 'two');
  const v = await k.store.listVersions(k.owner.id, 'named');
  await k.store.renameVersion(k.owner.id, 'named', v[1].id, 'final mix');
  const copy = await k.store.duplicate(k.owner.id, 'named');
  expect((await k.store.listVersions(k.owner.id, copy.id)).map((x) => x.name ?? null)).toEqual([null, 'final mix']);
});

test('Delete forever never deletes a project that is live again', async () => {
  const k = kit();
  await k.store.create(k.owner.id, 'Race');
  const uuid = await uuidOf('race');
  await k.files.put(`${projectKey(k.owner.id, uuid)}/exports/a.mp3`, 'x');
  await k.store.remove(k.owner.id, 'race');
  // a restore lands between the trash check and the delete
  const db = k.db;
  let restored = false;
  const racing = new ProjectStore({
    query: async (...args: Parameters<typeof db.query>) => {
      const sql = String(args[0]);
      if (/^delete from projects/i.test(sql) && !restored) { restored = true; await k.store.restore(k.owner.id, uuid); }
      return (db.query.bind(db) as (...a: unknown[]) => unknown)(...args);
    },
    connect: () => db.connect(),
  } as unknown as typeof db, k.files);
  await expect(racing.deleteForever(k.owner.id, uuid)).rejects.toBeInstanceOf(NotFoundError);
  expect(await k.store.readCode(k.owner.id, 'race')).toBeTruthy();
  expect(await fs.stat(k.files.path(`${projectKey(k.owner.id, uuid)}/exports/a.mp3`))).toBeTruthy();
});

test('restoring a renamed track keeps its old id when it is still free', async () => {
  const k = kit();
  await k.store.create(k.owner.id, 'First name');
  await k.store.rename(k.owner.id, 'first-name', 'Second name');
  const uuid = await uuidOf('first-name');
  await k.store.remove(k.owner.id, 'first-name');
  await k.store.create(k.owner.id, 'Second name');
  expect(await k.store.restore(k.owner.id, uuid)).toMatchObject({ id: 'first-name', name: 'Second name' });
  // when the old id is taken meanwhile, it falls back to a free name
  await k.store.remove(k.owner.id, 'first-name');
  await k.store.create(k.owner.id, 'First name');
  const back = await k.store.restore(k.owner.id, uuid);
  expect(back.id).not.toBe('first-name');
});

test('export listings of one project run one at a time (the folder scan and the table mirror together)', async () => {
  const k = kit();
  await k.store.create(k.owner.id, 'Exp');
  const dir = await k.store.exportsDir(k.owner.id, 'exp');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'a.wav'), 'x');
  // the first listing reads the folder, then a file arrives and a second listing runs before the first mirrors
  const realReaddir = fs.readdir;
  let first = true;
  let second: Promise<unknown> | null = null;
  (fs as { readdir: unknown }).readdir = async (...args: unknown[]) => {
    const out = await (realReaddir as (...a: unknown[]) => Promise<string[]>)(...args);
    if (first && String(args[0]) === dir) {
      first = false;
      await fs.writeFile(path.join(dir, 'b.wav'), 'x');
      second = k.store.listExports(k.owner.id, 'exp');
      await new Promise((r) => setTimeout(r, 200));
    }
    return out;
  };
  try {
    await k.store.listExports(k.owner.id, 'exp');
    await second;
  } finally {
    (fs as { readdir: unknown }).readdir = realReaddir;
  }
  const rows = (await k.db.query('select stem from exports order by stem')).rows.map((r) => r.stem);
  expect(rows).toEqual(['a', 'b']);
});

test("albums ignore trashed tracks: a new track with a trashed track's id gets no album note, and moving it leaves the trashed one", async () => {
  const k = kit();
  const g = await createGroup(k.db, k.owner.id, { name: 'Old album', memory: 'Desert sounds only' });
  await k.store.create(k.owner.id, 'Dune');
  await setSongGroup(k.db, k.owner.id, 'dune', g.id);
  const oldUuid = await uuidOf('dune');
  await k.store.remove(k.owner.id, 'dune');
  await k.store.create(k.owner.id, 'Dune');
  expect(await projectNote(k.db, k.owner.id, 'dune')).toBeNull();
  const other = await createGroup(k.db, k.owner.id, { name: 'New album' });
  await setSongGroup(k.db, k.owner.id, 'dune', other.id);
  expect((await k.db.query('select group_id from projects where id = $1', [oldUuid])).rows[0].group_id).toBe(g.id);
  await k.store.remove(k.owner.id, 'dune');
  await expect(setSongGroup(k.db, k.owner.id, 'dune', null)).rejects.toBeInstanceOf(NotFoundError);
});

test('the trash purge removes files before rows: one folder that fails stays for the next run, the others go', async () => {
  const k = kit();
  const owner = k.owner.id;
  const ids: string[] = [];
  for (const n of ['A', 'B', 'C']) {
    await k.store.create(owner, n);
    const id = await uuidOf(n.toLowerCase());
    ids.push(id);
    await k.files.put(`${projectKey(owner, id)}/exports/a.mp3`, 'x');
    await k.store.remove(owner, n.toLowerCase());
  }
  await k.db.query(`update projects set trashed_at = now() - interval '31 days' where owner_id = $1`, [owner]);
  const failing = new LocalFileStore(k.root);
  const real = failing.removePrefix.bind(failing);
  failing.removePrefix = async (prefix: string) => {
    if (prefix === projectKey(owner, ids[0])) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
    return real(prefix);
  };
  expect(await purgeTrash(k.db, failing)).toBe(2);
  const left = (await k.db.query('select id from projects where owner_id = $1', [owner])).rows.map((r) => r.id);
  expect(left).toEqual([ids[0]]);
  // the next run gets it
  expect(await purgeTrash(k.db, k.files)).toBe(1);
  expect(await fs.stat(k.files.path(projectKey(owner, ids[0]))).catch(() => null)).toBeNull();
});
