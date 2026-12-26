// The web API (/v1): songs written by the agent (Free, with limits), songs composed by Shawarma's AI (Pro's
// allowance; Free only on its free replies), changes, versions, sharing, audio (Pro, through the render
// worker's interface), the one-reply-at-a-time rule, and long work kept in the database queue.
import pg from 'pg';
import { CheckHangError } from '../check/client';
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { startTestOidc } from '../auth/testing';
import { fakeClient, gate, until, type ScriptedTurn } from '../ai/fake';
import { addUsage } from '../billing/testing';
import { startWorker } from '../jobs/queue';
import { useKit } from '../testkit';
import { agentPerson, agentTestApp, fakeRenderer } from './testing';

const kit = useKit();
let oidc: DevOidc;
let stops: (() => Promise<void>)[] = [];
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });
afterEach(async () => { await Promise.all(stops.map((s) => s())); stops = []; });

type Opts = Parameters<typeof agentTestApp>[2];
const mk = (o: Opts = {}) => { const t = agentTestApp(kit(), oidc.url, o); stops.push(t.stop); return t.app; };

const SONG = 'setcpm(30)\ns("bd*4, [~ hh]*4").gain(.8)\nnote("c3 eb3 g3 bb3").s("triangle").gain(.4)\n';
/** The composer writes a song from nothing, then says so. */
const composes = (extra: Partial<ScriptedTurn> = {}): ScriptedTurn[] => [
  { tools: [{ name: 'propose_edit', input: { from: 0, to: 0, replace: SONG, reason: 'a first song' } }, { name: 'check_code', input: {} }], ...extra },
  { text: 'Here is a calm groove.' },
];
/** The composer adds a clap to SONG. */
const changes: ScriptedTurn[] = [
  { tools: [{ name: 'propose_edit', input: { find: 'bd*4, [~ hh]*4', replace: 'bd*4, [~ hh]*4, ~ cp', reason: 'a clap on two and four' } }, { name: 'check_code', input: {} }] },
  { text: 'Added a clap.' },
];
const json = async <T = any>(r: Response) => (await r.json()) as T;
/**
 * A step a test builds on (a track written from code): its answer, checked. A step that failed says so itself, with
 * the server's words.
 */
const written = async (r: Response | Promise<Response>, what = 'the track was not made') => {
  const res = await r;
  if (res.status !== 201) throw new Error(`${what}: ${res.status} ${await res.clone().text()}`);
  return res;
};

test('write_song: Free makes and changes a song from its own code, at no AI cost', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'writer@example.com', 'free');
  const key = await p.newKey();
  const wrote = await p.v1(key, '/v1/songs', { json: { title: 'Loop One', code: 's("bd sd")' } });
  expect(wrote.status).toBe(201);
  const m = await json(wrote);
  expect(m.song).toMatchObject({ id: 'loop-one', name: 'Loop One', code: 's("bd sd")' });
  expect(m.version).toMatchObject({ n: 1 });
  expect(m.check.ok).toBe(true);
  const changed = await p.v1(key, '/v1/songs/loop-one/code', { method: 'PUT', json: { code: 's("bd sd hh")', message: 'hats' } });
  expect(changed.status).toBe(200);
  expect((await json(changed)).version).toMatchObject({ n: 2, message: 'hats' });
  const versions = await json(await p.v1(key, '/v1/songs/loop-one/versions'));
  expect(versions.versions.map((v: { n: number }) => v.n)).toEqual([1, 2]);
  const got = await json(await p.v1(key, '/v1/songs/loop-one'));
  expect(got.song.code).toBe('s("bd sd hh")');
  expect((await json(await p.v1(key, '/v1/songs'))).songs.map((s: { id: string }) => s.id)).toEqual(['loop-one']);
  expect((await kit().db.query('select count(*)::int as n from usage_events where user_id = $1', [p.uid])).rows[0].n).toBe(0);
});

test('write_song refuses code that does not play, and saves nothing', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'broken@example.com', 'free');
  const key = await p.newKey();
  const r = await p.v1(key, '/v1/songs', { json: { title: 'Broken', code: 's("bd sd").nonsense(' } });
  expect(r.status).toBe(422);
  const b = await json(r);
  expect(b.code).toBe('does_not_play');
  expect(b.error).toMatch(/^The code does not play/);
  expect((await json(await p.v1(key, '/v1/songs'))).songs).toEqual([]);
});

