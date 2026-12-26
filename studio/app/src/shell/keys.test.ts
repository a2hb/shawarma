// Enter during an input method's composition is never a send (audit F2): one helper, used by every Enter handler.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { composing, isEnter } from './keys';

test('Enter is a send only outside a composition', () => {
  expect(isEnter({ key: 'Enter' })).toBe(true);
  expect(isEnter({ key: 'Enter', isComposing: true })).toBe(false);
  expect(isEnter({ key: 'Enter', keyCode: 229 })).toBe(false);                       // Safari's committing keydown
  expect(isEnter({ key: 'Enter', nativeEvent: { isComposing: true } })).toBe(false); // a React event
  expect(isEnter({ key: 'Enter', nativeEvent: { keyCode: 229 } })).toBe(false);
  expect(isEnter({ key: 'a' })).toBe(false);
  expect(composing({ key: 'Process', keyCode: 229 })).toBe(true);
});

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(dir, e.name);
  if (e.isDirectory()) return sources(p);
  return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
});

test("no Enter handler reads e.key === 'Enter' by hand (it would send during a composition)", () => {
  // the editor's Mod+Enter is CodeMirror's key, which already ignores compositions
  const allowed = new Set(['editor/Editor.tsx', 'shell/keys.ts']);
  const found = sources(SRC).filter((f) => !allowed.has(path.relative(SRC, f)))
    .flatMap((f) => readFileSync(f, 'utf8').split('\n').map((l, i) => [l, i] as const)
      .filter(([l]) => /\.key\s*===\s*'Enter'|\bk\s*===\s*'Enter'/.test(l)).map(([, i]) => `${path.relative(SRC, f)}:${i + 1}`));
  expect(found).toEqual([]);
});
