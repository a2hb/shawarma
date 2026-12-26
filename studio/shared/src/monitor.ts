// They add MONITOR_UA_TOKEN to the user agent; such a visit is kept out of Umami (public/vitals.js) and out of the
// server's per-day counts (source_visits: /go/<source>, the try steps). The page itself behaves exactly as for a
// visitor with the same user agent: the token matches none of the in-app browsers.

/** The token our checks add to the user agent, e.g. `<TikTok's UA> ShawarmaMonitor/1`. */
export const MONITOR_UA_TOKEN = 'ShawarmaMonitor';

/** ShawarmaMonitor, and the older shawarma-agent-check some checks still send. */
const MONITOR = /\bShawarmaMonitor\b|\bshawarma-agent-check\b/i;

/** Whether the user agent is one of our own checks (never counted as a visit). */
export function isMonitor(ua: string | null | undefined): boolean {
  return !!ua && MONITOR.test(ua);
}

/**
 * Automated visitors that are not ours: an ad network's landing page checker and headless browsers. Never counted
 * as a visit. Only names that no person's browser has: an old Chrome on Android is a person, so never a version.
 * public/vitals.js has the same list, and also judges what only the page can see (navigator.webdriver, the screen).
 */
const AUTOMATED = /thirdLandingPageFeInfra|HeadlessChrome/;

export function isAutomated(ua: string | null | undefined): boolean {
  return !!ua && AUTOMATED.test(ua);
}
