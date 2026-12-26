// The game files (render/gamePack.ts): what the zip holds, that every file is whole bars with its loop points written
// in it, and who may make one. The render worker, the check and the notes are fakes (a tone per part, so a layer's
// file is told by its sound); the queue, the database, ffmpeg and the zip are the real ones. The seam of real sound
// is measured in scripts/game-files-proof.mjs.
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { BADGE_FILES, buildSongMap, type EngineList, type NoteRow, type StageList } from '@shawarma/shared';
import { createUser, setSubscription } from '../billing/testing';
import { issueCertificate } from '../certificates/store';
import { readZip } from '../files/zipWriter';
import { gameFilesLimit } from '../http/gameGate';
import { runOnce } from '../jobs/queue';
import { useKit } from '../testkit';
import { tempDir } from '../testing/tmp';
import type { RenderServiceRequest, RenderSummary } from './client';
import { addUp, ffmpeg, padded, peakOf, seamOf } from './gameAudio';
import './gamePack';
import { GAME_FORMAT } from './gamePack';
import { helperFiles, playerFiles } from './gamePlayer';
import { initPartsPack, packView, partsJobHandlers, requestPack, resetPartsPack, type PackConfig, type PackDeps } from './partsPack';

// each zip is a dozen ffmpeg runs: slow on a busy machine
vi.setConfig({ testTimeout: 120_000 });
const kit = useKit();
let tmp: string;
beforeEach(async () => { tmp = await tempDir('game-test-'); });
afterEach(async () => { resetPartsPack(); await fs.rm(tmp, { recursive: true, force: true }); });

const SR = 48000;
const CPS = 0.5;
const SONG = `setcpm(30)
const drums = s("bd*2, hh*4").bank("808")
const bass = note("c2 e2").s("sawtooth")
const keys = note("c4 e4 g4").s("triangle")
arrange([2, keys], [4, stack(drums, bass, keys)], [2, keys])
`;
const MAP = buildSongMap([2, 4, 2], null, CPS)!;
/** Each part is a tone; the drums are two (light and heavy hits). */
const TONES = { bass: 100, keys: 400, light: 3000, heavy: 50 };
const AMP = 0.3;

function worker() {
  const calls: RenderServiceRequest[] = [];
  const fn = async (req: RenderServiceRequest, o: { onPcm: (b: Buffer) => Promise<void> | void }): Promise<RenderSummary> => {
    calls.push(req);
    const off = (n: string) => new RegExp(`const ${n} = silence`).test(req.code);
    const only = /const drums = .*\n?\)\.filterValues\(v => (!?)/.exec(req.code);
    const on = [...(off('bass') ? [] : [TONES.bass]), ...(off('keys') ? [] : [TONES.keys]), ...(off('drums') || only?.[1] === '' ? [] : [TONES.light]), ...(off('drums') || only?.[1] === '!' ? [] : [TONES.heavy])];
    const cps = /setcpm\(40\)/.test(req.code) ? 40 / 60 : CPS;
    const frames = Math.round((req.cycles / cps) * SR);
    for (let at = 0; at < frames; at += SR) {
      const f = new Float32Array(Math.min(SR, frames - at) * 2);
      for (let i = 0; i < f.length / 2; i++) f[2 * i] = f[2 * i + 1] = on.reduce((v, hz) => v + AMP * Math.sin((2 * Math.PI * hz * (at + i)) / SR), 0);
      await o.onPcm(Buffer.from(f.buffer));
    }
    return { sampleRate: SR, frames, seconds: frames / SR, cps: CPS, truncated: false, missing: [], renderMs: 1 };
  };
  return Object.assign(fn, { calls });
}
const notes = async (code: string, from: number, to: number): Promise<{ cps: number; notes: NoteRow[]; clipped: boolean }> => {
  const rows: NoteRow[] = [];
  for (let c = from; c < to; c++) {
    if (/const drums = (?!silence)/.test(code)) rows.push([c, c + 0.5, null, 'bd', 1], [c, c + 0.25, null, 'hh', 1], [c + 0.5, c + 0.75, null, 'hh', 1]);
    if (/const bass = (?!silence)/.test(code)) rows.push([c, c + 0.5, 36, 'sawtooth', 1], [c + 0.5, c + 1, 43, 'sawtooth', 1]);
    if (/const keys = (?!silence)/.test(code)) rows.push([c, c + 1, 60, 'triangle', 1], [c, c + 1, 64, 'triangle', 1], [c, c + 1, 67, 'triangle', 1]);
  }
  return { cps: CPS, notes: rows, clipped: false };
};
const config: PackConfig = { maxSeconds: 180, timeoutMs: () => 30_000, maxAttempts: 1, dailyCap: 10, maxOpen: 4, stallMs: 30 * 60_000, minFreeBytes: 1 };

