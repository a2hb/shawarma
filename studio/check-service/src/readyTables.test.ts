// The game table's ready tables (app/src/table/ready): every scene is checked as a track is, and as it plays on the
// table: four strengths that differ, and 20 minutes that do not come round the same (shared/src/band.ts).
import { afterAll, expect, test } from 'vitest';
import { findScenes, openingStrength, partKey, PHRASE, phraseLikeness, phrasePrint, playNote, sceneProgram, seedOf, STRENGTHS, surveyBand, type Note } from '@shawarma/shared';
import { inspect } from './inspect';
import { stopSandbox } from './sandbox';
import { evaluateHeadless, onsets } from './sandbox/core.mjs';
import { READY } from '../../app/src/table/ready';

afterAll(() => stopSandbox());
const report: string[] = [];
afterAll(() => { if (process.env.TABLE_REPORT) console.log(report.join('\n')); });

for (const t of READY) {
  test(`ready table "${t.id}": clean with the hosted sounds, a scene for each entry`, async () => {
    const r = await inspect(t.code, { packs: 'hosted' });
    expect(r.ok, r.error).toBe(true);
    expect(r.issues.filter((i) => i.kind !== 'truncated')).toEqual([]);
    const scenes = findScenes(t.code);
    expect(scenes).toHaveLength(t.scenes.length);
    expect(scenes.every((s) => s.cpm && s.opens)).toBe(true);
    // the scenes of a table differ: in tempo, and in how hard they open
    expect(new Set(scenes.map((s) => s.cpm)).size).toBeGreaterThanOrEqual(5);
    expect(new Set(scenes.map(openingStrength)).size).toBeGreaterThanOrEqual(2);
  }, 60_000);

  for (const s of findScenes(t.code)) {
    test(`ready table "${t.id}", scene "${s.name}": four strengths, and 20 minutes that do not come round the same`, async () => {
      const { pattern } = await evaluateHeadless(sceneProgram(t.code, s));
      const bars = Math.ceil((20 * s.cpm!) / 8) * 8;
      const notes: Note[] = onsets(pattern, 0, bars, Date.now() + 60_000).haps
        .map((h: any) => ({ bar: h.whole.begin.valueOf(), len: h.whole.end.valueOf() - h.whole.begin.valueOf(), value: h.value }));
      const band = surveyBand(notes.filter((n) => n.bar < 16), seedOf(`${t.id}/${s.index}`));
      expect(band.marked).toBe(true);
      const parts = STRENGTHS.map((x) => new Set(notes.filter((n) => playNote(n, band, x).length).map((n) => partKey(n.value))).size);
      const count = STRENGTHS.map((x) => notes.flatMap((n) => playNote(n, band, x)).length / bars);
      // each step up brings at least one part, and more notes
      for (let i = 1; i < 4; i++) { expect(parts[i], `${s.name}: strength ${i + 1} brings a part`).toBeGreaterThan(parts[i - 1]); expect(count[i]).toBeGreaterThan(count[i - 1]); }
      const at = openingStrength(s);
      const played = notes.flatMap((n) => playNote(n, band, at));
      const prints = Array.from({ length: bars / PHRASE }, (_, p) => phrasePrint(played, p));
      const next = prints.slice(1).map((p, i) => phraseLikeness(prints[i], p));
      const firstBack = prints.findIndex((p, i) => prints.indexOf(p) < i);
      const minutes = (p: number) => ((p * PHRASE) / s.cpm!).toFixed(1);
      report.push(`${t.id.padEnd(11)} ${s.name.padEnd(20)} parts ${parts.join('/')}  notes a bar ${count.map((c) => c.toFixed(0)).join('/')}  phrases ${prints.length}  different ${new Set(prints).size}  first exact return ${firstBack < 0 ? 'none in 20 min' : `${minutes(firstBack)} min`}  alike next to each other: mean ${(next.reduce((a, b) => a + b, 0) / next.length).toFixed(2)} max ${Math.max(...next).toFixed(2)}`);
      expect(Math.max(...next)).toBeLessThan(1);
      expect(new Set(prints).size / prints.length).toBeGreaterThan(0.85);
    }, 90_000);
  }
}
