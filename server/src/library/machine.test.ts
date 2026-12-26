// The library machine and the loop pack machine: the switches, the day's number and money claimed in the database,
// the month's budget for all the machines, one candidate per slot, the licence rule, a loop's seam rule and its WAV,
// the zip, and that complete pages and packs publish by themselves.
import { beforeEach, expect, test } from 'vitest';
import { LIBRARY_PAGES, LOOP_SLOTS, themeOf, type ArabicPicks, type InspectReport } from '@shawarma/shared';
import { HOLD, type Listen, type MakeTrack } from '../daily/machine';
import { useKit } from '../testkit';
import {
  checkLoop, DAY_CAP_USD, joinCheck, libraryConfig, LIBRARY_VISITOR_ID, loopConfig, loopFileKey, loopRequest, LOOP_VISITOR_ID, nextWant,
  runMachine, type MachineDeps, type RenderLoop,
} from './machine';
import { crc32, makeZip, readZip } from './zip';

const kit = useKit();
beforeEach(async () => { await kit().db.query('delete from comeback_mail_alerts'); });

const NOW = new Date('2026-11-10T06:00:00Z');
const report = (over: Partial<InspectReport> = {}): InspectReport => ({
  ok: true, map: { cps: 0.5, totalCycles: 16, durationSec: 32, sections: [] }, checkedCycles: 16, issues: [], sectionEventCounts: [12, 30], sounds: ['bd', 'oud'], ...over,
});
const loopReport = (sounds = ['bd', 'sine']): InspectReport => ({ ok: true, map: null, checkedCycles: 8, issues: [], sectionEventCounts: [40], sounds });
/** Distinct codes, so the near-duplicate rule keeps them all. */
const codes = Array.from({ length: 12 }, (_, i) => `setcpm(2${i % 10})\nconst p${'abcdefghijkl'[i]} = s("bd ~ sd ~").bank("808")\nconst q = note("${'cdefgab'[i % 7]}3").s("${['sine', 'square', 'triangle', 'sawtooth'][i % 4]}").lpf(${400 + i})\n${['stack', 'cat', 'seq'][i % 3]}(p${'abcdefghijkl'[i]}, q).${['fast', 'slow', 'gain', 'room'][i % 4]}(1)\nsilence_${'abcdefghijkl'[i]}_${i}`);
function maker(cost = 0.004) {
  const calls: string[] = [];
  const make: MakeTrack = async (request) => { calls.push(request); return { code: codes[(calls.length - 1) % codes.length], costUsd: cost }; };
  return { make, calls };
}
/** A render of a smooth sine that repeats exactly: its seam joins. */
const smooth: RenderLoop = async (_code, bars) => {
  const sampleRate = 8000;
  const seconds = bars * 2.5;
  const frames = Math.round(seconds * sampleRate);
  const pcm = new Float32Array(frames * 2);
  for (let f = 0; f < frames; f++) { const v = 0.5 * Math.sin((2 * Math.PI * 100 * f) / sampleRate); pcm[f * 2] = v; pcm[f * 2 + 1] = v; }
  return { pcm, channels: 2, sampleRate, seconds, cps: 0.4, missing: [] };
};
/** The render worker's answer for a track that sounds right. */
const heard: Listen = async () => ({
  peak: 0.5, seconds: 32, missing: [],
});
const PACK = { publicUrl: 'http://localhost:5173', useLine: 'use them' };
const libDeps = (over: Partial<MachineDeps> = {}): MachineDeps => ({
  db: kit().db, kind: 'library', config: { on: true, perDay: 2, capUsd: DAY_CAP_USD }, make: maker().make, files: kit().files, now: () => NOW,
  inspect: async () => report(), listen: heard, rate: async () => ({ scores: { fit: null, harmony: 10, rhythm: 10, arrangement: 9, mix: 9, loop: null, variety: 9, technical: 10 }, total: 9.4, blocking: [], reasons: [], judged: false }), arabicCheck: async (_code, picks) => ({ picks, used: null, check: { notes: 20, outside: [], complete: true } }), ...over,
});
const loopDeps = (over: Partial<MachineDeps> = {}): MachineDeps => ({
  db: kit().db, kind: 'loop', config: { on: true, perDay: 3, capUsd: DAY_CAP_USD }, make: maker().make, files: kit().files, now: () => NOW,
  inspect: async () => loopReport(), renderLoop: smooth, pack: PACK, ...over,
});
const tracks = async () => (await kit().db.query<{ id: string; kind: string; target: string; slot: number; state: string; reason: string | null; checks: any; file_key: string | null; file_bytes: string | null; seconds: string | null; bpm: string | null }>(
  'select id, kind, target, slot, state, reason, checks, file_key, file_bytes, seconds, bpm from machine_tracks order by created_at')).rows;

