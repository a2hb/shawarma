// The API's long work lives in the database queue: a server that shuts down puts its running composition
// back for the next server, a job interrupted again and again ends with a plain message, and a job a crash
// left behind never keeps the person "busy".
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, startTestOidc } from '../auth/testing';
import { fakeClient } from '../ai/fake';
import { createApp } from '../http/routes';
import { enqueue, startWorker } from '../jobs/queue';
import { useKit } from '../testkit';
import { COMPOSE_JOB } from './service';
import { agentPerson, agentTestApp, fakeRenderer } from './testing';

const kit = useKit();
let oidc: DevOidc;
let stops: (() => Promise<void>)[] = [];
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });
afterEach(async () => { await Promise.all(stops.map((s) => s())); stops = []; });

const SONG = 'setcpm(30)\ns("bd*4, [~ hh]*4").gain(.8)\n';
const composes = () => fakeClient([{ tools: [{ name: 'propose_edit', input: { from: 0, to: 0, replace: SONG, reason: 'a first song' } }, { name: 'check_code', input: {} }] }, { text: 'Done.' }]);
const json = async <T = any>(r: Response) => (await r.json()) as T;
const status = async (id: string) => (await kit().db.query('select status from api_jobs where id = $1', [id])).rows[0].status as string;
const until = async (f: () => Promise<boolean>, ms = 15_000) => {   // ends as soon as f holds; 15 s is room for a slow CI runner
  const end = Date.now() + ms;
  while (!(await f())) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 30)); }
};

test('a server that shuts down ends its running composition with "restarting"; the next server does not run it again', async () => {
  // the composition has started once the model is asked (a shutdown before that sends the job back to the queue)
  let streaming = false;
  const hangs = () => { const f = fakeClient([{ text: 'working', fail: 'hang' }]); return { stream: (a: any, b?: any) => { streaming = true; return f.stream(a, b); } }; };
  const deps = hostedTestDeps(kit(), oidc.url, { rateRules: null }, { client: () => { return hangs() as any; }, agentApi: { render: fakeRenderer() } });
  const old = createApp(deps);
  const stopOld = startWorker(kit().db, old.agentApi!.jobHandlers, { pollMs: 20 });
  const p = await agentPerson(old, kit(), 'restart-run@example.com', 'pro');
  const key = await p.newKey();
  const { job } = await json(await p.v1(key, '/v1/songs', { json: { description: 'interrupted song', wait: 0 } }));
  await until(async () => (await status(job.id)) === 'running');
  await until(async () => streaming);
  await old.lifecycle.drain(1000);
  await stopOld();
  expect(await status(job.id)).toBe('failed');
  const next = createApp({ ...deps, client: () => composes() });
  stops.push(startWorker(kit().db, next.agentApi!.jobHandlers, { pollMs: 20 }));
  const r = await json(await next.request(`/v1/jobs/${job.id}?wait=2`, { headers: { authorization: `Bearer ${key}` } }));
  expect(r.job).toMatchObject({ status: 'failed', error: { code: 'restarting' } });
  expect(r.job.error.message).toMatch(/Send the request again/);
  // sending it again works
  const again = await p.v1(key, '/v1/songs', { json: { description: 'interrupted song', wait: 0 } });
  expect(again.status).toBe(202);
});

test('a job interrupted three times ends as failed with a plain message', async () => {
  const { app } = (() => { const t = agentTestApp(kit(), oidc.url); stops.push(t.stop); return t; })();
  const p = await agentPerson(app, kit(), 'crashy@example.com', 'pro');
  const key = await p.newKey();
  const id = (await kit().db.query(`insert into api_jobs (user_id, kind, status, attempts, input) values ($1, 'make', 'running', 3, '{"description":"x"}') returning id`, [p.uid])).rows[0].id;
  await enqueue(kit().db, COMPOSE_JOB, { jobId: id });
  const r = await json(await p.v1(key, `/v1/jobs/${id}?wait=10`));
  expect(r.job).toMatchObject({ status: 'failed', error: { code: 'interrupted' } });
});

test('a job a crash left behind half an hour ago does not keep the person busy', async () => {
  const { app } = (() => { const t = agentTestApp(kit(), oidc.url, { app: { client: () => composes() } }); stops.push(t.stop); return t; })();
  const p = await agentPerson(app, kit(), 'stale@example.com', 'pro');
  const key = await p.newKey();
  await kit().db.query(`insert into api_jobs (user_id, kind, status, input, created_at) values ($1, 'make', 'running', '{}', now() - interval '31 minutes')`, [p.uid]);
  const r = await p.v1(key, '/v1/songs', { json: { description: 'fresh start', wait: 20 } });
  expect(r.status).toBe(201);
  expect((await kit().db.query(`select error_code from api_jobs where user_id = $1 and created_at < now() - interval '30 minutes'`, [p.uid])).rows[0].error_code).toBe('interrupted');
});

test('the daily cleanup drops old consent requests, codes, tokens, jobs and apps nobody connected', async () => {
  const { purgeAgentApi } = await import('./index');
  const db = kit().db;
  const uid = (await db.query(`insert into users (email) values ('purge@example.com') returning id`)).rows[0].id;
  await db.query(`insert into oauth_clients (client_id, kind, client_name, redirect_uris, created_at) values ('shc_old', 'registered', 'Old', '{https://a.example/cb}', now() - interval '31 days'), ('shc_used', 'registered', 'Used', '{https://a.example/cb}', now() - interval '31 days'), ('shc_new', 'registered', 'New', '{https://a.example/cb}', now())`);
  const conn = (await db.query(`insert into oauth_connections (user_id, client_id, client_name, scopes, resource) values ($1, 'shc_used', 'Used', '{songs:read}', 'x') returning id`, [uid])).rows[0].id;
  await db.query(`insert into oauth_requests (id, client_id, params, expires_at) values ('r1', 'shc_new', '{}', now() - interval '1 minute'), ('r2', 'shc_new', '{}', now() + interval '5 minutes')`);
  await db.query(`insert into oauth_tokens (token_hash, connection_id, kind, scopes, resource, expires_at) values ('\\x01', $1, 'access', '{}', 'x', now() - interval '2 days'), ('\\x02', $1, 'refresh', '{}', 'x', now() + interval '2 days')`, [conn]);
  await db.query(`insert into api_jobs (user_id, kind, status, created_at) values ($1, 'make', 'done', now() - interval '31 days'), ($1, 'make', 'done', now())`, [uid]);
  await purgeAgentApi(db);
  expect((await db.query('select client_id from oauth_clients order by 1')).rows.map((r) => r.client_id)).toEqual(['shc_new', 'shc_used']);
  expect((await db.query('select id from oauth_requests')).rows.map((r) => r.id)).toEqual(['r2']);
  expect((await db.query('select kind from oauth_tokens')).rows.map((r) => r.kind)).toEqual(['refresh']);
  expect((await db.query('select count(*)::int as n from api_jobs')).rows[0].n).toBe(1);
});
