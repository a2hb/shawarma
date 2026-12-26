// One sound at a time on the public pages. The home page has two players that load separately: the example songs
// (landing/learn/listen.ts) and the visitor's own song (landing/tryBox.ts, the real engine). A player that starts claims the sound; every other player hears the claim
// and stops. A window event, so it works across the separately loaded scripts.

export const SOUND_EVENT = 'shawarma:sound';
const EVENT = SOUND_EVENT;

/** Says `owner` is starting to play: every other player stops. */
export function claimSound(owner: string, win: Window = window) {
  win.dispatchEvent(new CustomEvent(EVENT, { detail: owner }));
}

/** Calls `stop` whenever another player claims the sound. Returns a function that stops listening. */
export function onOtherSound(owner: string, stop: () => void, win: Window = window): () => void {
  const listener = (e: Event) => { if ((e as CustomEvent<string>).detail !== owner) stop(); };
  win.addEventListener(EVENT, listener);
  return () => win.removeEventListener(EVENT, listener);
}