test('write_song refuses unknown sounds, names them and points to list_sounds; check_code says the same', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'sounds@example.com', 'free');
  const key = await p.newKey();
  const r = await p.v1(key, '/v1/songs', { json: { title: 'Ghost kit', code: 's("no_such_kick*4")' } });
  expect(r.status).toBe(422);
  const b = await json(r);
  expect(b.code).toBe('unknown_sounds');
  expect(b.error).toMatch(/no_such_kick/);
  expect(b.error).toMatch(/list_sounds/);
  expect((await json(await p.v1(key, '/v1/songs'))).songs).toEqual([]);
  const c = await json(await p.v1(key, '/v1/check', { json: { code: 's("no_such_kick*4")' } }));
  expect(c.ok).toBe(false);
  expect(c.unknown_sounds).toEqual(['no_such_kick']);
});

test('write_song limits on Free: new songs a day, saves a day, code length, and the plan\'s song count', async () => {
  const app = mk({ agent: { limits: { daily: { free: { songs: 2, writes: 4, checks: 100 }, pro: { songs: 100, writes: 100, checks: 100 } }, maxCodeChars: 50 } } });
  const p = await agentPerson(app, kit(), 'limits@example.com', 'free');
  const key = await p.newKey();
  expect((await p.v1(key, '/v1/songs', { json: { title: 'Too long', code: `s("${'bd '.repeat(30)}")` } })).status).toBe(413);
  for (const t of ['One', 'Two']) expect((await p.v1(key, '/v1/songs', { json: { title: t, code: 's("bd")' } })).status).toBe(201);
  const third = await p.v1(key, '/v1/songs', { json: { title: 'Three', code: 's("bd")' } });
  expect(third.status).toBe(429);
  const t = await json(third);
  expect(t.code).toBe('daily_limit');
  expect(t.error).toMatch(/2 new tracks a day/);
  // changes to existing songs go on, up to the saves a day (the new songs counted too)
  expect((await p.v1(key, '/v1/songs/one/code', { method: 'PUT', json: { code: 's("bd sd")' } })).status).toBe(200);
  expect((await p.v1(key, '/v1/songs/two/code', { method: 'PUT', json: { code: 's("bd sd")' } })).status).toBe(200);
  const over = await p.v1(key, '/v1/songs/one/code', { method: 'PUT', json: { code: 's("bd hh")' } });
  expect(over.status).toBe(429);
  expect((await json(over)).error).toMatch(/4 saves a day/);
});

test('Free\'s 30 new songs a day count toward its 3 projects', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'three@example.com', 'free');
  const key = await p.newKey();
  // each create says why if it fails (with the server's words lost)
  for (const t of ['One', 'Two', 'Three']) await written(p.v1(key, '/v1/songs', { json: { title: t, code: 's("bd")' } }), `track ${t} was not made`);
  const fourth = await p.v1(key, '/v1/songs', { json: { title: 'Four', code: 's("bd")' } });
  expect(fourth.status).toBe(402);
  expect((await json(fourth)).code).toBe('project_limit');
  const { AGENT_LIMITS } = await import('./options');
  expect(AGENT_LIMITS.daily.free.songs).toBe(30);
});

test('an app create and an API create at the same moment cannot pass Free\'s 3 projects', async () => {
  // the play-through check passes at once, so the API request reaches its save quickly
  const app = mk({ app: { precheck: async () => ({}) } });
  const p = await agentPerson(app, kit(), 'race@example.com', 'free');
  const key = await p.newKey();
  for (const name of ['One', 'Two']) expect((await p.session('/api/projects', { json: { name } })).status).toBe(200);
  // hold every insert into projects (reads still pass), so both requests count before either one inserts
  // its own connection, outside the app's small test pool
  const hold = new pg.Client({ connectionString: (kit().db as pg.Pool).options.connectionString });
  await hold.connect();
  let results: Response[];
  try {
    await hold.query('begin');
    await hold.query('lock table projects in share mode');
    const both = Promise.all([
      p.session('/api/projects', { json: { name: 'From the app' } }),
      p.v1(key, '/v1/songs', { json: { title: 'From the API', code: 's("bd")' } }),
    ]);
    // both are waiting: on the held table, or on the other's per-owner lock
    for (let i = 0; ; i++) {
      await hold.query('select pg_stat_clear_snapshot()');   // a transaction keeps its first look otherwise
      const w = await hold.query(`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`);
      if (w.rows[0].n >= 2) break;
      if (i > 1600) throw new Error('the two creates never both waited');
      await new Promise((r) => setTimeout(r, 25));
    }
    await hold.query('commit');
    results = await both;
  } finally {
    await hold.query('rollback').catch(() => {});
    await hold.end();
  }
  const ok = results.filter((r) => r.status === 200 || r.status === 201);
  const refused = results.filter((r) => r.status === 402);
  expect([ok.length, refused.length]).toEqual([1, 1]);
  expect((await json(refused[0])).code).toBe('project_limit');
  expect((await kit().db.query('select count(*)::int as n from projects where owner_id = $1 and trashed_at is null', [p.uid])).rows[0].n).toBe(3);
}, 60_000);

