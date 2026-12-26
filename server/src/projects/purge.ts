// Deleted projects go to the trash (store.remove); after TRASH_DAYS they are removed for good, rows
// and files ("purge after 30 days"). Hosted mode runs this daily (index.ts).
import { tx, type Db } from '../db';
import { projectKey, type LocalFileStore } from '../files';
import { log } from '../log';

export const TRASH_DAYS = 30;
export const PURGE_TRASH_JOB = 'purge_trash';

/**
 * Removes projects trashed more than `days` ago; returns how many. One project at a time: its row is deleted
 * (and locked) in a transaction that commits only after its files are gone, so a folder that cannot be removed
 * keeps its row for the next run instead of being lost, and the other projects still go.
 */
export async function purgeTrash(db: Db, files: LocalFileStore, now = new Date(), days = TRASH_DAYS): Promise<number> {
  const before = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const due = await db.query<{ id: string }>('select id from projects where trashed_at is not null and trashed_at < $1', [before]);
  let n = 0;
  for (const { id } of due.rows) {
    try {
      const gone = await tx(db, async (c) => {
        const r = await c.query<{ id: string; owner_id: string }>(
          'delete from projects where id = $1 and trashed_at is not null and trashed_at < $2 returning id, owner_id', [id, before],
        );
        const p = r.rows[0];
        if (p) await files.removePrefix(projectKey(p.owner_id, p.id));
        return Boolean(p);
      });
      if (gone) n++;
    } catch (err) {
      log.error('trash purge: could not remove a project; it stays for the next run', { project: id, err });
    }
  }
  return n;
}
