// "Share after Keep": when the line under a kept change shows, and what it shows.
import { expect, test } from 'vitest';
import { lineView } from './ShareLine';

const live = { share: { shared: true, takenDown: false } };
const never = { share: null };

test('no line until the server said the track can be shared; never for a track taken down after a report', () => {
  expect(lineView('p1', null, null)).toBe('none');
  expect(lineView('p1', null, { share: { shared: false, takenDown: true } })).toBe('none');
  expect(lineView('p1', { answer: 'shared', at: 'p1' }, { share: { shared: false, takenDown: true } })).toBe('none');
  // a copy of a track that was taken down: never shared itself, but the server says a share would be refused
  expect(lineView('p1', null, { share: null, blocked: true })).toBe('none');
});

test('the ask shows under every kept change: a track never shared, one shared before, one whose sharing was stopped', () => {
  expect(lineView('p1', null, never)).toBe('ask');
  expect(lineView('p2', null, live)).toBe('ask');
  expect(lineView('p3', null, { share: { shared: false, takenDown: false } })).toBe('ask');
});

test('after the tap the result stays under that change; "Stop sharing" turns it into the quiet "off" line', () => {
  expect(lineView('p1', { answer: 'shared', at: 'p1' }, live)).toBe('done');
  expect(lineView('p1', { answer: 'shared', at: 'p1' }, { share: { shared: false, takenDown: false } })).toBe('stopped');
});

test('not again in the visit: after a share or "Not now", the next kept change of that track has no line', () => {
  expect(lineView('p1', { answer: 'not-now', at: 'p1' }, never)).toBe('none');
  expect(lineView('p2', { answer: 'not-now', at: 'p1' }, never)).toBe('none');
  expect(lineView('p2', { answer: 'shared', at: 'p1' }, live)).toBe('none');
});

test('only after the kept change was heard once more, and once per track: a later change of it never asks', () => {
  expect(lineView('p1', null, never, false)).toBe('none');
  expect(lineView('p1', null, never, true)).toBe('ask');
  expect(lineView('p1', null, never, true, 'p1')).toBe('ask');   // still under the change it showed under
  expect(lineView('p2', null, never, true, 'p1')).toBe('none');
  expect(lineView('p1', { answer: 'shared', at: 'p1' }, live, false, 'p1')).toBe('done');   // the result stays, playing or not
});
