// The parts pack (render/partsPack.ts): what the zip holds, who may make one, the caps, and what happens to it
// when its track goes. The render worker, the check and the notes are fakes; the queue, the database, the file
// store, the WAV writer and the zip are the real ones.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { buildSongMap, loopFrames, PACK_MAX_PARTS, PACK_RIGHTS, type NoteRow } from '@shawarma/shared';
import { fakeClient } from '../ai/fake';
import { MemoryKeyStore } from '../ai/keystore';
import { createUser, setSubscription } from '../billing/testing';
import { readZip } from '../files/zipWriter';
import { partsPackLimit } from '../http/hosted';
import { createApp } from '../http/routes';
import { runOnce } from '../jobs/queue';
import { expireExports } from '../projects/exportRetention';
import { useKit } from '../testkit';
import { RenderServiceError, type RenderServiceRequest, type RenderSummary } from './client';
import { deletePack, expireStalledPacks, initPartsPack, PackError, packStats, packView, packWorstBytes, PARTS_JOB, partsJobHandlers, requestPack, resetPartsPack, type PackConfig, type PackDeps } from './partsPack';
import { ensureUser } from '../auth/context';
import { tempDir } from '../testing/tmp';

const kit = useKit();
let tmp: string;
beforeEach(async () => { tmp = await tempDir('pack-test-'); });
afterEach(async () => { resetPartsPack(); await fs.rm(tmp, { recursive: true, force: true }); });

const SR = 48000;
const CPS = 0.5;
const SONG = `setcpm(30)
const drums = s("bd*2, hh*4").bank("808")
const bass = note("c2 e2").s("sawtooth")
const keys = note("c4 e4 g4").s("piano")
arrange([2, stack(drums, bass)], [4, stack(drums, bass, keys)], [2, keys])
`;
const MAP = buildSongMap([2, 4, 2], null, CPS)!;

/**
 * A fake render worker: a tone whose pitch and level depend on which parts sound (so every file differs), as long
 * as the request says. `extraFrames`: how many frames longer the answer for a part alone is (a worker that is a
 * sample off), to prove the files are still made the same length.
 */
function worker(opts: { extraFrames?: number; fail?: (req: RenderServiceRequest, n: number) => Error | null; silent?: boolean } = {}) {
  const calls: RenderServiceRequest[] = [];
  const fn = async (req: RenderServiceRequest, o: { onPcm: (b: Buffer) => Promise<void> | void; signal?: AbortSignal }): Promise<RenderSummary> => {
    calls.push(req);
    const err = opts.fail?.(req, calls.length);
    if (err) throw err;
    const solo = /= silence/.test(req.code);
    const seconds = Math.min(req.cycles / CPS, req.maxSeconds);
    const frames = Math.round(seconds * SR) + (solo ? opts.extraFrames ?? 0 : 0);
    const amp = opts.silent ? 0 : solo ? 0.2 : 0.5;
    const hz = 110 * (1 + (req.code.match(/= silence/g)?.length ?? 0));
    const piece = SR / 2;
    for (let at = 0; at < frames; at += piece) {
      const n = Math.min(piece, frames - at);
      const f = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) f[2 * i] = f[2 * i + 1] = amp * Math.sin((2 * Math.PI * hz * (at + i)) / SR);
      await o.onPcm(Buffer.from(f.buffer));
    }
    return { sampleRate: SR, frames, seconds: frames / SR, cps: CPS, truncated: req.cycles / CPS > req.maxSeconds, missing: [], renderMs: 3 };
  };
  return Object.assign(fn, { calls });
}

const config: PackConfig = { maxSeconds: 180, timeoutMs: () => 5000, maxAttempts: 2, dailyCap: 10, maxOpen: 4, stallMs: 30 * 60_000, minFreeBytes: 1 };
const notes = async (code: string): Promise<{ cps: number; notes: NoteRow[]; clipped: boolean }> => {
  const rows: NoteRow[] = [];
  if (!/const drums = silence/.test(code)) rows.push([0, 0.25, null, 'bd', 1]);
  if (!/const bass = silence/.test(code)) rows.push([0, 0.5, 36, 'sawtooth', 1]);
  if (!/const keys = silence/.test(code)) rows.push([2, 2.5, 60, 'piano', 0.8]);
  return { cps: CPS, notes: rows, clipped: false };
};

