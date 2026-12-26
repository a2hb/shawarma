import { expect, test } from 'vitest';
import { PageCheck, installPageChecks, labelOf, rageDetector } from './pageChecks';

test('three taps on one spot within a second are rage taps; spread out, far apart or on other things they are not', () => {
  const rage = rageDetector();
  const tap = (t: number, x = 100, label = 'Play') => rage({ x, y: 200, t, label });
  expect(tap(0)).toBeNull();
  expect(tap(300)).toBeNull();
  expect(tap(600)).toBe('Play');
  // starts counting again after a report
  expect(tap(700)).toBeNull();
  // too slow
  const slow = rageDetector();
  expect([0, 700, 1400].map((t) => slow({ x: 0, y: 0, t, label: 'a' }))).toEqual([null, null, null]);
  // far apart, or a different thing
  const spread = rageDetector();
  expect([[0, 0, 'a'], [100, 300, 'a'], [200, 0, 'b']].map(([t, x, l]) => spread({ x: x as number, y: 0, t: t as number, label: l as string }))).toEqual([null, null, null]);
});

test('a page check is its own kind of error', () => {
  expect(new PageCheck('x').name).toBe('PageCheck');
});

// a page with only what installPageChecks uses: its path, and the taps sent to its listener
function fakePage(pathname: string) {
  const taps: ((e: PointerEvent) => void)[] = [];
  const win = { location: { pathname }, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout } as unknown as Window;
  const doc = { defaultView: win, addEventListener: (_: string, f: (e: PointerEvent) => void) => taps.push(f), removeEventListener() {} } as unknown as Document;
  const tap = (t: number, pointerType = 'touch', target: unknown = null) =>
    taps.forEach((f) => f({ clientX: 10, clientY: 10, timeStamp: t, pointerType, target } as unknown as PointerEvent));
  return { doc, tap };
}

test('rage taps are reported on the pages people use, not on the admin view', () => {
  for (const [path, reports] of [['/', 1], ['/admin/issues', 0], ['/admin', 0]] as const) {
    const sent: Error[] = [];
    const { doc, tap } = fakePage(path);
    installPageChecks(doc, (e) => sent.push(e));
    [0, 200, 400].forEach((t) => tap(t));
    expect([path, sent.length]).toEqual([path, reports]);
  }
});

test('a mouse triple-click on text selects it to copy, so it is not a rage tap; on a button, or with a finger, it is', () => {
  const button = { tagName: 'BUTTON', getAttribute: () => null, textContent: 'Play', closest: (s: string) => (s.startsWith('button') ? button : null) };
  const text = { tagName: 'P', getAttribute: () => null, textContent: 'A pattern language for making music.', closest: () => null };
  for (const [pointer, target, reports] of [['mouse', text, 0], ['mouse', button, 1], ['touch', text, 1], ['pen', text, 1]] as const) {
    const sent: Error[] = [];
    const { doc, tap } = fakePage('/');
    installPageChecks(doc, (e) => sent.push(e));
    [0, 200, 400].forEach((t) => tap(t, pointer, target));
    expect([pointer, target.tagName, sent.length]).toEqual([pointer, target.tagName, reports]);
  }
});

test('a mouse triple-click in a text box selects a line to edit it, so it is not a rage tap; a finger there still is', () => {
  // "rage taps on "textarea Ask for a change…"" from the editor's chat box
  const box = { tagName: 'TEXTAREA', name: '', placeholder: 'Ask for a change…', type: 'textarea', disabled: false, getAttribute: () => null, closest: (s: string) => (s.includes('textarea') ? box : null) };
  const field = { tagName: 'INPUT', name: '', placeholder: 'Type your song', type: 'text', disabled: false, getAttribute: () => null, closest: (s: string) => (s.includes('input') ? field : null) };
  const check = { tagName: 'INPUT', name: '', placeholder: '', type: 'checkbox', disabled: false, getAttribute: () => null, closest: (s: string) => (s.includes('input') ? check : null) };
  for (const [pointer, target, reports] of [['mouse', box, 0], ['mouse', field, 0], ['mouse', check, 1], ['touch', box, 1]] as const) {
    const sent: Error[] = [];
    const { doc, tap } = fakePage('/');
    installPageChecks(doc, (e) => sent.push(e));
    [0, 200, 400].forEach((t) => tap(t, pointer, target));
    expect([pointer, target.type, sent.length]).toEqual([pointer, target.type, reports]);
  }
});

