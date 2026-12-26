// They reuse the daily track's machine (daily/machine.ts): the same model path and maker, the same checks, the same
// judge (quality/passesQuality.ts). A track that passes belongs to its page or pack; a page with LIBRARY_MIN_TRACKS
// of them and a pack with all its loops are published by themselves (publishReady). One that does not pass is stored
// as dropped with the reason, and its slot is made again. The admin can take a track, a page or a pack off; the
// machine never puts back what was taken off (library/store.ts).
//
// Run from the hourly scan (email/jobs.ts), after the daily track. The rules, all in this file:
//   switch  library: off unless SHAWARMA_LIBRARY=on; loops: off unless SHAWARMA_LOOP_PACK=on. Off: nothing is read,
//           written or spent, run after run.
//   number  up to <MACHINE>_PER_DAY candidates a UTC day (model turns started, whatever became of them).
//   money   the visitors' cheap path (daily/machine.ts trackMaker), booked as the `machine` cost kind, each machine on
//           its own visitor_id (LIBRARY_VISITOR_ID, LOOP_VISITOR_ID). Inside its own day's money (<MACHINE>_USD,
//           default DAY_CAP_USD): each turn's most (HOLD) is claimed in machine_runs before it starts, under the row's
//           lock, so two servers never pass the day's number or money. Inside the machines' month budget
//           (machines/budget.ts, $50) and the backstop over everyone not paying.
//   what    library: the next page of the list (studio/shared/src/library.ts) with a moment that has no
//           passed track, its first such moment. loops: this month's pack (its theme), its first loop with none.
//           One passed track per slot (a unique index): a slot made twice at once keeps the first.
//   checks  the daily track's (it plays, no unknown sound, no silent part, not nearly the same as one before, loud
//           enough when rendered), plus the licence rule (library: no voice; loops: only sounds no credit is due for,
//           LOOP_SOUND_REFUSED) and, for a loop: rendered as it repeats (2 rounds of its bars, the second kept, so a
//           note that rings over the end is heard at the start, as when it plays on repeat), between LOOP_MIN_SEC and
//           LOOP_MAX_SEC long, and its last and first samples join cleanly (joinCheck). The loop's WAV is kept in the
//           file store for the zip. No render worker: the machine is held off (nothing would hear what it makes).
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  dailyDayOf, libraryArabicPicks, LIBRARY_PAGES, LIBRARY_SLOTS, LIBRARY_SOUND_REFUSED, LOOP_SLOTS, LOOP_SOUND_REFUSED, packMonthOf, themeOf, type ArabicPicks, type InspectReport, type Lang,
} from '@shawarma/shared';
import type { AlertSender } from '../alerts';
import { inspect } from '../check/client';
import { tx, type Db, type Queryable } from '../db';
import { arabicCheckAs, checkTrack, clashOf, HOLD, STALE_HOLD_MINUTES, type MachineRunOptions, newDailyId, shapeOf, similarity, SIMILAR_MAX, type ArabicCheck, type Listen, type MakeTrack, type RateHeard } from '../daily/machine';
import { alertOnce, alertOver } from '../email/comeback';
import type { FileStore } from '../files';
import { f32ToWav24, normaliseGain, NORMALISE_DB } from '../http/exports';
import { log } from '../log';
import { setting, SETTINGS } from '../appSettings/store';
import { overMonthCap } from '../machines/budget';
import { BY_CHECKS, judge, reasonLine, type QualityChecks, type QualityGate } from '../quality/passesQuality';
import type { RenderFn } from '../render';
import { LibraryError, publishPack, publishPage, unpublishedPacksReady, unpublishedPagesReady } from './store';

