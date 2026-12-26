// The Trash view: projects deleted in the app, with Restore and Delete forever. Hosted mode removes them
// for good TRASH_DAYS after they were deleted (projects/purge.ts), so each one says when. Rules (also in
// the app): a project in the trash does not count toward the plan's project limit, but its files count
// toward storage until it is deleted forever or purged; restoring counts it again (refused at the limit).
import type { Hono } from 'hono';
import type { AppEnv } from '../auth/context';
import { TRASH_DAYS } from '../projects/purge';
import type { ProjectStore } from '../projects/store';
import type { Refusal } from './hosted';

export interface TrashDeps {
  store: ProjectStore;
  /** Hosted mode: the trash is emptied after TRASH_DAYS (local mode keeps it). */
  hosted: boolean;
  /** Refuses a restore past the plan's project count (hosted). */
  restoreLimit?: (owner: string, uuid: string) => Promise<Refusal | null>;
  /** After Delete forever (the example search forgets it). */
  onDeleted?: (owner: string, uuid: string) => Promise<unknown>;
  now(): Date;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function registerTrashRoutes(app: Hono<AppEnv>, deps: TrashDeps) {
  app.get('/api/trash', async (c) => {
    const items = await deps.store.listTrash(c.get('user').id);
    const now = deps.now().getTime();
    return c.json({
      purgeDays: deps.hosted ? TRASH_DAYS : null,
      projects: items.map((p) => {
        if (!deps.hosted) return { ...p, purgeAt: null, daysLeft: null };
        const at = Date.parse(p.trashedAt) + TRASH_DAYS * DAY_MS;
        return { ...p, purgeAt: new Date(at).toISOString(), daysLeft: Math.max(0, Math.ceil((at - now) / DAY_MS)) };
      }),
    });
  });

  app.post('/api/trash/:uuid/restore', async (c) => {
    const owner = c.get('user').id;
    const refused = await deps.restoreLimit?.(owner, c.req.param('uuid'));
    if (refused) return c.json(refused, 402);
    return c.json(await deps.store.restore(owner, c.req.param('uuid')));
  });

  app.delete('/api/trash/:uuid', async (c) => {
    const owner = c.get('user').id;
    const uuid = c.req.param('uuid');
    await deps.store.deleteForever(owner, uuid);
    await deps.onDeleted?.(owner, uuid);
    return c.json({ ok: true });
  });
}