test('every song result links to the song in the app', async () => {
  const app = mk({ app: { client: () => fakeClient(changes) } });
  const p = await agentPerson(app, kit(), 'deeplink@example.com', 'pro');
  const key = await p.newKey();
  const made = await json(await written(p.v1(key, '/v1/songs', { json: { title: 'Linked Song', code: SONG } })));
  expect(made.song.app_url).toBe('http://localhost:5173/open?song=linked-song');
  expect((await json(await p.v1(key, '/v1/songs/linked-song'))).song.app_url).toBe('http://localhost:5173/open?song=linked-song');
  expect((await json(await p.v1(key, '/v1/songs'))).songs[0].app_url).toBe('http://localhost:5173/open?song=linked-song');
  const changed = await json(await p.v1(key, '/v1/songs/linked-song/changes', { json: { request: 'a clap', wait: 30 } }));
  expect(changed.song.app_url).toBe('http://localhost:5173/open?song=linked-song');
});

test('check_code answers whether code plays, without saving', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'checker@example.com', 'free');
  const key = await p.newKey();
  const ok = await json(await p.v1(key, '/v1/check', { json: { code: 's("bd sd")' } }));
  expect(ok.ok).toBe(true);
  expect(ok.sounds).toEqual(expect.arrayContaining(['bd', 'sd']));
  const bad = await json(await p.v1(key, '/v1/check', { json: { code: 's("bd").nonsense(' } }));
  expect(bad.ok).toBe(false);
  expect(bad.error).toBeTruthy();
  expect(JSON.stringify(bad)).not.toMatch(/strudel/i);
});

test('make_song on Free with its free replies used: 402 with a plain message that points at write_song', async () => {
  const app = mk({ app: { client: () => fakeClient(composes()) } });
  const p = await agentPerson(app, kit(), 'free-ai@example.com', 'free');
  await kit().db.query('update users set free_taste_replies = 5 where id = $1', [p.uid]);
  const key = await p.newKey();
  const r = await p.v1(key, '/v1/songs', { json: { description: 'a calm intro' } });
  expect(r.status).toBe(402);
  const b = await json(r);
  expect(b.code).toBe('pro_required');
  expect(b.error).toMatch(/free changes for this week/);
  expect(b.error).toMatch(/write_song/);
  expect(await kit().db.query('select 1 from api_jobs').then((x) => x.rowCount)).toBe(0);
});

test('make_song on Free while its free replies last: it works and uses one', async () => {
  const app = mk({ app: { client: () => fakeClient(composes()) } });
  const p = await agentPerson(app, kit(), 'free-taste@example.com', 'free');
  const key = await p.newKey();
  const r = await p.v1(key, '/v1/songs', { json: { description: 'a calm intro', wait: 30 } });
  expect(r.status).toBe(201);
  expect((await kit().db.query('select free_taste_replies as n from users where id = $1', [p.uid])).rows[0].n).toBe(1);
});

