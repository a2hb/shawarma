// The three guides about the Strudel language (/learn/tutorial, /learn/drum-patterns, /learn/cheat-sheet) are only
// drawn by the prerender (seo/render.tsx), so their words never weigh on the app.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const SRC = path.dirname(fileURLToPath(import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return sources(p);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts') ? [p] : [];
  });
}

test('the guides that name Strudel are drawn only by the public-site prerender, never in the app', () => {
  const importers = (mod: string) => sources(SRC).filter((f) => new RegExp(`from '[^']*/${mod}'`).test(readFileSync(f, 'utf8'))).map((f) => path.relative(SRC, f).split(path.sep).join('/'));
  for (const mod of ['learn/Tutorial', 'learn/DrumPatterns', 'learn/CheatSheet']) expect(importers(mod), mod).toEqual(['seo/render.tsx']);
  expect(importers('routes').filter((f) => !/^(seo|landing)\//.test(f))).toEqual([]);
  // the guides' words (content files) are read only by the guides themselves; their titles only by seo/routes.ts
  for (const [mod, by] of [['content/tutorial.en', 'landing/learn/Tutorial.tsx'], ['content/drumPatterns.en', 'landing/learn/DrumPatterns.tsx'], ['content/cheatSheet.en', 'landing/learn/CheatSheet.tsx'],
    ['content/tutorial.ar', 'landing/learn/Tutorial.tsx'], ['content/drumPatterns.ar', 'landing/learn/DrumPatterns.tsx'], ['content/cheatSheet.ar', 'landing/learn/CheatSheet.tsx'], ['content/guideSeo', 'seo/routes.ts']]) expect(importers(mod), mod).toEqual([by]);
});

test('a snippet opened from a guide is named for the guide', async () => {
  const { openRequest } = await import('./projects/openLink');
  expect(openRequest('/open', '?snippet=first')?.name).toBe('Guide example');
});
