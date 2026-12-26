// The chat's one rule for cards that ask for a decision: never two at once. The order: a friend's version > the
// limit card > a test's ask > the day-3 offered version > the share line.
import { expect, test } from 'vitest';
import { ASK_ORDER, CHAT_ORDER, chatAsk, type Ask } from './asks';

test('the order of strength: a friend\'s version first ("Keep theirs" costs no free change, so it must work at the weekly limit), then the share line, the ask for messages, and the install card last', () => {
  expect(ASK_ORDER).toEqual(['friend', 'limit', 'test', 'offer', 'share', 'push', 'install']);
});

test('one shows, whatever is on: every one of the 128 cases gives the strongest that is on, or none', () => {
  for (let bits = 0; bits < 1 << ASK_ORDER.length; bits += 1) {
    const on = Object.fromEntries(ASK_ORDER.map((a, i) => [a, Boolean(bits & (1 << i))])) as Record<Ask, boolean>;
    const want = ASK_ORDER.find((a) => on[a]) ?? null;
    expect(chatAsk(on), JSON.stringify(on)).toBe(want);
  }
  expect(chatAsk({})).toBeNull();
  expect(chatAsk({ friend: true, limit: true, test: true, offer: true, share: true })).toBe('friend');
  expect(chatAsk({ limit: true, test: true, offer: true, share: true })).toBe('limit');
  expect(chatAsk({ test: true, offer: true, share: true })).toBe('test');
  expect(chatAsk({ offer: true, share: true })).toBe('offer');
  expect(chatAsk({ share: true })).toBe('share');
  expect(chatAsk({ share: true, push: true, install: true })).toBe('share');
  expect(chatAsk({ push: true, install: true })).toBe('push');
  expect(chatAsk({ install: true })).toBe('install');
  expect(chatAsk({ limit: true, install: true })).toBe('limit');
});

test('a card that lost waits: it shows when the stronger one is gone', () => {
  const on = { friend: true, limit: true, test: true, offer: true, share: true };
  expect(chatAsk(on)).toBe('friend');
  on.friend = false;  // "Keep mine", or "Later"
  expect(chatAsk(on)).toBe('limit');
  on.limit = false;   // Monday: the free changes are back
  expect(chatAsk(on)).toBe('test');
  on.test = false;    // "Go back to Free", or "Later"
  expect(chatAsk(on)).toBe('offer');
  on.offer = false;   // "Keep this version", or "No thanks"
  expect(chatAsk(on)).toBe('share');
});

test('the column, top to bottom: banners first, the text box last, both asking cards on the box and above it', () => {
  expect(CHAT_ORDER[0]).toBe('banners');
  expect(CHAT_ORDER.at(-1)).toBe('box');
  const at = (x: typeof CHAT_ORDER[number]) => CHAT_ORDER.indexOf(x);
  // in the chat: the share line under its change, then the friend's line and card
  expect(at('messages')).toBeLessThan(at('share'));
  expect(at('share')).toBeLessThan(at('friend'));
  // on the box: the play bar (or the review bar in its place), then a card, then the box
  expect(at('dock')).toBeLessThan(at('ask'));
  expect(at('ask')).toBeLessThan(at('limit'));
  expect(at('limit')).toBeLessThan(at('box'));
  // the install card and the ask for messages sit on the box too, just above it
  expect(at('limit')).toBeLessThan(at('app'));
  expect(at('app')).toBe(CHAT_ORDER.length - 2);
});