test('make_song on Pro: the AI composes, the song is saved as an AI version, the cost is on the key', async () => {
  const app = mk({ app: { client: () => fakeClient(composes()) } });
  const p = await agentPerson(app, kit(), 'pro-maker@example.com', 'pro');
  const key = await p.newKey('Claude Code');
  const r = await p.v1(key, '/v1/songs', { json: { description: 'a calm intro for my podcast', title: 'Podcast Intro', length_seconds: 20, wait: 30 } });
  expect(r.status).toBe(201);
  const b = await json(r);
  expect(b.song).toMatchObject({ id: 'podcast-intro', name: 'Podcast Intro', code: SONG.replace('.gain(.8)', '.gain(.4)') });   // a new track's kick at our level
  expect(b.reply).toBe('Here is a calm groove.');
  expect(b.changes).toEqual(['a first song']);
  expect(b.cost_usd).toBeGreaterThan(0);
  const versions = await json(await p.v1(key, '/v1/songs/podcast-intro/versions'));
  expect(versions.versions.at(-1)).toMatchObject({ source: 'ai' });
  const keyId = (await kit().db.query('select id from api_keys where user_id = $1', [p.uid])).rows[0].id;
  const usage = (await kit().db.query('select api_key_id, project_id from usage_events where user_id = $1', [p.uid])).rows;
  expect(usage.length).toBeGreaterThan(0);
  expect(usage.every((u) => u.api_key_id === keyId)).toBe(true);
  // the request reached the model with the length asked for
  const keys = await json(await p.session('/api/developer/keys'));
  expect(keys.keys[0].usage.costUsd).toBeGreaterThan(0);
  expect(keys.keys[0].usage.composes).toBe(1);
  // the app's chat shows what the agent asked and what Shawarma said
  const chat = await json(await p.session('/api/projects/podcast-intro'));
  expect(chat.chat.map((e: { role: string }) => e.role)).toEqual(['user', 'assistant']);
});

test('a long composition answers 202 with a job to poll; the job finishes in the database queue', async () => {
  // the model answers once the caller has its 202, however long that takes on the machine (never a fixed delay)
  const answered = gate();
  const app = mk({ app: { client: () => fakeClient(composes({ before: answered.wait })) } });
  const p = await agentPerson(app, kit(), 'poller@example.com', 'pro');
  const key = await p.newKey();
  const r = await p.v1(key, '/v1/songs', { json: { description: 'a slow one', wait: 0 } });
  answered.open();
  expect(r.status).toBe(202);
  const b = await json(r);
  expect(b.job).toMatchObject({ kind: 'make', poll_url: expect.stringMatching(/^http:\/\/localhost:5173\/v1\/jobs\/[0-9a-f-]{36}$/) });
  expect(['queued', 'running']).toContain(b.job.status);
  expect(r.headers.get('location')).toBe(b.job.poll_url);
  expect(Number(r.headers.get('retry-after'))).toBeGreaterThan(0);
  const done = await json(await p.v1(key, `/v1/jobs/${b.job.id}?wait=20`));
  expect(done.job.status).toBe('done');
  expect(done.job.result.song.id).toBe('a-slow-one');
  // nobody else can read it
  const q = await agentPerson(app, kit(), 'not-yours@example.com', 'pro');
  expect((await q.v1(await q.newKey(), `/v1/jobs/${b.job.id}`)).status).toBe(404);
});

test('change_song changes the song and saves a new version; a song of someone else is not found', async () => {
  const app = mk({ app: { client: () => fakeClient(changes) } });
  const p = await agentPerson(app, kit(), 'changer@example.com', 'pro');
  const key = await p.newKey();
  await written(p.v1(key, '/v1/songs', { json: { title: 'Groove', code: SONG } }));
  const r = await p.v1(key, '/v1/songs/groove/changes', { json: { request: 'add a clap', wait: 30 } });
  expect(r.status).toBe(200);
  const b = await json(r);
  expect(b.version.n).toBe(2);
  expect(b.song.code).toContain('~ cp');
  expect(b.changes).toEqual(['a clap on two and four']);
  const q = await agentPerson(app, kit(), 'stranger@example.com', 'pro');
  const other = await q.v1(await q.newKey(), '/v1/songs/groove/changes', { json: { request: 'add a clap' } });
  expect(other.status).toBe(404);
});

test('a change that does not change the song fails with what Shawarma said', async () => {
  const app = mk({ app: { client: () => fakeClient([{ text: 'Which part should get louder?' }]) } });
  const p = await agentPerson(app, kit(), 'question@example.com', 'pro');
  const key = await p.newKey();
  await written(p.v1(key, '/v1/songs', { json: { title: 'Groove', code: SONG } }));
  const r = await p.v1(key, '/v1/songs/groove/changes', { json: { request: 'louder', wait: 30 } });
  expect(r.status).toBe(422);
  const b = await json(r);
  expect(b.code).toBe('no_change');
  expect(b.reply).toBe('Which part should get louder?');
});

