// The game tools on /v1 and /mcp (game.ts): get_loop, get_parts and make_set. The render worker is a fake tone; the
// check service, the queue, ffmpeg, the zip and the doors are the real ones.
import fs from 'node:fs/promises';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { findScenes, type NoteRow, setLikeness } from '@shawarma/shared';
import { queryNotes } from '../check/client';
import type { DevOidc } from '../auth/devOidc';
import { startTestOidc } from '../auth/testing';
import { issueCertificate } from '../certificates/store';
import { startWorker } from '../jobs/queue';
import { initPartsPack, partsJobHandlers, resetPartsPack, type PackDeps } from '../render/partsPack';
import { gameFilesLimit } from '../http/gameGate';
import { useKit } from '../testkit';
import { tempDir } from '../testing/tmp';
import { GUIDE_SET } from './guide';
import { fakeClient } from '../ai/fake';
import { FAKE_BOARD_CODE } from '../ai/fakeBoard';
import { agentPerson, agentTestApp } from './testing';

vi.setConfig({ testTimeout: 180_000 });
const kit = useKit();
let oidc: DevOidc; let tmp: string;
let stops: (() => Promise<unknown>)[] = [];
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });
beforeEach(async () => { tmp = await tempDir('game-tools-'); });
afterEach(async () => { await Promise.all(stops.map((s) => s())); stops = []; resetPartsPack(); await fs.rm(tmp, { recursive: true, force: true }); });

const TRACK = `setcpm(30)
const drums = s("bd*2, hh*4")
const bass = note("c2 e2").s("sawtooth")
const keys = note("c4 e4 g4").s("triangle")
arrange([1, keys], [2, stack(drums, bass, keys)])`;