export type MachineKind = 'library' | 'loop';
export const LIBRARY_VISITOR_ID = 'library-pages';
export const LOOP_VISITOR_ID = 'loop-pack';
export const VISITOR_IDS: Record<MachineKind, string> = { library: LIBRARY_VISITOR_ID, loop: LOOP_VISITOR_ID };
export const DAY_CAP_USD: number = SETTINGS.libraryUsd.default;
export const LOOP_MIN_SEC = 4;
export const LOOP_MAX_SEC = 30;
/** How many earlier candidates of the same kind a new one is compared with. */
export const LOOK_BACK = 60;
/** The loop's WAVs and the packs' zips in the file store. */
export const loopFileKey = (id: string) => `machines/loops/${id}.wav`;
export const packFileKey = (month: string) => `machines/packs/${month}.zip`;

export interface MachineConfig { on: boolean; perDay: number; capUsd: number }

/** The library machine's switch and bounds: Admin, Settings, else SHAWARMA_LIBRARY(_PER_DAY, _USD) as before. */
export const libraryConfig = (env: NodeJS.ProcessEnv = process.env): MachineConfig =>
  ({ on: setting('library', env), perDay: setting('libraryPerDay', env), capUsd: setting('libraryUsd', env) });
/** The loop pack machine's switch and bounds: Admin, Settings, else SHAWARMA_LOOP_PACK(_PER_DAY, _USD) as before. */
export const loopConfig = (env: NodeJS.ProcessEnv = process.env): MachineConfig =>
  ({ on: setting('loopPack', env), perDay: Math.min(setting('loopPackPerDay', env), LOOP_SLOTS), capUsd: setting('loopPackUsd', env) });

/** The words the model gets before a library request. */
export const LIBRARY_PREFACE = "This is Shawarma's library track for a public page, made with no person waiting. Write one complete instrumental track "
  + 'for the request below from scratch: finished-sounding, with a clear groove and a melody, built only from the built-in sounds, no voices, '
  + 'with two to four sections in arrange(), about 20 to 60 seconds long. Make it in one go and keep your words to one short sentence.';
/** The words the model gets before a loop request (its bars and tempo follow the request). */
export const LOOP_PREFACE = "This is one loop of Shawarma's monthly loop pack, made with no person waiting. Write one loop for the request below: "
  + 'set the tempo with setcpm(BPM / 4) so one cycle is one bar, no arrange(), no intro and no ending: every part repeats exactly every N cycles '
  + '(N is given). Use only the synths (sine, square, triangle, sawtooth, noise), the 808 and 909 kits, darbuka, riq, oud, bongo, conga, '
  + 'marimba, harp, kalimba and glockenspiel. No ney, no piano, no gm_ sounds, no voices. Keep your words to one short sentence.';
export const loopRequest = (request: string, bars: number, bpm: number) => `${request} (N = ${bars} bars at ${bpm} BPM)`;

// ---- the checks of a machine track ---------------------------------------------------------------------------------

/** What is measured of a machine's track (quality/passesQuality.ts judges it). */
export type MachineChecks = QualityChecks & { licence: { ok: boolean; refused?: string[] } };

/**
 * The seam of a loop: interleaved float32 frames (`channels` of them) that will play on repeat. The jump from the last
 * frame to the first must be no bigger than the biggest step between neighbouring frames near the seam, plus a little
 * (0.02, about a soft click's size): then the end flows into the start as the music flows anywhere else.
 */
export function joinCheck(pcm: Float32Array, channels: number): { ok: boolean; jump: number; step: number } {
  const frames = Math.floor(pcm.length / channels);
  if (frames < 4) return { ok: false, jump: 1, step: 0 };
  const at = (f: number, ch: number) => (Number.isFinite(pcm[f * channels + ch]) ? pcm[f * channels + ch] : 0);
  let jump = 0;
  let step = 0;
  const near = Math.min(64, Math.floor(frames / 2));
  for (let ch = 0; ch < channels; ch++) {
    jump = Math.max(jump, Math.abs(at(0, ch) - at(frames - 1, ch)));
    for (let i = 1; i < near; i++) {
      step = Math.max(step, Math.abs(at(i, ch) - at(i - 1, ch)), Math.abs(at(frames - i, ch) - at(frames - 1 - i, ch)));
    }
  }
  const r = (x: number) => Math.round(x * 1e4) / 1e4;
  return { ok: jump <= step + 0.02, jump: r(jump), step: r(step) };
}