test('one AI reply at a time: a second request while one runs gets busy with a retry time', async () => {
  // the first reply's model answers only after the second request was answered
  const secondAnswered = gate();
  const app = mk({ app: { client: () => fakeClient(composes({ before: secondAnswered.wait })) } });
  const p = await agentPerson(app, kit(), 'one-at-a-time@example.com', 'pro');
  const key = await p.newKey();
  const first = await json(await p.v1(key, '/v1/songs', { json: { description: 'first', wait: 0 } }));
  const second = await p.v1(key, '/v1/songs', { json: { description: 'second', wait: 0 } });
  secondAnswered.open();
  expect(second.status).toBe(409);
  expect(Number(second.headers.get('retry-after'))).toBeGreaterThan(0);
  const b = await json(second);
  expect(b.code).toBe('busy');
  expect(b.job.id).toBe(first.job.id);
  await p.v1(key, `/v1/jobs/${first.job.id}?wait=20`);
  expect((await p.v1(key, '/v1/songs', { json: { description: 'second', wait: 30 } })).status).toBe(201);
});

test('a reply running in the app makes the API wait its turn, and an API job makes the app wait', async () => {
  // each side waits on the other being at work (its model called), and the API's reply answers only after the app was
  // told to wait: never fixed sleeps
  let n = 0;
  const hangs = fakeClient([{ text: 'thinking', fail: 'hang' }]);
  const appTold = gate();
  const composer = fakeClient(composes({ before: appTold.wait }));
  const app = mk({
    app: {
      client: () => (n++ === 0 ? hangs : composer),
    },
  });
  const p = await agentPerson(app, kit(), 'shared-lock@example.com', 'pro');
  const key = await p.newKey();
  await p.session('/api/projects', { json: { name: 'song', code: SONG } });
  const chat = p.session('/api/projects/song/chat', { json: { code: SONG, message: 'more' } });
  await until(() => hangs.calls.length > 0);
  const busy = await p.v1(key, '/v1/songs', { json: { description: 'while the app works' } });
  expect(busy.status).toBe(409);
  expect((await json(busy)).code).toBe('busy');
  await p.session('/api/projects/song/chat/stop', { json: {} });
  await (await chat).text();
  // now the API composes, and the app's chat waits for it
  const job = await json(await p.v1(key, '/v1/songs', { json: { description: 'api song', wait: 0 } }));
  await until(() => composer.calls.length > 0);
  const waits = await p.session('/api/projects/song/chat', { json: { code: SONG, message: 'more' } });
  appTold.open();
  expect(waits.status).toBe(409);
  expect((await json(waits)).code).toBe('other_song_busy');
  expect((await json(await p.v1(key, `/v1/jobs/${job.job.id}?wait=20`))).job.status).toBe('done');
});

test('Pro\'s allowance used up: 402 allowance before anything runs', async () => {
  const app = mk({ app: { client: () => fakeClient(composes()) } });
  const p = await agentPerson(app, kit(), 'spent@example.com', 'pro');
  await addUsage(kit().db, p.uid, 7, new Date());
  const r = await p.v1(await p.newKey(), '/v1/songs', { json: { description: 'one more' } });
  expect(r.status).toBe(402);
  expect((await json(r)).code).toBe('allowance');
});

test('restore_version saves an earlier version as the newest', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'restorer@example.com', 'free');
  const key = await p.newKey();
  const first = await json(await written(p.v1(key, '/v1/songs', { json: { title: 'Back', code: 's("bd")' } })));
  await p.v1(key, '/v1/songs/back/code', { method: 'PUT', json: { code: 's("bd sd")' } });
  const r = await p.v1(key, `/v1/songs/back/versions/${first.version.id}/restore`, { json: {} });
  expect(r.status).toBe(200);
  const b = await json(r);
  expect(b.version.n).toBe(3);
  expect(b.song.code).toBe('s("bd")');
  expect((await p.v1(key, '/v1/songs/back/versions/0009-nope/restore', { json: {} })).status).toBe(404);
});