function mk(o: Parameters<typeof agentTestApp>[2] = {}) {
  const t = agentTestApp(kit(), oidc.url, o);
  const deps: PackDeps = {
    db: kit().db, store: kit().store, tmpDir: tmp, available: true, termsUrl: 'https://example.test/terms', packs: 'hosted',
    config: { maxSeconds: 180, timeoutMs: () => 60_000, maxAttempts: 1, dailyCap: 10, maxOpen: 4, stallMs: 30 * 60_000, minFreeBytes: 1 },
    gameAllowed: (u) => gameFilesLimit(kit().db, u), certificate: (x) => issueCertificate(kit().db, x),
    render: async (req, w) => {
      const cps = Number(/setcpm\(([\d.]+)/.exec(req.code)![1]) / 60;
      const frames = Math.round((req.cycles / cps) * 48000);
      const f = new Float32Array(frames * 2).map((_, i) => 0.3 * Math.sin((2 * Math.PI * 200 * (i >> 1)) / 48000));
      await w.onPcm(Buffer.from(f.buffer));
      return { sampleRate: 48000, frames, seconds: frames / 48000, cps, truncated: false, missing: [], renderMs: 1 };
    },
  };
  initPartsPack(deps);
  stops.push(startWorker(kit().db, partsJobHandlers(deps), { pollMs: 50 }), t.stop);
  return t.app;
}
const json = async (r: Response) => (await r.json()) as any;
/** Asks again until the files are there, as the answer says to. */
async function ready(ask: () => Response | Promise<Response>) {
  for (let i = 0; i < 20; i++) {
    const r = await ask();
    if (r.status !== 202) return { status: r.status, body: await json(r) };
    expect(await json(r)).toMatchObject({ status: 'working', retry_after_sec: 10 });
  }
  throw new Error('never ready');
}

test('get_loop and get_parts: one pack, every file by its own address, with the same key; no model is asked', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'game@example.com', 'pro');
  const key = await p.newKey();
  expect((await p.v1(key, '/v1/songs', { json: { title: 'Dungeon', code: TRACK } })).status).toBe(201);
  const loop = await ready(() => p.v1(key, '/v1/songs/dungeon/loop', { json: { wait: 50 } }));
  expect(loop.status, JSON.stringify(loop.body)).toBe(200);
  expect(loop.body).toMatchObject({ bpm: 120, key: 'C major', intro: { bars: 1 } });
  expect(loop.body.music.map((m: any) => [m.name, m.bars, m.repeats])).toEqual([['menu', 2, true], ['level', 2, true], ['boss', 2, true]]);
  const parts = await ready(() => p.v1(key, '/v1/songs/dungeon/parts', { json: { wait: 50 } }));
  expect(parts.body.layers.map((l: any) => l.name)).toEqual(['calm', 'tense', 'fight']);
  expect(parts.body.stingers).toHaveLength(4);
  expect((await kit().db.query(`select count(*)::int as n from part_packs where owner_id = $1`, [p.uid])).rows[0].n).toBe(1);

  const get = (url: string, k = key) => p.v1(k, new URL(url).pathname);
  // the names start with the track's; the answer has the address of each
  expect(new URL(parts.body.layers[0].wav).pathname).toBe('/v1/songs/dungeon/game-files/layers/dungeon_calm.wav');
  expect(new URL(loop.body.intro.intro_and_loop_ogg).pathname).toMatch(/dungeon_intro_and_loop\.ogg$/);
  expect(await (await get(parts.body.engines.godot)).text()).toContain('AudioStreamInteractive');
  expect(await (await get(parts.body.engines.unity)).text()).toContain('PlayScheduled');
  expect(await (await get(loop.body.engines.list)).json()).toMatchObject({ format: 1, tracks: [{ name: 'theme' }] });
  expect(await (await get(loop.body.engines.tempo_sheet)).text()).toContain('music/dungeon_boss.wav,120,4,2');
  expect(loop.body.certificate).toMatchObject({ id: expect.stringMatching(/^SH-/), url: expect.stringContaining('/certificate/SH-') });
  expect(await (await get(loop.body.certificate.file)).text()).toContain(loop.body.certificate.id);
  expect((await get(loop.body.badge.light)).headers.get('content-type')).toMatch(/^text\/plain/);
  const wav = await get(parts.body.layers[0].wav);
  expect(wav.headers.get('content-type')).toBe('audio/wav');
  const bytes = Buffer.from(await wav.arrayBuffer());
  expect(bytes.length).toBe(Number(wav.headers.get('content-length')));
  expect(bytes.toString('latin1', 0, 4)).toBe('RIFF');
  expect(Buffer.from(await (await get(loop.body.zip.url)).arrayBuffer()).length).toBe(loop.body.zip.bytes);
  expect(await (await get(loop.body.texts.ai_disclosure)).text()).toContain('Steam'.toUpperCase());
  // a page of ours is never served as a page here
  expect((await get(parts.body.web.example)).headers.get('content-type')).toMatch(/^text\/plain/);
  expect((await p.v1(key, '/v1/songs/dungeon/game-files/music/none.wav')).status).toBe(404);
  const other = await agentPerson(app, kit(), 'game-other@example.com', 'pro');
  expect((await other.v1(await other.newKey(), '/v1/songs/dungeon/game-files.zip')).status).toBe(404);
  expect((await kit().db.query('select count(*)::int as n from usage_events where user_id = $1', [p.uid])).rows[0].n).toBe(0);
});

test('make_set: from code of the agent\'s own at no AI cost; code with no scenes and Free are refused in words', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'set@example.com', 'pro');
  const key = await p.newKey();
  const plain = await p.v1(key, '/v1/sets', { json: { code: TRACK } });
  expect([plain.status, (await json(plain)).code]).toEqual([422, 'no_scenes']);
  expect((await p.v1(key, '/v1/sets', { json: { code: TRACK, song_id: 'x' } })).status).toBe(400);
  const first = await p.v1(key, '/v1/sets', { json: { title: 'Pixel Cave', code: GUIDE_SET, wait: 50 } });
  const set = first.status === 200 ? { body: await json(first) } : await ready(() => p.v1(key, '/v1/sets', { json: { song_id: 'pixel-cave', wait: 50 } }));
  expect(set.body.music.map((m: any) => [m.name, m.repeats])).toEqual([['menu', true], ['level', true], ['boss', true], ['win', false], ['lose', false]]);
  expect(set.body.layers).toBeNull();
  expect((await kit().db.query('select count(*)::int as n from usage_events where user_id = $1', [p.uid])).rows[0].n).toBe(0);

  const free = await agentPerson(app, kit(), 'set-free@example.com', 'free');
  const fk = await free.newKey();
  const no = await free.v1(fk, '/v1/sets', { json: { title: 'Mine', code: GUIDE_SET } });
  expect([no.status, (await json(no)).code]).toEqual([402, 'pro_game']);
  expect((await json(await free.v1(fk, '/v1/songs'))).songs).toEqual([]);
});

