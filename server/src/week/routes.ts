// This week's idea: the app's and the admin's routes (week/idea.ts has the rules).
//
//   GET  /api/week                     the idea of this week in both languages, when the next one comes, and the
//                                      track this person already made from it (null: none)
//   POST /api/week/track { week, name, code }   makes the person's track for the week: a NEW track (the app sends
//                                      the simple beat the request starts from, and the idea as its name), marked
//                                      in the same transaction. It is the only way a week's track comes to be, and
//                                      it is not counted in the plan's number of tracks (week/idea.ts weekTrackMark).
//                                      409 `stale`: `week` is not the present week (a page left open over Monday);
//                                      409 `made`: the person has this week's track already (it comes with the answer)
//   GET  /api/admin/week-ideas         owner only: this week and the next, each with the owner's idea (or none),
//                                      the list's idea and what people see; and how many made this week's track
//   PUT  /api/admin/week-ideas/:week { en, ar }   owner only: sets the idea of this week or the next; both empty
//                                      takes it away (the list's idea shows again)
//
// The app's two routes need a signed-in person (the /api/* check). What a script can get from the second: one more
// track a week than the plan's number, which is exactly what the app gives; the first chat reply in it costs what
// any reply costs.
import { ideaWeekOf, isWeekKey, WEEK_IDEA_MAX, listIdeaFor } from '@shawarma/shared';
import type { Hono, MiddlewareHandler } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../auth/context';
import type { Db } from '../db';
import type { ProjectStore } from '../projects/store';
import { ideaNow, madeThisWeek, ownerIdea, setWeekIdea, WeekIdeaError, WeekMadeError, weekTrackMark, weekTrackOf } from './idea';

const ideaBody = z.object({ en: z.string().max(300), ar: z.string().max(300) }).strict();

export interface WeekDeps {
  db: Db; store: ProjectStore; now: () => Date;
  /** The longest track code and name the app's own routes take. */
  maxCodeChars: number; maxNameChars: number;
  /** Limits the new track like a save (hosted). */
  rate?: MiddlewareHandler<AppEnv>;
}

export function registerWeek(app: Hono<AppEnv>, deps: WeekDeps): void {
  const { db } = deps;
  const trackBody = z.object({
    week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), name: z.string().trim().min(1).max(deps.maxNameChars), code: z.string().min(1).max(deps.maxCodeChars),
  }).strict();
  app.get('/api/week', async (c) => {
    const w = await ideaNow(db, deps.now());
    c.header('Cache-Control', 'private, no-store');
    return c.json({ week: w.week, idea: w.idea, nextAt: w.nextAt, made: await weekTrackOf(db, c.get('user').id, w.week) });
  });
  if (deps.rate) app.use('/api/week/track', deps.rate);
  app.post('/api/week/track', async (c) => {
    let raw: unknown;
    try { raw = await c.req.json(); } catch { raw = null; }
    const body = trackBody.safeParse(raw);
    if (!body.success) return c.json({ error: 'Not a week and a new track.', code: 'invalid' }, 400);
    const now = deps.now();
    const week = ideaWeekOf(now);
    if (body.data.week !== week.key) return c.json({ error: 'That week is over.', code: 'stale' }, 409);
    const me = c.get('user').id;
    try {
      // a new track, marked in the transaction that makes it; the plan's count is not asked (one a week, see idea.ts)
      const project = await deps.store.create(me, body.data.name, body.data.code, { source: 'manual', message: 'initial' }, weekTrackMark(me, week.key, now));
      return c.json({ ok: true, made: await weekTrackOf(db, me, week.key), project });
    } catch (e) {
      if (e instanceof WeekMadeError) return c.json({ error: 'You already made this week\'s track.', code: 'made', made: await weekTrackOf(db, me, week.key) }, 409);
      throw e;
    }
  });
}

export interface WeekAdminDeps { db: Db; now: () => Date; house: () => ReadonlySet<string> }

/** Register after the admin API: its /api/admin/* check (owner only, rate limit) runs first. */
export function registerWeekAdmin(app: Hono<AppEnv>, deps: WeekAdminDeps): void {
  const { db } = deps;
  /** The two weeks the field sets: this one and the next. */
  const weeks = (now: Date) => { const w = ideaWeekOf(now); return [w, ideaWeekOf(w.end)]; };
  app.get('/api/admin/week-ideas', async (c) => {
    const now = deps.now();
    const out = [];
    for (const w of weeks(now)) {
      const owner = await ownerIdea(db, w.key);
      const list = listIdeaFor(w.key);
      out.push({ week: w.key, from: w.start.toISOString(), owner, list, shown: owner ?? list });
    }
    return c.json({ max: WEEK_IDEA_MAX, madeThisWeek: await madeThisWeek(db, ideaWeekOf(now).key, [...deps.house()]), weeks: out });
  });
  app.put('/api/admin/week-ideas/:week', async (c) => {
    const key = c.req.param('week');
    if (!isWeekKey(key) || !weeks(deps.now()).some((w) => w.key === key)) return c.json({ error: 'Only this week and the next can be set.' }, 400);
    let raw: unknown;
    try { raw = await c.req.json(); } catch { raw = null; }
    const body = ideaBody.safeParse(raw);
    if (!body.success) return c.json({ error: 'Give the idea in English and in Arabic.' }, 400);
    const clear = !body.data.en.trim() && !body.data.ar.trim();
    const by = c.get('user').email;
    let idea;
    try {
      idea = await setWeekIdea(db, key, clear ? null : body.data, by);
    } catch (e) {
      if (e instanceof WeekIdeaError) return c.json({ error: e.message }, 400);
      throw e;
    }
    await db.query('insert into admin_audit (admin_email, action, detail) values ($1, $2, $3)', [by, clear ? 'week_idea_clear' : 'week_idea_set', JSON.stringify({ week: key, ...(idea ?? {}) })]);
    return c.json({ ok: true, week: key, owner: idea });
  });
}
