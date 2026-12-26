// The game table's routes. Public, no account:
//   GET  /api/table                    where the instrument sounds are served
//   GET  /api/table/clock              the server's clock (browsers at one table agree on it: link/clock.ts)
//   POST /api/table/rooms { share? }   opens a player link; answers the room and its two secrets
//   GET  /api/table/rooms/:id          the room: the share its own scenes come from, and what plays now
//   GET  /api/table/rooms/:id/events   the same, live (server-sent events); the host's key as X-Table-Key: a helper's taps too
//   POST /api/table/rooms/:id/state    the host: what plays now          POST …/moment  an effect, a tune
//   POST /api/table/rooms/:id/tap      the helper (or the host): asks the host's browser for a tap
//   POST /api/table/rooms/:id/close    the host: the link stops
// A board given to another game master by a link: boards.ts.
// Signed in:
//   GET /api/table/nights              the person's game nights (and which are shared by a link)          PUT, DELETE …/nights/:id
import { parseNight } from '@shawarma/shared';
import type { Context, Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import type { AppEnv } from '../auth/context';
import { clientIp, hitRate, rateMessage } from '../auth/limits';
import type { Db } from '../db';
import { publicShare } from '../shares/shares';
import { boardsOf, isPublicBoardApi, registerBoards, removeNightBoard, type BoardDeps } from './boards';
import { canOpenRoom, createRooms, ROOM_ID, roomBoard, roomMoment, roomState, roomTap, type RoomEvent } from './room';

const OPEN_RULE = { limit: 20, windowSec: 3600 };
/** Taps, states and joins from one address: a table of people on one line, all evening. */
const TAP_RULE = { limit: 600, windowSec: 60 };
export const NIGHTS_MAX = 200;
export const NIGHT_BYTES = 400_000;

/** Public API paths (no sign-in). */
export function isPublicTableApi(method: string, p: string): boolean {
  if (isPublicBoardApi(method, p)) return true;
  if (method === 'GET' || method === 'HEAD') return p === '/api/table' || p === '/api/table/clock' || /^\/api\/table\/rooms\/[a-z0-9]{10}(\/events)?$/.test(p);
  return method === 'POST' && (p === '/api/table/rooms' || /^\/api\/table\/rooms\/[a-z0-9]{10}\/(state|moment|tap|close)$/.test(p));
}

export interface TableDeps { db: Db; now: () => Date; /** Whether the request has a session (its game nights are kept with the account). */ signedIn?: (c: Context<AppEnv>) => Promise<boolean>; packsUrl?: string | undefined; limitsOn?: boolean;
  /** Hosted: boards given to another game master by a link. */ boards?: Omit<BoardDeps, 'db' | 'now' | 'packsUrl' | 'limitsOn'> }

export function registerTable(app: Hono<AppEnv>, deps: TableDeps): void {
  const { boards, ...common } = deps;
  if (boards) registerBoards(app, { ...common, ...boards });
  const rooms = createRooms(deps.db, deps.now);
  const noStore = (c: Context<AppEnv>) => c.header('Cache-Control', 'no-store');
  const over = async (c: Context<AppEnv>, name: string, rule: { limit: number; windowSec: number }) => {
    if (!deps.limitsOn) return null;
    const r = await hitRate(deps.db, `${name}:${clientIp(c)}`, rule, deps.now());
    if (r.ok) return null;
    c.header('Retry-After', String(r.retryAfterSec));
    return c.json({ error: rateMessage('inspect', r.retryAfterSec), code: 'rate_limited' }, 429);
  };
  // one process holds a room's taps: counted here, not in the database (a slider sends ten a second)
  const taps = new Map<string, { at: number; n: number }>();
  const busy = (c: Context<AppEnv>) => {
    if (!deps.limitsOn) return false;
    const ip = clientIp(c), at = Date.now();
    const w = taps.get(ip);
    if (!w || at - w.at > TAP_RULE.windowSec * 1000) { if (taps.size > 5000) taps.clear(); taps.set(ip, { at, n: 1 }); return false; }
    return ++w.n > TAP_RULE.limit;
  };
  const gone = (c: Context<AppEnv>) => c.json({ error: 'This player link is closed.', code: 'not_found' }, 404);
  const body = async <T,>(c: Context<AppEnv>, s: z.ZodType<T>): Promise<T | null> => { const r = s.safeParse(await c.req.json().catch(() => null)); return r.success ? r.data : null; };
  const id = (c: Context<AppEnv>) => { const x = c.req.param('id') ?? ''; return ROOM_ID.test(x) ? x : ''; };

  app.get('/api/table', async (c) => { c.header('Cache-Control', 'private, no-store'); return c.json({ signedIn: (await deps.signedIn?.(c)) ?? false, boards: Boolean(boards), ...(deps.packsUrl ? { packsUrl: deps.packsUrl } : {}) }); });
  app.get('/api/table/clock', (c) => { noStore(c); return c.json({ now: Date.now() }); });

  app.post('/api/table/rooms', async (c) => {
    const b = await body(c, z.object({ share: z.string().max(40).optional() }).strict());
    if (!b) return c.json({ error: 'That did not go through.' }, 400);
    if (!canOpenRoom({})) return c.json({ error: 'A player link is part of another plan.', code: 'pro_required' }, 402);
    const refused = await over(c, 'tableRoom', OPEN_RULE);
    if (refused) return refused;
    if (b.share && !(await publicShare(deps.db, b.share))) return gone(c);
    return c.json(await rooms.open(b.share ?? null));
  });
  app.get('/api/table/rooms/:id', async (c) => {
    noStore(c);
    const r = await rooms.room(id(c));
    return r ? c.json({ id: r.id, share: r.shareId, state: r.state, now: Date.now(), ...(deps.packsUrl ? { packsUrl: deps.packsUrl } : {}) }) : gone(c);
  });
  app.get('/api/table/rooms/:id/events', async (c) => {
    if (busy(c)) return c.json({ error: 'Too many at once.', code: 'rate_limited' }, 429);
    const room = id(c);
    if (!(await rooms.room(room))) return gone(c);
    const role = (await rooms.role(room, c.req.header('x-table-key'))) ?? 'player' as const;
    c.header('X-Accel-Buffering', 'no');
    return streamSSE(c, async (sse) => {
      const queue: RoomEvent[] = [];
      let wake: () => void = () => {};
      let open = true;
      const stop = await rooms.listen(room, role, (e) => { queue.push(e); wake(); });
      sse.onAbort(() => { open = false; stop?.(); wake(); });
      if (!stop) { await sse.writeSSE({ event: 'full', data: '1' }); return; }
      try {
        while (open) {
          while (queue.length && open) {
            const e = queue.shift()!;
            await sse.writeSSE({ event: e.event, data: JSON.stringify(e.data) });
            if (e.event === 'closed') { open = false; }
          }
          if (!open) break;
          // nothing for 20 s: a line that keeps the connection, so a proxy does not close it
          const beat = setTimeout(() => { void sse.writeSSE({ event: 'beat', data: String(Date.now()) }).catch(() => {}); wake(); }, 20_000);
          await new Promise<void>((r) => { wake = r; if (queue.length || !open) r(); });
          clearTimeout(beat);
        }
      } finally { stop(); }
    });
  });

  const asHost = async (c: Context<AppEnv>) => (await rooms.role(id(c), c.req.header('x-table-key'))) === 'host';
  const no = (c: Context<AppEnv>) => c.json({ error: 'Only the table’s own browser can do that.', code: 'forbidden' }, 403);
  app.post('/api/table/rooms/:id/state', async (c) => {
    if (busy(c)) return c.json({ error: 'Too many at once.', code: 'rate_limited' }, 429);
    if (!(await rooms.room(id(c)))) return gone(c);
    if (!(await asHost(c))) return no(c);
    const s = await body(c, z.object({ state: roomState, board: roomBoard.optional() }).strict());
    if (!s) return c.json({ error: 'That did not go through.' }, 400);
    await rooms.setState(id(c), s.state, s.board);
    return c.json({ ok: true });
  });
  app.post('/api/table/rooms/:id/moment', async (c) => {
    if (busy(c)) return c.json({ error: 'Too many at once.', code: 'rate_limited' }, 429);
    if (!(await rooms.room(id(c)))) return gone(c);
    if (!(await asHost(c))) return no(c);
    const m = await body(c, roomMoment);
    if (!m) return c.json({ error: 'That did not go through.' }, 400);
    await rooms.moment(id(c), m);
    return c.json({ ok: true });
  });
  app.post('/api/table/rooms/:id/tap', async (c) => {
    if (busy(c)) return c.json({ error: 'Too many at once.', code: 'rate_limited' }, 429);
    if (!(await rooms.room(id(c)))) return gone(c);
    if (!(await rooms.role(id(c), c.req.header('x-table-key')))) return no(c);
    const x = await body(c, roomTap);
    if (!x) return c.json({ error: 'That did not go through.' }, 400);
    return c.json({ ok: true, heard: await rooms.tap(id(c), x) });
  });
  app.post('/api/table/rooms/:id/close', async (c) => { if (!(await rooms.room(id(c)))) return gone(c); if (!(await asHost(c))) return no(c); await rooms.close(id(c)); return c.json({ ok: true }); });

  // ---- a person's game nights ----
  app.get('/api/table/nights', async (c) => {
    noStore(c);
    const r = await deps.db.query<{ doc: unknown }>('select doc from table_nights where user_id = $1 order by updated_at desc', [c.get('user').id]);
    return c.json({ nights: r.rows.map((x) => parseNight(x.doc)).filter((x) => x !== null), ...(boards ? { boards: await boardsOf(deps.db, c.get('user').id) } : {}) });
  });
  app.put('/api/table/nights/:nid', async (c) => {
    const doc = parseNight(await c.req.json().catch(() => null));
    if (!doc || doc.id !== c.req.param('nid')) return c.json({ error: 'That did not go through.' }, 400);
    const text = JSON.stringify(doc);
    if (text.length > NIGHT_BYTES) return c.json({ error: 'This game night is too large to keep.', code: 'too_large' }, 413);
    const user = c.get('user').id;
    const r = await deps.db.query(
      `insert into table_nights (id, user_id, doc, updated_at) select $1, $2, $3, $4
       where exists (select 1 from table_nights where user_id = $2 and id = $1) or (select count(*) from table_nights where user_id = $2) < $5
       on conflict (user_id, id) do update set doc = excluded.doc, updated_at = excluded.updated_at`, [doc.id, user, text, deps.now(), NIGHTS_MAX]);
    return r.rowCount ? c.json({ ok: true }) : c.json({ error: `You can keep ${NIGHTS_MAX} game nights. Delete an old one first.`, code: 'limit' }, 409);
  });
  app.delete('/api/table/nights/:nid', async (c) => { await removeNightBoard(deps.db, c.get('user').id, c.req.param('nid')); await deps.db.query('delete from table_nights where user_id = $1 and id = $2', [c.get('user').id, c.req.param('nid')]); return c.json({ ok: true }); });
}
