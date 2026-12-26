// The bench graders' rules: a missing grade is an error, never a fail or a 0; three gradings, the majority wins; the
// grader is told every sound the hosted app plays.
import { expect, test } from 'vitest';
import { GradeError, majorityGrade, majorityScore, parseScore, soundsNote } from './grading';

test('the grader is told the hosted sound list, so bundled kits are not marked wrong', () => {
  const note = soundsNote(['riq_tek', 'bd', 'darbuka_doum', 'bd']);
  expect(note).toContain('bd, darbuka_doum, riq_tek');
  expect(() => soundsNote([])).toThrow(GradeError);   // no list: the grading must not run blind
});

test('a fair-grade score with a missing or bad number is an error, not 0', () => {
  expect(parseScore('{"did":4,"musical":5,"words":3,"why":"fine"}')).toEqual({ did: 4, musical: 5, words: 3, why: 'fine' });
  expect(() => parseScore('{"did":4,"words":3}')).toThrow(GradeError);
  expect(() => parseScore('{"did":4,"musical":9,"words":3}')).toThrow(GradeError);
  expect(() => parseScore('no json here')).toThrow(GradeError);
});

test('three gradings: the median score and the majority keep; any missing grade is an error', () => {
  expect(majorityGrade([
    { task: 5, music: 4, keep: true }, { task: 2, music: 3, keep: false }, { task: 4, music: 5, keep: true },
  ])).toMatchObject({ task: 4, music: 4, keep: true });
  expect(() => majorityGrade([{ task: 5, music: 4, keep: true }, undefined, { task: 4, music: 5, keep: true }])).toThrow(GradeError);
  expect(() => majorityGrade([{ task: 5, music: 4, keep: true }])).toThrow(GradeError);   // not three
  expect(majorityScore([
    { did: 5, musical: 2, words: 4, why: 'a' }, { did: 3, musical: 4, words: 4, why: 'b' }, { did: 4, musical: 3, words: 5, why: 'c' },
  ])).toMatchObject({ did: 4, musical: 3, words: 4 });
});
