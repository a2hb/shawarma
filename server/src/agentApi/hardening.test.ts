import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, startTestOidc } from '../auth/testing';
import { fakeClient, type ScriptedTurn } from '../ai/fake';
import { createApp } from '../http/routes';
import { enqueue, startWorker } from '../jobs/queue';
import { useKit } from '../testkit';
import { COMPOSE_JOB, statusFor } from './service';
import { agentPerson, agentTestApp, fakeRenderer } from './testing';

const kit = useKit();
let oidc: DevOidc;
let stops: (() => Promise<void>)[] = [];
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });
afterEach(async () => { await Promise.all(stops.map((s) => s())); stops = []; });

type Opts = Parameters<typeof agentTestApp>[2];
const mk = (o: Opts = {}) => { const t = agentTestApp(kit(), oidc.url, o); stops.push(t.stop); return t.app; };
const json = async <T = any>(r: Response) => (await r.json()) as T;
const SONG = 'setcpm(30)\ns("bd*4, [~ hh]*4").gain(.8)\n';
const composes = (): ScriptedTurn[] => [
  { tools: [{ name: 'propose_edit', input: { from: 0, to: 0, replace: SONG, reason: 'a first song' } }, { name: 'check_code', input: {} }] },
  { text: 'Done.' },
];
const until = async (f: () => Promise<boolean>, ms = 15_000) => {   // ends as soon as f holds; 15 s is room for a slow CI runner
  const end = Date.now() + ms;
  while (!(await f())) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 30)); }
};
const mcp = (app: { request: (p: string, i: RequestInit) => Response | Promise<Response> }, key: string, body: unknown) => app.request('/mcp', {
  method: 'POST',
  headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
  body: JSON.stringify(body),
});
const listCall = (id: number) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'list_songs', arguments: {} } });

test('an /mcp batch counts every message against the key\'s limit, and a long batch is refused', async () => {
  const app = mk({ hosted: { rateRules: {} }, agent: { limits: { rate: { credential: { limit: 4, windowSec: 600 } } } } });
  const p = await agentPerson(app, kit(), 'batcher@example.com', 'free');
  const key = await p.newKey();
  const long = await mcp(app, key, Array.from({ length: 11 }, (_, i) => listCall(i + 1)));
  expect(long.status).toBe(400);
  const ok = await mcp(app, key, [listCall(1), listCall(2)]);
  expect(ok.status).toBe(200);
  // the long batch counted 1, this one 2: 3 of 4 used, so a batch of two more is over
  const over = await mcp(app, key, [listCall(3), listCall(4)]);
  expect(over.status).toBe(429);
});

test('all of one person\'s keys share one request limit', async () => {
  const app = mk({ hosted: { rateRules: {} }, agent: { limits: { rate: { user: { limit: 3, windowSec: 600 } } } } });
  const p = await agentPerson(app, kit(), 'many-keys@example.com', 'free');
  const a = await p.newKey('A');
  const b = await p.newKey('B');
  expect((await p.v1(a, '/v1/songs')).status).toBe(200);
  expect((await p.v1(a, '/v1/songs')).status).toBe(200);
  expect((await p.v1(b, '/v1/songs')).status).toBe(200);
  const r = await p.v1(b, '/v1/songs');
  expect(r.status).toBe(429);
  expect((await json(r)).code).toBe('rate_limited');
});

test('parallel key requests cannot pass the keys-per-person limit', async () => {
  const app = mk({ agent: { limits: { keysPerUser: 3 } } });
  const p = await agentPerson(app, kit(), 'key-race@example.com', 'free');
  const answers = await Promise.all(Array.from({ length: 12 }, (_, i) => p.session('/api/developer/keys', { json: { name: `K${i}` } })));
  expect(answers.filter((r) => r.status === 201)).toHaveLength(3);
  expect((await kit().db.query('select count(*)::int as n from api_keys where user_id = $1 and revoked_at is null', [p.uid])).rows[0].n).toBe(3);
});

test('parallel write_song calls cannot pass Free\'s project limit', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'project-race@example.com', 'free');
  const keys = await Promise.all(['A', 'B', 'C'].map((n) => p.newKey(n)));
  const answers = await Promise.all(Array.from({ length: 8 }, (_, i) => p.v1(keys[i % 3], '/v1/songs', { json: { title: `Race ${i}`, code: 's("bd")' } })));
  expect(answers.filter((r) => r.status === 201).length).toBeLessThanOrEqual(3);
  expect((await kit().db.query('select count(*)::int as n from projects where owner_id = $1 and trashed_at is null', [p.uid])).rows[0].n).toBe(3);
});

