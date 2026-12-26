// Dev-only (scripts/learn-audio/render.html, driven by scripts/render-learn-audio.mjs): renders a song with
// the app's own offline export path (the song runtime's renderRange, as Export does) and the hosted
// sound packs, and hands the float samples back as base64.
import { renderChunks } from '../audio/render';
import { getRuntime, setSoundPacks } from '../runtime/client';

const packsUrl = new URLSearchParams(location.search).get('packs');
setSoundPacks('hosted', packsUrl, true);
const runtime = getRuntime();

function base64(samples: Float32Array): string {
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export interface Rendered { sampleRate: number; cps: number; left: string; right: string; missing: string[] }

/** Renders `code` from cycle `begin`, for `cycles` cycles or `seconds` at the song's tempo. */
async function render(code: string, begin: number, length: { cycles?: number; seconds?: number }, sampleRate = 48000): Promise<Rendered> {
  const { cps } = await runtime.request({ type: 'check', code });
  const cycles = length.cycles ?? (length.seconds ?? 0) * cps;
  const parts: Float32Array[][] = [];
  const r = await renderChunks({ code }, cps, begin, begin + cycles, (chs) => { parts.push(chs); }, { sampleRate });
  const join = (ch: number) => {
    const out = new Float32Array(r.length);
    let at = 0;
    for (const p of parts) { out.set(p[ch], at); at += p[ch].length; }
    return out;
  };
  return { sampleRate: r.sampleRate, cps, left: base64(join(0)), right: base64(join(1)), missing: r.missing };
}

/** The notes of the same stretch: [start s, end s, places in the code], times from the recording's start. */
async function notes(code: string, begin: number, length: { cycles?: number; seconds?: number }) {
  const { cps } = await runtime.request({ type: 'check', code });
  const cycles = length.cycles ?? (length.seconds ?? 0) * cps;
  const r = await runtime.request({ type: 'notes', code, begin, end: begin + cycles });
  const s = (c: number) => Math.round(((c - begin) / r.cps) * 1000) / 1000;
  return r.notes.filter(([, , locs]) => locs.length > 0).map(([b, e, locs]) => [s(b), s(e), locs]);
}

(window as unknown as { __renderLearn: typeof render; __learnNotes: typeof notes }).__renderLearn = render;
(window as unknown as { __learnNotes: typeof notes }).__learnNotes = notes;