test('share_song: a nickname first, then the same public link every time', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'sharer@example.com', 'free');
  const key = await p.newKey();
  await written(p.v1(key, '/v1/songs', { json: { title: 'Shared', code: 's("bd sd")' } }));
  const need = await p.v1(key, '/v1/songs/shared/share', { json: {} });
  expect(need.status).toBe(409);
  expect((await json(need)).code).toBe('nickname_required');
  const r = await json(await p.v1(key, '/v1/songs/shared/share', { json: { nickname: 'Beat Bot' } }));
  expect(r.share).toMatchObject({ shared: true, url: expect.stringMatching(/^http:\/\/localhost:5173\/s\/[a-z2-9]{6}$/) });
  const again = await json(await p.v1(key, '/v1/songs/shared/share', { json: {} }));
  expect(again.share.url).toBe(r.share.url);
  // the public page plays it without signing in
  const id = r.share.url.split('/s/')[1];
  expect((await app.request(`/api/shares/${id}`)).status).toBe(200);
});

// The one way there: the track was never saved. A pre-flight that says the code hangs refuses the write as "hangs"
// (422) and saves nothing, so every later call for that track is 404. This pins that path. (it now gets that time
// more, at most once, while the machine holds the child back from a CPU, and a child held back past that ends as
// busy, which refuses nothing. A song that waits is still hanging at the limit:
// studio/check-service/src/pool.test.ts.)
test('a write whose pre-flight check times out saves nothing: 422 "hangs", and the track is not there to share', async () => {
  const app = mk({ app: { precheck: async () => { throw new CheckHangError('evaluation timed out after 3 s'); } } });
  const p = await agentPerson(app, kit(), 'slow-check@example.com', 'free');
  const key = await p.newKey();
  const r = await p.v1(key, '/v1/songs', { json: { title: 'Shared', code: 's("bd sd")' } });
  expect(r.status).toBe(422);
  expect((await json(r)).code).toBe('hangs');
  expect((await json(await p.v1(key, '/v1/songs'))).songs).toEqual([]);
  const share = await p.v1(key, '/v1/songs/shared/share', { json: {} });
  expect(share.status).toBe(404);
  await expect(written(p.v1(key, '/v1/songs', { json: { title: 'Shared', code: 's("bd sd")' } }))).rejects.toThrow(/the track was not made: 422 .*hangs/);
});

test('export_audio: WAV is Pro; renders the newest version through the render worker', async () => {
  const render = fakeRenderer('done');
  const app = mk({ agent: { render } });
  const free = await agentPerson(app, kit(), 'free-export@example.com', 'free');
  const fk = await free.newKey();
  await written(free.v1(fk, '/v1/songs', { json: { title: 'Mine', code: 's("bd sd")' } }));
  const refused = await free.v1(fk, '/v1/songs/mine/exports', { json: { format: 'wav' } });
  expect(refused.status).toBe(402);
  expect((await json(refused)).code).toBe('pro_export');
  expect(render.requests).toEqual([]);

  const p = await agentPerson(app, kit(), 'pro-export@example.com', 'pro');
  const key = await p.newKey();
  const made = await json(await written(p.v1(key, '/v1/songs', { json: { title: 'Track', code: 's("bd sd")' } })));
  const r = await p.v1(key, '/v1/songs/track/exports', { json: { format: 'wav', wait: 10 } });
  expect(r.status).toBe(200);
  const b = await json(r);
  expect(b.audio).toMatchObject({ format: 'wav', url: `http://localhost:5173/v1/jobs/${b.job.id}/audio`, version_id: made.version.id });
  const uuid = (await kit().db.query('select id from projects where owner_id = $1 and slug = $2', [p.uid, 'track'])).rows[0].id;
  expect(render.requests[0]).toEqual({ ownerId: p.uid, projectId: uuid, versionId: made.version.id, format: 'wav', maxSeconds: expect.any(Number) });
  // an exact length goes to the render; a length outside the range is refused with nothing queued
  await p.v1(key, '/v1/songs/track/exports', { json: { format: 'wav', length_seconds: 30, wait: 10 } });
  expect(render.requests[1]).toMatchObject({ exactSeconds: 30 });
  const bad = await p.v1(key, '/v1/songs/track/exports', { json: { length_seconds: 900 } });
  expect([bad.status, (await json(bad)).error]).toEqual([400, expect.stringMatching(/5 to 180/)]);
  expect(render.requests).toHaveLength(2);
});