/** A loop played as it repeats: the second of two rounds of `bars` cycles, as float32 frames, with its rate. */
export type RenderLoop = (code: string, bars: number, signal?: AbortSignal) => Promise<{ pcm: Float32Array; channels: number; sampleRate: number; seconds: number; cps: number; missing: string[] }>;

/** The render worker as a RenderLoop (60 s of audio at most: two rounds of the longest loop). */
export function loopRenderer(render: RenderFn): RenderLoop {
  return async (code, bars, signal) => {
    const parts: Buffer[] = [];
    let size = 0;
    const s = await render({ code, cycles: bars * 2, maxSeconds: LOOP_MAX_SEC * 2, timeoutMs: 120_000 }, {
      onPcm: (b) => { size += b.length; if (size > 64e6) throw new Error('the loop is too long'); parts.push(Buffer.from(b)); },
      ...(signal ? { signal } : {}),
    });
    const all = Buffer.concat(parts);
    const floats = new Float32Array(all.buffer, all.byteOffset, Math.floor(all.length / 4));
    const channels = 2;
    const total = Math.floor(floats.length / channels);
    const round = Math.round((bars / s.cps) * s.sampleRate);
    const start = Math.min(round, total);
    const end = Math.min(total, start + round);
    return { pcm: floats.slice(start * channels, end * channels), channels, sampleRate: s.sampleRate, seconds: (end - start) / s.sampleRate, cps: s.cps, missing: s.missing };
  };
}

const BAD_ISSUES = new Set(['eval_error', 'unknown_sound', 'multiple_arrange']);
const SILENT_ISSUES = new Set(['no_events', 'empty_section']);

/** The licence rule: the sounds the code uses that the kind may not. */
const refusedSounds = (report: InspectReport | null, rule: RegExp) => (report?.sounds ?? []).filter((x) => rule.test(x));

/** A loop's checks, and its WAV (24-bit, normalised) when they all pass. `wav` is written only then. */
export async function checkLoop(code: string, bars: number, d: { inspect: (code: string) => Promise<InspectReport>; renderLoop: RenderLoop; signal?: AbortSignal; wavTo: (frames: Float32Array, channels: number, sampleRate: number, peak: number) => Promise<number> }):
  Promise<{ checks: Omit<MachineChecks, 'similar'>; seconds: number | null; cps: number | null; bytes: number | null }> {
  let report: InspectReport | null = null;
  let why = '';
  try { report = await d.inspect(code); } catch (e) { why = (e as Error).message || 'the check did not run'; }
  const bad = report?.issues.find((i) => BAD_ISSUES.has(i.kind));
  const plays = Boolean(report?.ok) && !bad;
  const refused = refusedSounds(report, LOOP_SOUND_REFUSED);
  const checks: Omit<MachineChecks, 'similar'> = {
    code: plays ? { ok: true } : { ok: false, why: (bad?.message ?? report?.error ?? why ?? 'does not play').slice(0, 160) },
    length: { ok: false, seconds: null },
    silence: { ok: plays && Boolean(report?.sectionEventCounts.length) && report!.sectionEventCounts.every((n) => n > 0) && !report!.issues.some((i) => SILENT_ISSUES.has(i.kind)) },
    render: { ok: null }, loudness: { ok: null },
    clash: clashOf(report),
    licence: refused.length ? { ok: false, refused: refused.slice(0, 5) } : { ok: true },
    join: { ok: false, jump: 1, step: 0 },
  };
  if (!plays || refused.length || !checks.silence.ok) return { checks, seconds: null, cps: null, bytes: null };
  try {
    const heard = await d.renderLoop(code, bars, d.signal);
    let peak = 0;
    for (const x of heard.pcm) if (Number.isFinite(x) && Math.abs(x) > peak) peak = Math.abs(x);
    const peakDb = peak > 0 ? Math.round(20 * Math.log10(peak) * 10) / 10 : -Infinity;
    const seconds = Math.round(heard.seconds * 1000) / 1000;
    checks.render = heard.missing.length ? { ok: false, why: `missing sounds: ${heard.missing.slice(0, 3).join(', ')}` } : { ok: heard.seconds > 0 };
    checks.loudness = { ok: Number.isFinite(peakDb) && peakDb > -40, ...(Number.isFinite(peakDb) ? { peakDb } : {}) };
    checks.length = { ok: seconds >= LOOP_MIN_SEC && seconds <= LOOP_MAX_SEC, seconds: Math.round(seconds) };
    checks.join = joinCheck(heard.pcm, heard.channels);
    const ok = checks.render.ok && checks.loudness.ok && checks.length.ok && checks.join.ok;
    const bytes = ok ? await d.wavTo(heard.pcm, heard.channels, heard.sampleRate, peak) : null;
    return { checks, seconds, cps: heard.cps, bytes };
  } catch (e) {
    checks.render = { ok: false, why: ((e as Error).message || 'render failed').slice(0, 160) };
    return { checks, seconds: null, cps: null, bytes: null };
  }
}

