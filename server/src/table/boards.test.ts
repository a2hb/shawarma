// A board given to another game master by a link: what it carries, who may change or remove it, and the report path.
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Night } from '@shawarma/shared';
import type { DevOidc } from '../auth/devOidc';
import { accountData } from '../accounts';
import { hostedTestDeps, ORIGIN, signIn, startTestOidc } from '../auth/testing';
import { createApp } from '../http/routes';
import { useKit } from '../testkit';
import { BOARD_DAYS, boardPageHtml } from './boards';
import { isPublicTableApi } from './routes';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });
beforeEach(async () => { clock = new Date('2026-12-23T18:00:00Z'); await kit().db.query('delete from table_boards'); });
let clock = new Date('2026-12-23T18:00:00Z');
const boot = () => createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, now: () => clock, adminEmails: ['admin@example.com'] }));
const night = (name = 'The Drowned King'): Night => ({ v: 1, id: 'mine', name, folder: 'Curse of Vell', at: 5, themes: [{ id: 't', name: 'The King', kind: 'villain', steps: [[0, 1], [4, 2]] }],
  scenes: [{ id: '1', src: { ready: 'sea/harbour' }, name: 'Harbour', note: 'the barkeep is the thief', amb: { sea: 0.4 }, fx: ['bell'] }, { id: '2', src: { ready: 'dungeon/boss' } }, { id: '3', src: { own: 'My own scene' } }] });
