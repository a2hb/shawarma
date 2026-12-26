// A page from an older build reloads once into the current one; never loops, never on errors.
import { expect, test, vi } from 'vitest';
import { pageBusy, watchForNewBuild, reloadIfStale } from './staleBuild';

const OWN = 'a'.repeat(40);
const NEW = 'b'.repeat(40);
function fakeWindow(served: unknown, ok = true) {
  const store = new Map<string, string>();
  const reload = vi.fn();
  const win = {
    fetch: vi.fn(async () => ({ ok, json: async () => served })),
    sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } },
    location: { reload },
  } as unknown as Window;
  return { win, reload };
}

test('an older page reloads once per served build', async () => {
  const { win, reload } = fakeWindow({ commit: NEW });
  expect(await reloadIfStale(win, { commit: OWN, version: '' })).toBe(true);
  expect(await reloadIfStale(win, { commit: OWN, version: '' })).toBe(false);
  expect(reload).toHaveBeenCalledTimes(1);
});

test('the same commit under another release label is another build (its file names differ): reload once', async () => {
  const { win, reload } = fakeWindow({ commit: OWN, version: '1.20.1' });
  expect(await reloadIfStale(win, { commit: OWN, version: '1.20.0' })).toBe(true);
  expect(await reloadIfStale(win, { commit: OWN, version: '1.20.0' })).toBe(false);
  expect(reload).toHaveBeenCalledTimes(1);
  const same = fakeWindow({ commit: OWN, version: '1.20.1' });
  expect(await reloadIfStale(same.win, { commit: OWN, version: '1.20.1' })).toBe(false);
  expect(same.reload).not.toHaveBeenCalled();
});

test('the current page, an unknown build, or an error: no reload', async () => {
  for (const [served, ok, own] of [[{ commit: OWN }, true, OWN], [{ commit: '' }, true, OWN], [{}, true, OWN], [{ commit: NEW }, false, OWN], [{ commit: NEW }, true, '']] as const) {
    const { win, reload } = fakeWindow(served, ok);
    expect(await reloadIfStale(win, { commit: own, version: '' })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  }
  const broken = { fetch: async () => { throw new Error('offline'); } } as unknown as Window;
  expect(await reloadIfStale(broken, { commit: OWN, version: '' })).toBe(false);
});

/** A page for watchForNewBuild: what its selectors find, its visibility, and the two kinds of event. */
function fakePage(found: Record<string, unknown> = {}) {
  const on: Record<string, ((e: { persisted?: boolean }) => void)[]> = {};
  const add = (type: string, fn: (e: { persisted?: boolean }) => void) => { (on[type] ??= []).push(fn); };
  const remove = (type: string, fn: (e: { persisted?: boolean }) => void) => { on[type] = (on[type] ?? []).filter((f) => f !== fn); };
  const doc = { visibilityState: 'visible', querySelector: (s: string) => found[s] ?? null, addEventListener: add, removeEventListener: remove };
  const win = { addEventListener: add, removeEventListener: remove };
  const fire = (type: string, e: { persisted?: boolean } = {}) => { for (const f of on[type] ?? []) f(e); };
  return { doc: doc as unknown as Document, win: win as unknown as Window, fire, set: (v: string) => { doc.visibilityState = v; }, listeners: () => Object.values(on).flat().length };
}

test('coming back to the page looks for a new build: on visible and on a page from the back-forward cache', () => {
  const p = fakePage();
  const check = vi.fn();
  const stop = watchForNewBuild(p.doc, p.win, check);
  p.set('hidden');
  p.fire('visibilitychange');
  expect(check).not.toHaveBeenCalled();
  p.set('visible');
  p.fire('visibilitychange');
  expect(check).toHaveBeenCalledTimes(1);
  p.fire('pageshow', { persisted: false });   // the first load: client.ts has just looked
  expect(check).toHaveBeenCalledTimes(1);
  p.fire('pageshow', { persisted: true });
  expect(check).toHaveBeenCalledTimes(2);
  stop();
  expect(p.listeners()).toBe(0);
});

test('never while the visitor is in the middle of something', () => {
  const box = (value: string) => ({ value });
  for (const found of [
    { '[data-try] textarea': box('calm piano') },
    { '[data-try-making]': {} },
    { '[data-playing="true"]': {} },
    { '.signin-sheet': {} },
  ]) {
    const p = fakePage(found);
    const check = vi.fn();
    expect(pageBusy(p.doc)).toBe(true);
    watchForNewBuild(p.doc, p.win, check);
    p.fire('visibilitychange');
    expect(check).not.toHaveBeenCalled();
  }
  expect(pageBusy(fakePage({ '[data-try] textarea': box('  ') }).doc)).toBe(false);
  expect(pageBusy(fakePage().doc)).toBe(false);
});

test('the request the page itself put in the box is not the visitor\'s words: the page still reloads; edited, it holds', () => {
  // the home page's box arrives with its example already typed in (SongBox `prefill`: the textarea's default value)
  const example = 'Darbuka groove in maqam Hijaz';
  const box = (value: string) => ({ value, defaultValue: example });
  const untouched = fakePage({ '[data-try] textarea': box(example) });
  expect(pageBusy(untouched.doc)).toBe(false);
  const check = vi.fn();
  watchForNewBuild(untouched.doc, untouched.win, check);
  untouched.fire('visibilitychange');
  expect(check).toHaveBeenCalledTimes(1);
  // the visitor changed it, or typed their own: their words
  expect(pageBusy(fakePage({ '[data-try] textarea': box(`${example} with a clap`) }).doc)).toBe(true);
  expect(pageBusy(fakePage({ '[data-try] textarea': box('calm piano') }).doc)).toBe(true);
  expect(pageBusy(fakePage({ '[data-try] textarea': box('') }).doc)).toBe(false);
});
