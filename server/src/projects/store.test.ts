import { expect, test } from 'vitest';
import { ensureUser } from '../auth/context';
import { useKit } from '../testkit';
import { ConflictError, InvalidIdError, NotFoundError, ProjectStore, slugify, StaleVersionError, versionId } from './store';

const kit = useKit();
const setup = () => ({ store: kit().store, me: kit().owner.id });

test('create + read + versions', async () => {
  const { store, me } = setup();
  const p = await store.create(me, 'night-bus', 's("bd")');
  expect(await store.readCode(me, p.id)).toBe('s("bd")');
  await store.saveVersion(me, p.id, 's("bd sd")', 'ai', 'add snare');
  const versions = await store.listVersions(me, p.id);
  expect(versions.map((v) => v.message)).toEqual(['initial', 'add snare']);
  expect(versions.map((v) => v.source)).toEqual(['manual', 'ai']);
  expect(versions[0].id).toMatch(/^0001-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/);
  expect(versions[1].id).toMatch(/^0002-/);
  expect(await store.readCode(me, p.id)).toBe('s("bd sd")');
  expect(await store.readVersion(me, p.id, versions[0].id)).toBe('s("bd")');
  await expect(store.readVersion(me, p.id, '0001-not-the-time')).rejects.toBeInstanceOf(NotFoundError);
  await expect(store.readVersion(me, p.id, '0009-x')).rejects.toBeInstanceOf(NotFoundError);
  await expect(store.readVersion(me, p.id, '../x')).rejects.toBeInstanceOf(InvalidIdError);
});

test('version ids keep the file-based format: sequence number + creation time', () => {
  expect(versionId(7, new Date('2026-10-09T12:34:56.789Z'))).toBe('0007-2026-10-09T12-34-56-789Z');
});

test('saves bump the code revision and the list order', async () => {
  const { store, me } = setup();
  await store.create(me, 'a', 's("bd")');
  await new Promise((r) => setTimeout(r, 5));
  await store.create(me, 'b', 's("bd")');
  expect((await store.list(me)).map((p) => p.id)).toEqual(['b', 'a']);
  await new Promise((r) => setTimeout(r, 5));
  await store.saveVersion(me, 'a', 's("hh")', 'manual', 'm');
  expect((await store.list(me)).map((p) => p.id)).toEqual(['a', 'b']);
  expect((await store.info(me, 'a')).codeRev).toBe(1);
});

test('saveVersionChecked refuses a save based on an old version; concurrent saves never interleave', async () => {
  const { store, me } = setup();
  await store.create(me, 'x', 'v1');
  const head = await store.headVersionId(me, 'x');
  const a = await store.saveVersionChecked(me, 'x', 'v2', 'manual', 'm', head);
  expect(a.previousVersionId).toBe(head);
  await expect(store.saveVersionChecked(me, 'x', 'v3', 'manual', 'm', head)).rejects.toBeInstanceOf(StaleVersionError);
  await expect(store.saveVersionChecked(me, 'x', 'v3', 'manual', 'm', head)).rejects.toMatchObject({ headVersionId: a.id });
  // ten tabs saving from the same base at once: exactly one wins
  const base = await store.headVersionId(me, 'x');
  const results = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => store.saveVersionChecked(me, 'x', `t${i}`, 'manual', 'm', base)));
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect((await store.listVersions(me, 'x')).map((v) => v.id.slice(0, 4))).toEqual(['0001', '0002', '0003']);
  // no check (undefined): always saves, in sequence
  await Promise.all(Array.from({ length: 5 }, (_, i) => store.saveVersion(me, 'x', `u${i}`, 'ai', 'm')));
  expect((await store.listVersions(me, 'x')).map((v) => v.id.slice(0, 4))).toEqual(['0001', '0002', '0003', '0004', '0005', '0006', '0007', '0008']);
});

test('maxVersions keeps only the newest versions of a project', async () => {
  const { me } = setup();
  const store = new ProjectStore(kit().db, kit().files, { maxVersions: 3 });
  await store.create(me, 'cap', 'v1');
  await store.create(me, 'other', 'o1');
  for (let i = 2; i <= 6; i++) await store.saveVersion(me, 'cap', `v${i}`, 'manual', `m${i}`);
  const versions = await store.listVersions(me, 'cap');
  expect(versions.map((v) => v.id.slice(0, 4))).toEqual(['0004', '0005', '0006']);
  expect(await store.readVersion(me, 'cap', versions[0].id)).toBe('v4');
  expect(await store.readCode(me, 'cap')).toBe('v6');
  expect((await store.listVersions(me, 'other'))).toHaveLength(1);
});

