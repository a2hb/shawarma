// The machines' words: the cap line, the week, a machine's state and the daily track's stop rule in one sentence.
import { expect, test } from 'vitest';
import { capLine, lastRun, machineLine, STATE_WORDS, stopLine, weekWords } from './Machines';

test('the top line: the month\'s spend against the $50 cap, and what stops there', () => {
  expect(capLine({ spentUsd: 2.37, capUsd: 50, month: '2026-11' }))
    .toBe('$2.37 used of the $50.00 cap for November. At $50.00 the daily track, the library and the loop pack stop making new things until the next month. Mail that is already planned still goes out.');
  expect(weekWords('2026-11-04T06:00:00Z', '2026-11-10T06:00:00Z')).toBe('4 to 10 November');
  expect(weekWords('2026-10-29T06:00:00Z', '2026-11-04T06:00:00Z')).toBe('29 October to 4 November');
  expect(lastRun(null)).toBe('never');
  expect(lastRun('2026-11-03T06:00:00Z')).toBe('3 Nov, 06:00 UTC');
  expect(STATE_WORDS.not_built).toBe('Not built');
});

test('the machines\' state in one sentence: off, held off, on', () => {
  const m = { on: false, perDay: 2, capUsd: 0.15, spend: { todayUsd: 0, monthUsd: 0.4 } };
  expect(machineLine('library', m)).toBe('The library machine is off (Library pages in Settings): it makes nothing and spends nothing. What is here stays.');
  expect(machineLine('loop', { ...m, on: true, held: 'no_render' })).toContain('held off: this server has no render worker');
  expect(machineLine('loop', { ...m, on: true, held: null })).toBe('The loop pack machine is on: up to 2 a day, at most $0.15 a day (today $0.00, this month $0.40).');
});

test('the stop rule with its numbers', () => {
  expect(stopLine({ after: 30, share: 0.01, posted: 9, plays: 120, makeOwn: 3, weekly: false }))
    .toBe('Stop rule: after 30 posted tracks, if fewer than 1 in 100 plays leads to “Make your own from this”, the machine goes to one track a week. Now: 9 of 30 posted, 120 plays, 3 “Make your own”.');
  expect(stopLine({ after: 30, share: 0.01, posted: 31, plays: 900, makeOwn: 2, weekly: true })).toContain(': the machine is on one track a week.');
});
