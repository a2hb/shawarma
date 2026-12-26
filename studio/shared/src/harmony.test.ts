import { expect, test } from 'vitest';
import { flams, harmonyDrift, harmonyIssues, harmonySync, partPeriod, verticalClashes, type NoteRow } from './harmony.mjs';

const BASS = [50, 50, 53, 45, 43, 45, 46, 50];           // d2 d2 f2 a1 g1 a1 bb1 d2, one note a bar
const LINE = [[57, 62, 64, 65], [64, 64, 64, 64], [65, 67, 69, 67], [65, 65, 64, 62], [67, 65, 64, 62], [61, 61, 62, 62], [58, 57, 61, 64], [62, 62, 62, 62]];
function track(oudSlow = 1, bars = 16): NoteRow[] {
  const rows: NoteRow[] = [];
  for (let b = 0; b < bars; b++) {
    rows.push([b, b + 1, BASS[b % 8] - 12, 'sine']);
    rows.push([b, b + 0.125, null, 'darbuka_doum']);
  }
  // the oud's 8-bar line, stretched by oudSlow (the "slower oud" edit was .slow(2) on the whole part)
  for (let k = 0; k * oudSlow < bars; k++) {
    const bar = LINE[k % 8];
    bar.forEach((m, i) => {
      const t = (k + i / 4) * oudSlow;
      if (t < bars) rows.push([t, t + oudSlow / 4, m - 12, 'oud']);
    });
  }
  return rows;
}
const SECTION = [{ start: 0, cycles: 16, label: 'line' }];

test('a part repeats on its own cycle', () => {
  const rows = track();
  expect(partPeriod(rows, 'sine', 0, 16)).toBe(8);
  expect(partPeriod(rows, 'oud', 0, 16)).toBe(8);
  expect(partPeriod(track(2), 'oud', 0, 16)).toBe(16);
});

test('"slower oud" as .slow(2) on the part: the oud drifts off the shared 8-bar chord cycle', () => {
  const before = harmonySync(track(), SECTION)[0];
  expect(before).toMatchObject({ shared: 8, drifting: [], alignedBars: 16, bars: 16 });
  const after = harmonySync(track(2), SECTION)[0];
  expect(after.shared).toBe(8);
  expect(after.drifting).toEqual(['oud']);
  expect(after.alignedBars).toBeLessThan(4);
  // the edit is what is reported: before -> after drifts; the same code compared with itself does not
  const issues = harmonyDrift(track(), track(2), SECTION);
  expect(issues.map((i) => i.kind)).toEqual(['harmony_drift']);
  expect(issues[0].message).toContain('oud repeats every 16 bars');
  expect(issues[0].message).toContain('8-bar chord cycle');
  expect(issues[0]).toMatchObject({ before: 16 });
  expect(harmonyDrift(track(2), track(2), SECTION)).toEqual([]);
  // the fix the rule asks for: the oud slower inside the same 8-bar cycle (half the notes, each twice as long)
  const slowerInside = track().filter((r) => r[3] !== 'oud' || Math.round(r[0] * 4) % 2 === 0).map((r) => (r[3] === 'oud' ? [r[0], r[1] + 0.25, r[2], r[3]] as NoteRow : r));
  expect(harmonyDrift(track(), slowerInside, SECTION)).toEqual([]);
  // a stateless check says nothing about a long melody: only clashes and flams
  expect(harmonyIssues(track(2), SECTION)).toEqual([]);
});

test('a sparse part (a ney call twice a section) is colour, not chords: it never drifts', () => {
  const rows = [...track(), [2, 3, 69, 'ney'] as NoteRow, [6, 7, 74, 'ney'] as NoteRow];
  expect(harmonySync(rows, SECTION)[0].drifting).toEqual([]);
});

test('notes sounding together: a minor pad under a quarter-tone ney clashes, an open fifth does not', () => {
  // Saba on D: ney 74 75.5 77 78 over a pad that holds D F A (the first Arabic track, v02)
  const ney: NoteRow[] = [74, 75.5, 77, 78, 77, 75.5, 74, 75.5].map((m, i) => [i / 8, (i + 1) / 8, m, 'ney']);
  const triad: NoteRow[] = [62, 65, 69].map((m) => [0, 1, m, 'sawtooth']);
  const fifth: NoteRow[] = [62, 69].map((m) => [0, 1, m, 'sawtooth']);
  const bad = verticalClashes([...ney, ...triad], 0, 1);
  const good = verticalClashes([...ney, ...fifth], 0, 1);
  expect(bad.share).toBeGreaterThanOrEqual(0.4);
  expect(bad.quarterShare).toBeGreaterThanOrEqual(0.2);
  expect(good.share).toBe(0);
  expect(good.quarterShare).toBe(0);
  expect(harmonyIssues([...ney, ...triad], [{ start: 0, cycles: 1 }]).map((i) => i.kind)).toEqual(['clash']);
  // drums are never in the count; one part alone never clashes with itself
  expect(verticalClashes([...triad, [0, 1, null, 'darbuka_doum']], 0, 1).slots).toBe(0);
});

test('a swung hi-hat over a straight darbuka and oud flams by 25 ms at 100 BPM', () => {
  const cps = 50 / 60;
  const rows: NoteRow[] = [];
  for (let b = 0; b < 4; b++) for (let i = 0; i < 8; i++) {
    const t = b + i / 8;
    rows.push([t, t + 1 / 8, 50, 'oud']);
    // swingBy(1/6, 4): every second eighth of each quarter, 1/12 of a quarter cycle late
    rows.push([t + (i % 2 ? 1 / 48 : 0), t + 1 / 8, null, 'hh']);
  }
  const f = flams(rows, cps).find((x) => x.sound === 'hh')!;
  expect(f.flams).toBe(16);
  expect(f.with).toBe('oud');
  expect(harmonyIssues(rows, [{ start: 0, cycles: 4 }], cps).map((i) => i.kind)).toContain('flam');
  // the same swing on both parts: no flam
  const together = rows.map((r) => (r[3] === 'oud' && Math.round(r[0] * 8) % 2 ? [r[0] + 1 / 48, r[1], r[2], r[3]] as NoteRow : r));
  expect(flams(together, cps).every((x) => x.flams === 0)).toBe(true);
});