function setup(over: Partial<PackDeps> = {}) {
  const deps: PackDeps = {
    db: kit().db, store: kit().store, tmpDir: tmp, render: worker(), config, available: true,
    check: async () => ({ map: MAP, sounds: ['808_bd', 'sawtooth'], counts: [2, 40, 2] }), notes,
    termsUrl: 'https://example.test/terms', packs: 'hosted', statfs: async () => ({ bavail: 1e12, bsize: 1 }), ...over,
  };
  initPartsPack(deps);
  return deps;
}
async function make(deps: PackDeps, code = SONG, name = 'Tavern night') {
  const owner = kit().owner.id;
  const slug = (await kit().store.create(owner, name, code)).id;
  await requestPack(owner, slug, 'game');
  for (let i = 0; i < 40 && await runOnce(deps.db, partsJobHandlers(deps), { maxAttempts: 1, backoffMs: () => 0, onError: (e: unknown) => { throw e; } } as never); i++);
  const view = await packView(owner, slug, 'game');
  if (view.pack?.status !== 'done') throw new Error(`not done: ${JSON.stringify(view.pack)}`);
  const zip = new Map((await readZip(await kit().store.exportPath(owner, slug, view.pack.file!))).map((f) => [f.name, f.data]));
  return { view, zip, owner, slug };
}
/** A WAV of ours: its samples and its loop. */
function wav(b: Buffer) {
  const bytes = b.readUInt32LE(40);
  const pcm = Float32Array.from({ length: bytes / 2 }, (_, i) => b.readInt16LE(44 + i * 2) / 32767);
  const o = 44 + bytes;
  const smpl = b.toString('latin1', o, o + 4) === 'smpl' ? { start: b.readUInt32LE(o + 8 + 44), end: b.readUInt32LE(o + 8 + 48), loops: b.readUInt32LE(o + 8 + 28) } : null;
  expect(b.readUInt32LE(4)).toBe(b.length - 8);
  return { pcm, frames: pcm.length / 2, smpl };
}
async function probe(b: Buffer): Promise<{ tags: Record<string, string>; frames: number }> {
  const f = path.join(tmp, 'probe.bin'); const raw = path.join(tmp, 'probe.f32'); const meta = path.join(tmp, 'probe.txt');
  await fs.writeFile(f, b);
  await ffmpeg(['-y', '-loglevel', 'error', '-i', f, '-map_metadata', '0:s:0', '-f', 'ffmetadata', meta]);
  await ffmpeg(['-y', '-loglevel', 'error', '-i', f, '-f', 'f32le', raw]);
  const tags = Object.fromEntries((await fs.readFile(meta, 'utf8')).split('\n').filter((l) => l.includes('=')).map((l) => l.split(/=(.*)/s).slice(0, 2)));
  return { tags, frames: (await fs.stat(raw)).size / 8 };
}

