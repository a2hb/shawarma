// The experiment split (public/x.js) and its tag on every event (track.ts): a visitor gets side A or B once
// and keeps it; no storage means side A, uncounted; no experiment means nothing is set.
import fs from 'node:fs';
import vm from 'node:vm';
import { expect, test } from 'vitest';
import { experimentSide, visitData } from './track';

const source = fs.readFileSync(new URL('../../public/x.js', import.meta.url), 'utf8');
const run = (experiment: string, storage: Map<string, string> | null, random = 0.7) => {
  const attrs: Record<string, string> = {};
  const win: Record<string, unknown> = {};
  const localStorage = storage
    ? { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => { storage.set(k, v); } }
    : { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
  const ctx = { window: win, localStorage, Math: { random: () => random }, document: { documentElement: { setAttribute: (k: string, v: string) => { attrs[k] = v; } } } };
  vm.runInNewContext(source.replace(/var EXPERIMENT = [^\n]*;/, `var EXPERIMENT = ${experiment};`), ctx);
  return { attrs, x: win.__shawarmaX };
};

test('no experiment: nothing is set', () => {
  expect(run('null', new Map())).toEqual({ attrs: {}, x: undefined });
});

test('the shipped file runs no experiment: nothing is set', () => {
  expect(source).toContain('var EXPERIMENT = null;');
  const attrs: Record<string, string> = {};
  const ctx = { window: {} as Record<string, unknown>, localStorage: { getItem: () => null, setItem: () => {} }, Math: { random: () => 0.2 }, document: { documentElement: { setAttribute: (k: string, v: string) => { attrs[k] = v; } } } };
  vm.runInNewContext(source, ctx);
  expect([attrs, ctx.window.__shawarmaX]).toEqual([{}, undefined]);
});

test('a visitor is put on a side once and keeps it', () => {
  const store = new Map<string, string>();
  expect(run("{ id: 'hero-1' }", store, 0.7)).toEqual({ attrs: { 'data-x-variant': 'b' }, x: 'hero-1:b' });
  // the next visit: the stored side wins over a new draw
  expect(run("{ id: 'hero-1' }", store, 0.1)).toEqual({ attrs: { 'data-x-variant': 'b' }, x: 'hero-1:b' });
  expect(run("{ id: 'hero-2' }", store, 0.1).x).toBe('hero-2:a');
});

test('no storage: side A, not counted', () => {
  expect(run("{ id: 'hero-1' }", null)).toEqual({ attrs: {}, x: undefined });
});

test('the side goes to Umami as session data; nonsense in the global is ignored', () => {
  expect(experimentSide({ __shawarmaX: 'hero-1:b' } as unknown as Window)).toBe('hero-1:b');
  expect(experimentSide({ __shawarmaX: '<script>' } as unknown as Window)).toBeNull();
  expect(experimentSide({} as Window)).toBeNull();
  expect(visitData('tiktok', 'hero-1:a')).toEqual({ src: 'tiktok', x: 'hero-1:a' });
  expect(visitData(null, null)).toBeUndefined();
});