// ---- the run -------------------------------------------------------------------------------------------------------

export interface MachineDeps {
  db: Db;
  kind: MachineKind;
  config: MachineConfig;
  make: MakeTrack;
  files: FileStore;
  now?: () => Date;
  inspect?: (code: string) => Promise<InspectReport>;
  /** Library: the render worker's listen (absent: the library machine is held off). */
  listen?: Listen | null;
  /** Library: the rating of what was heard (tests). */
  rate?: RateHeard;
  /** Loops: the render worker (absent: the loop machine is held off). */
  renderLoop?: RenderLoop | null;
  alert?: AlertSender;
  /** The judge (tests); default: quality/passesQuality.ts. */
  passes?: QualityGate;
  /** Loops: what the pack's note says (the site's address, the Terms' sentence). Absent: no pack is published. */
  pack?: { publicUrl: string; useLine: string };
  /** Library: the note check of an Arabic track (tests); default: the check service. */
  arabicCheck?: ArabicCheck;
}

export interface MachineRunResult { made: number; kept: number; dropped: number; paused?: 'off' | 'no_render' | 'budget' | 'month_cap' | 'done' }

/** One slot to fill: where, which, the words it is made from. */
interface Want { target: string; slot: number; requestEn: string; requestAr: string; title: Record<Lang, string>; bars?: number; bpm?: number; arabic?: ArabicPicks | null }

/** The slots that have a waiting or passed candidate, per target. */
async function filled(db: Queryable, kind: MachineKind): Promise<Map<string, Set<number>>> {
  const rows = (await db.query<{ target: string; slot: number }>(
    `select target, slot from machine_tracks where kind = $1 and state in ('waiting', 'passed')`, [kind])).rows;
  const m = new Map<string, Set<number>>();
  for (const r of rows) { if (!m.has(r.target)) m.set(r.target, new Set()); m.get(r.target)!.add(r.slot); }
  return m;
}

/** The next slot the machine fills, or null when every slot has a waiting or passed candidate. */
export async function nextWant(db: Queryable, kind: MachineKind, now: Date, skip: ReadonlySet<string> = new Set()): Promise<Want | null> {
  const have = await filled(db, kind);
  if (kind === 'library') {
    for (const p of LIBRARY_PAGES) {
      for (let slot = 0; slot < LIBRARY_SLOTS; slot++) {
        if (have.get(p.id)?.has(slot) || skip.has(`${p.id}:${slot}`)) continue;
        const en = p.words.en.tracks[slot];
        const ar = p.words.ar.tracks[slot];
        // an Arabic page's track: Arabic mode's picks (shared/machineArabic.ts), the same hint a person's request gets
        return { target: p.id, slot, requestEn: en.request, requestAr: ar.request, title: { en: en.name, ar: ar.name }, arabic: libraryArabicPicks(p.id, en.request) };
      }
    }
    return null;
  }
  // an earlier month that ended with fewer than 8 loops (and was never published) is filled first, so it can still be
  // published; then this month. A month with a pack row (published, or taken off after) is never filled again.
  const month = packMonthOf(now);
  const open = (await db.query<{ month: string }>(
    `select t.target as month from machine_tracks t where t.kind = 'loop' and t.target < $1
       and not exists (select 1 from loop_packs p where p.month = t.target) group by t.target order by t.target`, [month])).rows.map((r) => r.month);
  const current = (await db.query('select 1 from loop_packs where month = $1', [month])).rowCount ? [] : [month];
  for (const m of [...open, ...current]) {
    const theme = themeOf(m);
    for (let slot = 0; slot < LOOP_SLOTS; slot++) {
      if (have.get(m)?.has(slot) || skip.has(`${m}:${slot}`)) continue;
      const en = theme.words.en.loops[slot];
      const ar = theme.words.ar.loops[slot];
      return { target: m, slot, requestEn: en.request, requestAr: ar.request, title: { en: en.name, ar: ar.name }, bars: theme.bars[slot], bpm: theme.bpm };
    }
  }
  return null;
}