test('make_set from words: Shawarma composes a track with one scene for each, in one request', async () => {
  const client = fakeClient([{ tools: [{ name: 'propose_edit', input: { from: 0, to: 0, replace: FAKE_BOARD_CODE, reason: 'scenes' } }, { name: 'check_code', input: {} }] }, { text: 'Five scenes.' }]);
  const app = mk({ app: { client: () => client } });
  const p = await agentPerson(app, kit(), 'words@example.com', 'pro');
  const key = await p.newKey();
  const r = await p.v1(key, '/v1/sets', { json: { description: 'A pixel cave, dark but playful', scenes: ['Menu', 'Boss'], wait: 50 } });
  const b = await json(r);
  expect(r.status, JSON.stringify(b)).toBe(201);
  expect(b.song.name).toBe('A pixel cave dark but');
  expect(b.song.code).toContain('// scene:');
  const asked = (await kit().db.query(`select input->>'description' as d from api_jobs where user_id = $1`, [p.uid])).rows[0].d as string;
  expect(asked).toContain('Menu, Boss');
  expect(asked).toContain('dark but playful');
});

test('make_set with theme_from: a new track whose every scene has that track\'s melody, at no AI cost', async () => {
  const app = mk();
  const p = await agentPerson(app, kit(), 'theme@example.com', 'pro');
  const key = await p.newKey();
  const tune = 'setcpm(30)\nstack(note("<[a4 ~ c5 d5 e5 ~ d5 c5] [b4 ~ c5 b4 a4 ~ g4 ~] [a4 ~ c5 d5 e5 ~ g5 e5] [d5 c5 b4 ~ a4 ~ ~ ~]>").s("gm_flute"), note("<a2 g2 a2 a2>").s("gm_contrabass"))';
  expect((await p.v1(key, '/v1/songs', { json: { title: 'River', code: tune } })).status).toBe(201);
  const r = await p.v1(key, '/v1/sets', { json: { theme_from: 'river', wait: 0 } });
  expect([200, 202], JSON.stringify(await json(r.clone()))).toContain(r.status);
  const made = (await json(await p.v1(key, '/v1/songs/river-game-set'))).song;
  const scenes = findScenes(made.code);
  expect(scenes.map((s) => s.name)).toEqual(['Menu', 'Level', 'Boss', 'Win', 'Lose']);
  const rows = await Promise.all(scenes.map(async (s) => (await queryNotes(made.code, s.startCycle, s.startCycle + s.cycles, { user: p.uid })).notes as NoteRow[]));
  expect(Math.min(...setLikeness(rows))).toBeGreaterThanOrEqual(0.75);
  // the track the melody came from is as it was
  expect((await json(await p.v1(key, '/v1/songs/river'))).song.code).toBe(tune);
  expect((await kit().db.query('select count(*)::int as n from usage_events where user_id = $1', [p.uid])).rows[0].n).toBe(0);

  expect((await p.v1(key, '/v1/songs', { json: { title: 'Drums', code: 's("bd*4")' } })).status).toBe(201);
  const none = await p.v1(key, '/v1/sets', { json: { theme_from: 'drums' } });
  expect([none.status, (await json(none)).code]).toEqual([422, 'no_tune']);
  const where = await p.v1(key, '/v1/sets', { json: { theme_from: 'river-game-set', theme_scene: 'Cellar' } });
  expect([where.status, (await json(where)).code]).toEqual([422, 'no_scene']);
});
