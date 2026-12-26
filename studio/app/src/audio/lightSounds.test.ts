import { afterEach, expect, test, vi } from 'vitest';
import { LIGHT_LIST, type LightList } from '@shawarma/shared';
import { asOriginal, createLightSounds, fontOfNames, PROBE, bytesOf, probeOk, zoneNamed, zoneOutOfFont, type LightWorld } from './lightSounds';
import { originalsFromSearch } from '../runtime/packs';
import { runtimeUrl } from '../runtime/client';

const P = 'https://x.test/packs', O = 'https://x.test';
const list: LightList = { v: 1, wav: { VCSL: ['none.wav'] }, flac: { VCSL: ['f.wav'] }, gm: { font: [[6000, 0, 60, 1, 2, 0, 0, 44100], [7200, 61, 127, 1, 2, 0, 0, 44100]] } };
const text = (s: string) => new TextEncoder().encode(s);
const ogg = (frames: number, rate: number) => text(`OggS${'.'.repeat(60)}SHAWARMA_LENGTH=${frames}/${rate}${'\u0001'.repeat(20)}`);

class Buf {
  data: Float32Array[];
  constructor(readonly numberOfChannels: number, readonly length: number, readonly sampleRate: number, readonly from = '') { this.data = Array.from({ length: numberOfChannels }, () => new Float32Array(length).fill(0.5)); }
  getChannelData(c: number) { return this.data[c]; }
}
const ctx = { createBuffer: (c: number, n: number, r: number) => new Buf(c, n, r) } as unknown as BaseAudioContext;
/** A server with these files, and a decoder that gives what `lengths` says for a file. */
function world(files: Record<string, Uint8Array | string>, o: { opus?: boolean; decoded?: (name: string) => Buf | null } = {}) {
  const asked: string[] = [];
  const names = new Map<string, string>(), decoded: string[] = [];
  const w: LightWorld = {
    fetch: (async (url: string) => {
      asked.push(url.replace(`${O}/`, ''));
      const f = files[url.replace(`${O}/`, '')];
      if (f === undefined) return new Response('no', { status: 404 });
      const body = typeof f === 'string' ? text(f) : f;
      names.set(String.fromCharCode(...body), url);
      return new Response(body as BodyInit);
    }) as typeof fetch,
    decode: async (_c, data) => {
      const url = names.get(String.fromCharCode(...new Uint8Array(data))) ?? '?';
      // as a browser: the bytes are taken away, and a second decode of them fails
      if (data.byteLength === 0) throw new Error('detached');
      structuredClone(data, { transfer: [data] });
      decoded.push(url.replace(`${O}/`, ''));
      const b = o.decoded ? o.decoded(url.replace(`${O}/`, '')) : new Buf(2, 1000, 48000, url);
      if (!b) throw new Error('cannot decode');
      return b as unknown as AudioBuffer;
    },
    readsOpus: async () => o.opus ?? true,
  };
  return { asked, decoded, light: createLightSounds(w, P, O) };
}
const index = { [`packs/${LIGHT_LIST}`]: JSON.stringify(list) };
/** The bytes the soundfont loader hands to the decoder (@strudel/soundfonts fontloader.mjs, getBuffer): as long as the
 *  base64 text, so with zeros after the file itself. */
function loaderBytes(file: string): ArrayBuffer {
  const view = new Uint8Array(new ArrayBuffer(file.length)), decoded = atob(file);
  for (let i = 0; i < decoded.length; i++) view[i] = decoded.charCodeAt(i);
  return view.buffer;
}
/** As superdough does it. */
async function play(light: ReturnType<typeof createLightSounds>, url: string, own: (u: string) => Promise<Response>) {
  const r = (await light.answer(url)) ?? await own(url);
  return light.decode(ctx, await r.arrayBuffer()) as unknown as Promise<Buf>;
}
afterEach(() => { vi.useRealTimers(); });

test('a recording comes as its copy, at the exact length of the original', async () => {
  const { light, asked } = world({ ...index, 'packs/light-1/VCSL/a.ogg': ogg(918, 44100) });
  const b = await play(light, `${P}/VCSL/a.wav`, async () => { throw new Error('the original was asked for'); });
  // 918 frames at 44.1 kHz are 999.18 at 48 kHz: a browser gives 999 for the WAV
  expect([b.length, b.numberOfChannels, b.sampleRate]).toEqual([999, 2, 48000]);
  expect(asked).toEqual([`packs/${LIGHT_LIST}`, 'packs/light-1/VCSL/a.ogg']);
});

