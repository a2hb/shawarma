import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { engineFile, enginePieces, engineStem, tempoSheet } from './gameKit';

test('file names are safe in every tool: a-z, 0-9 and _, a letter first, and one of a kind for each track', () => {
  expect(engineStem('Tavern night', 'ab12cd34')).toBe('tavern_night');
  expect(engineStem('8-bit Cave!', 'ab12cd34')).toBe('track_8_bit_cave');
  expect(engineStem('Café del mar', 'x')).toBe('cafe_del_mar');
  // no Latin letters, or some lost: the seed keeps two tracks apart
  expect(engineStem('ليلة', 'AB12-cd34')).toBe('ab12cd');
  expect(engineStem('ليلة', '12ab')).toBe('track_12ab');
  expect(engineStem('ليلة Boss', 'ab12cd34')).not.toBe(engineStem('معركة Boss', 'ff00ff00'));
  expect(engineStem('', '')).toBe('track');
  for (const n of ['Tavern night', 'ليلة', '夜', '🎵', 'CON', 'a'.repeat(90)]) expect(engineStem(n, '9f3a21bc')).toMatch(/^[a-z][a-z0-9_]{0,45}$/);
  expect(enginePieces(['menu', 'bar-fight', 'قائمة', 'Menu'])).toEqual(['menu', 'bar_fight', 'scene_3', 'menu_2']);
  expect(engineFile('layers', 'tavern_night', 'calm')).toBe('layers/tavern_night_calm');
});

test('the tempo sheet: one line a file, the loop in seconds and samples, empty when it plays once', () => {
  const csv = tempoSheet([
    { file: 'music/a_boss.wav', bpm: 104, bars: 4, frames: 443077, loop: { start: 0, end: 443077 }, key: 'D minor' },
    { file: 'music/a_intro.wav', bpm: 104, bars: 2, frames: 221538, loop: null, key: null },
  ], 48000);
  const [head, a, b, end] = csv.split('\r\n');
  expect(head).toBe('file,tempo_bpm,beats_per_bar,length_bars,length_seconds,loop_start_seconds,loop_end_seconds,loop_start_sample,loop_end_sample,key');
  expect(a).toBe('music/a_boss.wav,104,4,4,9.230771,0,9.230771,0,443077,D minor');
  expect(b).toBe('music/a_intro.wav,104,4,2,4.615375,,,,,');
  expect(end).toBe('');
});

const game = (f: string) => readFileSync(path.join(import.meta.dirname, 'game', f), 'utf8');
/** Outside words in quotes and comments, every bracket is closed by its own kind. */
function balanced(code: string, comment: RegExp) {
  const bare = code.replace(/"(?:[^"\\\n]|\\.)*"/g, '""').replace(comment, '');
  const stack: string[] = [];
  for (const c of bare) {
    if ('([{'.includes(c)) stack.push(c);
    if (')]}'.includes(c) && '([{'.indexOf(stack.pop() ?? '?') !== ')]}'.indexOf(c)) return false;
  }
  return stack.length === 0;
}

// neither engine runs here: this reads the scripts as text (the engine calls were checked against the docs by hand)
test('the Godot helper: tabs only, brackets closed, every name it reads is in track.json', () => {
  const gd = game('shawarma_music.gd');
  expect(balanced(gd, /#.*$/gm)).toBe(true);
  expect(gd.split('\n').filter((l) => /^\t* +\S/.test(l))).toEqual([]);
  for (const l of gd.split('\n')) if (/^\t*(func|if|elif|else|for|while|match)\b/.test(l)) expect(l.replace(/\s*#.*$/, ''), l).toMatch(/:( \S.*)?$/);
  for (const name of ['AudioStreamInteractive', 'TRANSITION_FROM_TIME_NEXT_BAR', 'TRANSITION_TO_TIME_SAME_POSITION', 'switch_to_clip']) expect(gd).toContain(name);
  const known = new Set(['title', 'bpm', 'key', 'beats_per_bar', 'sample_rate', 'tracks', 'stingers', 'name', 'bars', 'frames', 'once', 'file', 'levels', 'mix', 'layer', 'intro', 'at', 'stop']);
  expect([...gd.matchAll(/\["([a-z_]+)"\]/g)].map((m) => m[1]).filter((k) => !known.has(k))).toEqual([]);
  expect(gd).not.toMatch(/strudel|\bsongs?\b/i);
});

test('the Unity helper: braces closed, and its fields are the ones in track.json', () => {
  const cs = game('ShawarmaMusic.cs');
  expect(balanced(cs, /\/\/.*$/gm)).toBe(true);
  for (const name of ['PlayScheduled', 'AudioSettings.dspTime', 'JsonUtility.FromJson']) expect(cs).toContain(name);
  // JsonUtility fills fields by name: the types in the script have the fields of EngineList
  for (const [cls, fields] of Object.entries({
    TrackList: ['beats_per_bar', 'sample_rate', 'tracks', 'stingers'], Track: ['name', 'bars', 'frames', 'once', 'file', 'levels', 'intro'],
    Layer: ['name', 'layer'], Intro: ['file', 'frames'], Sting: ['name', 'file', 'frames', 'at', 'stop'],
  })) {
    const body = new RegExp(`class ${cls}\\s*\\{([^}]*)\\}`).exec(cs)?.[1] ?? '';
    for (const f of fields) expect(body, `${cls}.${f}`).toMatch(new RegExp(`\\b${f}\\b`));
  }
  expect(cs).not.toMatch(/strudel|\bsongs?\b/i);
});