const PAUSE_WORDS: Record<MachineKind, Record<'budget' | 'month_cap' | 'no_render', string>> = {
  library: {
    budget: "The library machine stopped for today: the day's budget for everyone not paying is used up.",
    month_cap: "The library machine stopped until the next month: the machines together used up their month's budget (admin, Machines).",
    no_render: 'The library machine is on but this server has no render worker (RENDER_SERVICE_URL and RENDER_KEY): nothing can hear a track before it is public, so none is made.',
  },
  loop: {
    budget: "The loop pack machine stopped for today: the day's budget for everyone not paying is used up.",
    month_cap: "The loop pack machine stopped until the next month: the machines together used up their month's budget (admin, Machines).",
    no_render: 'SHAWARMA_LOOP_PACK is on but this server has no render worker (RENDER_SERVICE_URL and RENDER_KEY): a loop must be rendered to check its seam, so no loop is made.',
  },
};

/**
 * One run: makes today's candidates if they are not made yet. Safe to run from two servers at once and every hour:
 * the day's number and money are claimed in the database before each turn. `signal`: the worker is stopping.
 */
export async function runMachine(d: MachineDeps, o: MachineRunOptions = {}): Promise<MachineRunResult> {
  const out: MachineRunResult = { made: 0, kept: 0, dropped: 0 };
  // off: nothing is read and nothing is written
  if (!d.config.on) return { ...out, paused: 'off' };
  const { db, kind } = d;
  const now = d.now?.() ?? new Date();
  const day = dailyDayOf(now);
  const key = (p: string) => `${kind}:${p}`;
  const pause = async (p: 'budget' | 'month_cap' | 'no_render') => {
    const words = PAUSE_WORDS[kind][p];
    const told = await alertOnce(db, key(p), words, async () => d.alert?.(words, { title: kind === 'library' ? 'Library machine paused' : 'Loop pack machine paused' }));
    if (told) log.warn('machine paused', { machine: kind, why: p });
    return { ...out, paused: p };
  };
  if (kind === 'loop' ? !d.renderLoop : !d.listen) return pause('no_render');
  await alertOver(db, key('no_render'));
  await settleWaiting(d, now, o);
  await publishReady(d, now);
  if (!(await nextWant(db, kind, now))) return { ...out, paused: 'done' };
  await db.query('insert into machine_runs (machine, day) values ($1, $2) on conflict (machine, day) do nothing', [kind, day]);
  // holds a dead process left behind (claimed, never released): given back (daily/machine.ts STALE_HOLD_MINUTES)
  await db.query(`update machine_runs set held_usd = 0, updated_at = now() where machine = $1 and held_usd > 0 and updated_at < now() - make_interval(mins => $2)`, [kind, STALE_HOLD_MINUTES]);

  let backstop = false;
  let monthCap = false;
  const tried = new Set<string>();
  for (let k = 0; k < d.config.perDay && !o.signal?.aborted && !o.timeUp?.(); k++) {
    const want = await nextWant(db, kind, now, tried);
    if (!want) break;
    if (await overMonthCap(db, now, HOLD)) { monthCap = true; break; }
    // the turn's room, claimed under the day's row lock: never more turns or money than the day's, across servers
    const claim = await db.query(
      `update machine_runs set attempts = attempts + 1, held_usd = held_usd + $3, updated_at = now()
       where machine = $1 and day = $2 and attempts < $4 and spent_usd + held_usd + $3 <= $5 returning attempts`,
      [kind, day, HOLD, d.config.perDay, d.config.capUsd]);
    if (!claim.rowCount) break;
    out.made += 1;
    tried.add(`${want.target}:${want.slot}`);
    let made: Awaited<ReturnType<MakeTrack>> = { code: null, costUsd: 0, why: 'not made' };
    try {
      made = await d.make(want.bars ? loopRequest(want.requestEn, want.bars, want.bpm!) : want.requestEn, o.signal, want.arabic ? { arabic: want.arabic } : undefined);
    } finally {
      await db.query('update machine_runs set spent_usd = spent_usd + $3, held_usd = greatest(0, held_usd - $4), updated_at = now() where machine = $1 and day = $2', [kind, day, made.costUsd, HOLD]);
    }
    if (made.why?.startsWith('budget')) backstop = true;
    const why = made.code ? await consider(d, want, made.code, made.costUsd, day, o.signal) : made.why ?? 'no track';
    if (why === null) out.kept += 1;
    else {
      out.dropped += 1;
      log.info('machine candidate dropped', { machine: kind, target: want.target, slot: want.slot, why });
    }
    await db.query(`update machine_runs set ${why === null ? 'kept = kept + 1' : 'dropped = dropped + 1'} where machine = $1 and day = $2`, [kind, day]);
  }
  if (out.kept) await publishReady(d, now);
  if (backstop) return pause('budget');
  await alertOver(db, key('budget'));
  if (monthCap) return pause('month_cap');
  await alertOver(db, key('month_cap'));
  if (out.made) log.info('machine run', { machine: kind, ...out });
  return out.made ? out : { ...out, paused: 'done' };
}