test('fast taps on a control made to be hit again and again (a drum pad) are playing it, not rage taps', () => {
  const pad = { tagName: 'BUTTON', getAttribute: () => 'Play anvil', textContent: 'anvil', closest: (s: string) => (s === '[data-taps-ok]' || s.startsWith('button') ? pad : null) };
  for (const pointer of ['mouse', 'touch']) {
    const sent: Error[] = [];
    const { doc, tap } = fakePage('/');
    installPageChecks(doc, (e) => sent.push(e));
    [0, 200, 400].forEach((t) => tap(t, pointer, pad));
    expect([pointer, sent.length]).toEqual([pointer, 0]);
  }
});

/** A page with a fake PerformanceObserver: `entries` gives it event timings, as the browser would. */
function slowPage(pathname: string, withObserver = true) {
  let seen: ((list: { getEntries(): unknown[] }) => void) | null = null;
  const options: unknown[] = [];
  let stopped = false;
  class FakeObserver {
    constructor(fn: (list: { getEntries(): unknown[] }) => void) { seen = fn; }
    observe(o: unknown) { options.push(o); }
    disconnect() { stopped = true; }
  }
  const win = { location: { pathname }, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout, ...(withObserver ? { PerformanceObserver: FakeObserver } : {}) };
  const doc = { defaultView: win, addEventListener() {}, removeEventListener() {} } as unknown as Document;
  const button = { tagName: 'BUTTON', getAttribute: () => null, textContent: 'Make my track', closest: (s: string) => (s === '[data-private]' ? null : button) };
  return {
    doc, options, stopped: () => stopped,
    entries: (...times: [number, number, number?][]) => seen?.({ getEntries: () => times.map(([duration, startTime, interactionId = 1]) => ({ duration, startTime, interactionId, target: button })) }),
  };
}

test('a tap that takes over 500 ms is reported with its target and the time since load, at most three a page', () => {
  const sent: Error[] = [];
  const p = slowPage('/');
  const stop = installPageChecks(p.doc, (e) => sent.push(e));
  expect(p.options).toEqual([{ type: 'event', durationThreshold: 500, buffered: true }]);
  p.entries([500, 1000], [120, 2000], [812.4, 3210.6]);
  expect(sent.map((e) => e.message)).toEqual(['slow tap: 812 ms on "Make my track", 3211 ms after load (/)']);
  expect(sent[0]).toBeInstanceOf(PageCheck);
  p.entries([900, 5000], [950, 6000], [1000, 7000], [1100, 8000]);
  expect(sent).toHaveLength(3);
  stop();
  expect(p.stopped()).toBe(true);
});

test('what a person did not do (no interaction id) is no slow tap; admin pages and browsers without it stay quiet', () => {
  const sent: Error[] = [];
  const p = slowPage('/');
  installPageChecks(p.doc, (e) => sent.push(e));
  p.entries([900, 1000, 0]);
  expect(sent).toEqual([]);
  const admin = slowPage('/admin/users');
  installPageChecks(admin.doc, (e) => sent.push(e));
  expect(admin.options).toEqual([]);
  expect(() => installPageChecks(slowPage('/', false).doc, (e) => sent.push(e))).not.toThrow();
});

test("a tap inside something private (a visitor's own file names) is reported without its words", () => {
  const el = (over: object) => ({ tagName: 'TD', textContent: 'my-secret-demo.wav', getAttribute: () => null, closest: () => null, querySelector: () => null, ...over }) as unknown as Element;
  expect(labelOf(el({}))).toBe('my-secret-demo.wav');
  expect(labelOf(el({ closest: (s: string) => (s === '[data-private]' ? {} : null) }))).toBe('private');
  expect(labelOf(el({ querySelector: (s: string) => (s === '[data-private]' ? {} : null) }))).toBe('private');
});
