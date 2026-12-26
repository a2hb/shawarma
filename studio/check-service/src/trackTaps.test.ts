// The tap controls (shared/src/trackTaps.ts) on real tracks: what a tap says it does is what plays, and nothing else
// moves. Every offered control of the ready tracks, the templates and the pages' tracks is tapped and evaluated here.
// SHAWARMA_TAPS_CORPUS=<folder of JSON files with a "code" field>: the same over generated tracks (not in the repo).
import fs from 'node:fs';
import path from 'node:path';
import { applyTap, isPitchedSound, trackControls, type TrackTap } from '@shawarma/shared';
import { describe, expect, test } from 'vitest';
import { evaluateHeadless, onsets } from './sandbox/core.mjs';
import { inspect } from './inspect';
import { TEMPLATES } from '../../app/src/projects/templates';
import { MADE_SONGS } from '../../app/src/landing/made/pages';
import { TOOL_SONGS } from '../../app/src/landing/made/tools';

const BARS = 24;
const HITS = /^(?:sbd|sh|tom|gm_(?:taiko_drum|melodic_tom|synth_drum|woodblock|agogo|reverse_cymbal))$/;
const NAMES: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const pitch = (v: any): number | null => {
  if (typeof v?.note === 'number') return v.note;
  const m = /^([a-g])([#sbf]*)(-?\d+)?$/i.exec(String(v?.note ?? ''));
  return m ? NAMES[m[1].toLowerCase()] + [...m[2]].reduce((a, x) => a + (x === '#' || x === 's' ? 1 : -1), 0) + 12 * (Number(m[3] ?? 3) + 1) : null;
};
interface Heard { at: number; end: number; sound: string; pitch: number | null; rest: string; level: number }
async function hear(code: string): Promise<{ cps: number; notes: Heard[] }> {
  const r: any = await evaluateHeadless(code);
  const haps = r.pattern.queryArc(0, BARS).filter((h: any) => h.hasOnset());
  const notes = haps.map((h: any) => {
    const { note: _n, s, postgain, bank, gain, ...rest } = h.value;
    const sound = `${bank ? `${bank}_` : ''}${s ?? 'triangle'}`;
    return { at: Number(h.whole.begin), end: Number(h.whole.end), sound, pitch: pitch(h.value), level: postgain ?? 1, rest: JSON.stringify([gain, rest]) };
  });
  return { cps: r.cps, notes: notes.sort((a: Heard, b: Heard) => a.at - b.at || a.sound.localeCompare(b.sound) || (a.pitch ?? 0) - (b.pitch ?? 0) || a.rest.localeCompare(b.rest) || a.end - b.end) };
}
const plays = (h: Heard) => isPitchedSound(h.sound) && !HITS.test(h.sound);

interface Tally { tracks: number; tempo: number; key: number; parts: number; mute: number; level: number; swap: number }
/** Taps every offered control of `code` and compares what plays. Returns what is wrong, one line each. */
async function check(code: string, tally: Tally, everySound: boolean): Promise<string[]> {
  const wrong: string[] = [];
  const c = trackControls(code);
  const was = await hear(code);
  tally.tracks++;
  const tapped = async (tap: TrackTap) => { const next = applyTap(code, tap); if (next === null) { wrong.push(`${JSON.stringify(tap)}: offered but not applied`); return null; } try { return { next, now: await hear(next) }; } catch (e) { wrong.push(`${JSON.stringify(tap)}: ${(e as Error).message}`); return null; } };
  const same = (a: Heard[], b: Heard[]) => a.length === b.length && a.every((x, i) => x.at === b[i].at && x.sound === b[i].sound && x.pitch === b[i].pitch && x.rest === b[i].rest);

  if (c.tempo) {
    tally.tempo++;
    const r = await tapped({ kind: 'tempo', bpm: 95 });
    if (r && Math.abs(r.now.cps * 240 - 95) > 0.1) wrong.push(`tempo: plays ${r.now.cps * 240}`);
    if (r && !same(was.notes, r.now.notes)) wrong.push('tempo: the notes changed');
  }
  if (c.key) {
    tally.key++;
    const to = c.key.at + 2 > c.key.max ? c.key.at - 2 : c.key.at + 2;
    const r = await tapped({ kind: 'key', at: to });
    if (r) {
      const d = to - c.key.at;
      if (r.now.notes.length !== was.notes.length) wrong.push(`key: ${was.notes.length} notes became ${r.now.notes.length}`);
      else for (const [i, a] of was.notes.entries()) {
        const b = r.now.notes[i];
        const want = a.pitch === null ? null : a.pitch + (plays(a) ? d : 0);
        if (a.at !== b.at || a.sound !== b.sound || (want === null ? b.pitch !== null : b.pitch === null || Math.abs(b.pitch - want) > 1e-6)) { wrong.push(`key: ${a.sound} ${a.pitch} at ${a.at} became ${b.sound} ${b.pitch}`); break; }
      }
      if (applyTap(r.next, { kind: 'key', at: c.key.at }) !== code) wrong.push('key: going back is not the same code');
    }
  }
  for (const p of c.parts) {
    tally.parts++;
    if (p.canMute && !p.muted && c.parts.length > 1) {
      tally.mute++;
      const r = await tapped({ kind: 'mute', part: p.id, on: true });
      if (r) {
        if (r.now.notes.length >= was.notes.length && was.notes.length && !unheard(code, p.id)) wrong.push(`mute ${p.id}: nothing went quiet`);
        if (applyTap(r.next, { kind: 'mute', part: p.id, on: false }) !== code) wrong.push(`mute ${p.id}: going back is not the same code`);
      }
    }
    if (p.level) {
      tally.level++;
      const r = await tapped({ kind: 'level', part: p.id, at: 60 });
      if (r) {
        if (!same(was.notes, r.now.notes)) wrong.push(`level ${p.id}: more than the level changed`);
        if (!r.now.notes.some((n) => n.level === 0.6) && !unheard(code, p.id)) wrong.push(`level ${p.id}: nothing got softer`);
        if (applyTap(r.next, { kind: 'level', part: p.id, at: 100 }) !== code) wrong.push(`level ${p.id}: going back is not the same code`);
      }
    }
    if (p.swap) {
      tally.swap++;
      const others = p.swap.options.filter((o) => o !== p.swap!.current);
      for (const to of everySound ? others : others.slice(0, 2).concat(others.slice(-1))) {
        const r = await tapped({ kind: 'sound', part: p.id, to });
        if (!r) continue;
        if (r.now.notes.length !== was.notes.length) wrong.push(`sound ${p.id} -> ${to}: ${was.notes.length} notes became ${r.now.notes.length}`);
        if (trackControls(r.next).parts.find((x) => x.id === p.id)?.swap?.current !== to) wrong.push(`sound ${p.id} -> ${to}: the part does not say so`);
      }
    }
  }
  return wrong;
}
/** A part that the first bars never play (it comes in later, or no section names it). */
const quiet = new Map<string, boolean>();
let audible: (id: string) => boolean = () => true;
const unheard = (_code: string, id: string) => !audible(id);
async function checkTrack(code: string, tally: Tally, everySound = false): Promise<string[]> {
  quiet.clear();
  const was = await hear(code);
  for (const p of trackControls(code).parts) {
    const off = applyTap(code, { kind: 'level', part: p.id, at: 50 }) ?? applyTap(code, { kind: 'mute', part: p.id, on: true });
    const now = off && await hear(off);
    quiet.set(p.id, !now || (now.notes.length === was.notes.length && !now.notes.some((n) => n.level === 0.5)));
  }
  // a part silent in these bars says nothing here; it must be one no early section plays
  audible = (id) => !quiet.get(id);
  return check(code, tally, everySound);
}
const zero = (): Tally => ({ tracks: 0, tempo: 0, key: 0, parts: 0, mute: 0, level: 0, swap: 0 });

const TRACKS = [
  ...TEMPLATES.map((t) => ({ id: `template ${t.id}`, code: t.code })),
  ...[...MADE_SONGS.map((m) => ({ id: `made ${m.id}`, code: m.code })), ...TOOL_SONGS.map((t) => ({ id: `tool ${t.key}`, code: t.code }))],
];
describe('the tracks of the app and the site', () => {
  const tally = zero();
  for (const t of TRACKS) test(t.id, async () => { expect(await checkTrack(t.code, tally, true)).toEqual([]); }, 60_000);
  test('most of them offer every control', () => {
    if (process.env.SHAWARMA_TAPS_CORPUS) console.log('app tracks', tally);
    expect(tally.tempo / tally.tracks).toBeGreaterThan(0.9);
    expect(tally.key / tally.tracks).toBeGreaterThan(0.7);
    expect(tally.mute / tally.parts).toBeGreaterThan(0.9);
    expect(tally.level / tally.parts).toBeGreaterThan(0.8);
  });
});

test('quarter tones and maqam steps stay as they are in another key', async () => {
  const code = 'const t = note("<62 63.5 65 67 69 70.5 72 74>*2").s("oud")\nconst d = s("darbuka_doum darbuka_tek")\nstack(t, d)';
  const steps = (r: { notes: Heard[] }) => r.notes.filter((n) => n.sound === 'oud').map((n) => n.pitch!).map((p, i, all) => p - all[0]);
  const up = applyTap(code, { kind: 'key', at: 3 })!;
  expect(steps(await hear(up))).toEqual(steps(await hear(code)));
  expect((await hear(up)).notes.find((n) => n.sound === 'oud')!.pitch).toBe(65);
});

test('sharps written with an s, and names with no octave, move by the same steps', async () => {
  const code = 'stack(note("cs3 fs3 b c").s("piano"), s("bd*4"))';
  const pitches = async (c: string) => (await hear(c)).notes.filter((n) => n.sound === 'piano').slice(0, 4).map((n) => n.pitch);
  expect(await pitches(code)).toEqual([49, 54, 59, 48]);
  expect(await pitches(applyTap(code, { kind: 'key', at: 1 })!)).toEqual([50, 55, 60, 49]);
});

test('every sound on offer is one the site has', async () => {
  const names = new Set<string>();
  for (const src of ['note("c2").s("sine")', 'note("c4").s("piano")', 'note("[c4,e4]").s("piano")']) for (const name of ['bass', 'lead', 'chords']) {
    const p = trackControls(`const ${name} = ${src}\nconst d = s("bd")\nstack(${name}, d)`).parts[0];
    for (const o of p.swap!.options) names.add(o);
  }
  const hits = applyTap('const d = s("bd sd rim cp hh oh lt mt ht cr")\nconst b = note("c2").s("sine")\nstack(d, b)', { kind: 'sound', part: 'const:d', to: 'hand' })!;
  const r = await inspect(`stack(${[...names].map((n) => `note("c3").s("${n}")`).join(', ')})\n`, { packs: 'hosted' });
  expect(r.issues).toEqual([]);
  expect((await inspect(hits, { packs: 'hosted' })).issues).toEqual([]);
});

const corpus = process.env.SHAWARMA_TAPS_CORPUS;
test.skipIf(!corpus)('generated tracks', async () => {
  const codes = new Set<string>();
  const take = (o: unknown): void => { if (Array.isArray(o)) o.forEach(take); else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) if (k === 'code' && typeof v === 'string') codes.add(v); else take(v); };
  const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(path.join(dir, f.name)) : f.name.endsWith('.json') ? [path.join(dir, f.name)] : []));
  for (const f of files(corpus!)) { try { take(JSON.parse(fs.readFileSync(f, 'utf8'))); } catch { /* not a run's file */ } }
  const tally = zero();
  let broken = 0;
  const wrong: string[] = [];
  const noKey: string[] = [];
  for (const code of codes) {
    try { await hear(code); } catch { broken++; continue; }
    const w = await checkTrack(code, tally);
    if (w.length) wrong.push(`${w.join(' | ')}\n${code}`);
    if (!trackControls(code).key) noKey.push(code);
  }
  console.log('generated tracks', { codes: codes.size, broken, wrong: wrong.length, ...tally });
  if (process.env.SHAWARMA_TAPS_OUT) fs.writeFileSync(process.env.SHAWARMA_TAPS_OUT, JSON.stringify({ wrong, noKey }, null, 1));
  expect(wrong).toEqual([]);
}, 3_600_000);