type Examined = { checks: Omit<MachineChecks, 'similar'>; loop: { seconds: number | null; cps: number | null; bytes: number | null } };

/** Measures a candidate. A loop that is sound leaves its WAV in the file store under `id`. */
async function examine(d: MachineDeps, id: string, code: string, bars: number | undefined, arabic: ArabicPicks | null | undefined, signal?: AbortSignal): Promise<Examined> {
  const run = d.inspect ?? ((c: string) => inspect(c, { user: VISITOR_IDS[d.kind] }));
  if (d.kind === 'library') {
    let report: InspectReport | null = null;
    const once = async (c: string) => (report ??= await run(c));
    const base = await checkTrack(code, { inspect: once, listen: d.listen ?? null, rate: d.rate, ...(signal ? { signal } : {}) });
    const refused = refusedSounds(report, LIBRARY_SOUND_REFUSED);
    const checks: Omit<MachineChecks, 'similar'> = { ...base, licence: refused.length ? { ok: false, refused: refused.slice(0, 5) } : { ok: true } };
    // Arabic mode: the note check, only for a track that is sound otherwise
    if (arabic && checks.code.ok && checks.length.ok && checks.silence.ok && checks.render.ok && checks.loudness.ok && checks.licence.ok) {
      checks.arabic = await (d.arabicCheck ?? arabicCheckAs(VISITOR_IDS.library))(code, arabic);
    }
    return { checks, loop: { seconds: null, cps: null, bytes: null } };
  }
  const r = await checkLoop(code, bars!, {
    inspect: run, renderLoop: d.renderLoop!, ...(signal ? { signal } : {}),
    wavTo: async (frames, channels, sampleRate, peak) => {
      const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'shawarma-loop-'));
      try {
        const pcm = path.join(tmp, 'loop.f32');
        await fs.writeFile(pcm, Buffer.from(frames.buffer, frames.byteOffset, frames.byteLength));
        const dst = d.files.path(loopFileKey(id));
        await fs.mkdir(path.dirname(dst), { recursive: true });
        const part = `${dst}.part`;
        await f32ToWav24(pcm, part, { channels, sampleRate, gain: normaliseGain(peak, NORMALISE_DB) });
        await fs.rename(part, dst);
        return (await fs.stat(dst)).size;
      } finally { await fs.rm(tmp, { recursive: true, force: true }); }
    },
  });
  return { checks: r.checks, loop: { seconds: r.seconds, cps: r.cps, bytes: r.bytes } };
}

