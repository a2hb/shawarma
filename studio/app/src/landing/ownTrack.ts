// The visitor's own track, told to the orb: landing/tryBox.ts (wireSong) says there is one, landing/orbPlay.ts takes it.
// The box's own Play button stays the one that plays it; the orb taps that button and follows it.
import type { getRuntime } from '../runtime/client';

export interface OwnTrack {
  id: string;
  code: string;
  /** The card's Play and Stop. */
  play: HTMLButtonElement;
  /** The music engine, once the card loads it (a track from an earlier visit: at its first Play). */
  engine: Promise<ReturnType<typeof getRuntime>>;
  /** From now on the card plays this code in place of the track's own: the track at a level of the orb. */
  playAs(code: string): void;
}
const OWN_TRACK = 'shawarma:own-track';
type Holder = Window & { shawarmaOwnTrack?: OwnTrack };

/** Said again for a changed track (its free change). */
export function tellOwnTrack(win: Window, own: OwnTrack) {
  (win as Holder).shawarmaOwnTrack = own;
  win.dispatchEvent(new Event(OWN_TRACK));
}
/** Calls back with the track there is, and with each new one. */
export function onOwnTrack(win: Window, fn: (own: OwnTrack) => void): () => void {
  const go = () => { const own = (win as Holder).shawarmaOwnTrack; if (own) fn(own); };
  win.addEventListener(OWN_TRACK, go);
  go();
  return () => win.removeEventListener(OWN_TRACK, go);
}
