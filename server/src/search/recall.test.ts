// Runs the labelled queries (eval/search-queries.json) against the real check service the test run starts
// (globalSetup: shipped reference, no network, no model, no paid calls) and fails when recall@5 drops below the
// floor. Raise the floor when search gets better; never lower it quietly.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { reference } from '../check/client';
import { formatReport, loadQueries, referenceQueries, runReferenceEval } from './eval';
import { expandQuery } from './synonyms';

const QUERIES = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../eval/search-queries.json');
/** recall@5 with the synonyms: 0.905 (38 of 42); without them it was 0.714 (30 of 42). */
export const RECALL_AT_5_FLOOR = 0.88;

const top = async (q: string, n = 5) => (await reference(expandQuery(q), { limit: n })).map((h) => h.ref);

test('recall@5 on the labelled queries stays above the floor', async () => {
  const queries = referenceQueries(await loadQueries(QUERIES));
  const s = await runReferenceEval(queries);
  expect(s.recallAt5, formatReport(s, queries, true)).toBeGreaterThanOrEqual(RECALL_AT_5_FLOOR);
});

test('plain words find the function: echo, muffled, rumble, arpeggiate, filter sweep, staccato', async () => {
  expect(await top('echo that keeps repeating with feedback')).toEqual(expect.arrayContaining([expect.stringMatching(/^function:delay|#delay$/)]));
  expect(await top('cut the high frequencies so it sounds muffled')).toContain('function:lpf');
  expect(await top('remove the low rumble from the bass')).toContain('function:hpf');
  expect(await top('arpeggiate the notes of a chord')).toContain('function:arp');
  expect((await top('slowly sweep the filter cutoff up and down')).some((r) => /lfo|continuous-changes|function:sine/.test(r))).toBe(true);
  expect((await top('shorter, staccato notes')).some((r) => r === 'function:clip' || r === 'function:legato')).toBe(true);
});

test('expanding a query keeps the words and adds each synonym once', () => {
  expect(expandQuery('muffled, muffled pad')).toBe('muffled, muffled pad lpf lowpass cutoff');
  expect(expandQuery('a plain query')).toBe('a plain query');
});
