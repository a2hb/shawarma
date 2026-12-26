import { expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LEADS, noteToNumber } from './arabic';
import { parseSoundPackSet, sampleMapFiles, soundCreditsFor, soundPacksFor, SOUND_ALIASES, SOUND_PACKS, usesOnlySoundsOf, VOICE_WORDS } from './soundPacks';

test('hosted offers only the cleanly licensed packs; local mode keeps all of them', () => {
  expect(soundPacksFor('hosted').map((p) => p.id)).toEqual(['shawarma-kits', 'piano', 'vcsl', 'uzu-drumkit', 'mridangam']);
  expect(soundPacksFor('all').map((p) => p.id)).toEqual(SOUND_PACKS.map((p) => p.id));
  expect(soundPacksFor('all').map((p) => p.id)).toEqual(['shawarma-kits', 'piano', 'vcsl', 'tidal-drum-machines', 'uzu-drumkit', 'uzu-wavetables', 'mridangam']);
  // every hosted pack has a licence to show, and the GM instruments are credited too
  for (const c of soundCreditsFor('hosted')) expect(c.licenceUrl).toMatch(/^https:\/\//);
  expect(soundCreditsFor('hosted').map((c) => c.licence)).toEqual(['CC0 1.0', 'CC BY 4.0', 'CC BY 3.0', 'CC0 1.0', 'Unlicense', 'CC BY-SA 4.0', 'MIT (as published)']);
  // a CC BY recording inside our own kits (the ney) is credited right after the kits, in both modes, and says it was changed
  const ney = soundCreditsFor('all')[1];
  expect(ney).toMatchObject({ author: 'ajaysm (Freesound)', licence: 'CC BY 4.0', sourceUrl: 'https://freesound.org/people/ajaysm/sounds/194637/' });
  expect(ney.title).toMatch(/ney/i);
  expect(ney.title).toMatch(/trimmed/);
});

test('every file the bundled kits name exists in app/public/kits', () => {
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../app/public/kits');
  const map = JSON.parse(fs.readFileSync(path.join(dir, 'shawarma-kits.json'), 'utf8'));
  const files = sampleMapFiles(map);
  for (const n of ['bongo/high.wav', 'conga/open.wav', 'ney/d5.wav', 'voice/c4.wav', 'voice/ah.wav', 'oud/a2.wav', 'rain/rain.wav', 'rain/light.wav']) expect(files).toContain(n);
  for (const f of files) expect(fs.existsSync(path.join(dir, f)), f).toBe(true);
});

/** A 16-bit PCM WAV's sample rate, channels and samples (-1..1). */
function readWav(file: string): { rate: number; channels: number; x: Float64Array } {
  const b = fs.readFileSync(file);
  let at = 12, rate = 0, channels = 0, bits = 0;
  while (at < b.length) {
    const id = b.toString('ascii', at, at + 4), size = b.readUInt32LE(at + 4);
    if (id === 'fmt ') { channels = b.readUInt16LE(at + 10); rate = b.readUInt32LE(at + 12); bits = b.readUInt16LE(at + 22); }
    if (id === 'data') {
      expect(bits).toBe(16);
      const x = new Float64Array(size / 2);
      for (let i = 0; i < x.length; i++) x[i] = b.readInt16LE(at + 8 + 2 * i) / 32768;
      return { rate, channels, x };
    }
    at += 8 + size + (size % 2);
  }
  throw new Error(`no data in ${file}`);
}

test('rain: two recorded loops (rain, rain_light) that repeat with no click: mono 44.1 kHz, 8-20 s, under -1 dB, light quieter', () => {
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../app/public/kits');
  const map = JSON.parse(fs.readFileSync(path.join(dir, 'shawarma-kits.json'), 'utf8'));
  expect(map.rain).toEqual(['rain/rain.wav']);
  expect(map.rain_light).toEqual(['rain/light.wav']);
  // the server's /kits/ route serves [a-z0-9-] names only (server/src/http/kits.ts): no underscore in a file name
  for (const f of sampleMapFiles(map)) expect(f, f).toMatch(/^[a-z0-9-]+\/[a-z0-9-]+\.wav$/);
  const rms = (x: Float64Array, a = 0, b = x.length) => { let s = 0; for (let i = a; i < b; i++) s += x[i] ** 2; return Math.sqrt(s / (b - a)); };
  const level: Record<string, number> = {};
  for (const name of ['rain', 'rain_light']) {
    const { rate, channels, x } = readWav(path.join(dir, map[name][0]));
    expect([rate, channels], name).toEqual([44100, 1]);
    expect(x.length / rate, name).toBeGreaterThanOrEqual(8);
    expect(x.length / rate, name).toBeLessThanOrEqual(20);
    expect(x.reduce((m, v) => Math.max(m, Math.abs(v)), 0), name).toBeLessThanOrEqual(10 ** (-1 / 20) + 1e-4);
    // the seam: the jump from the last sample to the first is no bigger than the steps beside it (machine.ts's join rule)
    const near = 2048;
    let step = 0;
    for (let i = x.length - near; i < x.length - 1; i++) step = Math.max(step, Math.abs(x[i + 1] - x[i]));
    for (let i = 0; i < near; i++) step = Math.max(step, Math.abs(x[i + 1] - x[i]));
    expect(Math.abs(x[0] - x[x.length - 1]), name).toBeLessThanOrEqual(step + 0.02);
    // ...and no dip or bump in level across it: the 50 ms either side match the whole loop within 3 dB
    const w = Math.round(0.05 * rate), whole = rms(x);
    for (const part of [rms(x, x.length - w), rms(x, 0, w)]) expect(Math.abs(20 * Math.log10(part / whole)), name).toBeLessThan(3);
    // rain, not silence: no stretch of 100 ms is 30 dB under the loop
    const h = Math.round(0.1 * rate);
    for (let i = 0; i + h <= x.length; i += h) expect(20 * Math.log10(rms(x, i, i + h) / whole), `${name} at ${i / rate}s`).toBeGreaterThan(-30);
    level[name] = 20 * Math.log10(whole);
  }
  expect(level.rain_light).toBeLessThan(level.rain);
});

test('sound aliases: what people call the rain loops (English and Arabic) points at sounds the kits have', () => {
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../app/public/kits');
  const map = JSON.parse(fs.readFileSync(path.join(dir, 'shawarma-kits.json'), 'utf8'));
  for (const name of Object.keys(SOUND_ALIASES)) expect(map[name], name).toBeDefined();
  for (const w of ['rain', 'rainfall', 'heavy rain', 'مطر']) expect(SOUND_ALIASES.rain, w).toContain(w);
  for (const w of ['light rain', 'drizzle', 'مطر خفيف']) expect(SOUND_ALIASES.rain_light, w).toContain(w);
});

test('oud: a recorded point every few semitones, so no note of its range is repitched more than 1 semitone', () => {
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../app/public/kits');
  const map = JSON.parse(fs.readFileSync(path.join(dir, 'shawarma-kits.json'), 'utf8'));
  const keys = Object.keys(map.oud).map((k) => noteToNumber(k)!);
  expect(keys.every((k) => Number.isInteger(k))).toBe(true);
  const oud = LEADS.find((l) => l.id === 'oud')!;
  for (let m = oud.range[0]; m <= oud.range[1] + 3; m++) {
    const far = Math.min(...keys.map((k) => Math.abs(k - m)));
    expect(far, `note ${m}`).toBeLessThanOrEqual(1);
  }
});

test('voice_words: one file per sung phrase, in VOICE_WORDS order (n picks the phrase)', () => {
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../app/public/kits');
  const map = JSON.parse(fs.readFileSync(path.join(dir, 'shawarma-kits.json'), 'utf8'));
  expect(VOICE_WORDS.length).toBeGreaterThanOrEqual(10);
  expect(map.voice_words).toEqual(VOICE_WORDS.map((w) => `words/${w.file}.wav`));
  for (const w of VOICE_WORDS) expect(w.words).toMatch(/^[A-Z][a-z' ]+$/);
});

test('SOUND_PACKS: empty means all, anything but hosted/all is refused', () => {
  expect(parseSoundPackSet(undefined)).toBe('all');
  expect(parseSoundPackSet('')).toBe('all');
  expect(parseSoundPackSet(' Hosted ')).toBe('hosted');
  expect(parseSoundPackSet('all')).toBe('all');
  expect(() => parseSoundPackSet('safe')).toThrow(/SOUND_PACKS must be hosted or all/);
});

test('code that names drum machines, wavetables or Dirt sounds does not fit the hosted set', () => {
  expect(usesOnlySoundsOf('s("bd sd").bank("RolandTR909")', 'hosted')).toBe(false);
  expect(usesOnlySoundsOf("s('bd').bank('tr808')", 'hosted')).toBe(false);
  expect(usesOnlySoundsOf('s("squelch").bank("wt_digital")', 'hosted')).toBe(false);
  expect(usesOnlySoundsOf('s("<casio:1 bd>")', 'hosted')).toBe(false);
  expect(usesOnlySoundsOf('sound("wt_vgame:3")', 'hosted')).toBe(false);
  expect(usesOnlySoundsOf('s("ta ki").bank("mridangam")', 'hosted')).toBe(true);
  expect(usesOnlySoundsOf('s("bd*4, [~ hh]*4").gain(.8)\nnote("c e").s("piano")', 'hosted')).toBe(true);
  expect(usesOnlySoundsOf('s("bd").bank("RolandTR909")', 'all')).toBe(true);
});

test('sound sources: a self-hosted packs URL, else Strudel\'s CDNs', async () => {
  const { GM_SOUNDFONT_CDN, SAMPLE_CDN, soundSources } = await import('./soundPacks');
  expect(soundSources(null)).toEqual({ samples: SAMPLE_CDN, soundfonts: GM_SOUNDFONT_CDN });
  expect(soundSources('')).toEqual({ samples: SAMPLE_CDN, soundfonts: GM_SOUNDFONT_CDN });
  expect(soundSources('https://shawarma.example/packs/')).toEqual({ samples: 'https://shawarma.example/packs', soundfonts: 'https://shawarma.example/packs/gm' });
  expect(soundSources('https://shawarma.example/packs?x=1#y')).toEqual({ samples: 'https://shawarma.example/packs', soundfonts: 'https://shawarma.example/packs/gm' });
  // not http(s): ignored
  for (const bad of ['javascript:alert(1)', 'data:text/plain,x', 'packs', '//evil.example/packs']) expect(soundSources(bad).samples, bad).toBe(SAMPLE_CDN);
});

test('a sample map rewritten to our origin: every _base points at the pack folder, the sounds stay', async () => {
  const { rewriteSampleMap, sampleMapFiles } = await import('./soundPacks');
  const map = {
    _base: 'https://raw.githubusercontent.com/tidalcycles/uzu-drumkit/main/',
    bd: ['bd/10_bd.wav', 'bd/11_bd.wav'],
    piano: { _base: 'https://raw.githubusercontent.com/felixroos/dough-samples/main/piano/', A0: 'A0v8.mp3', C1: ['C1v8.mp3'] },
    ws: ['Aerophones/Ball%20Whistle/Long-001.wav'],
  };
  const out = rewriteSampleMap(map, 'https://shawarma.example/packs/uzu-drumkit');
  expect(out).toEqual({
    _base: 'https://shawarma.example/packs/uzu-drumkit/',
    bd: ['bd/10_bd.wav', 'bd/11_bd.wav'],
    piano: { _base: 'https://shawarma.example/packs/uzu-drumkit/', A0: 'A0v8.mp3', C1: ['C1v8.mp3'] },
    ws: ['Aerophones/Ball%20Whistle/Long-001.wav'],
  });
  expect(JSON.stringify(out)).not.toMatch(/githubusercontent|b-cdn/);
  // a map without _base gets one
  expect(rewriteSampleMap({ hh: ['hh.wav'] }, 'https://x.example/p/')).toEqual({ _base: 'https://x.example/p/', hh: ['hh.wav'] });
  expect(sampleMapFiles(map).sort()).toEqual(['A0v8.mp3', 'Aerophones/Ball%20Whistle/Long-001.wav', 'C1v8.mp3', 'bd/10_bd.wav', 'bd/11_bd.wav']);
});
