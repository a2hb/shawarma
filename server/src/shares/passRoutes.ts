// "Pass the track", the maker's routes (signed in; shares/pass.ts has the rules):
//   GET  /api/projects/:id/share/versions                -> { versions, more }: the friends' versions of this track on offer
//   POST /api/projects/:id/share/versions/seen { ids }   -> the maker saw them in the track's chat (the dot in My tracks goes)
//   POST /api/projects/:id/share/versions/:vid/decision  { decision: 'mine' | 'theirs' | 'report', baseVersionId?, reason? }
//        mine: off the list. theirs: the friend's code saved as a new version of the track (the normal version path;
//        409 `stale` when the track was saved somewhere else meanwhile). report: off the list, and to the operator.
//   GET  /api/account/friend-versions                    -> { tracks: { <project id>: n } }: tracks with versions not seen yet
// The friend's side (public, by taps) is demo/shareChange.ts.
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../auth/context';
import { rateLimitedAlert } from '../monitoring';
import { keepMine, keepTheirs, markSeen, offeredVersions, reportByOwner, unseenByTrack } from './pass';
import { REPORT_REASON_MAX, ShareError } from './shares';
import { VERSION_ID } from './versions';
import type { ShareDeps } from './routes';

const seenBody = z.object({ ids: z.array(z.string().max(20)).max(50) }).strict();
const decisionBody = z.object({
  decision: z.enum(['mine', 'theirs', 'report']),
  baseVersionId: z.string().max(200).nullable().optional(),
  reason: z.string().max(REPORT_REASON_MAX).optional(),
}).strict();

export function registerPass(app: Hono<AppEnv>, deps: ShareDeps): void {
  const owner = (c: Context<AppEnv>) => c.get('user').id;
  const pid = (c: Context) => c.req.param('id') ?? '';
  const reportAlert = rateLimitedAlert(deps.alert);
  const handle = (fn: (c: Context<AppEnv>) => Promise<Response>) => async (c: Context<AppEnv>) => {
    try { return await fn(c); } catch (e) {
      if (e instanceof ShareError) return c.json({ error: e.message, code: e.code }, e.status);
      throw e;
    }
  };
  const parse = async <T extends z.ZodTypeAny>(c: Context, schema: T): Promise<z.infer<T>> => {
    const r = schema.safeParse(await c.req.json().catch(() => undefined));
    if (!r.success) throw new ShareError('Invalid request.', 400, 'bad_request');
    return r.data;
  };

  app.get('/api/projects/:id/share/versions', async (c) => {
    c.header('Cache-Control', 'no-store');
    return c.json(await offeredVersions(deps.db, owner(c), pid(c)));
  });
  app.post('/api/projects/:id/share/versions/seen', handle(async (c) => {
    const { ids } = await parse(c, seenBody);
    await markSeen(deps.db, owner(c), pid(c), ids, deps.now());
    return c.json({ ok: true });
  }));
  app.post('/api/projects/:id/share/versions/:vid/decision', deps.limiter.rate('saves'), handle(async (c) => {
    const { decision, baseVersionId, reason } = await parse(c, decisionBody);
    const vid = c.req.param('vid') ?? '';
    const gone = () => new ShareError('That version is not there any more.', 404, 'not_found');
    if (!VERSION_ID.test(vid)) throw gone();
    if (decision === 'mine') {
      if (!(await keepMine(deps.db, owner(c), pid(c), vid, deps.now()))) throw gone();
      return c.json({ ok: true });
    }
    if (decision === 'report') {
      const shareId = await reportByOwner(deps.db, owner(c), pid(c), vid, reason ?? '', deps.now());
      if (!shareId) throw gone();
      void reportAlert(`a friend's version of a shared track reported by its maker: ${deps.publicUrl.replace(/\/+$/, '')}/s/${shareId}/v/${vid}; take it down in /admin if needed`);
      return c.json({ ok: true });
    }
    const kept = await keepTheirs(deps.db, deps.store, owner(c), pid(c), vid, baseVersionId, deps.now());
    if (!kept) throw gone();
    await deps.onSaved?.(owner(c), pid(c), kept.code);
    return c.json({ ok: true, ...kept });
  }));
  app.get('/api/account/friend-versions', async (c) => {
    c.header('Cache-Control', 'no-store');
    return c.json({ tracks: await unseenByTrack(deps.db, owner(c)) });
  });
}
