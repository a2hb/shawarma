import { expect, test } from 'vitest';
import { boardIntent } from './mount';
import { boardAsked, boardUrl } from './OtherDevice';

const SET = 'arrange(\n  [4, a], // scene: Tavern - warm\n  [4, b], // scene: Fight\n)';

test('the chat says "board" only on the app\'s own word: the person asked for a board, or the track is a set already', () => {
  expect(boardIntent('s("bd")', 'board')).toEqual({ intent: 'board' });
  expect(boardIntent(SET)).toEqual({ intent: 'board' });
  expect(boardIntent('s("bd")')).toEqual({});
  // words that sound like a board, in a track that is none, say nothing
  expect(boardIntent('// music for our game: tavern, fight\ns("bd")')).toEqual({});
});

test('the link to a board is the track\'s share link with ?board=1', () => {
  expect(boardUrl('abc234', 'https://example.test')).toBe('https://example.test/s/abc234?board=1');
  expect(boardAsked('?board=1')).toBe(true);
  expect(boardAsked('?board')).toBe(true);
  expect(boardAsked('')).toBe(false);
  expect(boardAsked('?from=tiktok')).toBe(false);
});

test('"Change this scene" at a limit: Free\'s week used says when the next free changes come; another limit gives the server\'s words', async () => {
  const { sceneChangeOff } = await import('./mount');
  const free = { plan: 'free' as const, freeReplies: { total: 5, left: 0, renewsAt: '2026-11-16T00:00:00.000Z' } };
  expect(sceneChangeOff(null, free)).toBeNull();
  const said = sceneChangeOff({ code: 'pro_required', message: 'Upgrade to keep going.', canUpgrade: true }, free, Date.parse('2026-11-12T10:00:00Z'));
  expect(said).toMatch(/^You've used your 5 free changes for this week\. 5 new free changes come on Monday, November 16\.$/);
  expect(sceneChangeOff({ code: 'allowance', message: 'You have used this month’s changes.', canUpgrade: true }, { plan: 'pro', freeReplies: undefined })).toBe('You have used this month’s changes.');
});
