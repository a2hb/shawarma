// Optional, cookieless page analytics with Umami (https://umami.is): the build adds Umami's script to the
// app shell and the public pages when VITE_UMAMI_WEBSITE_ID and VITE_UMAMI_SRC are both set. Never in
// the song runtime page. Query strings and hashes are not sent (they can hold checkout ids), and
// browsers with Do Not Track on are not counted. data-performance: Umami's Web Vitals (load speed).

/**
 * The Umami server's version, put on the script's address (?v=): a cache (Cloudflare, the browser) keeps the script
 * for a day, so after an upgrade it served the old one, which recorder.js cannot use. Change it with each upgrade.
 */
export const UMAMI_VERSION = '3.5.1';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The <script> tag, or '' when analytics is off or the settings are not a website id and an https URL. */
export function umamiTag(websiteId: string | undefined, src: string | undefined): string {
  const id = websiteId?.trim();
  const url = src?.trim();
  if (!id || !url || !UUID.test(id)) return '';
  let u: URL;
  try { u = new URL(url); } catch { return ''; }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol !== 'https:' && !local) return '';
  if (!u.search) u.searchParams.set('v', UMAMI_VERSION);
  const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  return `<script defer src="${attr(u.href)}" data-website-id="${attr(id)}" data-performance="true" data-do-not-track="true" data-exclude-search="true" data-exclude-hash="true"></script>`;
}

/** Adds the tag before </head> of the app shell and the public pages' template; leaves runtime.html alone. */
export function withAnalytics(html: string, filename: string, tag: string): string {
  if (!tag || /runtime\.html$/.test(filename)) return html;
  return html.replace('</head>', `    ${tag}\n  </head>`);
}

/**
 * `<meta name="shawarma-connect">` naming the browser error tracker's ingest origin (from the build's
 * VITE_SENTRY_DSN), so the server's Content-Security-Policy lets the reports out
 * (server/src/http/securityHeaders.ts pageOrigins). '' when there is no valid https DSN.
 */
export function reportOriginTag(dsn: string | undefined): string {
  const d = dsn?.trim();
  if (!d) return '';
  let u: URL;
  try { u = new URL(d); } catch { return ''; }
  if (u.protocol !== 'https:') return '';
  return `<meta name="shawarma-connect" content="${u.origin}">`;
}

/** The browser's own storage key: set when this browser opened the admin view (the house's own visits). */
export const HOUSE_KEY = 'shawarma-house';

type IdentifyWindow = Window & { umami?: { identify?(data: Record<string, string>): unknown } };

/**
 * When this browser is the house's (rememberHouse), sets Umami session data house=1 so the reports can leave our own
 * visits out; now if Umami is there, else once the page has loaded. Returns whether it is the house's. Never throws.
 */
export function markHouse(win: Window): boolean {
  let house = false;
  try { house = win.localStorage?.getItem(HOUSE_KEY) === '1'; } catch { /* storage blocked */ }
  if (!house) return false;
  const send = () => {
    try {
      const u = (win as IdentifyWindow).umami;
      if (u && typeof u.identify === 'function') { u.identify({ house: '1' }); return true; }
    } catch { /* blocked or broken: never the page's problem */ }
    return false;
  };
  if (!send() && win.document?.readyState !== 'complete') win.addEventListener('load', () => { send(); }, { once: true });
  return true;
}

/** The admin view: remembers this browser as the house's and marks this visit. Never throws. */
export function rememberHouse(win: Window): void {
  try { win.localStorage?.setItem(HOUSE_KEY, '1'); } catch { /* storage blocked */ }
  markHouse(win);
}
