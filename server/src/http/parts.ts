// The parts pack's routes (render/partsPack.ts), for the Downloads tab's card and the phone's "Get the parts":
//   GET    /api/projects/:id/parts   what a pack of this track holds, and the newest pack's state
//   POST   /api/projects/:id/parts   make one of the newest saved version (402 on Free, 409 busy, 429 the day's cap)
//   DELETE /api/projects/:id/parts   delete the track's pack (and stop one in the works)
// and the same three under /game for the game files (render/gamePack.ts, "For games").
// The zip itself downloads as an export file (exportsList.ts). The plan is checked here on the server, and again
// by every run of the pack.
import type { Hono } from 'hono';
import type { AppEnv } from '../auth/context';
import '../render/gamePack';
import { deletePack, PackError, packView, requestPack } from '../render/partsPack';

export function registerPartsRoutes(app: Hono<AppEnv>, opts: { isDraining?: () => boolean } = {}): void {
  for (const kind of ['parts', 'game'] as const) {
    const route = `/api/projects/:id/${kind}` as const;
    app.get(route, async (c) => c.json(await packView(c.get('user').id, c.req.param('id'), kind)));

    app.post(route, async (c) => {
      if (opts.isDraining?.()) return c.json({ error: 'Shawarma is restarting. Try again in a minute.', code: 'pack_queue' }, 503);
      try {
        return c.json(await requestPack(c.get('user').id, c.req.param('id'), kind));
      } catch (e) {
        if (e instanceof PackError) return c.json({ error: e.message, code: e.code, ...(e.canUpgrade ? { canUpgrade: true } : {}) }, e.status);
        throw e;
      }
    });

    app.delete(route, async (c) => {
      try {
        await deletePack(c.get('user').id, c.req.param('id'), kind);
      } catch (e) {
        if (e instanceof PackError) return c.json({ error: e.message, code: e.code }, e.status);
        throw e;
      }
      return c.json({ ok: true });
    });
  }
}