test('chat log appends entries with their time, in order', async () => {
  const { store, me } = setup();
  const p = await store.create(me, 'x');
  await store.appendChat(me, p.id, { role: 'user', text: 'hi', selection: null });
  await store.appendChat(me, p.id, { role: 'card', svg: '<svg/>', alt: 'heard' });
  await store.appendChat(me, p.id, { role: 'assistant', text: 'yo' });
  const chat = await store.readChat(me, p.id) as { at: string; role: string; text: string }[];
  expect(chat).toEqual([
    { at: expect.any(String), role: 'user', text: 'hi', selection: null },
    { at: expect.any(String), role: 'card', svg: '<svg/>', alt: 'heard' },
    { at: expect.any(String), role: 'assistant', text: 'yo' },
  ]);
  expect(Number.isNaN(Date.parse(chat[0].at))).toBe(false);
  await expect(store.appendChat(me, p.id, { role: 'system', text: 'x' })).rejects.toBeInstanceOf(InvalidIdError);
});

test('the model conversation round-trips; a missing or malformed one reads as null', async () => {
  const { store, me } = setup();
  const p = await store.create(me, 'x');
  expect(await store.readModelHistory(me, p.id)).toBeNull();
  await store.writeModelHistory(me, p.id, { messages: [{ role: 'user', content: 'hi' }], requests: [{ at: 0, text: 'hi' }], abortedTail: true });
  expect(await store.readModelHistory(me, p.id)).toEqual({ messages: [{ role: 'user', content: 'hi' }], requests: [{ at: 0, text: 'hi' }], abortedTail: true });
  await store.writeModelHistory(me, p.id, { messages: 5 });
  expect(await store.readModelHistory(me, p.id)).toBeNull();
});

test('path-like ids are rejected', async () => {
  const { store, me } = setup();
  await expect(store.readCode(me, '../etc')).rejects.toThrow(/invalid/i);
  await expect(store.create(me, '.')).rejects.toThrow(/invalid/i);
  await expect(store.create(me, '..')).rejects.toThrow(/invalid/i);
  await expect(store.readCode(me, '.')).rejects.toThrow(/invalid/i);
  await expect(store.readCode(me, 'a/b')).rejects.toBeInstanceOf(InvalidIdError);
});

test('the project id is a slug of the name; the display name is kept and listed', async () => {
  const { store, me } = setup();
  expect(slugify('  My Song: Take 2! ')).toBe('my-song-take-2');
  expect(slugify('Café Night')).toBe('cafe-night');
  expect(slugify('أغنية جديدة')).toBe('اغنية-جديدة');
  expect(slugify('../../etc')).toBe('etc');
  const p = await store.create(me, '  My Song: Take 2! ', 's("bd")');
  expect(p).toMatchObject({ id: 'my-song-take-2', name: 'My Song: Take 2!' });
  expect(await store.readCode(me, 'my-song-take-2')).toBe('s("bd")');
  expect(await store.list(me)).toEqual([expect.objectContaining({ id: 'my-song-take-2', name: 'My Song: Take 2!' })]);
});

test('names that slug to the same id conflict; names without letters or digits are invalid', async () => {
  const { store, me } = setup();
  await store.create(me, 'Night Drive');
  await expect(store.create(me, 'night   drive!')).rejects.toBeInstanceOf(ConflictError);
  await expect(store.create(me, '!!!')).rejects.toBeInstanceOf(InvalidIdError);
});

test('rename keeps the id; unknown projects and bad names are refused', async () => {
  const { store, me } = setup();
  await store.create(me, 'Old');
  expect(await store.rename(me, 'old', '  New name ')).toMatchObject({ id: 'old', name: 'New name' });
  expect(await store.list(me)).toEqual([expect.objectContaining({ id: 'old', name: 'New name' })]);
  await expect(store.rename(me, 'ghost', 'x')).rejects.toBeInstanceOf(NotFoundError);
  await expect(store.rename(me, 'old', ' ')).rejects.toBeInstanceOf(InvalidIdError);
  await expect(store.rename(me, 'old', 'x'.repeat(101))).rejects.toBeInstanceOf(InvalidIdError);
});

test('two owners: the same slug each, and neither sees the other', async () => {
  const { store, me } = setup();
  const other = (await ensureUser(kit().db, 'other@example.com')).id;
  await store.create(me, 'Song', 'mine');
  await store.create(other, 'Song', 'theirs');
  expect(await store.readCode(me, 'song')).toBe('mine');
  expect(await store.readCode(other, 'song')).toBe('theirs');
  await store.create(me, 'Only mine');
  expect((await store.list(other)).map((p) => p.id)).toEqual(['song']);
  for (const call of [
    () => store.readCode(other, 'only-mine'),
    () => store.listVersions(other, 'only-mine'),
    () => store.readChat(other, 'only-mine'),
    () => store.saveVersion(other, 'only-mine', 'x', 'manual', 'm'),
    () => store.appendChat(other, 'only-mine', { role: 'user', text: 'x' }),
    () => store.rename(other, 'only-mine', 'x'),
    () => store.duplicate(other, 'only-mine'),
    () => store.remove(other, 'only-mine'),
    () => store.projectDir(other, 'only-mine'),
    () => store.listExports(other, 'only-mine'),
    () => store.writeModelHistory(other, 'only-mine', {}),
  ]) await expect(call()).rejects.toBeInstanceOf(NotFoundError);
  expect(await store.readCode(me, 'only-mine')).toBe('note("c e g").s("piano")');
});
