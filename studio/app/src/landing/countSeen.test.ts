import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { countPerson, countSeen, installTryBox, step } from './tryBox';

type Sent = [string, Record<string, string> | undefined];
/** A page for countSeen: a document whose visibility the test sets, its listeners, Umami, the server's step count. */
function fakePage(o: { visible: boolean }) {
  const sent: Sent[] = [];
  const steps: string[] = [];
  const on: Record<string, ((e?: { type: string }) => void)[]> = {};
  const win = {
    navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_36.5.0 BytedanceWebview/d8a21c6' },
    location: { search: '' },
    document: { readyState: 'complete' },
    umami: { track: (e: string, d?: Record<string, string>) => { sent.push([e, d]); } },
    fetch: (_url: string, init: { body: string }) => { steps.push(JSON.parse(init.body).step); return Promise.resolve({ ok: true, json: () => Promise.resolve({}) }); },
    addEventListener: () => {},
  };
  const doc = {
    defaultView: win,
    visibilityState: o.visible ? 'visible' : 'hidden',
    addEventListener: (type: string, fn: (e?: { type: string }) => void) => { (on[type] ??= []).push(fn); },
    removeEventListener: (type: string, fn: (e?: { type: string }) => void) => { on[type] = (on[type] ?? []).filter((f) => f !== fn); },
  };
  return {
    sent, steps, doc: doc as unknown as Document, win: win as unknown as Window,
    fire: (type: string) => { for (const fn of [...(on[type] ?? [])]) fn({ type }); },
    show: (event: boolean) => { doc.visibilityState = 'visible'; if (event) for (const fn of [...(on.visibilitychange ?? [])]) fn(); },
  };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

test('seen: once the page has been on screen for a second, once', () => {
  const p = fakePage({ visible: true });
  countSeen(p.doc, p.win);
  vi.advanceTimersByTime(999);
  expect(p.sent).toEqual([]);
  vi.advanceTimersByTime(1);
  p.fire('pointerdown');
  vi.advanceTimersByTime(5000);
  expect(p.sent).toEqual([['seen', undefined]]);
  expect(p.steps).toEqual(['seen']);
});

test('a page loaded hidden (a preload) that nobody opens: nothing is counted', () => {
  const p = fakePage({ visible: false });
  countSeen(p.doc, p.win);
  vi.advanceTimersByTime(60000);
  expect(p.sent).toEqual([]);
  expect(p.steps).toEqual([]);
});

test('a page loaded hidden and shown with a visibilitychange: seen a second later, from the timer', () => {
  const p = fakePage({ visible: false });
  countSeen(p.doc, p.win);
  p.show(true);
  vi.advanceTimersByTime(1000);
  expect(p.sent).toEqual([['seen', undefined]]);
});

// TikTok's iPhone webview: the page loads hidden and is shown with no visibilitychange, so the timer never starts
for (const type of ['pointerdown', 'touchstart', 'scroll', 'keydown']) {
  test(`a page shown without a visibilitychange: a ${type} proves it is on screen, so it is seen (via ${type === 'scroll' ? 'scroll' : 'touch'})`, () => {
    const p = fakePage({ visible: false });
    countSeen(p.doc, p.win);
    p.show(false);
    vi.advanceTimersByTime(5000);
    p.fire(type);
    p.fire(type);
    vi.advanceTimersByTime(5000);
    expect(p.sent).toEqual([['seen', { via: type === 'scroll' ? 'scroll' : 'touch' }]]);
    expect(p.steps).toEqual(['seen']);
  });
}

test('undo: no seen after it, and no listeners left', () => {
  const p = fakePage({ visible: false });
  const undo = countSeen(p.doc, p.win);
  undo();
  p.show(true);
  p.fire('pointerdown');
  vi.advanceTimersByTime(5000);
  expect(p.sent).toEqual([]);
});

test('a page vitals.js marked as automated counts no step', () => {
  const posts: string[] = [];
  const win = { __shawarmaBot: true, fetch: (u: string) => { posts.push(u); return Promise.resolve({ ok: true, json: () => Promise.resolve({}) }); } } as unknown as Window;
  step(win, 'seen');
  step(win, 'box');
  expect(posts).toEqual([]);
});

/** A page for countPerson: its listeners, the sound claims, the box's place on the screen, the server's step count. */
function handsPage(bot?: true | 'screen') {
  const steps: string[] = [];
  const sent: Sent[] = [];
  const on: Record<string, ((e: unknown) => void)[]> = {};
  const target = {
    addEventListener: (type: string, fn: (e: unknown) => void) => { (on[type] ??= []).push(fn); },
    removeEventListener: (type: string, fn: (e: unknown) => void) => { on[type] = (on[type] ?? []).filter((f) => f !== fn); },
  };
  let look: ((entries: { isIntersecting: boolean; intersectionRatio: number }[]) => void) | undefined;
  class IntersectionObserver { constructor(fn: typeof look) { look = fn; } observe() {} disconnect() { look = undefined; } }
  const win = {
    ...target, ...(bot ? { __shawarmaBot: bot } : {}), IntersectionObserver, document: { readyState: 'complete' },
    umami: { track: (e: string, d?: Record<string, string>) => { sent.push([e, d]); } },
    fetch: (_u: string, init: { body: string }) => { steps.push(JSON.parse(init.body).step); return Promise.resolve({ ok: true, json: () => Promise.resolve({}) }); },
  };
  const doc = { ...target, defaultView: win, visibilityState: 'visible' };
  return {
    steps, sent, doc: doc as unknown as Document, win: win as unknown as Window, box: {} as Element,
    fire: (type: string, e: object = {}) => { for (const fn of [...(on[type] ?? [])]) fn({ type, isTrusted: true, ...e }); },
    look: (ratio: number) => look?.([{ isIntersecting: ratio > 0, intersectionRatio: ratio }]),
    left: () => Object.values(on).reduce((n, l) => n + l.length, 0),
  };
}

test('person: the first real tap, key, wheel or mouse movement, once; a script or a mouse that only lies there is none', () => {
  const p = handsPage();
  countPerson(p.doc, p.win, p.box);
  p.fire('pointerdown', { isTrusted: false });
  p.fire('pointermove', { clientX: 5, clientY: 5 });   // the browser's own, for a mouse at rest under a new page
  p.fire('pointermove', { clientX: 5, clientY: 5 });
  expect(p.steps).toEqual([]);
  p.fire('pointermove', { clientX: 40, clientY: 5 });
  p.fire('keydown'); p.fire('pointerdown');
  expect(p.steps).toEqual(['person']);
  expect(p.sent).toEqual([['person', { by: 'pointermove' }]]);
  for (const type of ['pointerdown', 'touchstart', 'keydown', 'wheel']) {
    const q = handsPage();
    countPerson(q.doc, q.win, q.box);
    q.fire(type);
    expect(q.steps).toEqual(['person']);
  }
});

test('view: at least half of the box on the screen for a whole second, once', () => {
  const p = handsPage();
  countPerson(p.doc, p.win, p.box);
  p.look(0.4); vi.advanceTimersByTime(3000);
  expect(p.steps).toEqual([]);
  p.look(0.6); vi.advanceTimersByTime(900); p.look(0.2); vi.advanceTimersByTime(3000);
  expect(p.steps).toEqual([]);
  p.look(1); vi.advanceTimersByTime(1000);
  expect(p.steps).toEqual(['view']);
  expect(p.sent).toEqual([['box-view', undefined]]);
});

test('sound: the first player that starts, and which one', () => {
  const p = handsPage();
  const undo = countPerson(p.doc, p.win, p.box);
  p.fire('shawarma:sound', { detail: 'orb' }); p.fire('shawarma:sound', { detail: 'song' });
  expect(p.steps).toEqual(['sound']);
  expect(p.sent).toEqual([['first-sound', { from: 'orb' }]]);
  undo();
  expect(p.left()).toBe(0);
});

test('a page marked automated counts nothing; one marked only by its screen says when a hand was there, so a wrong guess shows', () => {
  const sure = handsPage(true);
  countPerson(sure.doc, sure.win, sure.box);
  sure.fire('pointerdown'); sure.look(1); vi.advanceTimersByTime(2000); sure.fire('shawarma:sound', { detail: 'orb' });
  expect(sure.steps).toEqual([]);
  const guess = handsPage('screen');
  countPerson(guess.doc, guess.win, guess.box);
  guess.look(1); vi.advanceTimersByTime(2000);
  expect(guess.steps).toEqual([]);
  guess.fire('pointerdown'); guess.fire('shawarma:sound', { detail: 'orb' });
  expect(guess.steps).toEqual(['odd']);
});

/** The home page's box as installTryBox sees it, at `pathname`. */
function fakeBox(pathname: string) {
  const posted: string[] = [];
  const sent: string[] = [];
  const noop = () => {};
  const el = { addEventListener: noop, removeEventListener: noop };
  const form = {
    ...el, hidden: false, setAttribute: noop, hasAttribute: () => false, removeAttribute: noop,
    querySelector: (s: string) => (s === 'textarea' ? { ...el, value: '', placeholder: 'x' } : { ...el, textContent: '' }),
  };
  const slot = { dataset: {} as Record<string, string>, innerHTML: '', querySelector: () => form };
  const win = {
    location: { pathname, search: '' },
    document: { readyState: 'complete' },
    navigator: { userAgent: 'x' },
    addEventListener: noop,
    umami: { track: (e: string) => { sent.push(e); } },
    sessionStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    fetch: (url: string, init?: { body?: string }) => {
      if (init?.body && url.endsWith('/event')) posted.push(JSON.parse(init.body).step);
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ available: true }) });
    },
  };
  const doc = {
    defaultView: win, visibilityState: 'visible', addEventListener: noop, removeEventListener: noop,
    querySelector: (s: string) => (s === '[data-try-slot]' ? slot : null),
  };
  return { posted, sent, doc: doc as unknown as Document };
}

test('the home page signed out at /admin counts neither seen nor box; the home page itself does', async () => {
  vi.useRealTimers();
  const settle = (ms = 1100) => new Promise((ok) => { setTimeout(ok, ms); });
  const admin = fakeBox('/admin/users');
  await installTryBox(admin.doc);
  await settle();
  expect(admin.posted).toEqual([]);
  expect(admin.sent).toEqual([]);
  const home = fakeBox('/');
  await installTryBox(home.doc);
  await settle();
  expect(home.posted.sort()).toEqual(['box', 'seen']);
  expect(home.sent).toEqual(['seen']);
});