test('the zip: the loop and the way in as WAV and OGG, whole bars, with the loop points in the files, and the text files', async () => {
  const render = worker();
  const { view, zip } = await make(setup({ render }));
  expect(view.pack!.file).toBe('tavern-night-game-files.zip');
  // the loop is the section where all three play (bars 3 to 6); the two bars before it are the way in
  expect(render.calls[0].code).toContain('.ribbon(2, 4)');
  expect(render.calls[1].code).toContain('.early(0)');
  const loop = wav(zip.get('music/tavern_night_boss.wav')!);
  expect(loop.frames).toBe(4 / CPS * SR);
  expect(loop.smpl).toEqual({ start: 0, end: loop.frames - 1, loops: 1 });
  expect(seamOf(loop.pcm).ratio).toBeLessThanOrEqual(1);
  const intro = wav(zip.get('music/tavern_night_intro.wav')!);
  expect(intro.frames).toBe(2 / CPS * SR);
  expect(intro.smpl).toBeNull();
  const ogg = await probe(zip.get('music/tavern_night_boss.ogg')!);
  expect(ogg.tags).toMatchObject({ LOOPSTART: '0', LOOPLENGTH: String(loop.frames) });
  expect(Math.abs(ogg.frames - loop.frames)).toBeLessThan(2048);
  expect((await probe(zip.get('music/tavern_night_intro_and_loop.ogg')!)).tags).toMatchObject({ LOOPSTART: String(intro.frames), LOOPLENGTH: String(loop.frames) });
  const list = JSON.parse(zip.get('web/track.json')!.toString()) as StageList;
  expect(Object.values(list.tracks)[0]).toMatchObject({ frames: loop.frames, bars: 4, beats: 4, intro: { frames: intro.frames } });
  expect(zip.get('read-me.txt')!.toString()).toContain('120 BPM');
  expect(zip.get('read-me.txt')!.toString()).toContain('C major');
  expect(zip.get('ai-disclosure.txt')!.toString()).toContain('Pre-Generated');
  expect(zip.get('credits.txt')!.toString()).toContain('made with Shawarma');
  expect(view.pack!.manifest!.game).toMatchObject({ bpm: 120, key: 'C major', intro: { bars: 2 } });
  expect(view.pack!.manifest!.files.map((f) => f.file)).toEqual([...zip.keys()]);
});

test('the layers: three files of one length that add up to the whole track, and never clip whatever plays together', async () => {
  const { view, zip } = await make(setup());
  const loop = wav(zip.get('music/tavern_night_boss.wav')!);
  const layers = ['calm', 'tense', 'fight'].map((l) => wav(zip.get(`layers/tavern_night_${l}.wav`)!));
  for (const l of layers) { expect(l.frames).toBe(loop.frames); expect(l.smpl).toEqual(loop.smpl); expect(seamOf(l.pcm).ratio).toBeLessThanOrEqual(1); }
  // sample for sample: the sum is the whole track (three roundings to 16 bits at most)
  const sum = addUp(...layers.map((l) => l.pcm));
  let worst = 0;
  for (let i = 0; i < sum.length; i++) worst = Math.max(worst, Math.abs(sum[i] - loop.pcm[i]));
  expect(worst).toBeLessThan(3 / 32767);
  const [a, b, c] = layers.map((l) => l.pcm);
  for (const mix of [a, addUp(a, b), addUp(a, c), sum]) expect(peakOf(mix)).toBeLessThanOrEqual(10 ** (-1 / 20) + 1e-4);
  expect(view.pack!.manifest!.game!.layers).toBe(true);
  const list = JSON.parse(zip.get('web/track.json')!.toString()) as StageList;
  expect(Object.values(list.tracks)[0].layers).toEqual(['calm.mp3', 'tense.mp3', 'fight.mp3']);
});

test('the short sounds: win, lose, pickup and levelup from one render, in the key, with room for the music', async () => {
  const render = worker();
  const { zip } = await make(setup({ render }));
  const code = render.calls.at(-1)!.code;
  expect(code).toContain('winNotes');
  expect(code).toContain('.s("triangle")');   // the lead of this track
  const list = JSON.parse(zip.get('web/track.json')!.toString()) as StageList;
  expect(Object.keys(list.stingers!)).toEqual(['win', 'lose', 'pickup', 'levelup']);
  expect(list.stingers!.win).toMatchObject({ at: 'beat', stop: true });
  for (const s of ['win', 'lose', 'pickup', 'levelup']) {
    const w = wav(zip.get(`stingers/tavern_night_${s}.wav`)!);
    expect(w.frames).toBe(list.stingers![s].frames);
    expect(peakOf(w.pcm)).toBeLessThanOrEqual(0.41);
  }
});