/** How like the kind's recent tracks a shape is (never compared with itself, nor with dropped ones). */
async function nearest(q: Queryable, kind: MachineKind, shape: string, self: string): Promise<MachineChecks['similar']> {
  const recent = (await q.query<{ shape: string; title_en: string }>(
    `select shape, title_en from machine_tracks where kind = $1 and state in ('passed', 'taken_down') and id <> $3 order by created_at desc limit $2`, [kind, LOOK_BACK, self])).rows;
  let best = { score: 0, to: undefined as string | undefined };
  for (const r of recent) {
    const s = similarity(shape, r.shape);
    if (s > best.score) best = { score: s, to: r.title_en };
  }
  return { ok: best.score < SIMILAR_MAX, score: Math.round(best.score * 100) / 100, ...(best.to ? { to: best.to } : {}) };
}

/** The verdict in the database, passed or dropped with the reason. Answers the reason, or null. A dropped loop's WAV is deleted. */
async function settle(d: MachineDeps, id: string, code: string, x: Examined, write: (q: Queryable, state: 'passed' | 'rejected', why: string | null, checks: MachineChecks, shape: string) => Promise<boolean>): Promise<string | null> {
  const shape = shapeOf(code);
  const checks: MachineChecks = { ...x.checks, similar: await nearest(d.db, d.kind, shape, id) };
  const verdict = await judge(d.passes, { kind: d.kind, code, checks });
  let why = verdict.ok ? (d.kind === 'loop' && !x.loop.bytes ? 'Its audio file was not made' : null) : reasonLine(verdict);
  why = await tx(d.db, async (c) => {
    // one at a time, so two candidates made at once on two servers are compared with each other too
    await c.query(`select pg_advisory_xact_lock(hashtext('machine-track-queue'))`);
    let reason = why;
    if (reason === null) {
      checks.similar = await nearest(c, d.kind, shape, id);
      if (!checks.similar.ok) reason = 'It is nearly the same as another track';
    }
    if (await write(c, reason === null ? 'passed' : 'rejected', reason, checks, shape)) return reason;
    return reason ?? 'its place was filled meanwhile';
  });
  if (why !== null && d.kind === 'loop') await d.files.remove(loopFileKey(id)).catch(() => undefined);
  return why;
}

const bpmOf = (cps: number | null) => (cps ? Math.round(cps * 240 * 100) / 100 : null);

/** Checks a new candidate and stores it, passed or dropped; null when it passed, else why not. */
async function consider(d: MachineDeps, want: Want, code: string, costUsd: number, day: string, signal?: AbortSignal): Promise<string | null> {
  const id = newDailyId();
  const x = await examine(d, id, code, want.bars, want.arabic, signal);
  const at = d.now?.() ?? new Date();
  const insert = async (c: Queryable, state: 'waiting' | 'passed' | 'rejected', why: string | null, checks: object, shape: string) => {
    const file = state === 'passed' && x.loop.bytes ? loopFileKey(id) : null;
    // the slot was filled meanwhile (another server): this one is dropped
    return Boolean((await c.query(
      `insert into machine_tracks (id, kind, target, slot, request_en, request_ar, title_en, title_ar, code, shape, checks, cost_usd, made_on, seconds, bpm, file_key, file_bytes, state, reason, decided_by, decided_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)
       on conflict (kind, target, slot) where state in ('waiting', 'passed') do nothing`,
      [id, d.kind, want.target, want.slot, want.requestEn, want.requestAr, want.title.en, want.title.ar, code, shape, JSON.stringify(checks), costUsd, day,
        x.loop.seconds, bpmOf(x.loop.cps), file, file ? x.loop.bytes : null, state, why, state === 'waiting' ? null : BY_CHECKS, state === 'waiting' ? null : at])).rowCount);
  };
  if (signal?.aborted) {
    // the server is stopping: the checks were cut short and say nothing. Kept undecided; the next run checks it (settleWaiting)
    await insert(d.db, 'waiting', null, x.checks, shapeOf(code));
    if (x.loop.bytes) await d.files.remove(loopFileKey(id)).catch(() => undefined);
    return 'the server is stopping: checked again at the next run';
  }
  return settle(d, id, code, x, insert);
}

