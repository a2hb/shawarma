// The web player's files in the game files' zip: the script (shared/stage.mjs as a plain script, so a page needs no
// bundler) and the example page. The same files are on the site under /game (studio/app/public/game), with a track of
// ours, made by gameProof.dev.ts; a test keeps the two the same.
import fs from 'node:fs/promises';
import path from 'node:path';
import { BADGE_FILES, badgeFile, badgeText, type BadgeTheme } from '@shawarma/shared';

const shared = path.resolve(import.meta.dirname, '../../../studio/shared/src');
/** Where the badge's pictures are kept: the site's own (scripts/brand/badge.py draws them). */
const badges = path.resolve(import.meta.dirname, '../../../studio/app/public/brand');

/** stage.mjs with its exports taken off, as `window.ShawarmaPlayer`. */
export async function playerScript(): Promise<string> {
  const body = (await fs.readFile(path.join(shared, 'stage.mjs'), 'utf8')).replace(/^\/\/ \(Shawarma: .*\n/m, '').replace(/^export /gm, '');
  if (/^\s*(import|export)\b/m.test(body)) throw new Error('the player script must stand alone');
  return `(() => {\n'use strict';\n${body.trim()}\n\nglobalThis.ShawarmaPlayer = { create: createStage };\n})();\n`;
}

/** File name to content, for the zip's `web` folder and the site's /game. */
export async function playerFiles(): Promise<Record<string, string>> {
  const read = (f: string) => fs.readFile(path.join(shared, 'game', f), 'utf8');
  const badge = (theme: BadgeTheme) => fs.readFile(path.join(badges, badgeFile(theme)), 'utf8');
  return {
    'shawarma-player.js': await playerScript(), 'example.html': await read('example.html'), 'example.js': await read('example.js'),
    [badgeFile('light')]: await badge('light'), [badgeFile('dark')]: await badge('dark'),
  };
}

/** The helpers for the two engines, at their place in the zip. The same files are on the site under /game. */
export const HELPERS = { 'godot/shawarma_music.gd': 'shawarma_music.gd', 'unity/ShawarmaMusic.cs': 'ShawarmaMusic.cs' } as const;
export async function helperFiles(): Promise<Record<string, string>> {
  return Object.fromEntries(await Promise.all(Object.entries(HELPERS).map(async ([to, f]) => [to, await fs.readFile(path.join(shared, 'game', f), 'utf8')])));
}

/** The badge's pictures and the snippet. */
export async function badgeFiles(): Promise<{ file: string; from: Uint8Array }[]> {
  const pictures = await Promise.all(BADGE_FILES.map(async (f) => ({ file: `badge/${f}`, from: new Uint8Array(await fs.readFile(path.join(badges, f))) })));
  return [...pictures, { file: 'badge/read-me.txt', from: new TextEncoder().encode(badgeText()) }];
}