test('the switches: off unless exactly "on"; the day\'s number and money have defaults and bounds', () => {
  expect(libraryConfig({})).toEqual({ on: false, perDay: 2, capUsd: 0.15 });
  expect(loopConfig({})).toEqual({ on: false, perDay: 3, capUsd: 0.15 });
  expect(libraryConfig({ SHAWARMA_LIBRARY: 'yes' }).on).toBe(false);
  expect(libraryConfig({ SHAWARMA_LIBRARY: ' On ' }).on).toBe(true);
  expect(loopConfig({ SHAWARMA_LOOP_PACK: 'on', SHAWARMA_LOOP_PACK_PER_DAY: '99', SHAWARMA_LOOP_PACK_USD: '9' })).toEqual({ on: true, perDay: LOOP_SLOTS, capUsd: 2 });
  expect(libraryConfig({ SHAWARMA_LIBRARY_PER_DAY: 'x', SHAWARMA_LIBRARY_USD: '-1' })).toMatchObject({ perDay: 2, capUsd: 0.15 });
});

test('switch off: nothing is made, read, written or spent, run after run (both machines)', async () => {
  const m = maker();
  for (let i = 0; i < 3; i++) {
    expect(await runMachine(libDeps({ config: { on: false, perDay: 2, capUsd: 1 }, make: m.make }))).toMatchObject({ made: 0, paused: 'off' });
    expect(await runMachine(loopDeps({ config: { on: false, perDay: 2, capUsd: 1 }, make: m.make }))).toMatchObject({ made: 0, paused: 'off' });
  }
  expect(m.calls).toEqual([]);
  for (const t of ['machine_tracks', 'machine_runs', 'comeback_mail_alerts', 'usage_events', 'library_pages', 'loop_packs']) expect((await kit().db.query(`select 1 from ${t}`)).rowCount, t).toBe(0);
});

test('library: the first page\'s moments in order, each passed by the checks; a second run that day makes none; the day\'s money is claimed', async () => {
  const m = maker();
  expect(await runMachine(libDeps({ make: m.make }))).toMatchObject({ made: 2, kept: 2, dropped: 0 });
  const page = LIBRARY_PAGES[0];
  expect(m.calls).toEqual([page.words.en.tracks[0].request, page.words.en.tracks[1].request]);
  const list = await tracks();
  expect(list.map((x) => [x.kind, x.target, x.slot, x.state])).toEqual([['library', page.id, 0, 'passed'], ['library', page.id, 1, 'passed']]);
  expect(list[0].checks).toMatchObject({ code: { ok: true }, licence: { ok: true }, similar: { ok: true } });
  expect((await runMachine(libDeps({ make: m.make }))).made).toBe(0);
  const run = (await kit().db.query(`select * from machine_runs where machine = 'library'`)).rows[0];
  expect(run).toMatchObject({ attempts: 2, kept: 2 });
  expect(Number(run.held_usd)).toBe(0);
  expect(Number(run.spent_usd)).toBeCloseTo(0.008, 6);
  // the next day: the page's last two moments, then the next page
  const next = await runMachine(libDeps({ make: m.make, now: () => new Date('2026-11-11T06:00:00Z'), config: { on: true, perDay: 3, capUsd: 1 } }));
  expect(next.kept).toBe(3);
  expect((await tracks()).slice(2).map((x) => [x.target, x.slot])).toEqual([[page.id, 2], [page.id, 3], [LIBRARY_PAGES[1].id, 0]]);
});

