import fs from 'node:fs';
import { expect, test } from 'vitest';

// A slow line shows the prerendered cards seconds before the page's script: a tap then was lost.
test('a scene tapped before the page script is kept by theme.js, the first script of every page', () => {
  const handlers: ((e: unknown) => void)[] = [];
  const attrs: Record<string, string> = {}, lit: string[] = [];
  const room = { querySelectorAll: () => [], setAttribute: (k: string, v: string) => { attrs[k] = v; } };
  const card = { closest: () => room, classList: { add: (c: string) => lit.push(c) }, getAttribute: () => 'tavern/brawl' };
  const code = fs.readFileSync(new URL('../../public/theme.js', import.meta.url), 'utf8');
  const part = code.slice(code.indexOf('// A scene of the game table'));
  new Function('document', part)({ addEventListener: (_: string, f: (e: unknown) => void) => handlers.push(f) });
  handlers.forEach((f) => f({ target: { closest: (s: string) => (s.includes('[data-table-room]:not([data-live])') ? card : null) } }));
  expect(attrs['data-early']).toBe('tavern/brawl');
  expect(lit).toEqual(['coming']);
});
