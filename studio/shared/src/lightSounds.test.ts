import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { KITS_FLAC, KITS_WAV, lightFont, lightKitUrl, lightPackUrl, lightZoneUrl, originalLength, parseLightList, type LightList } from './lightSounds';

const P = 'https://x.test/packs';
const list: LightList = { v: 1, wav: { VCSL: ['a/no copy.wav'], mrid: [] }, flac: { VCSL: ['a/bright#1.wav'], mrid: [] }, gm: { '0000_x': [[6000, 0, 127, 0, 0, 0, 0, 44100]] } };

test('a recording of a pack: its copy, FLAC where the list says so, none where there is none', () => {
  expect(lightPackUrl(`${P}/VCSL/a/Ball%20Whistle/b.wav`, P, list)).toEqual({ url: `${P}/light-1/VCSL/a/Ball%20Whistle/b.ogg`, kind: 'opus' });
  expect(lightPackUrl(`${P}/VCSL/a/bright%231.wav`, P, list)).toEqual({ url: `${P}/light-1/VCSL/a/bright%231.flac`, kind: 'flac' });
  expect(lightPackUrl(`${P}/VCSL/a/no%20copy.wav`, P, list)).toBeNull();
  // a folder the list does not know, no list, another file, another host, a path that leaves the folder
  for (const u of [`${P}/uzu-drumkit/bd/1.wav`, `${P}/piano/A0v8.mp3`, `${P}/vcsl.json`, 'https://y.test/packs/VCSL/a/b.wav', `${P}/VCSL/../gm/b.wav`, `${P}/VCSL/%E0%A4%A.wav`, `${P}/constructor/b.wav`]) expect(lightPackUrl(u, P, list), u).toBeNull();
  expect(lightPackUrl(`${P}/VCSL/a/b.wav`, P, null)).toBeNull();
});

test('an instrument that is split, and where its parts are', () => {
  expect(lightFont(`${P}/gm/0000_x.js`, P, list)?.zones).toHaveLength(1);
  for (const u of [`${P}/gm/0001_y.js`, `${P}/gm/constructor.js`, `${P}/gm/../0000_x.js`]) expect(lightFont(u, P, list), u).toBeNull();
  expect(lightFont(`${P}/gm/0000_x.js`, P, null)).toBeNull();
  expect(lightZoneUrl(P, '0000_x', 2)).toBe(`${P}/light-1/gm/0000_x/2.mp3`);
});

test('a list that is not one is no list', () => {
  expect(parseLightList(JSON.parse(JSON.stringify(list)))).toEqual(list);
  for (const v of [null, [], {}, { ...list, v: 2 }, { ...list, wav: { a: 'b' } }, { ...list, flac: undefined }, { ...list, gm: { a: [] } }, { ...list, gm: { a: [[1, 2]] } }, { ...list, gm: { a: [[6000, 0, 127, 0, 0, 0, 0, 'x']] } }]) expect(parseLightList(v)).toBeNull();
});

test('every recording of our own kits has the copy the player asks for, and no other lies there', () => {
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../app/public/kits');
  const wavs = (fs.readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith('.wav'));
  const asked = wavs.map((f) => lightKitUrl(`https://x.test/kits/${f}`, 'https://x.test')).filter((c) => c !== null).map((c) => c.url.slice('https://x.test/kits/light/'.length));
  expect(asked.length).toBe(wavs.length - KITS_WAV.length);
  expect((fs.readdirSync(path.join(dir, 'light'), { recursive: true }) as string[]).filter((f) => /\.\w+$/.test(f)).sort()).toEqual(asked.sort());
  for (const k of [...KITS_FLAC, ...KITS_WAV]) expect(wavs).toContain(`${k}.wav`);
  for (const f of asked.filter((x) => x.endsWith('.ogg'))) {
    const wav = fs.readFileSync(path.join(dir, f.replace(/\.ogg$/, '.wav')));
    expect(originalLength(fs.readFileSync(path.join(dir, 'light', f)))?.rate, f).toBe(wav.readUInt32LE(24));
  }
  expect(lightKitUrl('https://x.test/kits/shawarma-kits.json', 'https://x.test')).toBeNull();
  expect(lightKitUrl('https://y.test/kits/808/bd.wav', 'https://x.test')).toBeNull();
});

test('the empty list a first deploy leaves is a list, and stands for no copy at all', () => {
  const list = parseLightList(JSON.parse('{"v":1,"wav":{},"flac":{},"gm":{}}'));
  expect(list).not.toBeNull();
  expect(lightPackUrl('https://x.test/packs/VCSL/a/b.wav', 'https://x.test/packs', list)).toBeNull();
});
