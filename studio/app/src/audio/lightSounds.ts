// The player loads the light copy of a recorded sound where there is one (shared/src/lightSounds.ts), and gets exactly
// what the original gives: same length, same start. superdough and the soundfont loader know nothing of it: they ask
// `fetch` for the original's address and `decodeAudioData` for its samples, and both are answered here.
//
// Whatever goes wrong (no list yet, a copy gone, a browser that cannot read Opus, a copy that comes out with another
// length), the original is loaded, as before.
import { lightFont, lightKitUrl, lightPackUrl, lightZoneUrl, LIGHT_LIST, originalLength, parseLightList, type LightCopy, type LightList, type LightZone } from '@shawarma/shared';

/** 50 ms of silence, then a 1 kHz tone, 0.1 s in all: Ogg Opus, 48 kHz. Read back at the right place, this browser can have the copies. */
export const PROBE = 'T2dnUwACAAAAAAAAAAAAAAAAAAAAAAIotXIBE09wdXNIZWFkAQE4AYC7AAAAAABPZ2dTAAAAAAAAAAAAAAAAAAABAAAASZW+VAEuT3B1c1RhZ3MGAAAAZmZtcGVnAQAAABQAAABlbmNvZGVyPUxhdmMgbGlib3B1c09nZ1MABPgTAAAAAAAAAAAAAAIAAAAkeZdvBgMD6p2c5Pj//vj//vh+9qwIUg/MM4OKLGjGgTS/20hl9tvHvDRS6/olrFz+HLljK61T7rloKdqbp/V7V/aOPJczwTbRj8xh5+vNjhR/7EPCgIBP8/3br3RU7D+oVBP71eHhav0AOvH3FRwu8Z7Xs3LhQx4KI4QmPR5McSA0ngxdQ5ZqtbldQ5aEt+zKLfaDMztEOfSEt+xEOfTdU+W9UiXm385dr7kdSp1pGJxq5DqiOUpBkHSWQfThWATncE+qiq/RUD+jVndh3siCPc52+2QIcvBcGrpd1CJd7Mu2GMu3IiYAry2f5jDqf7RT+7z5yNF2JhymqvieMppv8S08ZLIqPLMXeeto758+g97Pr9JtlyqAzhB6KxcvwTx9zLHRUfqRWwYwMqonkI8fKPXl4UwaOdpEM+ZXjWvVV6DmnqBf6WYA1BJEst8yupkzsD9dw3E4oqo4WjrzA1aPDR5z3ixXb2GWemF5Vw5mkaLtHUaTShtrjy2jkf07gruzzElDhbvR3k+6RZFvme/wqM4TbZOoUfH4nNZ/6oIMvRL6+bcw01IuMLly8BPKORLbMaz7dNXend228+9P4rJDdzv/ZGDiAeV7a/sK3B9QrZ2RskDGOaLok9YFydsZKmkrI5Yvarn9kaNK4YVyX8xz6MryEcjSo+mKi3n5A+pYVxMU6c8/u94/t/WUpsYJM6KFTpe33o7jY7TdqHFfcBWpqYRbaoNLZPp/o3/FuLVfkN4rP/H4qox/jPZw7j5zVAz4SIsG4GnY64T/J6x6nPoXidxIjzQ2GrbJAkZi5Ey3dz2IedMxuNKBe2J9KXIEO6fDPIiebqz15O+Ei1OMuCWQqRMtnaIMGtMKaS6WbI1yTWUZNPgVMlQAAAAAAOtTb1kYs0yrhNeKS5AnG3mCBzQicb8/tYZ51UoTZ7GsEULyI9vBz2GkFJHDWxOUzMs7PPgRnke8FuozV93gqSWJldANzmVBGeXaMLTqKp34+3r38XurkERsaAyMLwgqZ2ltcVVf2yDVFYYYIEcUkl7npRYEZMht4JCYB3E=';
export const PROBE_FRAMES = 4800;
const PROBE_START = 2400;
/** The list is small; a line that cannot bring it by then plays the originals meanwhile. */
const LIST_WAIT_MS = 2500;

export const bytesOf = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)).buffer;

/** Whether the test tone came out whole and in its place. */
export function probeOk(b: { length: number; getChannelData(c: number): Float32Array }): boolean {
  if (b.length < PROBE_FRAMES - 1) return false;
  const x = b.getChannelData(0);
  const at = x.findIndex((v) => Math.abs(v) > 0.1);
  return Math.abs(at - PROBE_START) < 48;
}