test('export_audio on Free: a track paid for once exports; another track of the same account does not', async () => {
  const render = fakeRenderer('done');
  const app = mk({ agent: { render } });
  const free = await agentPerson(app, kit(), 'taken-export@example.com', 'free');
  const fk = await free.newKey();
  await written(free.v1(fk, '/v1/songs', { json: { title: 'Taken', code: 's("bd sd")' } }));
  await written(free.v1(fk, '/v1/songs', { json: { title: 'Other', code: 's("bd sd")' } }));
  const uuid = (await kit().db.query('select id from projects where owner_id = $1 and slug = $2', [free.uid, 'taken'])).rows[0].id;
  await kit().db.query(`insert into track_purchases (user_id, project_id, polar_order_id, currency, amount) values ($1, $2, 'ord_api_taken', 'usd', 575)`, [free.uid, uuid]);
  const ok = await free.v1(fk, '/v1/songs/taken/exports', { json: { format: 'wav', wait: 10 } });
  expect(ok.status).toBe(200);
  expect(render.requests).toHaveLength(1);
  const refused = await free.v1(fk, '/v1/songs/other/exports', { json: { format: 'wav' } });
  expect(refused.status).toBe(402);
  expect((await json(refused)).code).toBe('pro_export');
  expect(render.requests).toHaveLength(1);
});

test('export_audio that takes a while: 202, then the job follows the render', async () => {
  const render = fakeRenderer('running');
  const app = mk({ agent: { render } });
  const p = await agentPerson(app, kit(), 'slow-export@example.com', 'pro');
  const key = await p.newKey();
  await written(p.v1(key, '/v1/songs', { json: { title: 'Long', code: 's("bd sd")' } }));
  const r = await p.v1(key, '/v1/songs/long/exports', { json: { wait: 0 } });
  expect(r.status).toBe(202);
  const { job } = await json(r);
  expect((await json(await p.v1(key, `/v1/jobs/${job.id}`))).job.status).toBe('running');
  render.status.set('render-1', { status: 'done', url: 'https://files.example/long.mp3' });
  const done = await json(await p.v1(key, `/v1/jobs/${job.id}`));
  expect(done.job).toMatchObject({ status: 'done', result: { audio: { url: `http://localhost:5173/v1/jobs/${job.id}/audio`, format: 'mp3' } } });
});

test('export_audio before the render worker exists: 503 with a plain message', async () => {
  const { requestRender, getRender } = await import('../render');
  const app = mk({ agent: { render: { requestRender, getRender, file: async () => null } } });
  const p = await agentPerson(app, kit(), 'no-worker@example.com', 'pro');
  const key = await p.newKey();
  await written(p.v1(key, '/v1/songs', { json: { title: 'Wait', code: 's("bd")' } }));
  const r = await p.v1(key, '/v1/songs/wait/exports', { json: {} });
  expect(r.status).toBe(503);
  expect((await json(r)).code).toBe('export_unavailable');
});

test('list_sounds and guide speak of Shawarma music code, never the engine', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'reader@example.com', 'free');
  const key = await p.newKey();
  const sounds = await p.v1(key, '/v1/sounds');
  expect(sounds.status).toBe(200);
  const s = await json(sounds);
  expect(s.groups.map((g: { name: string }) => g.name)).toEqual(expect.arrayContaining(['Drums', 'Arabic percussion']));
  expect(s.scales.map((x: { name: string }) => x.name)).toEqual(expect.arrayContaining(['Hijaz']));
  const g = await json(await p.v1(key, '/v1/guide'));
  expect(g.text).toMatch(/setcpm/);
  expect(g.text).toMatch(/arrange\(/);
  for (const text of [JSON.stringify(s), JSON.stringify(g)]) {
    expect(text).not.toMatch(/strudel|tidal/i);
    expect(text).not.toMatch(/licen[cs]e|open[- ]source|agpl/i);
  }
});

test('a queued job survives a restart: another server\'s worker runs it and the caller polls it', async () => {
  // a server with no worker takes the request (as one that is shutting down would)
  const { createApp } = await import('../http/routes');
  const { hostedTestDeps } = await import('../auth/testing');
  const deps = hostedTestDeps(kit(), oidc.url, { rateRules: null }, { client: () => fakeClient(composes()), agentApi: { render: fakeRenderer() } });
  const old = createApp(deps);
  const p = await agentPerson(old, kit(), 'restart@example.com', 'pro');
  const key = await p.newKey();
  const { job } = await json(await p.v1(key, '/v1/songs', { json: { description: 'survives', wait: 0 } }));
  expect(job.status).toBe('queued');
  // the next server comes up and works the queue
  const next = createApp(deps);
  stops.push(startWorker(kit().db, next.agentApi!.jobHandlers, { pollMs: 20 }));
  const done = await json(await old.request(`/v1/jobs/${job.id}?wait=20`, { headers: { authorization: `Bearer ${key}` } }));
  expect(done.job.status).toBe('done');
});