test('the day\'s money: no turn whose hold would pass the cap; the month\'s budget for all machines stops every turn', async () => {
  // each turn costs its whole hold: the second would pass the day's money
  const m = maker(HOLD);
  const r = await runMachine(libDeps({ make: m.make, config: { on: true, perDay: 5, capUsd: HOLD * 1.5 } }));
  expect(r.made).toBe(1);
  // the machines spent the month's $50 already: nothing new, and the operator hears once
  await kit().db.query(`insert into usage_events (user_id, project_id, model, input_tokens, output_tokens, cost_usd, created_at, audience, visitor_id)
    values (null, null, 'claude-haiku-5-5', 1, 1, 50, $1, 'machine', 'daily-track')`, [new Date('2026-11-02T00:00:00Z')]);
  const alerts: string[] = [];
  const capped = await runMachine(loopDeps({ make: m.make, alert: async (w) => { alerts.push(w); } }));
  expect(capped).toMatchObject({ made: 0, paused: 'month_cap' });
  await runMachine(loopDeps({ make: m.make, alert: async (w) => { alerts.push(w); } }));
  expect(alerts).toHaveLength(1);
  expect(alerts[0]).toContain("month's budget");
  expect(m.calls).toHaveLength(1);
});

test('a complete page is published by itself; one the owner took off stays off; the page\'s last track joins it', async () => {
  const m = maker();
  const pages = async () => (await kit().db.query<{ page_id: string; published_by: string; off: boolean }>('select page_id, published_by, unpublished_at is not null as off from library_pages order by page_id')).rows;
  await runMachine(libDeps({ make: m.make }));
  expect(await pages()).toEqual([]);   // 2 tracks: too few
  await runMachine(libDeps({ make: m.make, now: () => new Date('2026-11-11T06:00:00Z'), config: { on: true, perDay: 1, capUsd: 1 } }));
  expect(await pages()).toEqual([{ page_id: LIBRARY_PAGES[0].id, published_by: 'checks', off: false }]);
  await kit().db.query(`update library_pages set unpublished_at = now(), unpublished_by = 'owner', reason = 'x'`);
  await runMachine(libDeps({ make: m.make, now: () => new Date('2026-11-12T06:00:00Z') }));
  expect(await pages()).toEqual([{ page_id: LIBRARY_PAGES[0].id, published_by: 'checks', off: true }]);
});

test('library: held off with no render worker (nothing would hear a track); the operator hears once', async () => {
  const alerts: string[] = [];
  const m = maker();
  for (let i = 0; i < 2; i++) expect(await runMachine(libDeps({ listen: null, make: m.make, alert: async (w) => { alerts.push(w); } }))).toMatchObject({ made: 0, paused: 'no_render' });
  expect(alerts).toHaveLength(1);
  expect(m.calls).toEqual([]);
});