/** A decoded copy at the original's length, or null when it is not the original's sound (cut short, or far too long).
 *  A decoder may leave the filling of the last Opus packet (20 ms) at the end; that goes. */
export function asOriginal(ctx: BaseAudioContext, b: AudioBuffer, frames: number, rate: number): AudioBuffer | null {
  // what Chromium and WebKit give a WAV of `frames` at this rate
  const want = b.sampleRate === rate ? frames : Math.max(1, Math.floor((frames * b.sampleRate) / rate));
  if (b.length === want) return b;
  if (b.length < want - 3 || b.length > want + b.sampleRate * 0.03) return null;
  const out = ctx.createBuffer(b.numberOfChannels, want, b.sampleRate);
  for (let c = 0; c < b.numberOfChannels; c++) {
    const from = b.getChannelData(c), to = out.getChannelData(c);
    to.set(from.subarray(0, want));
    // a sample short: the last one again, never a zero (a loop would tick there)
    if (from.length < want) to.fill(from[from.length - 1], from.length);
  }
  return out;
}

const ZONE = 'shawarma-zone:';
/** A soundfont file with, in the place of each MP3, the name of the part to fetch when that part is played. */
export function fontOfNames(font: string, zones: readonly LightZone[]): string {
  const rows = zones.map(([originalPitch, keyRangeLow, keyRangeHigh, loopStart, loopEnd, coarseTune, fineTune, sampleRate], i) =>
    JSON.stringify({ originalPitch, keyRangeLow, keyRangeHigh, loopStart, loopEnd, coarseTune, fineTune, sampleRate, ahdsr: true, file: btoa(`${ZONE}${font}:${i}`) }));
  return `x={zones:[${rows.join(',')}]}`;
}
export function zoneNamed(bytes: Uint8Array): { font: string; zone: number } | null {
  if (bytes.length > 200 || bytes.length <= ZONE.length || bytes[0] !== ZONE.charCodeAt(0)) return null;
  // the loader's buffer is as long as the base64 text: zeros follow the name
  const m = /^shawarma-zone:([\w-]+):(\d+)\0*$/.exec(String.fromCharCode(...bytes));
  return m ? { font: m[1], zone: Number(m[2]) } : null;
}
/** The MP3 of one part, out of a whole soundfont file read as text. */
export function zoneOutOfFont(js: string, zone: number): ArrayBuffer | null {
  const m = [...js.matchAll(/file\s*:\s*'([A-Za-z0-9+/=]+)'/g)][zone];
  return m ? bytesOf(m[1]) : null;
}

