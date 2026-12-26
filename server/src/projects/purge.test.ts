import fs from 'node:fs/promises';
import { expect, test } from 'vitest';
import { projectKey } from '../files';
import { useKit } from '../testkit';
import { purgeTrash } from './purge';

const kit = useKit();

test('projects trashed over 30 days ago go for good (rows and files); newer trash and live projects stay', async () => {
  const k = kit();
  const owner = k.owner.id;
  const [old, recent, live] = [await k.store.create(owner, 'Old'), await k.store.create(owner, 'Recent'), await k.store.create(owner, 'Live')];
  const uuid = async (slug: string) => (await k.db.query('select id from projects where owner_id = $1 and slug = $2 and trashed_at is null', [owner, slug])).rows[0].id as string;
  const ids = { old: await uuid(old.id), recent: await uuid(recent.id), live: await uuid(live.id) };
  for (const id of Object.values(ids)) await k.files.put(`${projectKey(owner, id)}/exports/a.mp3`, 'x');
  await k.store.remove(owner, old.id);
  await k.store.remove(owner, recent.id);
  await k.db.query(`update projects set trashed_at = now() - interval '31 days' where id = $1`, [ids.old]);

  expect(await purgeTrash(k.db, k.files)).toBe(1);
  const left = (await k.db.query('select id from projects where owner_id = $1', [owner])).rows.map((r) => r.id).sort();
  expect(left).toEqual([ids.recent, ids.live].sort());
  expect(await fs.stat(k.files.path(projectKey(owner, ids.old))).catch(() => null)).toBeNull();
  expect(await fs.stat(k.files.path(projectKey(owner, ids.recent)))).toBeTruthy();
});
