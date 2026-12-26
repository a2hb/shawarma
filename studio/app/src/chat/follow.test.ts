import { expect, test } from 'vitest';
import { followBottom, type Scroller } from './follow';

/** A list 400px tall whose content grows like a streamed reply; scrollTop is clamped as a browser does. */
function list(height = 1000) {
  let top = 0;
  const el = {
    content: height,
    get scrollHeight() { return el.content; },
    clientHeight: 400,
    get scrollTop() { return top; },
    set scrollTop(v: number) { top = Math.max(0, Math.min(v, el.content - el.clientHeight)); },
  };
  return el satisfies Scroller;
}

test('while the reader is at the bottom, new content is followed', () => {
  const el = list(), f = followBottom();
  f.follow(el);
  expect(el.scrollTop).toBe(600);
  el.content = 1300;   // a listening card arrives, then the proposal starts streaming
  f.follow(el);
  expect(el.scrollTop).toBe(900);
});

test('scrolling up during a reply lets go: later content no longer pulls the list down', () => {
  const el = list(), f = followBottom();
  f.follow(el);
  el.scrollTop = 200;   // the reader scrolls up to read the card
  f.scrolled(el);
  for (const grow of [1200, 1400, 1700]) { el.content = grow; f.follow(el); }
  expect(el.scrollTop).toBe(200);
  expect(f.pinned).toBe(false);
});

test('the scroll event of our own jump, arriving after the list grew again, does not let go', () => {
  const el = list(), f = followBottom();
  f.follow(el);
  el.content = 1600;   // the listening card's picture decodes before the scroll event is delivered
  f.scrolled(el);
  expect(f.pinned).toBe(true);
  f.follow(el);
  expect(el.scrollTop).toBe(1200);
});

test('scrolling back to (or near) the bottom takes hold again; sending always does', () => {
  const el = list(), f = followBottom();
  el.scrollTop = 100;
  f.scrolled(el);
  el.scrollTop = 600 - 20;   // within the slack of the bottom
  f.scrolled(el);
  el.content = 1500;
  f.follow(el);
  expect(el.scrollTop).toBe(1100);

  el.scrollTop = 0;
  f.scrolled(el);
  f.pin();   // a new message
  f.follow(el);
  expect(el.scrollTop).toBe(1100);
});