function setup(over: Partial<PackDeps> = {}) {
  const k = kit();
  const deps: PackDeps = {
    db: k.db, store: k.store, tmpDir: tmp, render: worker(), config, available: true,
    check: async () => ({ map: MAP, sounds: ['808_bd', 'sawtooth', 'piano'], counts: [8, 30, 6] }),
    notes, alert: async () => {}, termsUrl: 'https://example.test/terms', packs: 'hosted',
    statfs: async () => ({ bavail: 1e12, bsize: 1 }),
    ...over,
  };
  initPartsPack(deps);
  return deps;
}

/** Runs pack jobs until none is due. */
async function drain(deps: PackDeps, max = 40) {
  const handlers = partsJobHandlers(deps);
  for (let i = 0; i < max; i++) {
    if (!(await runOnce(deps.db, handlers, { maxAttempts: deps.config.maxAttempts, backoffMs: () => 0, onError: () => {} }))) return;
  }
}

async function track(owner = kit().owner.id, name = 'Tavern night', code = SONG) {
  const p = await kit().store.create(owner, name, code);
  return p.id;
}

/** A WAV's format and length from its bytes. */
function wav(b: Buffer) {
  expect(b.toString('latin1', 0, 4)).toBe('RIFF');
  expect(b.toString('latin1', 8, 12)).toBe('WAVE');
  expect(b.toString('latin1', 12, 16)).toBe('fmt ');
  expect(b.toString('latin1', 36, 40)).toBe('data');
  const channels = b.readUInt16LE(22);
  const bits = b.readUInt16LE(34);
  const data = b.readUInt32LE(40);
  expect(data).toBe(b.length - 44);
  expect(b.readUInt32LE(4)).toBe(b.length - 8);
  return { format: b.readUInt16LE(20), channels, sampleRate: b.readUInt32LE(24), bits, frames: data / (channels * bits / 8) };
}
const peakOf = (b: Buffer) => { let p = 0; for (let o = 44; o + 3 <= b.length; o += 3) p = Math.max(p, Math.abs(b.readIntLE(o, 3))); return p / 0x7fffff; };