/** Undecided candidates (when they waited for a person, or cut short by a stop): checked and decided like a new one. */
async function settleWaiting(d: MachineDeps, at: Date, { signal, timeUp }: MachineRunOptions): Promise<void> {
  const rows = (await d.db.query<{ id: string; target: string; slot: number; code: string; request_en: string }>(
    `select id, target, slot, code, request_en from machine_tracks where kind = $1 and state = 'waiting' order by created_at limit 20`, [d.kind])).rows;
  for (const r of rows) {
    if (signal?.aborted || timeUp?.()) return;
    const x = await examine(d, r.id, r.code, d.kind === 'loop' ? themeOf(r.target).bars[r.slot] : undefined, d.kind === 'library' ? libraryArabicPicks(r.target, r.request_en) : null, signal);
    if (signal?.aborted) return;   // a check cut short says nothing about the track
    const why = await settle(d, r.id, r.code, x, async (c, state, reason, checks, shape) => {
      const file = state === 'passed' && x.loop.bytes ? loopFileKey(r.id) : null;
      return Boolean((await c.query(
        `update machine_tracks set state = $2, reason = $3, decided_by = $4, decided_at = $5, checks = $6, shape = $7, seconds = coalesce($8, seconds), bpm = coalesce($9, bpm), file_key = $10, file_bytes = $11
         where id = $1 and state = 'waiting'`,
        [r.id, state, reason, BY_CHECKS, at, JSON.stringify(checks), shape, x.loop.seconds, bpmOf(x.loop.cps), file, file ? x.loop.bytes : null])).rowCount);
    });
    log.info('machine track decided', { machine: d.kind, id: r.id, passed: why === null, ...(why ? { why } : {}) });
  }
}

/** Publishes what is complete: a page with enough passed tracks, a pack with all its loops. Never one that was taken off before. */
async function publishReady(d: MachineDeps, now: Date): Promise<void> {
  if (d.kind === 'library') {
    for (const id of await unpublishedPagesReady(d.db)) {
      await publishPage(d.db, id, BY_CHECKS, now);
      log.info('library page published', { page: id });
    }
    return;
  }
  if (!d.pack) return;
  for (const month of await unpublishedPacksReady(d.db)) {
    try {
      await publishPack(d.db, d.files, month, BY_CHECKS, now, d.pack);
      log.info('loop pack published', { month });
    } catch (e) {
      if (!(e instanceof LibraryError)) throw e;
      log.warn('loop pack not published', { month, why: e.message });
    }
  }
}

/** What a machine spent: today and this calendar month (UTC), from the cost ledger. */
export async function machineSpend(db: Queryable, kind: MachineKind, now: Date): Promise<{ todayUsd: number; monthUsd: number }> {
  const dayStart = new Date(`${dailyDayOf(now)}T00:00:00Z`);
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const r = (await db.query<{ today: number; month: number }>(
    `select coalesce(sum(cost_usd) filter (where created_at >= $1), 0)::float8 as today, coalesce(sum(cost_usd), 0)::float8 as month
     from usage_events where audience = 'machine' and visitor_id = $3 and created_at >= $2 and created_at <= $4`,
    [dayStart, monthStart, VISITOR_IDS[kind], now])).rows[0];
  return { todayUsd: r.today, monthUsd: r.month };
}
