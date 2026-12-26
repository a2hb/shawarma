// The example the assistant is shown for a game table (server/src/ai/tableNote.ts) is a good one: clean with the
// hosted sounds, and on the table every step of strength brings a part.
import { afterAll, expect, test } from 'vitest';
import { findScenes, openingStrength, partKey, playNote, sceneProgram, STRENGTHS, surveyBand, type Note } from '@shawarma/shared';
import { TABLE_EXAMPLE } from '../../../server/src/ai/tableNote';
import { inspect } from './inspect';
import { stopSandbox } from './sandbox';
import { evaluateHeadless, onsets } from './sandbox/core.mjs';

afterAll(() => stopSandbox());
test('the example in the board note passes the checks and has four strengths in each scene', async () => {
  const r = await inspect(TABLE_EXAMPLE, { packs: 'hosted' });
  expect(r.ok, r.error).toBe(true);
  expect(r.issues.filter((i) => i.kind !== 'truncated')).toEqual([]);
  const scenes = findScenes(TABLE_EXAMPLE);
  expect(scenes.map((s) => [s.name, s.cpm, openingStrength(s)])).toEqual([['Road', 22, 2], ['Fight', 36, 3]]);
  for (const s of scenes) {
    const { pattern } = await evaluateHeadless(sceneProgram(TABLE_EXAMPLE, s));
    const notes: Note[] = onsets(pattern, 0, 32, Date.now() + 60_000).haps.map((h: any) => ({ bar: h.whole.begin.valueOf(), len: h.whole.end.valueOf() - h.whole.begin.valueOf(), value: h.value }));
    const band = surveyBand(notes.filter((n) => n.bar < 16), 1);
    const parts = STRENGTHS.map((x) => new Set(notes.filter((n) => playNote(n, band, x).length).map((n) => partKey(n.value))).size);
    for (let i = 1; i < 4; i++) expect(parts[i], `${s.name} at ${i + 1}`).toBeGreaterThan(parts[i - 1]);
  }
}, 90_000);