test('the length: cut, or filled with its last sample by a sample or two; anything else is not the sound', () => {
  const b = (n: number) => new Buf(1, n, 48000) as unknown as AudioBuffer;
  expect(asOriginal(ctx, b(48000), 44100, 44100)!.length).toBe(48000);
  expect(asOriginal(ctx, b(48960), 44100, 44100)!.length).toBe(48000);   // the last packet's filling
  const short = asOriginal(ctx, b(47999), 44100, 44100)!;
  expect([short.length, short.getChannelData(0)[47999]]).toEqual([48000, 0.5]);
  expect(asOriginal(ctx, b(47000), 44100, 44100)).toBeNull();
  expect(asOriginal(ctx, b(52000), 44100, 44100)).toBeNull();
});

test('the original plays: no list yet, no copy, a copy that is gone, one that cannot be read or has another length, a browser without Opus', async () => {
  const wav = { 'packs/VCSL/a.wav': 'the wav', 'packs/VCSL/none.wav': 'the wav' }, copy = { 'packs/light-1/VCSL/a.ogg': ogg(918, 44100) };
  const cases: [string, Parameters<typeof world>, string][] = [
    ['no list', [{ ...wav }], 'a'], ['a broken list', [{ ...wav, ...copy, [`packs/${LIGHT_LIST}`]: '{"v":1' }], 'a'], ['none made', [{ ...wav, ...index }], 'none'],
    ['gone', [{ ...wav, ...index }], 'a'],
    ['unreadable', [{ ...wav, ...index, ...copy }, { decoded: (n) => (n.endsWith('.ogg') ? null : new Buf(1, 7, 48000)) }], 'a'],
    ['too short', [{ ...wav, ...index, ...copy }, { decoded: (n) => (n.endsWith('.ogg') ? new Buf(1, 500, 48000) : new Buf(1, 7, 48000)) }], 'a'],
    ['no Opus', [{ ...wav, ...index, ...copy }, { opus: false }], 'a'],
  ];
  for (const [what, args, name] of cases) {
    const { light, asked } = world(...args);
    const w = args[0];
    const b = await play(light, `${P}/VCSL/${name}.wav`, async () => new Response(w[`packs/VCSL/${name}.wav`] as string));
    expect(b.length, what).toBe(args[1]?.decoded ? 7 : 1000);
    if (what === 'no Opus') expect(asked).not.toContain('packs/light-1/VCSL/a.ogg');
  }
});

test('FLAC copies need no Opus', async () => {
  const { light, asked } = world({ ...index, 'packs/light-1/VCSL/f.flac': 'fLaC...' }, { opus: false });
  await play(light, `${P}/VCSL/f.wav`, async () => { throw new Error('the original was asked for'); });
  expect(asked).toContain('packs/light-1/VCSL/f.flac');
});

test('a list that hangs holds nobody up for long', async () => {
  vi.useFakeTimers();
  const light = createLightSounds({ fetch: (() => new Promise(() => {})) as unknown as typeof fetch, decode: async () => new Buf(1, 1, 1) as unknown as AudioBuffer, readsOpus: async () => true }, P, O);
  const a = light.answer(`${P}/VCSL/a.wav`);
  await vi.advanceTimersByTimeAsync(3000);
  expect(await a).toBeNull();
});

test('our own kits have copies with no list and no packs; anything else is left alone', async () => {
  const { light } = world({ 'kits/light/oud/a2.ogg': ogg(918, 44100) });
  expect(await light.answer(`${O}/kits/oud/a2.wav`)).not.toBeNull();
  for (const u of [`${O}/kits/shawarma-kits.json`, `${P}/vcsl.json`, `${P}/piano/A0v8.mp3`, 'https://y.test/a.wav', `${O}/samples/t/p/kick/a.wav`]) expect(await light.answer(u), u).toBeNull();
});