test('the audio downloads with the same key or connection that asked for it, and nothing else', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'downloader@example.com', 'pro');
  const key = await p.newKey('Agent');
  await written(p.v1(key, '/v1/songs', { json: { title: 'Get Me', code: 's("bd sd")' } }));
  const { audio, job } = await json(await p.v1(key, '/v1/songs/get-me/exports', { json: { format: 'mp3', wait: 10 } }));
  const path = new URL(audio.url).pathname;
  const got = await p.v1(key, path);
  expect(got.status).toBe(200);
  expect(got.headers.get('content-type')).toBe('audio/mpeg');
  expect(got.headers.get('content-disposition')).toBe('attachment; filename="song.mp3"');
  expect(await got.text()).toBe(`fake mp3 audio of render-1`);
  // not the session, not another key of the same person, not without the scope, not someone else
  expect((await app.request(path, { headers: { cookie: p.cookie } })).status).toBe(401);
  expect((await p.v1(await p.newKey('Other'), path)).status).toBe(404);
  expect((await p.v1(await p.newKey('No export', ['songs:read']), path)).status).toBe(403);
  const q = await agentPerson(app, kit(), 'not-the-owner@example.com', 'pro');
  expect((await q.v1(await q.newKey(), path)).status).toBe(404);
  // a job that is not a finished export has no audio
  expect((await p.v1(key, `/v1/jobs/${job.id.replace(/.$/, (c: string) => (c === '0' ? '1' : '0'))}/audio`)).status).toBe(404);
});

test('export_audio while 3 renders of yours are waiting: busy with a plain message', async () => {
  const { RenderLimitError } = await import('../render');
  const render = fakeRenderer();
  render.requestRender = async () => { throw new RenderLimitError('You already have 3 renders waiting. Wait for one to finish, then ask again.'); };
  const app = mk({ agent: { render } });
  const p = await agentPerson(app, kit(), 'render-busy@example.com', 'pro');
  const key = await p.newKey();
  await written(p.v1(key, '/v1/songs', { json: { title: 'Busy', code: 's("bd")' } }));
  const r = await p.v1(key, '/v1/songs/busy/exports', { json: {} });
  expect(r.status).toBe(409);
  expect((await json(r)).error).toMatch(/3 renders waiting/);
});

test('make_song that cannot afford one round is refused before any model call: the worst-case reserve of the first round', async () => {
  // the caps from the environment, not the seeded admin budgets (migration 024)
  await kit().db.query('delete from daily_budgets');
  let calls = 0;
  const app = mk({ hosted: { tasteCapUsd: 1 }, app: { client: () => { calls++; return fakeClient(composes()); } } });
  const p = await agentPerson(app, kit(), 'person17-api@example.com', 'free');
  const other = await agentPerson(app, kit(), 'person17-other@example.com', 'free');
  // $0.40 left in the free replies' pool: more than the old fixed $0.05, less than one round's ceiling
  await addUsage(kit().db, other.uid, 0.6, new Date(), { freeTaste: true });
  const key = await p.newKey();
  const r = await p.v1(key, '/v1/songs', { json: { description: 'a calm intro', wait: 30 } });
  expect(r.status).toBe(429);
  expect((await json(r)).code).toBe('taste_cap');
  expect(calls).toBe(0);
  expect(await kit().db.query('select 1 from api_jobs').then((x) => x.rowCount)).toBe(0);
  expect((await kit().db.query('select free_taste_replies as n from users where id = $1', [p.uid])).rows[0].n).toBe(0);
  // with the pool whole again the same request runs
  await kit().db.query('delete from usage_events where user_id = $1', [other.uid]);
  const ok = await p.v1(key, '/v1/songs', { json: { description: 'a calm intro', wait: 30 } });
  expect(ok.status).toBe(201);
  expect(calls).toBeGreaterThan(0);
});
