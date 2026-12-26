// Exported audio on plans with a retention (Free: PLANS.free.exportRetentionDays) is deleted once it is
// older than that; projects, their code and versions are never touched. Hosted mode runs this daily
// (index.ts). Each export goes through store.removeExport, as the Exports tab's Delete does, so the exports
// table (and with it the storage the plan counts) follows the files.
import type { Db } from '../db';
import { planOf } from '../http/hosted';
import { PLANS } from '../billing/plans';
import type { ProjectStore } from './store';

export const EXPIRE_EXPORTS_JOB = 'expire_exports';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Deletes exports past their owner's plan retention at `now`; returns how many exports (WAV, MP3s together) went. */
export async function expireExports(db: Db, store: ProjectStore, now = new Date()): Promise<number> {
  const days = Object.values(PLANS).map((p) => p.exportRetentionDays).filter((d): d is number => d !== null);
  if (!days.length) return 0;
  // candidates from the exports table: any project with a file older than the shortest retention
  // (trashed projects are left alone: the trash purge removes them and their files after 30 days)
  const r = await db.query<{ owner_id: string; slug: string }>(
    `select distinct p.owner_id, p.slug from exports e join projects p on p.id = e.project_id
     where p.trashed_at is null and e.created_at < $1 order by p.owner_id, p.slug`,
    [new Date(now.getTime() - Math.min(...days) * DAY_MS)],
  );
  const retention = new Map<string, number | null>();
  let removed = 0;
  for (const { owner_id: owner, slug } of r.rows) {
    if (!retention.has(owner)) retention.set(owner, PLANS[await planOf(db, owner, now)].exportRetentionDays);
    const keep = retention.get(owner);
    if (keep == null) continue;
    const before = new Date(now.getTime() - keep * DAY_MS).toISOString();
    // the files decide (an export made again under the same name is new): listExports re-reads them
    for (const e of await store.listExports(owner, slug)) {
      if (e.createdAt >= before) continue;
      await store.removeExport(owner, slug, e.name);
      removed++;
    }
  }
  return removed;
}