export interface LightWorld {
  fetch: typeof fetch;
  decode(ctx: BaseAudioContext, data: ArrayBuffer): Promise<AudioBuffer>;
  /** Whether this browser reads Ogg Opus right (asked once). */
  readsOpus(): Promise<boolean>;
}
/** `packs`: the self-hosted packs' URL, or null; `origin`: the app's. */
export function createLightSounds(w: LightWorld, packs: string | null, origin: string) {
  let list: LightList | null = null;
  let opus: boolean | null = null;
  const listCame = packs === null ? Promise.resolve() : w.fetch(`${packs}/${LIGHT_LIST}`).then(async (r) => { if (r.ok) list = parseLightList(await r.json()); }).catch(() => {});
  const asked = w.readsOpus().then((ok) => { opus = ok; }, () => { opus = false; });
  const known = Promise.race([Promise.all([listCame, asked]), new Promise<void>((r) => { setTimeout(r, LIST_WAIT_MS); })]);
  /** Which original a buffer handed out here stands for. */
  const standsFor = new WeakMap<ArrayBuffer, string>();

  const copyOf = (url: string): LightCopy | null => {
    const c = (packs !== null ? lightPackUrl(url, packs, list) : null) ?? lightKitUrl(url, origin);
    return c && (c.kind === 'flac' || opus === true) ? c : null;
  };
  /** Parts fetched ahead (ready), until they are decoded. */
  const parts = new Map<string, Promise<ArrayBuffer>>();
  /** The decoded parts, by font, zone and sample rate: the loader asks again for every pitch, and one part has many. */
  const heard = new Map<string, Promise<AudioBuffer>>();
  const part = (font: string, zone: number): Promise<ArrayBuffer> => {
    const key = `${font}:${zone}`;
    let p = parts.get(key);
    if (!p) {
      p = (async () => {
        const mp3 = await w.fetch(lightZoneUrl(packs!, font, zone)).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null)
          ?? zoneOutOfFont(await w.fetch(`${packs}/gm/${font}.js`).then((r) => (r.ok ? r.text() : '')), zone);
        if (!mp3) throw new Error(`no part ${zone} in ${font}`);
        return mp3;
      })();
      parts.set(key, p);
      // a failed one is asked for again next time
      p.catch(() => parts.delete(key));
    }
    return p;
  };
  const wav = async (url: string) => w.fetch(url).then((r) => r.arrayBuffer());

  return {
    /** Answers `fetch` for a recording or an instrument; null: not one of ours. */
    async answer(url: string): Promise<Response | null> {
      const recording = /\.wav$/i.test(url) && ((packs !== null && url.startsWith(`${packs}/`)) || url.startsWith(`${origin}/kits/`));
      const instrument = packs !== null && url.startsWith(`${packs}/gm/`);
      if (!recording && !instrument) return null;
      await known;
      if (instrument) {
        const f = lightFont(url, packs!, list);
        return f && new Response(fontOfNames(f.font, f.zones));
      }
      const copy = copyOf(url);
      if (!copy) return null;
      const body = await w.fetch(copy.url).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
      if (!body) return null;
      standsFor.set(body, url);
      const answer = new Response(null);
      Object.defineProperty(answer, 'arrayBuffer', { value: async () => body });
      return answer;
    },
    /** Brings the part of an instrument that plays `midi`. Rejects when it cannot: the soundfont loader would wait for ever. */
    async ready(font: string, midi: number): Promise<void> {
      await known;
      const f = packs !== null ? lightFont(`${packs}/gm/${font}.js`, packs, list) : null;
      // (the loader's own choice of a part)
      const zone = f ? f.zones.findIndex((z) => z[1] <= midi && z[2] + 1 >= midi) : -1;
      if (f && zone >= 0 && ![...heard.keys()].some((k) => k.startsWith(`${font}:${zone}@`))) await part(font, zone);
    },
    async decode(ctx: BaseAudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
      const zone = packs !== null && data.byteLength <= 200 ? zoneNamed(new Uint8Array(data)) : null;
      if (zone) {
        const key = `${zone.font}:${zone.zone}`, at = `${key}@${ctx.sampleRate}`;
        let b = heard.get(at);
        if (!b) {
          // (a copy: a decoder takes the bytes it is given away)
          b = part(zone.font, zone.zone).then((mp3) => w.decode(ctx, mp3.slice(0)));
          heard.set(at, b);
          b.then(() => { parts.delete(key); }, () => { heard.delete(at); });
        }
        return b;
      }
      const url = standsFor.get(data);
      if (url === undefined) return w.decode(ctx, data);
      const long = originalLength(new Uint8Array(data));
      const flac = !long && new Uint8Array(data)[0] === 0x66;   // "fLaC"
      if (long || flac) {
        const b = await w.decode(ctx, data).catch(() => null);
        const same = b && (long ? asOriginal(ctx, b, long.frames, long.rate) : b);
        if (same) return same;
      }
      return w.decode(ctx, await wav(url));
    },
  };
}

/** Puts it in the way of this document's `fetch` and `decodeAudioData` (the song runtime only). Call it before the sounds are registered. */
export function installLightSounds(packs: string | null, origin: string): { ready(font: string, midi: number): Promise<void> } {
  const own = globalThis.fetch.bind(globalThis);
  const proto = BaseAudioContext.prototype;
  const decode = proto.decodeAudioData;
  const plain = (ctx: BaseAudioContext, data: ArrayBuffer) => decode.call(ctx, data);
  const light = createLightSounds({
    fetch: own, decode: plain,
    readsOpus: async () => probeOk(await plain(new OfflineAudioContext(1, 1, 48_000), bytesOf(PROBE))),
  }, packs, origin);
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const got = typeof input === 'string' && init === undefined ? await light.answer(input) : null;
    return got ?? own(input, init);
  };
  proto.decodeAudioData = function (this: BaseAudioContext, data: ArrayBuffer, ok?: DecodeSuccessCallback | null, no?: DecodeErrorCallback | null) {
    const p = light.decode(this, data);
    if (ok || no) void p.then((b) => ok?.(b), (e) => no?.(e));
    return p;
  };
  return light;
}