test('an instrument: the soundfont loader gets the same key ranges, and only the part that plays is fetched', async () => {
  const { light, asked } = world({ ...index, 'packs/light-1/gm/font/1.mp3': 'ID3 high' });
  const js = await (await light.answer(`${P}/gm/font.js`))!.text();
  // the loader's own two lines (@strudel/soundfonts fontloader.mjs)
  const [, data] = js.split('={');
  const zones = (0, eval)(`{${data}`) as { keyRangeLow: number; keyRangeHigh: number; originalPitch: number; file: string }[];
  expect(zones.map((z) => [z.originalPitch, z.keyRangeLow, z.keyRangeHigh])).toEqual([[6000, 0, 60], [7200, 61, 127]]);
  await light.ready('font', 70);
  expect((await light.decode(ctx, loaderBytes(zones[1].file)) as unknown as Buf).from).toBe(`${P}/light-1/gm/font/1.mp3`);
  expect(asked.filter((u) => u.includes('gm/'))).toEqual(['packs/light-1/gm/font/1.mp3']);
});

test('the pitches of one key range share its part: fetched once, decoded once, at any time', async () => {
  const { light, asked, decoded } = world({ ...index, 'packs/light-1/gm/font/1.mp3': 'ID3 high' });
  await light.answer(`${P}/gm/font.js`);
  const name = /"file":"([^"]+)"/.exec(fontOfNames('font', [list.gm.font[0], list.gm.font[1]]).split('},{')[1])![1];
  const pitch = async (midi: number) => { await light.ready('font', midi); return light.decode(ctx, loaderBytes(name)); };
  const [a, b] = await Promise.all([pitch(70), pitch(72)]);
  const c = await pitch(74);
  expect([a === b, a === c]).toEqual([true, true]);
  expect(asked.filter((u) => u.includes('gm/'))).toEqual(['packs/light-1/gm/font/1.mp3']);
  expect(decoded).toEqual(['packs/light-1/gm/font/1.mp3']);
});

test('a part that is gone comes out of the whole file; when that fails too, "Get ready" hears of it and may ask again', async () => {
  const whole = `var _x={ zones:[{file:'${btoa('ID3 low')}'},{file:'${btoa('ID3 high')}'}]};`;
  expect(new TextDecoder().decode(zoneOutOfFont(whole, 1)!)).toBe('ID3 high');
  const a = world({ ...index, 'packs/gm/font.js': whole });
  await a.light.ready('font', 70);
  const files: Record<string, string> = { ...index };
  const b = world(files);
  await expect(b.light.ready('font', 70)).rejects.toThrow();
  files['packs/light-1/gm/font/1.mp3'] = 'ID3 high';
  await b.light.ready('font', 70);
  // an instrument that is not split, a pitch it does not have: the loader deals with it, as before
  await b.light.ready('other', 70);
  await b.light.ready('font', 200);
});

test('names of parts are read back, other sounds are not taken for one', () => {
  const file = /"file":"([^"]+)"/.exec(fontOfNames('0240_JCLive_sf2_file', list.gm.font))![1];
  for (const b of [bytesOf(file), loaderBytes(file)]) expect(zoneNamed(new Uint8Array(b))).toEqual({ font: '0240_JCLive_sf2_file', zone: 0 });
  expect(zoneNamed(text('ID3 something'))).toBeNull();
});

test('the test tone is Ogg Opus; it must come out whole and in its place', () => {
  expect(String.fromCharCode(...new Uint8Array(bytesOf(PROBE)).slice(0, 4))).toBe('OggS');
  const tone = (n: number, at: number) => ({ length: n, getChannelData: () => Float32Array.from({ length: n }, (_, i) => (i >= at ? 0.5 : 0)) });
  expect(probeOk(tone(4800, 2400))).toBe(true);
  expect(probeOk(tone(4800, 2712))).toBe(false);   // the encoder's lead-in not taken away
  expect(probeOk(tone(3840, 2400))).toBe(false);
  expect(probeOk(tone(4800, 9999))).toBe(false);
});

test('the render worker\'s page asks for the original recordings', () => {
  expect(originalsFromSearch(runtimeUrl('/runtime.html', 'n', new URL(O), 'hosted', P, true).search)).toBe(true);
  expect(originalsFromSearch(runtimeUrl('/runtime.html', 'n', new URL(O), 'hosted', P).search)).toBe(false);
});
