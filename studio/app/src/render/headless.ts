// The render worker's page (render.html, driven by studio/render-service with a headless Chromium): renders a
// song with the app's own offline export (the song runtime's renderRange, chunk by chunk, as Export does) and
// hands each chunk to the worker as interleaved stereo float32, base64, through window.__renderChunk (a
// Playwright binding). Only one chunk is held here at a time: the next is rendered once the worker took it.
import { closeChunk, fittedSeconds } from '@shawarma/shared';
import { renderChunks } from '../audio/render';
import { getRuntime, setSoundPacks } from '../runtime/client';
import { fadeOutTail, interleave, planLength, toBase64 } from './pcm';

// the worker serves the hosted sound packs itself (?packs=<url>); the runtime learns it from its own URL
// (the original recordings: a download is made from them, whatever the player loads)
setSoundPacks('hosted', new URLSearchParams(location.search).get('packs'), true);
const runtime = getRuntime();
// the server checked the song for hangs before it queued the render (check service pre-flight); the
// runtime still runs in its own process (site isolation) and the worker's timeout ends a song that spins
runtime.setPrecheck(async () => ({ hang: false }));

export interface RenderRequest {
  code: string;
  /** Cycles to render, from 0 (the song map's length, or a fixed loop for a song without arrange()). */
  cycles: number;
  /** Longest render in seconds: a longer song is cut there (with a short fade-out). */
  maxSeconds: number;
  sampleRate?: number;
  /** The owner's own samples' map, served by the worker for this render (`…/samples/<token>/<project>/strudel.json`). */
  samplesUrl?: string;
}
export interface RenderResult { sampleRate: number; frames: number; seconds: number; cps: number; truncated: boolean; missing: string[] }

declare global {
  interface Window {
    __renderChunk?: (b64: string) => Promise<void>;
    __shawarmaRender?: (req: RenderRequest) => Promise<RenderResult>;
    __shawarmaReady?: boolean;
  }
}

/** Interleaved samples per piece handed to the worker (2^18 frames: 2 MB of float32, 2.7 MB of base64). */
const PIECE_FRAMES = 1 << 18;
const FADE_SEC = 0.5;

async function render(req: RenderRequest): Promise<RenderResult> {
  const send = window.__renderChunk;
  if (!send) throw new Error('no __renderChunk binding: this page is driven by the render worker');
  const sampleRate = req.sampleRate ?? 48000;
  // the person's uploaded sounds first, as the app loads a project's samples before it plays
  if (req.samplesUrl) await runtime.request({ type: 'loadSamples', url: req.samplesUrl });
  const { cps } = await runtime.request({ type: 'check', code: req.code });
  const plan = planLength(req.cycles, cps, req.maxSeconds);
  const totalFrames = Math.round((plan.cycles / cps) * sampleRate);
  const fadeFrames = plan.truncated ? Math.round(FADE_SEC * sampleRate) : 0;
  // a track made to an exact length ends in silence (shared ending.ts)
  const made = !plan.truncated && fittedSeconds(req.code) !== null;
  let frames = 0;
  const r = await renderChunks({ code: req.code }, cps, 0, plan.cycles, async (chs, startSample) => {
    if (made) closeChunk(chs, startSample, totalFrames, sampleRate);
    const pcm = interleave(chs[0], chs[1]);
    if (fadeFrames) fadeOutTail(pcm, 2, startSample, totalFrames, fadeFrames);
    for (let i = 0; i < pcm.length; i += PIECE_FRAMES * 2) await send(toBase64(pcm.subarray(i, i + PIECE_FRAMES * 2)));
    frames += chs[0].length;
  }, { sampleRate });
  return { sampleRate: r.sampleRate, frames, seconds: frames / r.sampleRate, cps, truncated: plan.truncated, missing: r.missing };
}

window.__shawarmaRender = render;
window.__shawarmaReady = true;
