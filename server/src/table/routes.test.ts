// The game table's routes: open to everyone, the player link's roles, what a late browser gets, and a person's nights.
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, ORIGIN, signIn, startTestOidc } from '../auth/testing';
import { createApp } from '../http/routes';
import { useKit } from '../testkit';
import { createRooms, ROOM_DAYS, roomMoment, roomState, roomTap, type RoomEvent } from './room';
import { isPublicTableApi } from './routes';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });
let clock = new Date('2026-12-23T18:00:00Z');
const boot = () => createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, now: () => clock }));
const send = (key?: string, body: unknown = {}) => ({ method: 'POST', headers: { ...ORIGIN, 'content-type': 'application/json', ...(key ? { 'x-table-key': key } : {}) }, body: JSON.stringify(body) });
const state = { scene: 'tavern/tavern', startMs: 1000, cps: 0.5, strengths: [{ bar: 0, strength: 2 }], amb: { fire: 0.5 }, drumsOff: false, dark: false };

test('the public paths are the table\'s own, never the nights', () => {
  for (const [m, p] of [['GET', '/api/table'], ['GET', '/api/table/clock'], ['POST', '/api/table/rooms'], ['GET', '/api/table/rooms/abcdefghjk/events'], ['POST', '/api/table/rooms/abcdefghjk/tap']]) expect(isPublicTableApi(m, p)).toBe(true);
  for (const [m, p] of [['GET', '/api/table/nights'], ['PUT', '/api/table/nights/a'], ['DELETE', '/api/table/rooms/abcdefghjk'], ['POST', '/api/table']]) expect(isPublicTableApi(m, p)).toBe(false);
});

test('a player link: no account; the host sets what plays, a helper only taps, a player only listens', async () => {
  const app = boot();
  expect((await app.request('/api/table')).status).toBe(200);
  const { id, hostKey, helperKey } = await (await app.request('/api/table/rooms', send())).json() as { id: string; hostKey: string; helperKey: string };
  const at = `/api/table/rooms/${id}`;
  expect((await app.request(`${at}/state`, send(undefined, { state }))).status).toBe(403);
  expect((await app.request(`${at}/state`, send(helperKey, { state }))).status).toBe(403);
  expect((await app.request(`${at}/state`, send(hostKey, { state }))).status).toBe(200);
  expect(await (await app.request(at)).json()).toMatchObject({ id, share: null, state });
  expect((await app.request(`${at}/tap`, send(undefined, { do: 'off' }))).status).toBe(403);
  expect(await (await app.request(`${at}/tap`, send(helperKey, { do: 'off' }))).json()).toEqual({ ok: true, heard: false });
  expect((await app.request(`${at}/moment`, send(helperKey, { do: 'effect', id: 'door' }))).status).toBe(403);
  // neither secret is stored as it is
  const row = JSON.stringify((await kit().db.query('select * from table_rooms where id = $1', [id])).rows[0]);
  expect(row.includes(hostKey) || row.includes(helperKey)).toBe(false);
  expect((await app.request(`${at}/close`, send(helperKey))).status).toBe(403);
  expect((await app.request(`${at}/close`, send(hostKey))).status).toBe(200);
  expect((await app.request(at)).status).toBe(404);
});

test('only facts go through: no words, no code, no unknown names', () => {
  expect(roomState.safeParse(state).success).toBe(true);
  for (const bad of [{ ...state, scene: 'my secret scene' }, { ...state, note: 'the king dies' }, { ...state, amb: { song: 1 } }, { ...state, strengths: [{ bar: 0, strength: 9 }] }]) expect(roomState.safeParse(bad).success).toBe(false);
  expect(roomMoment.safeParse({ do: 'effect', id: 'door' }).success).toBe(true);
  expect(roomMoment.safeParse({ do: 'theme', theme: { kind: 'hero', steps: [[0, 1], [4, 2]] }, form: 'calm', bar: 3, scene: 'tavern/tavern' }).success).toBe(true);
  expect(roomMoment.safeParse({ do: 'theme', theme: { steps: 'x' }, form: 'calm', bar: 3, scene: 'tavern/tavern' }).success).toBe(false);
  expect(roomTap.safeParse({ do: 'scene', id: 'x', code: 's("bd")' }).success).toBe(false);
});