test('a pack: one zip in the track\'s downloads with each part, the whole track, the MIDI file, the loop and the credits', async () => {
  const render = worker({ extraFrames: 3 });
  const deps = setup({ render });
  const owner = kit().owner.id;
  const slug = await track();
  const before = await packView(owner, slug);
  expect(before).toMatchObject({ available: true, allowed: true, pack: null, tooMany: null });
  expect(before.files.map((f) => f.file)).toEqual(['drums.wav', 'bass.wav', 'keys.wav', 'tavern-night.wav', 'tavern-night.mid', 'tavern-night-loop.wav', 'credits.txt']);

  const asked = await requestPack(owner, slug);
  expect(asked.pack).toMatchObject({ status: 'queued', step: 0, steps: 6, current: true });
  await drain(deps);
  const view = await packView(owner, slug);
  expect(view.pack).toMatchObject({ status: 'done', step: 6, steps: 6, current: true, file: 'tavern-night-parts.zip' });
  expect(view.pack!.url).toBe(`/api/projects/${slug}/export-files/tavern-night-parts.zip`);

  // the worker was asked for the whole track, each part alone (every other part muted), then the loop twice over
  expect(render.calls).toHaveLength(5);
  expect(render.calls[0]).toMatchObject({ code: SONG, cycles: 8 });
  expect(render.calls[1].code).toContain('const bass = silence');
  expect(render.calls[1].code).toContain('const keys = silence');
  expect(render.calls[1].code).toContain('const drums = s("bd*2, hh*4")');
  expect(render.calls[2].code).toContain('const drums = silence');
  expect(render.calls[3].code).toContain('const bass = silence');
  for (const c of render.calls.slice(0, 4)) expect(c.cycles).toBe(8);
  // the loop: the section where all three parts play (cycles 2 to 6), the engine's own loop of it
  expect(render.calls[4].code).toContain('.ribbon(2, 4)');
  expect(render.calls[4].cycles).toBe(8.25);

  const zipPath = await kit().store.exportPath(owner, slug, 'tavern-night-parts.zip');
  const members = await readZip(zipPath);
  expect(members.map((m) => m.name)).toEqual(view.files.map((f) => f.file));
  expect(view.pack!.bytes).toBe((await fs.stat(zipPath)).size);
  const by = Object.fromEntries(members.map((m) => [m.name, m.data]));
  // every WAV: 24-bit stereo PCM at 48 kHz; the whole track and every part have the same sample count (16 s)
  const frames = 8 / CPS * SR;
  for (const f of ['tavern-night.wav', 'drums.wav', 'bass.wav', 'keys.wav']) {
    expect(wav(by[f]), f).toEqual({ format: 1, channels: 2, sampleRate: SR, bits: 24, frames });
  }
  // the loop: exactly its 4 bars, to the sample
  expect(wav(by['tavern-night-loop.wav']).frames).toBe(loopFrames(4, CPS, SR));
  // one gain for all: the whole track peaks at -1 dBFS, a part keeps its level against it (0.2 of 0.5)
  expect(peakOf(by['tavern-night.wav'])).toBeCloseTo(10 ** (-1 / 20), 3);
  expect(peakOf(by['drums.wav']) / peakOf(by['tavern-night.wav'])).toBeCloseTo(0.4, 2);
  // the MIDI file: a tempo track and one track per part
  expect(by['tavern-night.mid'].toString('latin1', 0, 4)).toBe('MThd');
  expect(by['tavern-night.mid'].readUInt16BE(10)).toBe(4);
  // credits: the piano asks for one; the right-to-use line; how the loop was picked
  const credits = by['credits.txt'].toString('utf8');
  expect(credits).toContain('Salamander Grand Piano V3');
  expect(credits).toContain(PACK_RIGHTS);
  expect(credits).toMatch(/bars 3 to 6/);
  expect(credits).not.toMatch(/royalty|stems?\b/i);

  expect(view.pack!.manifest).toMatchObject({ frames, sampleRate: SR, seconds: 16, loop: { startCycle: 2, cycles: 4, seconds: 8, wrapped: true }, midi: { tracks: 3, notes: 3, rounded: 0 } });
  expect(view.pack!.manifest!.files.map((f) => [f.file, f.kind])).toEqual(view.files.map((f) => [f.file, f.kind]));
  expect(view.pack!.manifest!.files.find((f) => f.file === 'drums.wav')!.bytes).toBe(44 + frames * 6);
  // the zip is an export file: it counts in the storage the plan gives, and nothing waits in the temp folder
  expect((await kit().db.query(`select kind, bytes::int as bytes from exports`)).rows).toEqual([{ kind: 'zip', bytes: view.pack!.bytes }]);
  expect(await fs.readdir(tmp)).toEqual([]);
  expect((await fs.readdir(path.dirname(zipPath))).filter((n) => n.startsWith('.'))).toEqual([]);
  expect(await packStats(kit().db, config)).toMatchObject({ open: 0, done24h: 1 });
});

test('asking again for the same version starts nothing new, in the works or ready; a new version makes a new pack in its place', async () => {
  const render = worker();
  const deps = setup({ render });
  const owner = kit().owner.id;
  const slug = await track();
  const [a, b] = await Promise.all([requestPack(owner, slug), requestPack(owner, slug)]);   // two tabs
  expect(a.pack!.id).toBe(b.pack!.id);
  expect((await kit().db.query('select count(*)::int as n from part_packs')).rows[0].n).toBe(1);
  await drain(deps);
  const ready = await requestPack(owner, slug);
  expect(ready.pack).toMatchObject({ status: 'done', id: a.pack!.id });
  expect(render.calls).toHaveLength(5);
  await kit().store.saveVersion(owner, slug, SONG.replace('c2 e2', 'c2 g2'), 'manual', 'new bass');
  expect((await packView(owner, slug)).pack).toMatchObject({ status: 'done', current: false });
  const again = await requestPack(owner, slug);
  expect(again.pack!.id).not.toBe(a.pack!.id);
  await drain(deps);
  expect((await packView(owner, slug)).pack).toMatchObject({ status: 'done', current: true });
  expect((await kit().store.listExports(owner, slug)).map((e) => e.name)).toEqual(['tavern-night-parts.zip']);
});