test('the set: menu, level and boss share one length; a track with scenes gives one file each, and Win plays once', async () => {
  const { zip } = await make(setup());
  const [menu, level, boss] = ['menu', 'level', 'boss'].map((f) => wav(zip.get(`music/tavern_night_${f}.wav`)!));
  expect([menu.frames, level.frames]).toEqual([boss.frames, boss.frames]);
  expect(menu.pcm).toEqual(wav(zip.get('layers/tavern_night_calm.wav')!).pcm);
  expect(peakOf(menu.pcm)).toBeLessThan(peakOf(level.pcm));
  const scenes = `${SONG.split('arrange')[0]}arrange(\n  [4, keys], // scene: Menu - calm\n  [2, stack(drums, bass)], // scene: Boss - heavy\n  [1, keys], // scene: Win - bright\n)`;
  const second = await make(setup({ check: async () => ({ map: buildSongMap([4, 2, 1], null, CPS)!, sounds: [], counts: [1, 1, 1] }) }), scenes, 'My set');
  const list = JSON.parse(second.zip.get('web/track.json')!.toString()) as StageList;
  expect(Object.entries(list.tracks).map(([n, t]) => [n, t.frames, t.once ?? false])).toEqual([['menu', 4 / CPS * SR, false], ['boss', 2 / CPS * SR, false], ['win', 1 / CPS * SR, true]]);
  expect(wav(second.zip.get('music/my_set_menu.wav')!).smpl).not.toBeNull();
  expect(wav(second.zip.get('music/my_set_win.wav')!).smpl).toBeNull();
  expect(second.view.pack!.manifest!.game!.tracks.map((t) => t.title)).toEqual(['Menu', 'Boss', 'Win']);
});

test('a scene with a tempo of its own (the game table) is made at that tempo, whole bars, and the others at the track\'s', async () => {
  const deps = setup();
  const code = `${SONG.split('arrange')[0]}arrange(\n  [4, keys], // scene: Tavern - calm\n  [4, stack(drums, bass)], // scene: Bar fight - chairs fly (tempo 40, opens at 3)\n)`;
  const { zip } = await make(deps, code);
  const track = JSON.parse(zip.get('web/track.json')!.toString()) as StageList;
  expect(track.tracks.tavern.frames).toBe((4 / CPS) * SR);
  expect(track.tracks['bar-fight'].frames, 'four bars at 40 a minute').toBe(6 * SR);
  const asked = deps.render as unknown as { calls: RenderServiceRequest[] };
  expect(asked.calls.filter((c) => /setcpm\(40\)/.test(c.code))).toHaveLength(1);
});

test('a track with too few parts gives the seamless files with no layers, and says so', async () => {
  const { view, zip } = await make(setup(), 'const keys = note("c4 e4 g4").s("triangle")\nconst more = note("e4").s("triangle")\narrange([4, stack(keys, more)])');
  expect(view.pack!.manifest!.game!.layers).toBe(false);
  expect([...zip.keys()].some((f) => f.startsWith('layers/'))).toBe(false);
  expect(zip.has('music/tavern_night_loop.ogg')).toBe(true);
});

test('a game pack and a parts pack of one track do not touch each other; the plan is asked in one place', async () => {
  const deps = setup({ gameAllowed: async (o) => gameFilesLimit(kit().db, o) });
  const id = await createUser(kit().db, 'game-free@example.test');
  const slug = (await kit().store.create(id, 'T', SONG)).id;
  await expect(requestPack(id, slug, 'game')).rejects.toMatchObject({ code: 'pro_game', status: 402, canUpgrade: true });
  expect(await packView(id, slug, 'game')).toMatchObject({ allowed: false, pack: null });
  await setSubscription(kit().db, id, { plan: 'pro', status: 'active', end: new Date(Date.now() + 1e9) });
  await requestPack(id, slug, 'game');
  expect((await packView(id, slug, 'game')).pack).toMatchObject({ status: 'queued' });
  expect((await packView(id, slug)).pack).toBeNull();
  // one pack in the works per person, whatever its kind
  await expect(requestPack(id, slug)).rejects.toMatchObject({ code: 'pack_busy' });
  expect(deps.available).toBe(true);
});