test('a track left undecided is decided at the next run: a library track, and a loop with its WAV made again or deleted', async () => {
  const old = (id: string, kind: string, target: string, slot: number, code: string, file: string | null) => kit().db.query(
    `insert into machine_tracks (id, kind, target, slot, request_en, request_ar, title_en, title_ar, code, made_on, file_key, file_bytes) values ($1, $2, $3, $4, 'x', 'x', 'x', 'x', $5, '2026-11-01', $6, $7)`, [id, kind, target, slot, code, file, file ? 5 : null]);
  const none = { on: true, perDay: 1, capUsd: 0 };   // the day's money is used: nothing new is made
  await old('old000000001', 'library', LIBRARY_PAGES[1].id, 0, codes[0], null);
  await runMachine(libDeps({ config: none }));
  for (const [id, slot, code] of [['old000000002', 0, codes[1]], ['old000000003', 1, 'broken']] as const) {
    await kit().files.put(loopFileKey(id), Buffer.from('early'));
    await old(id, 'loop', '2026-11', slot, code, loopFileKey(id));
  }
  await runMachine(loopDeps({ config: none, inspect: async (c) => (c === 'broken' ? { ...loopReport(), ok: false, error: 'broken is not defined' } : loopReport()) }));
  const by = Object.fromEntries((await tracks()).map((x) => [x.id, x]));
  expect(by.old000000001).toMatchObject({ state: 'passed', reason: null });
  expect(by.old000000002).toMatchObject({ state: 'passed', file_key: loopFileKey('old000000002') });
  expect((await kit().files.read(loopFileKey('old000000002'))).subarray(0, 4).toString()).toBe('RIFF');
  expect(by.old000000003).toMatchObject({ state: 'rejected', reason: 'It does not play: broken is not defined', file_key: null });
  await expect(kit().files.read(loopFileKey('old000000003'))).rejects.toThrow();
});

test('one candidate per slot: a slot made twice at once keeps the first; a rejected slot is made again', async () => {
  const db = kit().db;
  const page = LIBRARY_PAGES[0];
  await db.query(`insert into machine_tracks (id, kind, target, slot, request_en, request_ar, title_en, title_ar, code, made_on) values ('aaaaaaaaaaaa', 'library', $1, 0, 'x', 'x', 'x', 'x', 'c', '2026-11-10')`, [page.id]);
  await expect(db.query(`insert into machine_tracks (id, kind, target, slot, request_en, request_ar, title_en, title_ar, code, made_on) values ('bbbbbbbbbbbb', 'library', $1, 0, 'x', 'x', 'x', 'x', 'c', '2026-11-10')`, [page.id])).rejects.toThrow();
  expect((await nextWant(db, 'library', NOW))).toMatchObject({ target: page.id, slot: 1 });
  await db.query(`update machine_tracks set state = 'rejected' where id = 'aaaaaaaaaaaa'`);
  expect((await nextWant(db, 'library', NOW))).toMatchObject({ target: page.id, slot: 0 });
});

test('the licence rule: a library track with a voice is dropped; a loop with ney, piano or a General MIDI sound is dropped', async () => {
  expect(await runMachine(libDeps({ inspect: async () => report({ sounds: ['bd', 'voice_words'] }) }))).toMatchObject({ kept: 0, dropped: 2 });
  for (const s of ['ney', 'piano', 'gm_flute']) {
    await kit().db.query('delete from machine_runs');
    expect(await runMachine(loopDeps({ inspect: async () => loopReport(['bd', s]) })), s).toMatchObject({ kept: 0 });
  }
  const all = await tracks();
  expect(all.every((x) => x.state === 'rejected' && x.file_key === null)).toBe(true);
  expect(all[0].reason).toBe('It uses a sound it may not: voice_words');
});

test('loops: this month\'s theme, with its bars and tempo in the request; rendered as they repeat, kept as a WAV in the file store', async () => {
  const m = maker();
  const r = await runMachine(loopDeps({ make: m.make }));
  expect(r).toMatchObject({ made: 3, kept: 3 });
  const theme = themeOf('2026-11');
  expect(m.calls[0]).toBe(loopRequest(theme.words.en.loops[0].request, theme.bars[0], theme.bpm));
  expect(m.calls[0]).toContain('(N = 4 bars at');
  const list = await tracks();
  expect(list.map((x) => [x.target, x.slot])).toEqual([['2026-11', 0], ['2026-11', 1], ['2026-11', 2]]);
  for (const x of list) {
    expect(x.checks).toMatchObject({ licence: { ok: true }, join: { ok: true }, render: { ok: true }, loudness: { ok: true }, length: { ok: true } });
    expect(x.file_key).toBe(loopFileKey(x.id));
    const wav = await kit().files.read(x.file_key!);
    expect(wav.subarray(0, 4).toString()).toBe('RIFF');
    expect(wav.subarray(8, 12).toString()).toBe('WAVE');
    expect(Number(x.file_bytes)).toBe(wav.length);
    expect(Number(x.bpm)).toBe(96);
  }
  expect(Number(list[0].seconds)).toBe(10);
  expect(Number(list[2].seconds)).toBe(20);
});

