import { expect, test } from 'vitest';
import { preferPlaybackSession } from './audioSession';

test('asks for the "playback" audio session, so the iPhone silent switch does not mute songs', () => {
  const nav = { audioSession: { type: 'auto' } };
  expect(preferPlaybackSession(nav)).toBe(true);
  expect(nav.audioSession.type).toBe('playback');
});

test('a browser without navigator.audioSession, or one that refuses it, plays as before', () => {
  expect(preferPlaybackSession({})).toBe(false);
  expect(preferPlaybackSession(undefined)).toBe(false);
  const ignored = { audioSession: { get type() { return 'auto'; }, set type(_v: string) { /* a frame without microphone access */ } } };
  expect(preferPlaybackSession(ignored)).toBe(false);
  const throws = { audioSession: { get type() { return 'auto'; }, set type(_v: string) { throw new Error('InvalidStateError'); } } };
  expect(preferPlaybackSession(throws)).toBe(false);
});