test('a track paid for once has its game files, on Free; another track of the same person does not', async () => {
  setup({ gameAllowed: async (o, project) => gameFilesLimit(kit().db, o, new Date(), project) });
  const id = await createUser(kit().db, 'game-one-track@example.test');
  const bought = (await kit().store.create(id, 'Bought', SONG)).id;
  const other = (await kit().store.create(id, 'Other', SONG)).id;
  await kit().db.query(`insert into track_purchases (user_id, project_id, polar_order_id, currency, amount) select $1, id, 'game-o1', 'usd', 500 from projects where owner_id = $1 and slug = $2`, [id, bought]);
  expect(await packView(id, bought, 'game')).toMatchObject({ allowed: true });
  await expect(requestPack(id, other, 'game')).rejects.toMatchObject({ code: 'pro_game', status: 402 });
  await requestPack(id, bought, 'game');
  // refunded: the gate shuts again
  await kit().db.query('update track_purchases set refunded_at = now() where user_id = $1', [id]);
  expect(await packView(id, bought, 'game')).toMatchObject({ allowed: false });
});

test('the player: one plain script under 15 KB, the same one on the site', async () => {
  const files = await playerFiles();
  const helpers = Object.fromEntries(Object.entries(await helperFiles()).map(([f, body]) => [f.split('/')[1], body]));
  expect(Buffer.byteLength(files['shawarma-player.js'])).toBeLessThan(15 * 1024);
  new Function(files['shawarma-player.js']);   // parses as a plain script
  expect(files['shawarma-player.js']).not.toMatch(/strudel|\bsongs?\b|@shawarma/i);
  const site = path.resolve(import.meta.dirname, '../../../studio/app/public/game');
  for (const [f, body] of Object.entries({ ...files, ...helpers })) expect(await fs.readFile(path.join(site, f), 'utf8'), `${f}: run gameProof.dev.ts <folder> site-files`).toBe(body);
});