test('loops: held off with no render worker (the seam must be heard); the operator hears once', async () => {
  const alerts: string[] = [];
  const m = maker();
  expect(await runMachine(loopDeps({ renderLoop: null, make: m.make, alert: async (w) => { alerts.push(w); } }))).toMatchObject({ made: 0, paused: 'no_render' });
  await runMachine(loopDeps({ renderLoop: null, make: m.make, alert: async (w) => { alerts.push(w); } }));
  expect(alerts).toHaveLength(1);
  expect(m.calls).toEqual([]);
});

test('the seam rule: a loop whose end jumps to its start is dropped; no WAV is kept for it', async () => {
  const clicky: RenderLoop = async (code, bars) => {
    const r = await smooth(code, bars);
    // a held note cut at the end: the last frames sit at 0.8 and the first at 0
    for (let f = r.pcm.length / 2 - 100; f < r.pcm.length / 2; f++) { r.pcm[f * 2] = 0.8; r.pcm[f * 2 + 1] = 0.8; }
    r.pcm[0] = 0; r.pcm[1] = 0;
    return r;
  };
  const out = await checkLoop('x', 4, { inspect: async () => loopReport(), renderLoop: clicky, wavTo: async () => { throw new Error('no WAV for a bad seam'); } });
  expect(out.checks.join?.ok).toBe(false);
  expect(out.bytes).toBeNull();
  expect(joinCheck(new Float32Array([0, 0, 0.1, 0.1, 0.2, 0.2, 0.1, 0.1]), 2).ok).toBe(true);
  // too short or too long: dropped
  const short: RenderLoop = async (c, b) => ({ ...(await smooth(c, b)), seconds: 2 });
  expect((await checkLoop('x', 4, { inspect: async () => loopReport(), renderLoop: short, wavTo: async () => 1 })).checks.length.ok).toBe(false);
});

test('the machines\' turns are booked each on its own line (visitor ids)', () => {
  expect(LIBRARY_VISITOR_ID).toBe('library-pages');
  expect(LOOP_VISITOR_ID).toBe('loop-pack');
});

test('the zip: stored entries with their CRC, names checked, read back the same', () => {
  const files = [{ name: '01-dune-drums.wav', data: Buffer.from('RIFF....WAVE') }, { name: 'README.txt', data: Buffer.from('hello\n') }];
  const zip = makeZip(files, new Date('2026-11-10T06:00:00Z'));
  expect(zip.readUInt32LE(0)).toBe(0x04034b50);
  const back = readZip(zip);
  expect(back.map((e) => [e.name, e.size, e.crcOk, e.data.toString()])).toEqual([['01-dune-drums.wav', 12, true, 'RIFF....WAVE'], ['README.txt', 6, true, 'hello\n']]);
  expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
  for (const bad of ['../x.wav', 'a/b.wav', '.hidden.wav', 'x', 'é.wav']) expect(() => makeZip([{ name: bad, data: Buffer.from('') }])).toThrow();
  expect(() => makeZip([files[0], files[0]])).toThrow();
});

