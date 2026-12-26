// AudioWorklet modules of the song runtime, all from the app's own origin. The runtime's CSP has no data: in
// script-src, since `import('data:text/javascript,…')` would run code the loop guards never saw. superdough's
// published build loads its effects worklet as a data: URL: that one address is swapped for the same module built by
// Vite and served from 'self'. Any other data: worklet (a song's own DSP code) is refused, as the CSP would refuse
// it.
import superdoughWorklets from 'superdough/worklets.mjs?worker&url';
import seededRandom from './seededRandom.worklet.js?url&no-inline';
// supradough (loaded by @strudel/webaudio for its "dough" synth) ships its worklet as a data: URL too: that exact
// URL is swapped for the same module served from 'self'. superdough loads all its worklets together, so a refused
// one would leave every effect out.
import { workletUrl as supradoughDataUrl } from 'supradough';
import supradoughWorklet from 'supradough/dough-worklet.mjs?worker&url';
import { workletAddress } from './workletAddress';

/** Makes AudioWorklet.addModule load superdough's worklet from 'self' (call once, before any audio starts). */
export function installWorkletLoader(proto: { addModule(url: string | URL, o?: unknown): Promise<void> } = AudioWorklet.prototype) {
  const add = proto.addModule;
  const own = new URL(superdoughWorklets, location.href).href;
  const known = new Map([[supradoughDataUrl, new URL(supradoughWorklet, location.href).href]]);
  Object.defineProperty(proto, 'addModule', {
    configurable: false, writable: false,
    value: function addModule(this: AudioWorklet, url: string | URL, options?: unknown) {
      const to = workletAddress(String(url), own, known);
      if (to === null) return Promise.reject(new DOMException('worklet modules load only from this site', 'SecurityError'));
      return add.call(this, to, options as WorkletOptions);
    },
  });
}

/**
 * Seeds Math.random in an offline render's worklet scope, for a context that starts `offsetFrames` into the
 * render: adds the seeded-random module, then sets its offset through a node's options.
 */
export async function seedWorkletRandom(ctx: BaseAudioContext, offsetFrames: number): Promise<void> {
  await ctx.audioWorklet.addModule(new URL(seededRandom, location.href).href);
  new AudioWorkletNode(ctx, 'seeded-random-offset', { processorOptions: { offset: Math.trunc(offsetFrames) } });
}
