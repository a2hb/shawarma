import { afterEach, expect, test } from 'vitest';
import { rw, setRuntimeLang } from './words';

afterEach(() => setRuntimeLang('en'));

test('the runtime speaks the language the handshake gives it, English otherwise', () => {
  expect(rw().tapOn).toBe('Tap to turn on sound');
  setRuntimeLang('ar');
  expect(rw().tapOn).toMatch(/الصوت/);
  expect(rw().noSound('kick')).toContain('«kick»');
  setRuntimeLang('xx');
  expect(rw().clickOn).toBe('Click to turn on sound');
});

test('every Arabic message is Arabic, and every English one says "track", never "song"', () => {
  setRuntimeLang('ar');
  const ar = Object.values(rw()).map((v) => (typeof v === 'function' ? (v as (...a: unknown[]) => string)('x', 'y') : v));
  for (const s of ar) expect(s).toMatch(/[؀-ۿ]/);
  setRuntimeLang('en');
  const en = Object.values(rw()).map((v) => (typeof v === 'function' ? (v as (...a: unknown[]) => string)('x', 'y') : v));
  for (const s of en) expect(s).not.toMatch(/\bsongs?\b/i);
});