test('library, Arabic mode: an Arabic page\'s tracks go with its picks; the note check is kept, and notes outside drop it', async () => {
  const got: (ArabicPicks | null | undefined)[] = [];
  const make: MakeTrack = async (_request, _s, opts) => { got.push(opts?.arabic); return { code: codes[got.length - 1], costUsd: 0.004 }; };
  const seen: ArabicPicks[] = [];
  const r = await runMachine(libDeps({ make, arabicCheck: async (_c, picks) => { seen.push(picks); return { picks, used: { lead: true, rhythm: false }, check: { notes: 20, outside: [4], complete: true } }; } }));
  expect(r).toMatchObject({ made: 2, kept: 0, dropped: 2 });
  // the first page (oud and hand drums for a wedding video, Rast): the walk in has the riq (maqsum); dinner has "no drums"
  expect(LIBRARY_PAGES[0].id).toBe('oud-hand-drums-wedding-video');
  expect(got).toEqual([{ maqam: 'rast', rhythm: 'maqsum', lead: 'oud' }, { maqam: 'rast', lead: 'oud' }]);
  expect(seen).toEqual(got);
  const list = await tracks();
  expect(list.map((x) => [x.state, x.reason])).toEqual([['rejected', 'It has notes outside its maqam'], ['rejected', 'It has notes outside its maqam']]);
  expect(list[0].checks.arabic).toMatchObject({ picks: got[0], check: { outside: [4] } });
});

test('loops: never Arabic mode (the packs hold no credited sound, so no ney), no note check', async () => {
  const got: unknown[] = [];
  const make: MakeTrack = async (_request, _s, opts) => { got.push(opts); return { code: codes[got.length - 1], costUsd: 0.004 }; };
  await runMachine(loopDeps({ make, config: { on: true, perDay: 1, capUsd: DAY_CAP_USD }, arabicCheck: async () => { throw new Error('no check for a loop'); } }));
  expect(got).toEqual([undefined]);
});

test('a machine hold left by a dead process is given back at the next run; a fresh one is kept', async () => {
  await kit().db.query(`insert into machine_runs (machine, day, attempts, held_usd, updated_at) values ('library', '2026-11-09', 1, $1, now() - interval '2 hours'), ('library', '2026-11-10', 0, $1, now() - interval '1 minute'), ('loop', '2026-11-09', 1, $1, now() - interval '2 hours')`, [HOLD]);
  await runMachine(libDeps());
  const held = async (m: string, day: string) => Number((await kit().db.query('select held_usd from machine_runs where machine = $1 and day = $2', [m, day])).rows[0].held_usd);
  expect(await held('library', '2026-11-09')).toBe(0);
  expect(await held('library', '2026-11-10')).toBeCloseTo(HOLD, 6);
  // another machine's rows are its own run's business
  expect(await held('loop', '2026-11-09')).toBeCloseTo(HOLD, 6);
});

test('loops across months: November ends with 5 loops; on 1 December its last 3 are made first, then December\'s; a complete month is published', async () => {
  const m = maker();
  // November: two runs make 5 loops before the month ends
  await runMachine(loopDeps({ make: m.make }));                                                         // slots 0-2
  await runMachine(loopDeps({ make: m.make, now: () => new Date('2026-11-11T06:00:00Z'), config: { on: true, perDay: 2, capUsd: DAY_CAP_USD } }));   // 3-4
  // 1 December: November's 3 missing loops first (with November's theme), not December's
  const dec = () => new Date('2026-12-01T06:00:00Z');
  const r = await runMachine(loopDeps({ make: m.make, now: dec }));
  expect(r).toMatchObject({ made: 3, kept: 3 });
  const nov = themeOf('2026-11');
  expect(m.calls.slice(-3)).toEqual([5, 6, 7].map((s) => loopRequest(nov.words.en.loops[s].request, nov.bars[s], nov.bpm)));
  expect((await tracks()).filter((x) => x.target === '2026-11').map((x) => x.slot).sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  // November is complete: its pack is published by itself
  expect((await kit().db.query('select month, published_by from loop_packs')).rows).toEqual([{ month: '2026-11', published_by: 'checks' }]);
  const r2 = await runMachine(loopDeps({ make: m.make, now: () => new Date('2026-12-02T06:00:00Z') }));
  expect(r2).toMatchObject({ made: 3, kept: 3 });
  expect((await tracks()).filter((x) => x.target === '2026-12').map((x) => x.slot)).toEqual([0, 1, 2]);
  expect(await nextWant(kit().db, 'loop', dec())).toMatchObject({ target: '2026-12', slot: 3 });
});
