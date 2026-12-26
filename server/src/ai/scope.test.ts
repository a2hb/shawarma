import { expect, test } from 'vitest';
import { budgetFor, changedShare, overBudget, partLines, partsOf } from './scope';

const track = `setcpm(50) // 100 BPM

const line = note(\`<
    [a2 ~ d3 ~ e3 f3 e3 d3]
    [[e3*4]@4 ~@4]
  >\`)

const playOud = p => p.s("oud").hpf(70).room(.15)
  .velocity(perlin.range(.75, 1)).gain(.8)

const kick = s("bd ~ ~ bd").bank("808").gain(.7)
const hats = s("hh*8").bank("808").gain(.2)
const bass = note("<d2 f2 a1 g1>").s("sine").lpf(240)
const ney = note("<~ ~ a4 ~>").s("ney").gain(.12)

arrange(
  [8, stack(playOud(line), ney)],
  [16, stack(kick, hats, bass, playOud(line), ney)],
).velocity(.5)
`;

test('the parts of a track are its top-level consts, in order', () => {
  expect(partsOf(track)).toEqual(['line', 'playOud', 'kick', 'hats', 'bass', 'ney']);
  expect(partsOf('s("bd*4")')).toEqual([]);
});

test('a part\'s lines run from its const to the next top-level statement', () => {
  expect(partLines(track, 'line')).toBe(4);
  expect(partLines(track, 'playOud')).toBe(2);
  expect(partLines(track, 'kick')).toBe(1);
  expect(partLines(track, 'nope')).toBe(0);
});

test('the changed share counts lines changed, added or removed against the whole track', () => {
  expect(changedShare(track, track)).toBe(0);
  const one = track.replace('.gain(.7)', '.gain(.6)');
  expect(changedShare(track, one)).toBeGreaterThan(0);
  expect(changedShare(track, one)).toBeLessThan(0.1);
  expect(changedShare(track, 'setcpm(90)\ns("bd*4")\n')).toBeGreaterThan(0.9);
});

test('a one-part budget allows that whole part rewritten plus the slack, never less than the slack', () => {
  const b = budgetFor({ scope: 'one_part', parts: ['line'] }, track, 20)!;
  const total = track.split('\n').filter((l) => l.trim()).length;
  expect(b.share).toBeCloseTo(4 / total + 0.2, 5);
  expect(b.parts).toEqual(['line']);
  // rewriting the named part in full fits
  const rewritten = track.replace(/const line = note\(`<[\s\S]*?>`\)/, 'const line = note(`<\n    [a2@2 ~ d3@2 ~ e3 f3]\n    [[e3*2]@2 ~@6]\n  >`).slow(1)');
  expect(overBudget(track, rewritten, b)).toBeNull();
  // rewriting most of the track does not
  const whole = 'setcpm(60)\nconst a = s("bd*4")\nconst b = note("c3 e3").s("sine")\nstack(a, b)\n';
  const over = overBudget(track, whole, b);
  expect(over).toMatch(/rewrites \d+% of the track/);
  expect(over).toMatch(/line/);
});

test('no budget for the whole track, nothing, an unknown scope, or a slack of 100%', () => {
  expect(budgetFor({ scope: 'whole_track', parts: [] }, track, 20)).toBeNull();
  expect(budgetFor({ scope: 'none', parts: [] }, track, 20)).toBeNull();
  expect(budgetFor(null, track, 20)).toBeNull();
  expect(budgetFor({ scope: 'one_part', parts: ['line'] }, track, 100)).toBeNull();
  // several parts: their lines together
  const b = budgetFor({ scope: 'several_parts', parts: ['kick', 'hats'] }, track, 20)!;
  const total = track.split('\n').filter((l) => l.trim()).length;
  expect(b.share).toBeCloseTo(2 / total + 0.2, 5);
  // a one-part request whose part the router could not name still gets the slack, doubled
  expect(budgetFor({ scope: 'one_part', parts: [] }, track, 20)!.share).toBeCloseTo(0.4, 5);
});

test('no budget on a track too small to hold a part: a new one starts as the two-line beat, and its first request adds everything', () => {
  const beat = 'setcpm(30) // 120 BPM\n\ns("bd*4, [~ hh]*4").gain(.8)\n';
  expect(budgetFor({ scope: 'one_part', parts: [] }, beat, 20)).toBeNull();
  expect(budgetFor({ scope: 'several_parts', parts: [] }, beat, 20)).toBeNull();
  // a small track that has the part keeps its budget: "slower oud" must not rewrite the rest
  const small = 'setcpm(50)\nconst kick = s("bd ~ bd ~")\nconst hats = s("hh*8")\nconst oud = note("d3 f3").s("oud")\nstack(kick, hats, oud)';
  expect(budgetFor({ scope: 'one_part', parts: ['oud'] }, small, 20)).not.toBeNull();
});