test('a track that is one part gives a pack with no part files; a track with too many parts is refused', async () => {
  const deps = setup({ check: async () => ({ map: null, sounds: ['piano'], counts: [4] }), notes: async () => ({ cps: CPS, notes: [[0, 1, 60, 'piano', 1]], clipped: false }) });
  const owner = kit().owner.id;
  const one = await track(owner, 'Solo', 'note("c e g").s("piano")\n');
  await requestPack(owner, one);
  await drain(deps);
  const view = await packView(owner, one);
  expect(view.pack!.status).toBe('done');
  expect(view.pack!.manifest!.files.map((f) => f.file)).toEqual(['solo.wav', 'solo.mid', 'solo-loop.wav', 'credits.txt']);
  expect(view.pack!.manifest!.midi).toMatchObject({ tracks: 1 });
  const n = PACK_MAX_PARTS + 1;
  const many = await track(owner, 'Many', Array.from({ length: n }, (_, i) => `const p${i} = s("bd")`).join('\n') + `\nstack(${Array.from({ length: n }, (_, i) => `p${i}`).join(', ')})\n`);
  await expect(requestPack(owner, many)).rejects.toMatchObject({ code: 'pack_too_many', status: 422 });
});

test('without every part\'s notes there is no MIDI file, and the pack says so (never a part of one)', async () => {
  for (const broken of [async () => { throw new Error('check service 404'); }, async (code: string) => ({ ...(await notes(code)), clipped: true })]) {
    const deps = setup({ notes: broken as PackDeps['notes'] });
    const owner = kit().owner.id;
    const slug = await track(owner, `No midi ${Math.random().toString(36).slice(2, 8)}`);
    await requestPack(owner, slug);
    await drain(deps);
    const view = await packView(owner, slug);
    expect(view.pack!.status).toBe('done');
    expect(view.pack!.manifest!.midi).toBeNull();
    expect(view.pack!.manifest!.noMidi).toBeTruthy();
    expect(view.pack!.manifest!.files.map((f) => f.kind)).toEqual(['part', 'part', 'part', 'mix', 'loop', 'credits']);
    const members = await readZip(await kit().store.exportPath(owner, slug, view.pack!.file!));
    expect(members.some((m) => m.name.endsWith('.mid'))).toBe(false);
    expect(members.find((m) => m.name === 'credits.txt')!.data.toString()).toContain('There is no MIDI file in this pack');
  }
});

test('the plan is enforced on the server: Free is refused with the upgrade offer, a paid plan and its trial are not', async () => {
  const db = kit().db;
  const free = await createUser(db, 'free@example.com');
  const pro = await createUser(db, 'pro@example.com');
  const trial = await createUser(db, 'trial@example.com');
  const studio = await createUser(db, 'studio@example.com');
  const end = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000);
  await setSubscription(db, pro, { plan: 'pro', status: 'active', end });
  await setSubscription(db, trial, { plan: 'pro', status: 'trialing', end, trialEnd: end });
  await setSubscription(db, studio, { plan: 'studio', status: 'active', end });
  expect(await partsPackLimit(db, free)).toMatchObject({ code: 'pro_parts', canUpgrade: true, error: expect.stringMatching(/^The parts pack is part of Pro\./) });
  for (const paid of [pro, trial, studio]) expect(await partsPackLimit(db, paid)).toBeNull();

  const deps = setup({ allowed: (o) => partsPackLimit(db, o) });
  const mine = await track(free);
  expect(await packView(free, mine)).toMatchObject({ allowed: false, pack: null });
  await expect(requestPack(free, mine)).rejects.toMatchObject({ code: 'pro_parts', status: 402, canUpgrade: true });
  expect((await db.query('select count(*)::int as n from part_packs')).rows[0].n).toBe(0);
  expect((await db.query('select count(*)::int as n from jobs where kind = $1', [PARTS_JOB])).rows[0].n).toBe(0);
  // paid: made; and a plan that ends while the pack is in the works stops it at its next run
  const theirs = await track(pro);
  expect((await requestPack(pro, theirs)).allowed).toBe(true);
  await runOnce(db, partsJobHandlers(deps), { maxAttempts: 2, backoffMs: () => 0 });
  await db.query(`update subscriptions set status = 'canceled' where user_id = $1`, [pro]);
  await drain(deps);
  expect((await packView(pro, theirs)).pack).toMatchObject({ status: 'failed', code: 'pro_parts' });
  expect(await fs.readdir(tmp)).toEqual([]);
});

