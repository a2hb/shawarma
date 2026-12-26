// POST /api/projects/:id/clip/plan {code, cps, mark?}: what "Video for TikTok" shows (plan.ts): the window,
// the notes to draw, the song's name and maker, and the mark. The browser then renders, draws, encodes and
// uploads through the export routes (finish with `video`).
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import type { InspectReport } from '@shawarma/shared';
import type { AppEnv } from '../auth/context';
import type { CheckCaller } from '../check/client';
import type { Db } from '../db';
import type { EventQuery } from '@shawarma/shared';
import { planOf } from '../http/hosted';
import { NotFoundError, type ProjectStore } from '../projects/store';
import { nicknameOf, ownShare } from '../shares/shares';
import { CLIP_FPS, CLIP_SIZE, clipMark, clipNotes, clipWindow, CLIP_MAX_NOTES } from './plan';

export interface ClipDeps {
  db: Db;
  store: ProjectStore;
  hosted: boolean;
  /** The public address; its host is the mark's text. */
  publicUrl: string;
  inspect: (code: string, who: CheckCaller) => Promise<InspectReport>;
  queryEvents: (code: string, fromCycle: number, toCycle: number, who: CheckCaller) => Promise<EventQuery>;
  now: () => Date;
}

const planBody = z.object({ code: z.string().min(1).max(200_000), cps: z.number().positive().max(100), mark: z.boolean().optional() }).strict();
const CHUNK_CYCLES = 8;
/**
 * Checker calls one plan may make at most (each runs the song again in a fresh sandbox): the window is cut into this
 * many pieces at most, however many cycles a high cps makes it (each piece stays under the checker's 2000-cycle
 * limit: the window is at most 30 s at 100 cps, 3000 cycles).
 */
export const MAX_EVENT_QUERIES = 4;

export function registerClips(app: Hono<AppEnv>, deps: ClipDeps): void {
  app.post('/api/projects/:id/clip/plan', async (c: Context<AppEnv>) => {
    const owner = c.get('user').id;
    const id = c.req.param('id') ?? '';
    let raw: unknown;
    try { raw = await c.req.json(); } catch { return c.json({ error: 'Invalid request.' }, 400); }
    const parsed = planBody.safeParse(raw);
    if (!parsed.success) return c.json({ error: 'Invalid request.' }, 400);
    const { code, cps, mark } = parsed.data;
    let name: string;
    try { name = (await deps.store.info(owner, id)).name; } catch (e) {
      if (e instanceof NotFoundError) return c.json({ error: 'Project not found.' }, 404);
      throw e;
    }
    const who = { user: owner };
    const report = await deps.inspect(code, who);
    if (!report.ok) return c.json({ error: `The track doesn't run, so there's nothing to film: ${report.error ?? 'evaluation failed'}`, code: 'song_error' }, 400);
    const w = clipWindow(report, cps);
    const rows: { sec: number; sound: string; note?: string | number }[] = [];
    const step = Math.max(CHUNK_CYCLES, Math.ceil((w.toCycle - w.fromCycle) / MAX_EVENT_QUERIES));
    for (let from = w.fromCycle; from < w.toCycle && rows.length < CLIP_MAX_NOTES; from += step) {
      const q = await deps.queryEvents(code, from, Math.min(w.toCycle, from + step), who).catch(() => null);
      if (!q) break;
      // one by one: spreading up to 200,000 events into push() overflows the stack
      for (const e of q.events) {
        if (rows.length >= CLIP_MAX_NOTES * 2) break;
        rows.push(e);
      }
    }
    const pro = !deps.hosted || (await planOf(deps.db, owner, deps.now())) !== 'free';
    const share = deps.hosted ? await ownShare(deps.db, owner, id).catch(() => null) : null;
    return c.json({
      ...w, cps, fps: CLIP_FPS, ...CLIP_SIZE, name,
      maker: deps.hosted ? await nicknameOf(deps.db, owner) : null,
      mark: clipMark({ pro, wanted: mark ?? true, host: new URL(deps.publicUrl).host, shareId: share?.shared ? share.id : null }),
      canHideMark: pro,
      notes: clipNotes(rows, w.fromSec, w.toSec),
    });
  });
}
