// The player link's rooms: what the host's browser says plays now, handed on to every other browser at the table.
// Only facts to play from go through here (a scene's id, the moment its bar 0 is heard, its strength, ambience
// levels, an effect), checked field by field: no words, no code. The listeners are held in this process; the last
// state is in Postgres too, so a restart (a release) loses nothing: the browsers connect again and get it.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { AMBIENCE_IDS, EFFECT_IDS, parseTheme, READY_SCENE_ID } from '@shawarma/shared';
import { z } from 'zod';
import type { Db } from '../db';

const level = z.number().min(0).max(1);
const strength = z.number().int().min(1).max(4);
const sceneId = z.string().max(60).refine((s) => READY_SCENE_ID.test(s) || /^shared:[A-Za-z0-9]{4,24}\/\d{1,2}$/.test(s));
const ms = z.number().finite().min(0).max(1e14);
export const roomState = z.object({
  scene: sceneId.nullable(),
  /** The server's clock (ms) at which the scene's bar 0 is heard, and its bars a second. */
  startMs: ms, cps: z.number().min(0.02).max(4),
  strengths: z.array(z.object({ bar: z.number().int().min(0).max(1e6), strength }).strict()).max(8),
  amb: z.partialRecord(z.enum(AMBIENCE_IDS), level),
  drumsOff: z.boolean(), dark: z.boolean(),
}).strict();
export type RoomState = z.infer<typeof roomState>;
/** The host's scenes in order, for a helper. Players' browsers get the same ids by the alphabet (`load`), only to have
 *  the sounds before they are needed: the order, which tells the story, is never sent, and no name is shown. */
export const roomBoard = z.array(sceneId).max(24);
const themeSteps = z.unknown().refine((x) => parseTheme({ id: 'x', name: '', ...(typeof x === 'object' ? x : {}) }) !== null);
/** What happens once: an effect, a tune from a bar of the scene. */
export const roomMoment = z.discriminatedUnion('do', [
  z.object({ do: z.literal('effect'), id: z.enum(EFFECT_IDS) }).strict(),
  z.object({ do: z.literal('ending'), which: z.enum(['win', 'lose']), bar: z.number().int().min(0).max(1e6), scene: sceneId }).strict(),
  z.object({ do: z.literal('theme'), theme: themeSteps, form: z.enum(['calm', 'fight', 'defeat']), bar: z.number().int().min(0).max(1e6), scene: sceneId }).strict(),
]);
export type RoomMoment = z.infer<typeof roomMoment>;
/** A helper's tap: asked of the host's browser, which does it for everyone. */
export const roomTap = z.discriminatedUnion('do', [
  z.object({ do: z.literal('scene'), id: sceneId }).strict(),
  z.object({ do: z.literal('off') }).strict(),
  z.object({ do: z.literal('strength'), strength }).strict(),
  z.object({ do: z.literal('effect'), id: z.enum(EFFECT_IDS) }).strict(),
  z.object({ do: z.literal('ending'), which: z.enum(['win', 'lose']) }).strict(),
]);
export type RoomTap = z.infer<typeof roomTap>;
export type RoomEvent = { event: 'state'; data: RoomState | null } | { event: 'moment'; data: RoomMoment } | { event: 'tap'; data: RoomTap } | { event: 'here'; data: { players: number } } | { event: 'board' | 'load'; data: string[] } | { event: 'closed'; data: null };
type Role = 'host' | 'helper' | 'player';
interface Listener { role: Role; send(e: RoomEvent): void }

/** Room ids: ten letters and digits, easy to read out (no 0, 1, i, l, o). */
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export const ROOM_ID = /^[a-hjkmnp-z2-9]{10}$/;
const newId = () => Array.from(randomBytes(10), (b) => ALPHABET[b % ALPHABET.length]).join('');
const newKey = () => randomBytes(18).toString('base64url');
const hash = (k: string) => createHash('sha256').update(k).digest('hex');
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
/** A room nobody touched for so long is gone. */
export const ROOM_DAYS = 2;
/** Browsers in one room. */
export const ROOM_MAX = 40;

export interface Room { id: string; shareId: string | null; hostHash: string; helperHash: string; state: RoomState | null }

/** Whether this person may open a player link. Free for everyone today; a plan rule would go here and nowhere else. */
export const canOpenRoom = (_who: { userId?: string }): boolean => true;