test('the routes: the card, a pack over HTTP, the refusal as 402, the zip as a download, and the old list without it', async () => {
  const deps = setup();
  const app = createApp({ ...kit().deps(), client: fakeClient([]), keys: new MemoryKeyStore(), verifyKey: async () => {}, appPorts: [5173], serverPort: 8787 });
  const post = (url: string) => app.request(url, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
  const id = (await (await app.request('/api/projects', { method: 'POST', body: JSON.stringify({ name: 'Tavern night', code: SONG }), headers: { 'content-type': 'application/json' } })).json()).id as string;
  await kit().store.saveVersion(kit().owner.id, id, SONG, 'manual', 'the track');
  expect((await (await app.request(`/api/projects/${id}/parts`)).json()).files).toHaveLength(7);
  expect((await app.request('/api/projects/nope/parts')).status).toBe(404);
  const made = await post(`/api/projects/${id}/parts`);
  expect(made.status).toBe(200);
  expect((await made.json()).pack.status).toBe('queued');
  await drain(deps);
  const view = await (await app.request(`/api/projects/${id}/parts`)).json();
  expect(view.pack.status).toBe('done');
  const file = await app.request(view.pack.url);
  expect(file.status).toBe(200);
  expect(file.headers.get('content-type')).toBe('application/zip');
  expect(file.headers.get('content-disposition')).toContain('attachment');
  expect(Buffer.from(await file.arrayBuffer()).length).toBe(view.pack.bytes);
  // a page from before the pack existed lists WAV, MP3 and MP4 exports only
  expect(await (await app.request(`/api/projects/${id}/export-files`)).json()).toEqual([]);
  // deleting it frees its storage
  expect((await app.request(`/api/projects/${id}/parts`, { method: 'DELETE' })).status).toBe(200);
  expect((await (await app.request(`/api/projects/${id}/parts`)).json()).pack).toBeNull();
  expect((await kit().db.query('select count(*)::int as n from exports')).rows[0].n).toBe(0);
  // refused by the plan
  initPartsPack({ ...deps, allowed: async () => ({ error: 'The parts pack is part of Pro.', code: 'pro_parts', canUpgrade: true }) });
  const no = await post(`/api/projects/${id}/parts`);
  expect(no.status).toBe(402);
  expect(await no.json()).toEqual({ error: 'The parts pack is part of Pro.', code: 'pro_parts', canUpgrade: true });
  // no render worker set up: said, never queued
  initPartsPack({ ...deps, available: false });
  expect((await (await app.request(`/api/projects/${id}/parts`)).json()).available).toBe(false);
  expect((await post(`/api/projects/${id}/parts`)).status).toBe(503);
});

test('caps: one pack per person at a time, a number a day, and a number in the works on the whole server', async () => {
  const db = kit().db;
  const deps = setup({ config: { ...config, dailyCap: 2, maxOpen: 2 } });
  const owner = kit().owner.id;
  const a = await track(owner, 'A');
  const b = await track(owner, 'B');
  await requestPack(owner, a);
  await expect(requestPack(owner, b)).rejects.toMatchObject({ code: 'pack_busy', status: 409 });
  // other people fill the server's slots
  const u2 = await createUser(db, 'two@example.com');
  const u3 = await createUser(db, 'three@example.com');
  await requestPack(u2, await track(u2, 'Two'));
  await expect(requestPack(u3, await track(u3, 'Three'))).rejects.toMatchObject({ code: 'pack_queue', status: 409 });
  await drain(deps, 60);
  // the day's cap: the second is the last
  await requestPack(owner, b);
  await drain(deps);
  const c = await track(owner, 'C');
  await expect(requestPack(owner, c)).rejects.toMatchObject({ code: 'pack_daily', status: 429 });
  // a day later it works again
  initPartsPack({ ...deps, now: () => new Date(Date.now() + 25 * 60 * 60 * 1000) });
  expect((await requestPack(owner, c)).pack!.status).toBe('queued');
});

test('a pack that makes no progress is failed and frees the slot; a pack that failed on our side does not use up the day', async () => {
  const db = kit().db;
  const deps = setup({ config: { ...config, dailyCap: 1 }, render: worker({ fail: () => new Error('connect ECONNREFUSED') }) });
  const owner = kit().owner.id;
  const slug = await track();
  await requestPack(owner, slug);
  await drain(deps);   // two tries, then failed for a reason on our side
  expect((await packView(owner, slug)).pack).toMatchObject({ status: 'failed', code: 'pack_trouble' });
  expect((await packView(owner, slug)).pack!.error).not.toMatch(/ECONNREFUSED/);
  expect(await fs.readdir(tmp)).toEqual([]);
  // it did not count: the one pack of the day can still be asked for
  const ok = setup({ config: { ...config, dailyCap: 1 } });
  const again = await requestPack(owner, slug);
  expect(again.pack!.status).toBe('queued');
  // its run never comes (the worker is gone): after the stall time it is failed and the slot is free
  await db.query(`update part_packs set updated_at = now() - interval '31 minutes' where id = $1`, [again.pack!.id]);
  expect(await expireStalledPacks(ok)).toBe(1);
  expect((await packView(owner, slug)).pack).toMatchObject({ status: 'failed', code: 'pack_stopped' });
  expect((await requestPack(owner, slug)).pack!.status).toBe('queued');
  // the stale run of the failed pack does nothing when it comes after all
  await drain(ok);
  expect((await packView(owner, slug)).pack!.status).toBe('done');
});

test('a track the pack cannot be made of is refused in words, once: its own error, silence, too long', async () => {
  const owner = kit().owner.id;
  const cases: [Partial<PackDeps>, RegExp][] = [
    [{ check: async () => ({ error: 'drums is not defined', map: null, sounds: [], counts: [] }) }, /drums is not defined/],
    [{ render: worker({ silent: true }) }, /silent/],
    [{ check: async () => ({ map: buildSongMap([200], null, CPS)!, sounds: [], counts: [1] }) }, /up to 3 minutes\. This track is 6:40/],
  ];
  for (const [over, words] of cases) {
    const render = (over.render ?? worker()) as ReturnType<typeof worker>;
    const deps = setup({ ...over, render });
    const slug = await track(owner, `T ${Math.random().toString(36).slice(2, 8)}`);
    await requestPack(owner, slug);
    await drain(deps);
    const p = (await packView(owner, slug)).pack!;
    expect(p.status).toBe('failed');
    expect(p.error).toMatch(words);
    expect(render.calls.length).toBeLessThanOrEqual(1);
    expect(await fs.readdir(tmp)).toEqual([]);
  }
});

test('the plan\'s storage: a pack that does not fit is refused, and nothing is left behind', async () => {
  const owner = kit().owner.id;
  for (const bytes of [1000, 2_500_000]) {   // not even the whole track fits; the zip does not fit
    const deps = setup({ room: async () => ({ bytes, error: 'Your files use 2 GB of the 2 GB Pro gives each person.', code: 'storage_limit' }) });
    const slug = await track(owner, `Room ${bytes}`);
    await requestPack(owner, slug);
    await drain(deps);
    expect((await packView(owner, slug)).pack).toMatchObject({ status: 'failed', code: 'pack_room', error: expect.stringMatching(/Your files use/) });
    expect(await fs.readdir(tmp)).toEqual([]);
    expect(await kit().store.listExports(owner, slug)).toEqual([]);
    expect((await fs.readdir(await kit().store.exportsDir(owner, slug)).catch(() => [])).length).toBe(0);
  }
});

// A pack that would not fit fails with plain words and leaves nothing behind.
test('disk room: every open pack\'s worst case is counted, before the first run and again before the zip', async () => {
  const owner = kit().owner.id;
  const worst = packWorstBytes(3, config.maxSeconds);
  expect(worst).toBe(2 * 5 * (180 * 48000 * 6 + 44) + 180 * 48000 * 8);
  // room for one pack's worst case, but another pack is open too: refused before any render
  let free = worst + 10;
  const render = worker();
  const deps = setup({ render, statfs: async () => ({ bavail: free, bsize: 1 }) });
  const slug = await track(owner, 'Room for one');
  await requestPack(owner, slug);
  const other = await ensureUser(kit().db, 'other-pack@localhost');
  const otherSlug = await track(other.id, 'Other open pack');
  const otherTrack = (await kit().db.query('select id from projects where owner_id = $1 and slug = $2', [other.id, otherSlug])).rows[0].id as string;
  await kit().db.query(
    `insert into part_packs (id, owner_id, project_id, version_id, code, status, steps, plan) select 'pk_otheropen01', $1, $2, 'v', 'x', 'running', 6, plan from part_packs limit 1`,
    [other.id, otherTrack]);
  await drain(deps);
  expect((await packView(owner, slug)).pack).toMatchObject({ status: 'failed', code: 'pack_space', error: 'There is not enough room on our server for a parts pack right now. Ask for it again in a few minutes.' });
  expect(render.calls).toHaveLength(0);
  expect(await fs.readdir(tmp)).toEqual([]);
  await kit().db.query(`delete from part_packs where id = 'pk_otheropen01'`);
  // room at the start, gone before the zip (another use of the disk filled it meanwhile): refused at the zip, nothing kept
  free = 1e12;
  let reads = 0;
  const deps2 = setup({ render: worker(), statfs: async () => { reads += 1; return { bavail: reads > 1 ? 1000 : free, bsize: 1 }; } });
  const slug2 = await track(owner, 'Room gone');
  await requestPack(owner, slug2);
  await drain(deps2);
  expect(reads).toBe(2);
  expect((await packView(owner, slug2)).pack).toMatchObject({ status: 'failed', code: 'pack_space' });
  expect(await fs.readdir(tmp)).toEqual([]);
  expect(await kit().store.listExports(owner, slug2)).toEqual([]);
});

test('the pack goes with its track: trashed while it is made, nothing lands; deleted for good, its rows and files go', async () => {
  const db = kit().db;
  const deps = setup();
  const owner = kit().owner.id;
  // trashed between two runs
  const a = await track(owner, 'Going');
  await requestPack(owner, a);
  await runOnce(db, partsJobHandlers(deps), { maxAttempts: 2, backoffMs: () => 0 });
  expect((await fs.readdir(tmp)).length).toBe(1);
  await kit().store.remove(owner, a);
  await drain(deps);
  const row = (await db.query('select status, error_code from part_packs')).rows[0];
  expect(row).toEqual({ status: 'failed', error_code: 'pack_gone' });
  expect(await fs.readdir(tmp)).toEqual([]);
  await expect(packView(owner, a)).rejects.toThrow(/not found/);
  // a finished pack: in the trash it stays with the track (and comes back with it), deleted for good it is gone
  const b = await track(owner, 'Kept');
  await requestPack(owner, b);
  await drain(deps);
  const zip = await kit().store.exportPath(owner, b, 'kept-parts.zip');
  expect((await fs.stat(zip)).isFile()).toBe(true);
  const { id: uuid } = await kit().store.info(owner, b);
  await kit().store.remove(owner, b);
  await kit().store.deleteForever(owner, uuid);
  await expect(fs.stat(zip)).rejects.toThrow();
  expect((await db.query('select count(*)::int as n from part_packs where project_id = $1', [uuid])).rows[0].n).toBe(0);
  expect((await db.query('select count(*)::int as n from exports where project_id = $1', [uuid])).rows[0].n).toBe(0);
});

test('stopping a pack in the works: its files go, the run in hand lands nothing, and the person can ask again', async () => {
  const db = kit().db;
  const deps = setup();
  const owner = kit().owner.id;
  const slug = await track();
  await requestPack(owner, slug);
  await runOnce(db, partsJobHandlers(deps), { maxAttempts: 2, backoffMs: () => 0 });
  await deletePack(owner, slug);
  expect(await fs.readdir(tmp)).toEqual([]);
  await drain(deps);
  expect((await packView(owner, slug)).pack).toMatchObject({ status: 'failed', code: 'pack_cancelled' });
  expect(await kit().store.listExports(owner, slug)).toEqual([]);
  expect((await requestPack(owner, slug)).pack!.status).toBe('queued');
});

test('kept by the plan\'s rules: a pack older than Free\'s retention goes with the other downloads (after a downgrade)', async () => {
  const db = kit().db;
  const deps = setup();
  const user = await createUser(db, 'was-pro@example.com');
  const slug = await track(user, 'Old');
  await requestPack(user, slug);
  await drain(deps);
  const zip = await kit().store.exportPath(user, slug, 'old-parts.zip');
  const old = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
  await fs.utimes(zip, old, old);
  await kit().store.listExports(user, slug);
  expect(await expireExports(db, kit().store)).toBe(1);
  await expect(fs.stat(zip)).rejects.toThrow();
  expect((await packView(user, slug)).pack).toBeNull();
});

test('a worker that stops mid-run hands the run back: the next worker makes the same pack', async () => {
  const db = kit().db;
  const stopAt = { n: 3 };
  const ac = new AbortController();
  const render = worker({ fail: (_r, n) => { if (n === stopAt.n) { ac.abort(); return new Error('aborted'); } return null; } });
  const deps = setup({ render });
  const owner = kit().owner.id;
  const slug = await track();
  await requestPack(owner, slug);
  const handlers = partsJobHandlers(deps);
  for (let i = 0; i < 5 && !ac.signal.aborted; i++) await runOnce(db, handlers, { maxAttempts: 2, backoffMs: () => 0, signal: ac.signal, onError: () => {} });
  expect((await packView(owner, slug)).pack).toMatchObject({ status: 'running', step: 2 });
  stopAt.n = -1;
  await drain(deps);   // the other colour
  const view = await packView(owner, slug);
  expect(view.pack!.status).toBe('done');
  expect((await readZip(await kit().store.exportPath(owner, slug, view.pack!.file!))).map((m) => m.name)).toEqual(view.files.map((f) => f.file));
});

test('a busy render worker: the pack waits its turn with no try spent, however often it is busy, and is then made', async () => {
  const db = kit().db;
  const busy = { on: true };
  const alerts: string[] = [];
  const deps = setup({ render: worker({ fail: () => (busy.on ? new RenderServiceError('busy with another render', 'busy') : null) }), alert: async (m: string) => { alerts.push(m); } });
  const owner = kit().owner.id;
  const slug = await track();
  await requestPack(owner, slug);
  for (let i = 0; i < 5; i++) {
    await drain(deps);
    const waiting = (await db.query(`select run_after > now() + interval '2 seconds' as later from jobs where kind = $1 and done_at is null`, [PARTS_JOB])).rows;
    expect(waiting).toEqual([{ later: true }]);   // one run, later: not a second copy, not a tight loop
    await db.query('update jobs set run_after = now() where kind = $1 and done_at is null', [PARTS_JOB]);
  }
  expect((await packView(owner, slug)).pack).toMatchObject({ status: 'running', step: 0 });
  expect(alerts).toEqual([]);
  busy.on = false;
  await drain(deps);
  expect((await packView(owner, slug)).pack!.status).toBe('done');
});