test('a title with no letters, or a long title used twice, still saves the finished composition', async () => {
  const app = mk({ app: { client: () => fakeClient(composes()) } });
  const p = await agentPerson(app, kit(), 'emoji@example.com', 'pro');
  const key = await p.newKey();
  const emoji = await p.v1(key, '/v1/songs', { json: { description: 'upbeat darbuka loop', title: '🔥🔥', wait: 20 } });
  expect(emoji.status).toBe(201);
  expect((await json(emoji)).song.id).toBe('upbeat-darbuka-loop');
  // write_song with the same long title twice: two tracks with different ids
  const long = 'a'.repeat(70);
  const one = await p.v1(key, '/v1/songs', { json: { title: long, code: 's("bd")' } });
  const two = await p.v1(key, '/v1/songs', { json: { title: long, code: 's("bd")' } });
  expect(one.status).toBe(201);
  expect(two.status).toBe(201);
  expect((await json(one)).song.id).not.toBe((await json(two)).song.id);
  // write_song with no letters or digits is refused before the check runs
  const bad = await p.v1(key, '/v1/songs', { json: { title: '!!!', code: 's("bd")' } });
  expect(bad.status).toBe(400);
});

test('write_song that does not play still counts toward the daily saves', async () => {
  const app = mk({ agent: { limits: { daily: { free: { songs: 10, writes: 2, checks: 100 }, pro: { songs: 10, writes: 10, checks: 100 } } } } });
  const p = await agentPerson(app, kit(), 'broken-writer@example.com', 'free');
  const key = await p.newKey();
  for (let i = 0; i < 2; i++) expect((await p.v1(key, '/v1/songs', { json: { title: `Bad ${i}`, code: 's("bd" ' } })).status).toBe(422);
  const third = await p.v1(key, '/v1/songs', { json: { title: 'Bad 3', code: 's("bd" ' } });
  expect(third.status).toBe(429);
  expect((await json(third)).code).toBe('daily_limit');
});

test('a long poll on a running export backs off instead of asking every 300 ms', async () => {
  const render = fakeRenderer('running');
  let asked = 0;
  const get = render.getRender.bind(render);
  render.getRender = async (id, owner) => { asked++; return get(id, owner); };
  const app = mk({ agent: { render } });
  const p = await agentPerson(app, kit(), 'poller@example.com', 'pro');
  const key = await p.newKey();
  await p.v1(key, '/v1/songs', { json: { title: 'Slow', code: 's("bd")' } });
  const { job } = await json(await p.v1(key, '/v1/songs/slow/exports', { json: { wait: 0 } }));
  asked = 0;
  const started = Date.now();
  const r = await json(await p.v1(key, `/v1/jobs/${job.id}?wait=4`));
  expect(r.job.status).toBe('running');
  expect(Date.now() - started).toBeGreaterThanOrEqual(3900);
  // every 300 ms it was about 14; with the back-off it is about half
  expect(asked).toBeLessThanOrEqual(8);
});

test('a queued composition does not run once its key is revoked or the account is suspended', async () => {
  const app = mk({ app: { client: () => fakeClient(composes()) } });
  const p = await agentPerson(app, kit(), 'revoked-job@example.com', 'pro');
  const key = await p.newKey();
  const keyRow = (await kit().db.query('select id, name, scopes from api_keys where user_id = $1', [p.uid])).rows[0];
  const via = { kind: 'key', id: keyRow.id, name: keyRow.name, scopes: keyRow.scopes };
  const queue = async () => {
    const id = (await kit().db.query(`insert into api_jobs (user_id, credential_id, kind, input) values ($1, $2, 'make', $3) returning id`, [p.uid, keyRow.id, JSON.stringify({ description: 'a song', title: null, via })])).rows[0].id as string;
    await enqueue(kit().db, COMPOSE_JOB, { jobId: id });
    return id;
  };
  const state = async (id: string) => (await kit().db.query('select status, error_code from api_jobs where id = $1', [id])).rows[0];
  expect((await p.session(`/api/developer/keys/${keyRow.id}`, { method: 'DELETE' })).status).toBe(200);
  const a = await queue();
  await until(async () => (await state(a)).status === 'failed');
  expect((await state(a)).error_code).toBe('revoked');
  await kit().db.query('update api_keys set revoked_at = null where id = $1', [keyRow.id]);
  await kit().db.query('update users set suspended_at = now() where id = $1', [p.uid]);
  const b = await queue();
  await until(async () => (await state(b)).status === 'failed');
  expect((await state(b)).error_code).toBe('revoked');
  expect((await kit().db.query('select count(*)::int as n from projects where owner_id = $1', [p.uid])).rows[0].n).toBe(0);
});

