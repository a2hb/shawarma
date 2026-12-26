import { createHash } from 'node:crypto';
import { soundSources } from '@shawarma/shared';
import { REPORTING_ENDPOINTS, TRUSTED_TYPES_REPORT_ONLY } from './cspReports';

// Security headers of the pages the server sends in hosted mode (SHAWARMA_SERVE_APP): the server owns the
// Content-Security-Policy, Permissions-Policy and Referrer-Policy of its HTML, so the hosted e2e checks the
// same policy production sends. Caddy (deploy/Caddyfile) adds HSTS and fallbacks for other responses.
//
// Two policies:
//  - the app and the public pages: scripts and connections only to this origin;
//  - the song runtime (runtime.html, a sandboxed opaque-origin frame): Strudel evaluates song code with eval/new
//    Function and loads the GM soundfonts with eval, so it needs 'unsafe-eval'; it connects only to this origin (the
//    project's samples) and to where the sound packs live (SHAWARMA_PACKS_URL, else Strudel's CDNs). The CSP does not
//    cover WebRTC (STUN/TURN traffic): the runtime removes RTCPeerConnection & co. before any song runs, and locks
//    fetch/XMLHttpRequest (studio/app/src/runtime/guardRealm.ts), and each song gets a runtime document of its own
//    (client.ts forSong). No data: in script-src: every worklet loads from 'self'
//    (studio/app/src/runtime/worklets.ts).

export interface PolicyOptions {
  /** PUBLIC_URL's origin: named as well as 'self', since the runtime frame's own origin is opaque. */
  publicOrigin: string;
  /** Where the runtime fetches project samples (SHAWARMA_SAMPLES_ORIGIN, default PUBLIC_URL). */
  samplesOrigin?: string | null;
  /** Self-hosted sound packs (SHAWARMA_PACKS_URL); none: Strudel's CDNs. */
  packsUrl?: string | null;
}

const origin = (u: string) => { try { return new URL(u).origin; } catch { return null; } };

/**
 * Where the app loads the runtime frame from: its own origin, except on a loopback name, where the app uses
 * the other one (localhost <-> 127.0.0.1, studio/app/src/runtime/client.ts runtimeUrl) for site isolation.
 */
export function runtimeOrigin(publicOrigin: string): string {
  const u = new URL(publicOrigin);
  if (u.hostname === 'localhost') u.hostname = '127.0.0.1';
  else if (u.hostname === '127.0.0.1') u.hostname = 'localhost';
  return u.origin;
}
const uniq = (xs: (string | null | undefined)[]) => [...new Set(xs.filter((x): x is string => Boolean(x)))];

/** sha256 sources for the inline scripts of a page (data blocks such as JSON-LD are not run, so not listed). */
export function inlineScriptHashes(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attrs = m[1];
    if (/\bsrc\s*=/i.test(attrs)) continue;
    const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1]?.toLowerCase();
    if (type && type !== 'module' && type !== 'text/javascript' && type !== 'application/javascript') continue;
    out.push(`'sha256-${createHash('sha256').update(m[2], 'utf8').digest('base64')}'`);
  }
  return out;
}

/**
 * Other origins an app page needs, read from the built HTML: the origin of an external <script src>
 * (Umami's script, which also sends its counts there) and the origins a build names in
 * `<meta name="shawarma-connect" content="...">` (the browser error tracker's ingest host). Both are
 * only there when the build was given VITE_UMAMI_* / VITE_SENTRY_DSN (studio/app/vite.config.ts).
 */
