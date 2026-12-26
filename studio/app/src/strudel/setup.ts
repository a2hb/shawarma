import { evalScope } from '@strudel/core';
import { aliasBank, registerSynthSounds, registerZZFXSounds, samples } from '@strudel/webaudio';
import { DRUM_MACHINE_ALIASES, installGlide, installHeat, soundPacksFor, soundSources, type SoundPackSet } from '@shawarma/shared';

export async function loadModules() {
  const scope = await evalScope(
    import('@strudel/core'),
    import('@strudel/mini'),
    import('@strudel/tonal'),
    import('@strudel/webaudio'),
    import('@strudel/codemirror'),
    import('@strudel/soundfonts'),
  );
  // Shawarma's own effects on top of Strudel's: .glide(t) (shared/src/glide.mjs, also in the check service)
  installGlide(await import('@strudel/core'));
  // .heat(from, to): at which strength of a table scene a part plays (shared/src/heat.mjs)
  installHeat(await import('@strudel/core'));
  numericSliders((await import('@strudel/codemirror')).sliderValues);
  return scope;
}

/**
 * Slider reads while `tracking` is on (an evaluation): which slider a number came from, so a tempo set by a
 * slider can follow it (runtime/engine.ts).
 */
export const sliderReads = { tracking: false, reads: [] as { id: string; value: number }[] };

/**
 * A slider also works where Strudel wants a plain number: `setcpm(slider(90, 60, 120))`. Strudel's setcpm
 * takes the plain value of a pure pattern (`__pure`), which a slider's pattern does not have, so the tempo
 * became NaN and playback broke; the slider's pattern now reads as its current value there.
 */
export function numericSliders(sliderValues: Record<string, unknown>) {
  const g = globalThis as any;
  const orig = g.sliderWithID;
  if (typeof orig !== 'function' || orig.__numeric) return;
  const wrapped = (id: string, value: number, ...rest: unknown[]) => {
    const pat = orig(id, value, ...rest);
    const current = () => {
      const v = Number(sliderValues[id] ?? value);
      if (sliderReads.tracking) sliderReads.reads.push({ id, value: v });
      return v;
    };
    // setcpm/setcps read a plain number through `__pure` (repl.mjs unpure); arithmetic goes through valueOf
    Object.defineProperty(pat, '__pure', { get: current, configurable: true });
    pat.valueOf = current;
    return pat;
  };
  wrapped.__numeric = true;
  g.sliderWithID = wrapped;
}

/**
 * Built-in sounds: synths, the GM soundfonts and the sample packs of the set (hosted: only cleanly licensed
 * ones), from `packsUrl` when the packs are self-hosted (hosted mode), else from Strudel's CDNs.
 */
export async function prebake(packs: SoundPackSet = 'all', packsUrl: string | null = null) {
  const src = soundSources(packsUrl);
  await Promise.all([
    registerSynthSounds(),
    registerZZFXSounds(),
    import('@strudel/soundfonts').then(({ registerSoundfonts, setSoundfontUrl }) => { setSoundfontUrl(src.soundfonts); registerSoundfonts(); }),
    ...soundPacksFor(packs).map((p) => {
      // our own kits come from the app's server (/kits/), the rest from the packs folder or Strudel's CDN
      const base = p.bundled ? (globalThis.location?.origin ?? '') : src.samples;
      return samples(`${base}/${p.map}`, `${base}/${p.folder}/`, { prebake: true, ...(p.tag ? { tag: p.tag } : {}) });
    }),
  ]);
  if (packs === 'all') aliasBank(`${src.samples}/${DRUM_MACHINE_ALIASES}`);
}

/** Options for the live-playback initAudio call (Editor first click and post-render restore must match). */
export const LIVE_AUDIO_OPTIONS: Record<string, unknown> | undefined = undefined;
