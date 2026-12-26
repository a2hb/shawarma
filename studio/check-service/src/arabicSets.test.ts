// The Arabic game sets (app/src/projects/sets): held to what their names say. Clean code, one melody in every scene
// (shared likeness.ts), every note in the maqam (quarter tones too), the drum's strokes where the rhythm has them.
import { afterAll, expect, test } from 'vitest';
import { checkMaqam, findScenes, gameScenes, maqamOf, type NoteRow, RHYTHMS, sceneProgram, setLikeness, STRENGTHS, playNote, surveyBand, seedOf, partKey, type Note } from '@shawarma/shared';
import { ARABIC_SETS, setCode } from '../../app/src/projects/sets';
import { inspect } from './inspect';
import { stopSandbox } from './sandbox';
import { evaluateHeadless, onsets } from './sandbox/core.mjs';

afterAll(() => stopSandbox());

const read = async (code: string, from: number, to: number) => {
  const { pattern } = await evaluateHeadless(code);
  return onsets(pattern, from, to, Date.now() + 60_000).haps.map((h: any) => ({ begin: h.whole.begin.valueOf() as number, end: h.whole.end.valueOf() as number, value: h.value }));
};

for (const s of ARABIC_SETS) {
  test(`${s.id}: clean, five scenes, win and lose once, in both languages`, async () => {
    for (const lang of ['en', 'ar'] as const) {
      const code = setCode(s, lang);
      const r = await inspect(code, { packs: 'hosted' });
      expect(r.ok, r.error).toBe(true);
      expect(r.issues.filter((i) => i.kind !== 'truncated')).toEqual([]);
      const scenes = findScenes(code);
      expect(scenes).toHaveLength(5);
      expect(gameScenes(code).map((x) => Boolean(x.once))).toEqual([false, false, false, true, true]);
      if (lang === 'ar') expect(scenes.map((x) => x.name).join('')).not.toMatch(/[a-z]/i);
    }
  }, 60_000);

  test(`${s.id}: every note is in maqam ${s.maqam}, and its quarter tones are there`, async () => {
    const haps = await read(s.code, 0, 28);
    const events = haps.filter((h) => h.value.note !== undefined).map((h) => ({ note: h.value.note, sound: h.value.s, begin: h.begin, end: h.end }));
    const c = checkMaqam(events, s.maqam);
    expect(c.notes).toBeGreaterThan(200);
    expect(c.outside).toEqual([]);
    const m = maqamOf(s.maqam)!;
    const steps = new Set(events.map((e) => (((Number(e.note) - m.tonic) % 12) + 12) % 12));
    for (const q of m.notes.map((n) => n.step).filter((x) => !Number.isInteger(x))) expect(steps, `${s.maqam} has ${q}`).toContain(q);
  }, 60_000);

  test(`${s.id}: the level's drum plays its rhythm`, async () => {
    const level = findScenes(s.code)[1];
    const want = s.rhythm.split(' ');
    const drum = (await read(sceneProgram(s.code, level), 0, 1)).filter((h) => /darbuka_(doum|tek)$/.test(h.value.s));
    const got = want.map((_, i) => { const h = drum.find((x) => Math.abs(x.begin * want.length - i) < 1e-6); return h ? (h.value.s.endsWith('doum') ? 'D' : 'T') : '-'; });
    expect(got.join(' ')).toBe(s.rhythm);
    expect(drum).toHaveLength(want.filter((x) => x !== '-').length);
  }, 60_000);

  test(`${s.id}: one melody in every scene`, async () => {
    const rows = await Promise.all(findScenes(s.code).map(async (x) => (await read(s.code, x.startCycle, x.startCycle + x.cycles))
      .map((h): NoteRow => [h.begin, h.end, h.value.note === undefined ? null : Number(h.value.note), h.value.s, 0.8])));
    expect(Math.min(...setLikeness(rows))).toBeGreaterThanOrEqual(0.75);
  }, 60_000);

  test(`${s.id}: each strength of the menu, the level and the boss brings a part`, async () => {
    for (const x of findScenes(s.code).slice(0, 3)) {
      const notes: Note[] = (await read(sceneProgram(s.code, x), 0, 16)).map((h) => ({ bar: h.begin, len: h.end - h.begin, value: h.value }));
      const band = surveyBand(notes, seedOf(s.id));
      const parts = STRENGTHS.map((k) => new Set(notes.filter((n) => playNote(n, band, k).length).map((n) => partKey(n.value))).size);
      for (let i = 1; i < 4; i++) expect(parts[i], `${x.name}: ${parts.join('/')}`).toBeGreaterThanOrEqual(parts[i - 1]);
      expect(parts[3]).toBeGreaterThan(parts[0]);
    }
  }, 60_000);
}

test('the names say what the shared list of rhythms says, where it has them', () => {
  const strokes = (id: string) => RHYTHMS.find((r) => r.id === id)!.pattern.split(' ').map((x) => (x === '~' ? '-' : x.endsWith('doum') ? 'D' : 'T')).join(' ');
  expect(ARABIC_SETS.find((s) => s.id === 'set-market')!.rhythm).toBe(strokes('maqsum'));
  expect(ARABIC_SETS.find((s) => s.id === 'set-battle')!.rhythm).toBe(strokes('saidi'));
});