export function pageOrigins(html: string): { scripts: string[]; connect: string[] } {
  const scripts: string[] = [];
  const connect: string[] = [];
  for (const m of html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["'](https:\/\/[^"']+)["']/gi)) {
    const o = origin(m[1].replace(/&amp;/g, '&'));
    if (o) scripts.push(o);
  }
  for (const m of html.matchAll(/<meta\b[^>]*\bname\s*=\s*["']shawarma-connect["'][^>]*\bcontent\s*=\s*["']([^"']+)["']/gi)) {
    for (const u of m[1].split(/\s+/)) {
      const o = u.startsWith('https://') ? origin(u) : null;
      if (o) connect.push(o);
    }
  }
  return { scripts: uniq(scripts), connect: uniq(connect) };
}

const join = (d: Record<string, string[]>) => Object.entries(d).map(([k, v]) => [k, ...v].join(' ')).join('; ');

export function appPolicy(opts: PolicyOptions, inline: string[] = [], extra: { scripts: string[]; connect: string[] } = { scripts: [], connect: [] }): string {
  return join({
    'default-src': ["'self'"],
    'script-src': uniq(["'self'", ...extra.scripts, ...inline]),
    // React style attributes and CodeMirror's injected <style> elements
    'style-src': ["'self'", "'unsafe-inline'"],
    // Google account pictures
    'img-src': ["'self'", 'data:', 'blob:', 'https://*.googleusercontent.com'],
    'font-src': ["'self'", 'data:'],
    'media-src': ["'self'", 'blob:', 'data:'],
    'connect-src': uniq(["'self'", ...extra.scripts, ...extra.connect]),
    'frame-src': uniq(["'self'", runtimeOrigin(opts.publicOrigin)]),
    'worker-src': ["'self'", 'blob:'],
    'manifest-src': ["'self'"],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'self'"],
  });
}

/**
 * The embed player (/embed/<id>, shares/embed.ts): a small page of this origin that other sites put in an iframe, so
 * any site may frame it (frame-ancestors *; no X-Frame-Options is sent with it). Only this route: the app, the song
 * pages and the runtime keep their own ancestors. It plays an MP3 of this origin, runs no song code (no eval), frames
 * nothing and has no forms; Umami's script and counts are allowed like the app's (read from the built page).
 */
export function embedPolicy(opts: PolicyOptions, inline: string[] = [], extra: { scripts: string[]; connect: string[] } = { scripts: [], connect: [] }): string {
  void opts;
  return join({
    'default-src': ["'self'"],
    'script-src': uniq(["'self'", ...extra.scripts, ...inline]),
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:'],
    'font-src': ["'self'", 'data:'],
    'media-src': ["'self'", 'blob:', 'data:'],
    'connect-src': uniq(["'self'", ...extra.scripts, ...extra.connect]),
    'frame-src': ["'none'"],
    'worker-src': ["'none'"],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'none'"],
    'frame-ancestors': ['*'],
  });
}

export function runtimePolicy(opts: PolicyOptions, inline: string[] = []): string {
  const packs = soundSources(opts.packsUrl);
  // the runtime's own origin by name too: WebKit matches 'self' to nothing in its sandboxed (opaque) document, and
  // on a loopback name the runtime is served from the other one (runtimeOrigin)
  const self = uniq(["'self'", opts.publicOrigin, runtimeOrigin(opts.publicOrigin)]);
  return join({
    'default-src': ["'none'"],
    // no data:: a data: module import would run code the loop guards never saw. superdough's AudioWorklet effects
    // (worklets follow script-src) load from 'self' instead (runtime/worklets.ts)
    'script-src': uniq([...self, "'unsafe-eval'", ...inline]),
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:'],
    'font-src': ["'self'", 'data:'],
    'media-src': uniq([...self, 'blob:', 'data:']),
    'connect-src': uniq([...self, opts.samplesOrigin ? origin(opts.samplesOrigin) : null, origin(packs.samples), origin(packs.soundfonts)]),
    'worker-src': uniq([...self, 'blob:']),
    'object-src': ["'none'"],
    'base-uri': ["'none'"],
    'form-action': ["'none'"],
    'frame-ancestors': ["'self'", opts.publicOrigin],
  });
}

/** Turns off browser features Shawarma never uses (audio output and autoplay stay allowed). */
export const PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), bluetooth=(), display-capture=(), browsing-topics=()';
export const REFERRER_POLICY = 'strict-origin-when-cross-origin';

/** Headers for an HTML page of the built app (`kind` true: the song runtime page; 'embed': the embed player). */
export function pageSecurityHeaders(opts: PolicyOptions, html: string, kind: boolean | 'embed'): Record<string, string> {
  const inline = inlineScriptHashes(html);
  return {
    'Content-Security-Policy': kind === 'embed' ? embedPolicy(opts, inline, pageOrigins(html)) : kind ? runtimePolicy(opts, inline) : appPolicy(opts, inline, pageOrigins(html)),
    // the app and the public pages: Trusted Types watched, not enforced (http/cspReports.ts)
    ...(kind === false ? { 'Content-Security-Policy-Report-Only': TRUSTED_TYPES_REPORT_ONLY, 'Reporting-Endpoints': REPORTING_ENDPOINTS } : {}),
    'Permissions-Policy': PERMISSIONS_POLICY,
    'Referrer-Policy': REFERRER_POLICY,
  };
}