type App = ReturnType<typeof boot>;
const req = (app: App, method: string, path: string, body?: unknown, who: { key?: string; cookie?: string } = {}) => app.request(path, { method,
  headers: { ...ORIGIN, 'content-type': 'application/json', ...(who.key ? { 'x-table-key': who.key } : {}), ...(who.cookie ? { cookie: who.cookie } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const enter = async (app: App, email: string) => (await signIn(app, { email })).cookie;
const AT = '/api/table/boards';
const make = async (app: App, n = night(), who: { cookie?: string } = {}) => (await req(app, 'POST', AT, { night: n }, who)).json() as Promise<{ id: string; key?: string }>;

test('without an account: a link anyone opens, with nothing private in it, kept nowhere on the server either', async () => {
  const app = boot();
  const { id, key } = await make(app);
  expect(id).toMatch(/^[a-z0-9]{10}$/);
  const r = await req(app, 'GET', `${AT}/${id}`);
  expect(r.headers.get('cache-control')).toContain('no-store');
  const got = await r.json() as { night: Night };
  expect(got.night.scenes.map((s) => [s.src, s.name, s.fx])).toEqual([[{ ready: 'sea/harbour' }, 'Harbour', ['bell']], [{ ready: 'dungeon/boss' }, undefined, undefined]]);
  expect(got.night.themes[0].name).toBe('The King');
  const row = JSON.stringify((await kit().db.query('select * from table_boards')).rows[0]) + JSON.stringify(got);
  expect(row).not.toMatch(/thief|Curse of Vell|My own scene/);
  expect(row.includes(key!)).toBe(false);
});

test('only its owner changes or removes it; once removed the link is dead at once and the row is gone', async () => {
  const app = boot();
  const { id, key } = await make(app);
  for (const who of [{}, { key: 'x'.repeat(24) }]) {
    expect((await req(app, 'PUT', `${AT}/${id}`, { night: night('Mine now') }, who)).status).toBe(403);
    expect((await req(app, 'DELETE', `${AT}/${id}`, undefined, who)).status).toBe(403);
    expect((await req(app, 'GET', `${AT}/${id}/own`, undefined, who)).status).toBe(403);
  }
  expect((await req(app, 'PUT', `${AT}/${id}`, { night: night('New name') }, { key })).status).toBe(200);
  expect(((await (await req(app, 'GET', `${AT}/${id}`)).json()) as { night: Night }).night.name).toBe('New name');
  expect((await req(app, 'DELETE', `${AT}/${id}`, undefined, { key })).status).toBe(200);
  expect((await req(app, 'GET', `${AT}/${id}`)).status).toBe(404);
  expect((await kit().db.query('select 1 from table_boards')).rowCount).toBe(0);
});

test('with an account: one link for each night, known on every device; it goes with the night and with the account', async () => {
  const app = boot();
  const cookie = await enter(app, 'gm@example.com');
  const other = await enter(app, 'other@example.com');
  await req(app, 'PUT', '/api/table/nights/mine', night(), { cookie });
  const a = await make(app, night(), { cookie });
  expect(a.key, 'the account is the key').toBeUndefined();
  const b = await make(app, night('Renamed'), { cookie });
  expect(b.id).toBe(a.id);
  const list = await (await req(app, 'GET', '/api/table/nights', undefined, { cookie })).json() as { boards: Record<string, string> };
  expect(list.boards).toEqual({ mine: a.id });
  expect((await req(app, 'DELETE', `${AT}/${a.id}`, undefined, { cookie: other })).status).toBe(403);
  const own = await (await req(app, 'GET', `${AT}/${a.id}/own`, undefined, { cookie })).json();
  expect(own).toMatchObject({ copies: 0, takenDown: false, night: { name: 'Renamed' } });
  // the page never says whose it is
  expect(JSON.stringify(await (await req(app, 'GET', `${AT}/${a.id}`)).json())).not.toMatch(/gm@|example\.com|owner/);
  const user = (await kit().db.query<{ id: string }>("select id from users where email = 'gm@example.com'")).rows[0].id;
  expect((await accountData(kit().db, user)).sharedBoards).toMatchObject([{ id: a.id }]);
  await req(app, 'DELETE', '/api/table/nights/mine', undefined, { cookie });
  expect((await req(app, 'GET', `${AT}/${a.id}`)).status).toBe(404);
  const c = await make(app, night(), { cookie });
  await kit().db.query('update users set suspended_at = now() where id = $1', [user]);
  expect((await req(app, 'GET', `${AT}/${c.id}`)).status, 'a suspended account shares nothing').toBe(404);
  await kit().db.query('delete from users where id = $1', [user]);
  expect((await kit().db.query('select 1 from table_boards')).rowCount).toBe(0);
});

test('a copy counts once for each visitor a day; a report reaches the owner of the site and the take-down holds', async () => {
  const app = boot();
  const cookie = await enter(app, 'gm@example.com');
  const admin = await enter(app, 'admin@example.com');
  const { id } = await make(app, night(), { cookie });
  for (let i = 0; i < 3; i++) await req(app, 'POST', `${AT}/${id}/copied`, {});
  expect(await (await req(app, 'GET', `${AT}/${id}/own`, undefined, { cookie })).json()).toMatchObject({ copies: 1 });
  for (let i = 0; i < 2; i++) expect((await req(app, 'POST', `${AT}/${id}/report`, { reason: 'a real name in it' })).status).toBe(200);
  expect((await req(app, 'GET', '/api/admin/table-boards', undefined, { cookie })).status).toBe(403);
  const { boards } = await (await req(app, 'GET', '/api/admin/table-boards', undefined, { cookie: admin })).json() as { boards: Record<string, unknown>[] };
  expect(boards).toMatchObject([{ id, name: 'The Drowned King', ownerEmail: 'gm@example.com', reports: 1, lastReport: 'a real name in it', takenDown: false, words: ['Harbour', 'The King'] }]);
  expect((await req(app, 'POST', `/api/admin/table-boards/${id}/take-down`, { down: true }, { cookie })).status).toBe(403);
  expect((await req(app, 'POST', `/api/admin/table-boards/${id}/take-down`, { down: true }, { cookie: admin })).status).toBe(200);
  expect((await req(app, 'GET', `${AT}/${id}`)).status).toBe(404);
  expect(await (await req(app, 'GET', `${AT}/${id}/own`, undefined, { cookie })).json()).toMatchObject({ takenDown: true });
  // not back by an update, a removal and a new link, another night, or another browser
  expect((await req(app, 'PUT', `${AT}/${id}`, { night: night() }, { cookie })).status).toBe(403);
  expect((await req(app, 'DELETE', `${AT}/${id}`, undefined, { cookie })).status).toBe(200);
  expect((await req(app, 'POST', AT, { night: night() }, { cookie })).status).toBe(403);
  expect((await req(app, 'POST', AT, { night: { ...night(), id: 'again' } })).status).toBe(403);
  expect((await kit().db.query("select 1 from admin_audit where action = 'board_take_down'")).rowCount).toBe(1);
  // removed by its owner: only the fingerprint stays, so a take-down undone later brings nothing back, and it may be shared again
  expect(JSON.stringify((await kit().db.query('select * from table_boards')).rows)).not.toMatch(/Drowned|Harbour/);
  await req(app, 'POST', `/api/admin/table-boards/${id}/take-down`, { down: false }, { cookie: admin });
  expect((await req(app, 'GET', `${AT}/${id}`)).status).toBe(404);
  const again = await make(app, night(), { cookie });
  // a take-down that was a mistake is undone
  for (const down of [true, false]) { await req(app, 'POST', `/api/admin/table-boards/${again.id}/take-down`, { down }, { cookie: admin }); expect((await req(app, 'GET', `${AT}/${again.id}`)).status).toBe(down ? 404 : 200); }
});

test('a board with no account goes when nobody opened it for so long; one with an account stays', async () => {
  const app = boot();
  const cookie = await enter(app, 'gm@example.com');
  const loose = await make(app), kept = await make(app, night('Kept'), { cookie }), opened = await make(app, night('Opened'));
  clock = new Date(clock.getTime() + (BOARD_DAYS - 1) * 864e5);
  expect((await req(app, 'GET', `${AT}/${opened.id}`)).status).toBe(200);
  clock = new Date(clock.getTime() + 2 * 864e5);
  expect((await req(app, 'GET', `${AT}/${loose.id}`)).status).toBe(404);
  for (const x of [kept, opened]) expect((await req(app, 'GET', `${AT}/${x.id}`)).status).toBe(200);
  await make(app, night('Another'));
  expect((await kit().db.query('select 1 from table_boards where id = $1', [loose.id])).rowCount).toBe(0);
});

test('nothing to share, a broken board and one with no ready scene are refused; the public paths are only these', async () => {
  const app = boot();
  for (const bad of [{}, { night: { v: 2 } }, { night: { ...night(), scenes: [] } }, { night: { ...night(), scenes: [night().scenes[2]] } }]) expect((await req(app, 'POST', AT, bad)).status).toBe(400);
  for (const [m, p] of [['POST', AT], ['GET', `${AT}/abcdefghjk`], ['PUT', `${AT}/abcdefghjk`], ['DELETE', `${AT}/abcdefghjk`], ['GET', `${AT}/abcdefghjk/own`], ['POST', `${AT}/abcdefghjk/report`], ['POST', `${AT}/abcdefghjk/copied`]]) expect(isPublicTableApi(m, p), `${m} ${p}`).toBe(true);
  for (const [m, p] of [['GET', AT], ['PUT', '/api/table/nights/a'], ['GET', '/api/admin/table-boards'], ['POST', '/api/admin/table-boards/abcdefghjk/take-down']]) expect(isPublicTableApi(m, p), `${m} ${p}`).toBe(false);
});

test('the page\'s head says what it is, is never indexed, and a name cannot add markup', () => {
  const shell = '<html lang="en"><head><meta name="robots" content="noindex"><title>x</title></head><body><div id="root"></div></body></html>';
  const en = boardPageHtml(shell, { name: '<b>King</b> $&', scenes: 5 }, 'https://example.com', 'en');
  expect(en).toContain('<title>&lt;b&gt;King&lt;/b&gt; $&amp; · Game table · Shawarma</title>');
  expect(en).toContain('content="noindex"');
  expect(en).toContain('5 scenes');
  expect(en).not.toContain('<b>King');
  const ar = boardPageHtml(shell, { name: 'الملك', scenes: 5 }, 'https://example.com', 'ar');
  expect(ar).toContain('<html lang="ar" dir="rtl">');
  expect(ar).toMatch(/5 مشاهد/);
  expect(boardPageHtml(shell, null, 'https://example.com', 'en')).toContain('This board is not shared any more');
});