test('a composition stopped by a shutdown is not run again from the start by the next server', async () => {
  let runs = 0;
  // the composition has started once the model is asked (a shutdown before that sends the job back to the queue)
  let streaming = false;
  const hangs = () => { const f = fakeClient([{ text: 'working', fail: 'hang' }]); return { stream: (a: any, b?: any) => { streaming = true; return f.stream(a, b); } }; };
  const deps = hostedTestDeps(kit(), oidc.url, { rateRules: null }, { client: () => { runs++; return hangs() as any; }, agentApi: { render: fakeRenderer() } });
  const old = createApp(deps);
  const stopOld = startWorker(kit().db, old.agentApi!.jobHandlers, { pollMs: 20 });
  const p = await agentPerson(old, kit(), 'restart-once@example.com', 'pro');
  const key = await p.newKey();
  const { job } = await json(await p.v1(key, '/v1/songs', { json: { description: 'interrupted song', wait: 0 } }));
  await until(async () => (await kit().db.query('select status from api_jobs where id = $1', [job.id])).rows[0].status === 'running');
  await until(async () => streaming);
  await old.lifecycle.drain(1000);
  await stopOld();
  const before = runs;
  const next = createApp({ ...deps, client: () => { runs++; return fakeClient(composes()); } });
  stops.push(startWorker(kit().db, next.agentApi!.jobHandlers, { pollMs: 20 }));
  const r = await json(await next.request(`/v1/jobs/${job.id}?wait=3`, { headers: { authorization: `Bearer ${key}` } }));
  expect(r.job).toMatchObject({ status: 'failed', error: { code: 'restarting' } });
  expect(runs).toBe(before);
});

test('refusals caused by the track or the account are 4xx, not 500', () => {
  expect(statusFor('export_failed')).toBe(422);
  expect(statusFor('storage_limit')).toBe(413);
  expect(statusFor('export_too_large')).toBe(413);
  expect(statusFor('interrupted')).toBe(503);
  expect(statusFor('revoked')).toBe(403);
  expect(statusFor('failed')).toBe(500);
});

test('export_audio with no storage room left is refused before anything renders', async () => {
  const render = fakeRenderer('done');
  const app = mk({ agent: { render } });
  const p = await agentPerson(app, kit(), 'full-disk@example.com', 'pro');
  const key = await p.newKey();
  await p.v1(key, '/v1/songs', { json: { title: 'Full', code: 's("bd")' } });
  const project = (await kit().db.query('select id from projects where owner_id = $1', [p.uid])).rows[0].id;
  await kit().db.query(`insert into exports (project_id, stem, kind, key, bytes, created_at) values ($1, 'big', 'wav', 'k/big.wav', $2, now())`, [project, 3 * 1024 ** 3]);
  const r = await p.v1(key, '/v1/songs/full/exports', { json: { wait: 0 } });
  expect(r.status).toBe(413);
  expect((await json(r)).code).toBe('storage_limit');
  expect(render.requests).toEqual([]);
});

test('an export still waiting for its render after half an hour is not failed by the next request', async () => {
  const render = fakeRenderer('queued');
  const app = mk({ agent: { render } });
  const p = await agentPerson(app, kit(), 'long-queue@example.com', 'pro');
  const key = await p.newKey();
  await p.v1(key, '/v1/songs', { json: { title: 'Queued', code: 's("bd")' } });
  const { job } = await json(await p.v1(key, '/v1/songs/queued/exports', { json: { wait: 0 } }));
  await kit().db.query(`update api_jobs set created_at = now() - interval '35 minutes' where id = $1`, [job.id]);
  const again = await p.v1(key, '/v1/songs/queued/exports', { json: { wait: 0 } });
  expect(again.status).toBe(409);
  expect((await json(again)).code).toBe('busy');
  expect(render.requests).toHaveLength(1);
  render.status.set('render-1', { status: 'done', url: 'https://files.example/q.mp3' });
  expect((await json(await p.v1(key, `/v1/jobs/${job.id}`))).job.status).toBe('done');
  // a render that is gone (failed) frees the person after half an hour as before
  const lost = (await kit().db.query(`insert into api_jobs (user_id, credential_id, kind, project_id, status, input, render_job_id, created_at) select $1, credential_id, 'export', project_id, 'running', input, 'render-unknown', now() - interval '35 minutes' from api_jobs where id = $2 returning id`, [p.uid, job.id])).rows[0].id;
  const third = await p.v1(key, '/v1/songs/queued/exports', { json: { wait: 0 } });
  expect(third.status).toBe(202);
  expect((await kit().db.query('select error_code from api_jobs where id = $1', [lost])).rows[0].error_code).toBe('interrupted');
});
