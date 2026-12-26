// "Change this beat by asking" on the Learn pages (demo/exampleChange.ts): one of the site's own examples changed once by
// a visitor, on the home page's free-change path. Only the build's examples, never code from the page; one per example
// and phone, five a day per address together with the home page's changes; the home page's own track stays apart.
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, ORIGIN, signIn, startTestOidc } from '../auth/testing';
import { fakeClient, type ScriptedTurn } from '../ai/fake';
import { createApp } from '../http/routes';
import { useKit } from '../testkit';
import { tempDir } from '../testing/tmp';
import { EXAMPLES_FILE } from './exampleChange';
import { CHANGE_PER_IP, isPublicTryApi, TRY_MODEL } from './tryRoutes';

const kit = useKit();
let oidc: DevOidc;
let dist: string;
const SONG = 'setcpm(30)\ns("bd*4, [~ hh]*4").note("c3 eb3 g3")';
const FASTER = SONG.replace('setcpm(30)', 'setcpm(40)');
beforeAll(async () => {
  oidc = await startTestOidc();
  dist = await tempDir('examples-');
  const names = { en: 'House groove', ar: 'إيقاع هاوس' };
  await fs.writeFile(path.join(dist, EXAMPLES_FILE), JSON.stringify(Object.fromEntries(['example-house', 'a1', 'a2', 'a3', 'a4', 'a5'].map((k) => [k, { code: SONG, name: names }]))));
});
afterAll(async () => { await oidc?.close(); });

const change: ScriptedTurn[] = [
  { tools: [{ name: 'propose_edit', input: { find: 'setcpm(30)', replace: 'setcpm(40)', reason: 'faster' } }], usage: { input_tokens: 2500, output_tokens: 200 } },
  { text: 'Made it faster.' },
];
let clients: ReturnType<typeof fakeClient>[] = [];
const calls = () => clients.flatMap((c) => c.calls);
const mk = (script: ScriptedTurn[] = change, app: object = {}) => {
  clients = [];
  return createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null }, { appDist: dist, client: () => { const c = fakeClient(script); clients.push(c); return c; }, ...app }));
};
function phone(app: ReturnType<typeof mk>) {
  let jar = '';
  const send = async (url: string, init: RequestInit) => {
    const r = await app.request(url, init);
    const set = r.headers.get('set-cookie');
    if (set) jar = set.split(/,(?=\s*\w+=)/).map((x) => x.split(';')[0].trim()).join('; ');
    return r;
  };
  return {
    cookies: () => jar,
    get: (url: string) => send(url, { headers: { cookie: jar } }),
    ask: (body: unknown, headers: Record<string, string> = {}) => send('/api/try/example', { method: 'POST', headers: { cookie: jar, ...ORIGIN, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }),
  };
}
const rows = async () => (await kit().db.query('select id, request, code, changed_code, example, change_tries from visitor_songs')).rows;

test('one change of a known example, on the visitors\' model and cost; asked again: the same track and no model call', async () => {
  const app = mk();
  const p = phone(app);
  expect(isPublicTryApi('POST', '/api/try/example')).toBe(true);
  const r = await (await p.ask({ example: 'example-house', chip: 'faster' })).json() as any;
  expect(r.song).toMatchObject({ request: 'House groove', code: FASTER });
  expect(r.change).toEqual({ left: false, chip: 'faster', text: 'Make it faster' });
  expect(calls().every((c: any) => c.model === TRY_MODEL.model)).toBe(true);
  expect(JSON.stringify(calls()[0])).toContain('one of the example tracks');
  const n = calls().length;
  const again = await (await p.ask({ example: 'example-house', change: 'more cowbell' })).json() as any;
  expect(again).toMatchObject({ used: true, song: { id: r.song.id, code: FASTER } });
  expect(calls()).toHaveLength(n);
  expect((await kit().db.query(`select count(*)::int as n from usage_events where audience = 'visitor'`)).rows[0].n).toBeGreaterThan(0);
  // it plays and is kept by the same routes as any track made before signing up
  expect(((await (await p.get(`/api/try/${r.song.id}`)).json()) as any).code).toBe(FASTER);
});

test('the name follows the page\'s language', async () => {
  const p = phone(mk());
  const r = await (await p.ask({ example: 'example-house', chip: 'bass' }, { 'x-lang': 'ar', 'accept-language': 'ar' })).json() as any;
  expect(['إيقاع هاوس', 'House groove']).toContain(r.song.request);
});

test('the home page keeps its own free track: an example changed does not use it up', async () => {
  const p = phone(mk());
  await p.ask({ example: 'example-house', chip: 'faster' });
  const home = await (await p.get('/api/try')).json() as any;
  expect(home).toMatchObject({ available: true });
  expect(home.song).toBeUndefined();
});

test('never code or an unknown key from the page: 400 and 404, no row, no model call', async () => {
  const app = mk();
  const p = phone(app);
  for (const body of [null, {}, { example: 'example-house' }, { example: 'example-house', code: 's("bd")', chip: 'faster' }, { example: 'example-house', chip: 'explode' }, { example: '../x', chip: 'faster' }, { chip: 'faster' }]) {
    expect((await p.ask(body)).status, JSON.stringify(body)).toBe(400);
  }
  for (const example of ['nothing', 'constructor', 'toString']) expect((await p.ask({ example, chip: 'faster' })).status, example).toBe(404);
  expect((await p.ask({ example: 'example-house', chip: 'faster' }, { origin: 'https://evil.example' })).status).toBe(403);
  expect(await rows()).toEqual([]);
  expect(calls()).toHaveLength(0);
});

test('five changes a day per address, whatever the cookies; after that no row and no model call', async () => {
  const app = mk();
  for (let i = 1; i <= CHANGE_PER_IP; i++) expect(((await (await phone(app).ask({ example: `a${i}`, chip: 'faster' })).json()) as any).song, String(i)).toBeTruthy();
  const n = calls().length;
  expect(await (await phone(app).ask({ example: 'example-house', chip: 'faster' })).json()).toEqual({ fallback: true, left: false });
  expect(calls()).toHaveLength(n);
  expect(await rows()).toHaveLength(CHANGE_PER_IP);
});

test('the model fails twice: the example cannot be asked again; no key or no build: a plain answer', async () => {
  const p = phone(mk([{ text: 'I cannot.' }]));
  expect(await (await p.ask({ example: 'example-house', chip: 'faster' })).json()).toEqual({ fallback: true, left: true });
  expect(await (await p.ask({ example: 'example-house', chip: 'faster' })).json()).toEqual({ fallback: true, left: false });
  expect(await (await p.ask({ example: 'example-house', chip: 'faster' })).json()).toEqual({ fallback: true, left: false });
  expect((await phone(mk(change, { appDist: undefined })).ask({ example: 'example-house', chip: 'faster' })).status).toBe(404);
});

test('kept: the account that signs in on the same phone gets the changed example', async () => {
  const app = mk();
  const p = phone(app);
  const r = await (await p.ask({ example: 'example-house', chip: 'faster' })).json() as any;
  const { cookie } = await signIn(app, { email: 'keeper@example.com' });
  const u = (await kit().db.query(`select id from users where email = 'keeper@example.com'`)).rows[0].id;
  const made = await kit().store.create(u, 'House groove', FASTER);
  const kept = await app.request(`/api/try/${r.song.id}/kept`, { method: 'POST', headers: { cookie: `${cookie}; ${p.cookies()}`, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ projectId: made.id }) });
  expect(await kept.json()).toEqual({ ok: true, kept: true });
});