test('for engines: track.json names real files, with the exact length of each, and the two helpers are in the zip', async () => {
  const { view, zip } = await make(setup());
  const list = JSON.parse(zip.get('track.json')!.toString()) as EngineList;
  expect(list).toMatchObject({ format: 1, title: 'Tavern night', bpm: 120, key: 'C major', beats_per_bar: 4, sample_rate: SR });
  expect(list.tracks).toHaveLength(1);
  const [t] = list.tracks;
  expect(t.levels).toEqual([
    { name: 'calm', mix: 'music/tavern_night_menu', layer: 'layers/tavern_night_calm' },
    { name: 'tense', mix: 'music/tavern_night_level', layer: 'layers/tavern_night_tense' },
    { name: 'fight', mix: 'music/tavern_night_boss', layer: 'layers/tavern_night_fight' },
  ]);
  const lengths: [string, number][] = [[t.intro.file, t.intro.frames], ...t.levels.flatMap((l): [string, number][] => [[l.mix, t.frames], [l.layer, t.frames]]), ...list.stingers.map((s): [string, number] => [s.file, s.frames])];
  for (const [f, frames] of lengths) { expect(wav(zip.get(`${f}.wav`)!).frames, f).toBe(frames); expect(zip.has(`${f}.ogg`), f).toBe(true); }
  expect(list.stingers.map((s) => [s.name, s.at, s.stop])).toEqual([['win', 'beat', true], ['lose', 'beat', true], ['pickup', 'now', false], ['levelup', 'beat', false]]);
  for (const [f, body] of Object.entries(await helperFiles())) expect(zip.get(f)!.toString(), f).toBe(body);
  // the names: safe in every tool, and none twice in one project, whatever the folder
  const sounds = [...zip.keys()].filter((f) => /^(music|layers|stingers)\//.test(f));
  for (const f of sounds) expect(f).toMatch(/^[a-z]+\/[a-z][a-z0-9_]*\.(wav|ogg)$/);
  expect(new Set(sounds.map((f) => f.split('/')[1])).size).toBe(sounds.length);
  expect(view.pack!.manifest!.game).toMatchObject({ format: GAME_FORMAT, stem: 'tavern_night' });
});

test('scenes for engines: one track each, with no levels; Win plays once; an Arabic name still gives safe file names', async () => {
  const scenes = `${SONG.split('arrange')[0]}arrange(\n  [4, keys], // scene: قائمة - calm\n  [2, stack(drums, bass)], // scene: Boss - heavy\n  [1, keys], // scene: Win - bright\n)`;
  const { zip } = await make(setup({ check: async () => ({ map: buildSongMap([4, 2, 1], null, CPS)!, sounds: [], counts: [1, 1, 1] }) }), scenes, 'ليلة');
  const list = JSON.parse(zip.get('track.json')!.toString()) as EngineList;
  expect(list.tracks.map((t) => [t.name, t.once, t.levels.length, t.intro.file])).toEqual([['scene_1', false, 0, ''], ['boss', false, 0, ''], ['win', true, 0, '']]);
  for (const t of list.tracks) expect(wav(zip.get(`${t.file}.wav`)!).frames).toBe(t.frames);
  for (const f of zip.keys()) expect(f).toMatch(/^[\x20-\x7e]+$/);
});

test('the tempo sheet has a line for every sound, with the loop points that are in the file', async () => {
  const { zip } = await make(setup());
  const [head, ...lines] = zip.get('tempo-sheet.csv')!.toString().trim().split('\r\n').map((l) => l.split(','));
  const rows = lines.map((l) => Object.fromEntries(head.map((h, i) => [h, l[i]])));
  expect(rows.map((r) => r.file).sort()).toEqual([...[...zip.keys()].filter((f) => /^(music|layers|stingers)\/.*\.wav$/.test(f)), 'music/tavern_night_intro_and_loop.ogg'].sort());
  for (const r of rows.filter((x) => x.file.endsWith('.wav'))) {
    const w = wav(zip.get(r.file)!);
    expect(Number(r.length_seconds), r.file).toBeCloseTo(w.frames / SR, 5);
    expect([r.loop_start_sample, r.loop_end_sample], r.file).toEqual(w.smpl ? [String(w.smpl.start), String(w.smpl.end + 1)] : ['', '']);
    expect([r.tempo_bpm, r.beats_per_bar, r.key]).toEqual(['120', '4', 'C major']);
  }
  expect(rows.find((r) => r.file === 'music/tavern_night_boss.wav')!.length_bars).toBe('4');
});

test('the badge is in the zip, and the certificate where there are certificates: the same number again for the same version', async () => {
  const none = await make(setup());
  for (const f of BADGE_FILES) expect(none.zip.has(`badge/${f}`), f).toBe(true);
  expect(none.zip.has('certificate.txt')).toBe(false);
  await setSubscription(kit().db, kit().owner.id, { plan: 'pro', status: 'active', end: new Date(Date.now() + 1e9) });
  const deps = setup({ certificate: (o) => issueCertificate(kit().db, o) });
  const { view, zip, owner, slug } = await make(deps, SONG, 'Sold');
  const c = view.pack!.manifest!.certificate!;
  expect(c.url).toBe(`https://example.test/certificate/${c.id}`);
  const text = zip.get('certificate.txt')!.toString();
  for (const s of [c.id, c.url, 'Track: Sold', 'Plan: Pro', 'an AI model writes the notes']) expect(text).toContain(s);
  expect(text).not.toContain(kit().owner.email);
  expect(zip.get('read-me.txt')!.toString()).toContain(c.url);
  const { id } = await kit().store.info(owner, slug);
  const again = await issueCertificate(kit().db, { ownerId: owner, projectId: id, versionId: (await kit().store.headVersionId(owner, slug))!, track: 'Sold', sounds: [] });
  expect(again.id).toBe(c.id);
});

test('a zip from before the files changed still downloads, says so, and can be made again without a change to the track', async () => {
  const deps = setup();
  const { owner, slug, view } = await make(deps);
  expect(view.pack!.current).toBe(true);
  await kit().db.query(`update part_packs set manifest = manifest #- '{game,format}' where id = $1`, [view.pack!.id]);
  expect((await packView(owner, slug, 'game')).pack).toMatchObject({ status: 'done', current: false, oldFiles: true, url: expect.any(String) });
  expect((await requestPack(owner, slug, 'game')).pack).toMatchObject({ status: 'queued', current: true });
});

test('padding: any whole loop inside the padded file is the loop', () => {
  const pcm = Float32Array.from({ length: 20 }, (_, i) => i);
  const p = padded(pcm, 3);
  expect(p.length).toBe(32);
  expect([...p.subarray(0, 6)]).toEqual([14, 15, 16, 17, 18, 19]);
  expect([...p.subarray(26)]).toEqual([0, 1, 2, 3, 4, 5]);
});
