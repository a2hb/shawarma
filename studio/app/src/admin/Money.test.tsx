// The Money tab's words: real tracks and chat turns, not model calls; the house's own spend apart.
import { expect, test } from 'vitest';
import { machinesLine, todayHeadline, todayNote } from './Money';
import type { Audience } from './adminApi';

test('the first line counts tracks made before sign-up and chat turns, not model calls', () => {
  expect(todayHeadline(1.5, { visitorTracks: 1, chatTurns: 2 })).toBe('$1.50 on AI today, 1 track made before sign-up, 2 chat turns');
});

test('the note gives the model calls behind the numbers and what the house spent', () => {
  // (a server from before the `machine` kind does not send it: the sums still hold)
  const t = { modelCalls: { paid: 3, comp: 0, trial: 1, free: 0, visitor: 3 } as Record<Audience, number>, houseUsd: 4 };
  expect(todayNote({ ...t, modelCalls: { ...t.modelCalls, machine: 2 } })).toContain('9 model calls');
  expect(todayNote(t)).toContain('7 model calls (a turn can make several)');
  expect(todayNote(t)).toContain('Our own accounts spent $4.00 and are not in these numbers');
});

test('the automations\' line: the daily track on its own, today and this month; nothing from an older server', () => {
  expect(machinesLine({ today: { comeback: 0.05, daily: 0.02 }, month: { comeback: 0.4, daily: 1.19 } }))
    .toBe('Automations: the daily track $0.02 today, $1.19 this month; come-back mail versions $0.05 today, $0.40 this month.');
  expect(machinesLine(undefined)).toBeNull();
});