export function createRooms(db: Db, now: () => Date) {
  interface Held { room: Room; listeners: Set<Listener>; savedAt: number; board: string[]; timer?: ReturnType<typeof setTimeout> | undefined }
  const rooms = new Map<string, Held>();

  async function load(id: string): Promise<Held | null> {
    const held = rooms.get(id);
    if (held) return held;
    if (!ROOM_ID.test(id)) return null;
    const r = await db.query<{ id: string; share_id: string | null; host_key: string; helper_key: string; state: unknown }>(
      `select id, share_id, host_key, helper_key, state from table_rooms where id = $1 and seen_at > $2`, [id, new Date(now().getTime() - ROOM_DAYS * 86_400_000)]);
    const x = r.rows[0];
    if (!x) return null;
    const again = rooms.get(id);
    if (again) return again;
    const state = roomState.safeParse(x.state);
    const it: Held = { room: { id: x.id, shareId: x.share_id, hostHash: x.host_key, helperHash: x.helper_key, state: state.success ? state.data : null }, listeners: new Set<Listener>(), savedAt: 0, board: [] };
    rooms.set(id, it);
    return it;
  }
  /** `to`: the host, or everyone who listens along with it. */
  const tell = (it: { listeners: Set<Listener> }, e: RoomEvent, to?: 'host' | 'others') => { for (const l of it.listeners) if (!to || (l.role === 'host') === (to === 'host')) l.send(e); };
  const here = (it: { listeners: Set<Listener> }) => tell(it, { event: 'here', data: { players: [...it.listeners].filter((l) => l.role !== 'host').length } }, 'host');
  const scenesFor = (l: Listener, board: string[]) => { if (l.role === 'helper') l.send({ event: 'board', data: board }); else if (l.role === 'player') l.send({ event: 'load', data: [...board].sort() }); };
  /** At most one write a second for a room: a slider sends many states. */
  function save(it: Held) {
    if (it.timer) return;
    it.timer = setTimeout(() => {
      it.timer = undefined;
      void db.query('update table_rooms set state = $2, seen_at = $3 where id = $1', [it.room.id, JSON.stringify(it.room.state ?? {}), now()]).catch(() => {});
    }, Math.max(0, 1000 - (Date.now() - it.savedAt)));
    it.timer.unref?.();
    it.savedAt = Date.now();
  }

  return {
    async open(shareId: string | null): Promise<{ id: string; hostKey: string; helperKey: string }> {
      const id = newId(), hostKey = newKey(), helperKey = newKey();
      await db.query('insert into table_rooms (id, share_id, host_key, helper_key, created_at, seen_at) values ($1, $2, $3, $4, $5, $5)', [id, shareId, hash(hostKey), hash(helperKey), now()]);
      // rooms of past nights go
      await db.query('delete from table_rooms where seen_at < $1', [new Date(now().getTime() - ROOM_DAYS * 86_400_000)]);
      return { id, hostKey, helperKey };
    },
    async room(id: string): Promise<Room | null> { return (await load(id))?.room ?? null; },
    async role(id: string, key: string | undefined): Promise<'host' | 'helper' | null> {
      const it = await load(id);
      if (!it || !key) return null;
      const h = hash(key);
      return same(h, it.room.hostHash) ? 'host' : same(h, it.room.helperHash) ? 'helper' : null;
    },
    async setState(id: string, state: RoomState, board?: string[]): Promise<void> {
      const it = await load(id);
      if (!it) return;
      it.room.state = state;
      tell(it, { event: 'state', data: state }, 'others');
      if (board && board.join() !== it.board.join()) { it.board = board; for (const l of it.listeners) scenesFor(l, board); }
      save(it);
    },
    async moment(id: string, m: RoomMoment): Promise<void> { const it = await load(id); if (it) tell(it, { event: 'moment', data: m }, 'others'); },
    async tap(id: string, t: RoomTap): Promise<boolean> { const it = await load(id); if (!it) return false; tell(it, { event: 'tap', data: t }, 'host'); return [...it.listeners].some((l) => l.role === 'host'); },
    async close(id: string): Promise<void> { const it = await load(id); if (it) { tell(it, { event: 'closed', data: null }); clearTimeout(it.timer); } rooms.delete(id); await db.query('delete from table_rooms where id = $1', [id]); },
    /** Listens in a room; null: no such room, or it is full. */
    async listen(id: string, role: Role, send: (e: RoomEvent) => void): Promise<(() => void) | null> {
      const it = await load(id);
      if (!it || it.listeners.size >= ROOM_MAX) return null;
      const l: Listener = { role, send };
      it.listeners.add(l);
      send({ event: 'state', data: it.room.state });
      if (it.board.length) scenesFor(l, it.board);
      here(it);
      return () => { it.listeners.delete(l); here(it); if (!it.listeners.size && !it.timer) rooms.delete(id); };
    },
  };
}
export type Rooms = ReturnType<typeof createRooms>;
