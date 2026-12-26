// Umami's recorder (session replays and the click and scroll heatmaps) on the public pages only: never in the
// signed-in app, where songs and chats are on screen. It loads from the same Umami as the page counts (the
// build's Umami tag, analytics.ts), for the same website; Umami's site settings say how many visits are
// recorded and hide what people type ("moderate" masking). No Umami tag (analytics off, dev), or Do Not Track
// on (recorder.js does not check it itself, unlike the page counts): nothing loads.
// recorder.js stores the page's full address (location.href) in every replay, so it never sees a query string
// (the privacy page says Umami gets pages without them): where-from tags (?from=<source> from /go links, ad click
// ids, utm_*) are already the visit's session data (track.ts), so they are dropped from the address first; any other
// query string (a reported problem, a return path, ?from=app) or a hash that is not a plain anchor: no recording.
// House sessions are marked (analytics.ts markHouse).
import { markHouse } from './analytics';

const WHERE_FROM = /^(from|ttclid|fbclid|gclid|msclkid|utm_[a-z]+)$/i;
const ANCHOR = /^#[a-z0-9-]*$/i;

/** The address recorder.js may store: `href` without its where-from tags, or null when it holds anything else. */
export function recordableUrl(href: string): string | null {
  let u: URL;
  try { u = new URL(href); } catch { return null; }
  if (u.hash && !ANCHOR.test(u.hash)) return null;
  for (const [k, v] of u.searchParams) if (!WHERE_FROM.test(k) || (k.toLowerCase() === 'from' && v === 'app')) return null;
  u.search = '';
  return u.href;
}

/** Adds recorder.js next to the page's Umami tag, once. Returns the script added, or null. */
export function installRecorder(doc: Document): HTMLScriptElement | null {
  const tag = doc.querySelector<HTMLScriptElement>('script[data-website-id][src]');
  const id = tag?.dataset.websiteId;
  // a page where people open their own files (landing/filetools) promises that nothing about them leaves: no recording at all
  if (doc.querySelector('[data-file-tool]')) return null;
  if (!tag || !id || doc.querySelector('script[data-shawarma-recorder]')) return null;
  const nav = doc.defaultView?.navigator as (Navigator & { msDoNotTrack?: string }) | undefined;
  const dnt = nav?.doNotTrack ?? nav?.msDoNotTrack ?? (doc.defaultView as (Window & { doNotTrack?: string }) | null)?.doNotTrack;
  if (dnt === '1' || dnt === 'yes') return null;
  const win = doc.defaultView;
  if (win) markHouse(win);
  const here = win?.location?.href;
  const clean = here ? recordableUrl(here) : null;
  if (!win || !here || !clean) return null;
  let src: URL;
  try { src = new URL('recorder.js', tag.src); } catch { return null; }
  src.search = new URL(tag.src).search;   // the tag's ?v= (analytics.ts UMAMI_VERSION): the recorder of the same Umami
  if (src.protocol !== 'https:' && src.hostname !== 'localhost' && src.hostname !== '127.0.0.1') return null;
  if (clean !== here) {
    const c = new URL(clean);
    try { win.history.replaceState(win.history.state, '', c.pathname + c.hash); } catch { return null; }
  }
  const s = doc.createElement('script');
  s.defer = true;
  s.src = src.href;
  s.dataset.websiteId = id;
  s.dataset.shawarmaRecorder = '';
  doc.head.appendChild(s);
  return s;
}
