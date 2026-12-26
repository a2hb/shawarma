// The first minute's faults, the parts that are plain logic: when the "Now playing" player is out of sight, and how
// far the page scrolls to show the whole track card.
import { expect, test } from 'vitest';
import { miniHidden } from './miniPlayer';
import { scrollToShow } from './tryBox';

test('"Now playing": never before a play, never while the first view shows, and it steps aside for the page\'s buttons', () => {
  const quiet = { firstView: false, overBox: false };
  expect(miniHidden({ ...quiet, played: false })).toBe(true);
  expect(miniHidden({ ...quiet, played: true })).toBe(false);
  // the first view has its own Play and Stop (the orb, the ideas, the visitor's own track)
  expect(miniHidden({ ...quiet, played: true, firstView: true })).toBe(true);
  // a button of the page in the pill's place wins
  expect(miniHidden({ ...quiet, played: true, overBox: true })).toBe(true);
});

test('the track card: the page scrolls just enough to show all of it, and never pushes its top off the screen', () => {
  expect(scrollToShow({ top: 640, bottom: 889 }, 844, 12)).toBe(57);
  expect(scrollToShow({ top: 600, bottom: 946 }, 844, 12)).toBe(114);
  // all on the screen already: the page stays
  expect(scrollToShow({ top: 500, bottom: 800 }, 844, 12)).toBe(0);
  expect(scrollToShow({ top: 500, bottom: 832 }, 844, 12)).toBe(0);
  // a card taller than the screen: its top stays in sight, the rest is a scroll away
  expect(scrollToShow({ top: 100, bottom: 900 }, 664, 12)).toBe(88);
  expect(scrollToShow({ top: 0, bottom: 900 }, 664, 12)).toBe(0);
});
