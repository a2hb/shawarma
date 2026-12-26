import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { CLIP_FILES, clipSpec, clipSrc, learnClips } from './audio';
import { TEASER_SECONDS, TEASERS } from '../teasers';
import { CHEAT_SHEET, SNIPPETS } from './snippets';
import { TEMPLATES } from '../../projects/templates';
import { MADE_SONGS } from '../made/pages';
import { TOOL_SONGS } from '../made/tools';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../public/learn-audio');
const clips = learnClips();
const hash = (spec: string) => createHash('sha256').update(spec).digest('hex').slice(0, 12);
const RERUN = 'run `pnpm -C studio/app learn-audio` and commit public/learn-audio and audio.json';

test('every snippet, cheat-sheet row, example song, home-page teaser and "Made for" track has a clip, keys unique', () => {
  const cheatRows = CHEAT_SHEET.reduce((n, g) => n + g.rows.length, 0);
  expect(clips).toHaveLength(Object.keys(SNIPPETS).length + cheatRows + TEMPLATES.length + TEASERS.length + MADE_SONGS.length + TOOL_SONGS.length);
  expect(new Set(clips.map((c) => c.key)).size).toBe(clips.length);
});

test('every clip has a recording made from its current code', () => {
  for (const c of clips) {
    const f = CLIP_FILES[c.key];
    expect(f, `${c.key} has no recording: ${RERUN}`).toBeDefined();
    expect(f.hash, `${c.key}'s recording is of older code: ${RERUN}`).toBe(hash(clipSpec(c)));
    expect(f.file).toBe(`${c.key}-${f.hash}.mp3`);
    expect(fs.existsSync(path.join(dir, f.file)), `${f.file} is missing: ${RERUN}`).toBe(true);
    expect(clipSrc(c.key)).toBe(`/learn-audio/${f.file}`);
  }
});

test('no recording or manifest entry is left over', () => {
  const keys = new Set(clips.map((c) => c.key));
  expect(Object.keys(CLIP_FILES).filter((k) => !keys.has(k)), RERUN).toEqual([]);
  const used = new Set(Object.values(CLIP_FILES).flatMap((f) => [f.file, f.notes]));
  expect(fs.readdirSync(dir).filter((f) => !used.has(f)), RERUN).toEqual([]);
});

// the notes behind each recording (playingNotes.ts outlines them as they sound): in time, and in the code
test('every recording has its notes, within the recording and within its code', () => {
  for (const c of clips) {
    const f = CLIP_FILES[c.key];
    expect(f.notes, `${c.key}: ${RERUN}`).toBe(`${c.key}-${f.hash}.notes.json`);
    const notes = JSON.parse(fs.readFileSync(path.join(dir, f.notes!), 'utf8')) as [number, number, [number, number][]][];
    expect(notes.length, c.key).toBeGreaterThan(0);
    // plain checks, one expect per clip: thousands of notes, and an expect each ran past the time limit
    const bad = notes.filter(([s, e, locs]) => !(s >= 0 && s <= f.seconds + 0.5 && e > s && locs.every(([a, b]) => a < b && b <= c.code.length)));
    expect(bad, `${c.key}: notes outside the recording or the code`).toEqual([]);
  }
});

test('short loops stay small and short; teasers about 14 s and small; example songs about half a minute', () => {
  for (const c of clips) {
    const f = CLIP_FILES[c.key];
    const bytes = fs.statSync(path.join(dir, f.file)).size;
    if (c.key.startsWith('teaser-')) { expect(f.seconds).toBe(TEASER_SECONDS); expect(bytes, c.key).toBeLessThan(180_000); }
    else if (c.seconds) { expect(f.seconds).toBeGreaterThanOrEqual(20); expect(f.seconds).toBeLessThanOrEqual(30); expect(bytes).toBeLessThan(500_000); }
    else { expect(f.seconds).toBeLessThanOrEqual(12); expect(bytes, c.key).toBeLessThan(150_000); }
  }
});

test('clipSrc: only our own keys', () => {
  expect(clipSrc('nope')).toBeNull();
  expect(clipSrc('__proto__')).toBeNull();
  expect(clipSrc('constructor')).toBeNull();
});

test("the home page's teasers name their templates as the templates do", () => {
  for (const t of TEASERS) {
    const tpl = TEMPLATES.find((x) => x.id === t.id);
    expect(tpl, t.id).toBeDefined();
    expect(t.name).toBe(tpl!.name);
    expect(t.sound).toBe(tpl!.sound);
  }
});