test('who joins late gets what plays; a restart keeps it; a room nobody touched is gone', async () => {
  const rooms = createRooms(kit().db, () => clock);
  const r = await rooms.open(null);
  await rooms.setState(r.id, state as never);
  const got: RoomEvent[] = [], host: RoomEvent[] = [];
  await rooms.listen(r.id, 'host', (e) => host.push(e));
  const helper: RoomEvent[] = [];
  await rooms.listen(r.id, 'helper', (e) => helper.push(e));
  await rooms.setState(r.id, state as never, ['tavern/tavern', 'horror/ritual']);
  const stop = (await rooms.listen(r.id, 'player', (e) => got.push(e)))!;
  expect(got[0]).toEqual({ event: 'state', data: state });
  expect(host.at(-1)).toEqual({ event: 'here', data: { players: 2 } });
  await rooms.tap(r.id, { do: 'off' });
  await rooms.moment(r.id, { do: 'effect', id: 'door' });
  expect(host.at(-1)!.event).toBe('tap');
  // the order of the board is told to the helper only; a player's browser gets the ids by the alphabet, to load them
  expect(got.map((e) => e.event)).toEqual(['state', 'load', 'moment']);
  expect(got[1].data).toEqual(['horror/ritual', 'tavern/tavern']);
  expect(helper.find((e) => e.event === 'board')).toEqual({ event: 'board', data: ['tavern/tavern', 'horror/ritual'] });
  stop();
  await expect.poll(async () => (await createRooms(kit().db, () => clock).room(r.id))?.state?.scene, { timeout: 8000 }).toBe('tavern/tavern');
  const was = clock;
  clock = new Date(clock.getTime() + (ROOM_DAYS * 24 + 1) * 3600_000);
  expect(await createRooms(kit().db, () => clock).room(r.id)).toBeNull();
  clock = was;
});

test('the live line: a player hears a change; the closing ends it', async () => {
  const app = boot();
  const { id, hostKey } = await (await app.request('/api/table/rooms', send())).json() as { id: string; hostKey: string };
  const res = await app.request(`/api/table/rooms/${id}/events`);
  expect(res.headers.get('content-type')).toContain('text/event-stream');
  const text = res.text();
  await new Promise((r) => { setTimeout(r, 50); });
  await app.request(`/api/table/rooms/${id}/state`, send(hostKey, { state }));
  await app.request(`/api/table/rooms/${id}/close`, send(hostKey));
  const all = await text;
  expect(all).toContain('event: state\ndata: null');
  expect(all).toContain('"scene":"tavern/tavern"');
  expect(all).toContain('event: closed');
});

test('game nights are kept with the account, only for their owner', async () => {
  const app = boot();
  expect((await app.request('/api/table/nights')).status).toBe(401);
  const a = await signIn(app, { email: 'gm@example.com' });
  const b = await signIn(app, { email: 'other@example.com' });
  const cookie = (c: { cookie: string }) => c.cookie;
  const night = { v: 1, id: 'n1', name: 'Friday', at: 1, scenes: [{ id: '1', src: { ready: 'tavern/tavern' }, note: 'the thief' }], themes: [] };
  const put = (c: { cookie: string }, doc: unknown) => app.request('/api/table/nights/n1', { method: 'PUT', headers: { ...ORIGIN, cookie: cookie(c), 'content-type': 'application/json' }, body: JSON.stringify(doc) });
  expect((await put(a, { ...night, id: 'n2' })).status).toBe(400);
  expect((await put(a, night)).status).toBe(200);
  const list = async (c: { cookie: string }) => ((await (await app.request('/api/table/nights', { headers: { cookie: cookie(c) } })).json()) as { nights: unknown[] }).nights;
  expect(await list(a)).toEqual([night]);
  expect(await list(b)).toEqual([]);
  await app.request('/api/table/nights/n1', { method: 'DELETE', headers: { ...ORIGIN, cookie: cookie(b) } });
  expect(await list(a)).toHaveLength(1);
});
