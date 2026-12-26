// Gate for requests made by the opaque-origin song runtime (runtime.html), shared by the Vite
// dev/preview server and the API server when it serves the production build.
//
// The runtime iframe has an opaque origin, so the browser loads its module scripts in CORS mode with
// `Origin: null`. `Origin: null` is also what *any* sandboxed page on any website sends, so such
// requests are only served when they demonstrably come from our runtime page:
//   - the Referer is this server's own origin (http(s)://localhost:<port>/ or http://127.0.0.1:<port>/,
//     the same host:port the request was sent to; a worklet module asked for as a worklet may have no Referer:
//     AudioWorklet.addModule in the sandboxed runtime sends none),
//   - the destination is a script/worklet (a song's fetch() has destination "empty"),
//   - the path passes the server's own check (`allowPath`), contains no '..' and asks for no
//     raw/inline/worker transform (Vite would turn a file into a string); `?url` gives only an address.
// Everything else with `Origin: null` is denied. /api is left alone: the API guard rejects
// `Origin: null` itself. So is /kits: the server serves our own drum kits to anyone (server/src/http/kits.ts).

export interface GateRequest { url?: string; headers: Record<string, string | string[] | undefined> }

/** `pass`: not a null-origin request (or /api): untouched. `allow`: serve with ACAO null. `deny`: 403. */
export type Verdict = 'pass' | 'allow' | 'deny';

const SCRIPT_DESTS = new Set(['script', 'audioworklet', 'worker', 'sharedworker', 'paintworklet']);
/**
 * Vite's transform queries. `raw` and `inline` turn a file into its text, `worker` and `sharedworker` into a
 * wrapper: denied. `url` (also `worker&url`) gives only the file's address, which the runtime's worklet imports need
 * (runtime/worklets.ts): allowed.
 */
const TRANSFORMS = new Set(['raw', 'url', 'inline', 'worker', 'sharedworker']);
function transformDenied(query: string): boolean {
  const asked = query.split('&').map((t) => t.split('=')[0]).filter((t) => TRANSFORMS.has(t));
  if (asked.length === 0) return false;
  if (!asked.includes('url')) return true;
  return asked.some((t) => t !== 'url' && t !== 'worker');
}
const header = (h: GateRequest['headers'], k: string) => { const v = h[k]; return Array.isArray(v) ? v[0] : v; };

export function nullOriginVerdict(req: GateRequest, opts: {
  allowPath?: (decodedPath: string) => boolean;
  /** Hosted mode: PUBLIC_URL's host name, accepted in the Referer besides localhost / 127.0.0.1 (https only). */
  publicHostname?: string;
} = {}): Verdict {
  const h = req.headers;
  if (header(h, 'origin') !== 'null') return 'pass';
  const url = req.url ?? '';
  if (url.startsWith('/api/') || url === '/api' || url.startsWith('/kits/')) return 'pass';
  const host = header(h, 'host') ?? '';
  const ref = header(h, 'referer');
  let refOk = false;
  try {
    const r = new URL(ref ?? '');
    const local = (r.protocol === 'http:' || r.protocol === 'https:') && /^(localhost|127\.0\.0\.1)$/.test(r.hostname);
    const published = r.protocol === 'https:' && Boolean(opts.publicHostname) && r.hostname === opts.publicHostname;
    refOk = (local || published) && r.host === host;
  } catch { refOk = false; }
  const [rawPath, query = ''] = url.split('?');
  let p: string;
  try { p = decodeURIComponent(rawPath); } catch { return 'deny'; }
  // AudioWorklet.addModule in the sandboxed runtime sends no Referer at all (Chromium): a worklet module, asked for as
  // a worklet with no Referer, is served; any Referer must be ours
  const workletNoRef = ref === undefined && header(h, 'sec-fetch-dest') === 'audioworklet' && /worklets?[^/]*\.m?js$/i.test(p);
  if (!(refOk || workletNoRef) || !SCRIPT_DESTS.has(String(header(h, 'sec-fetch-dest')))) return 'deny';
  if (transformDenied(query) || p.includes('..') || p.includes('\0')) return 'deny';
  if (opts.allowPath && !opts.allowPath(p)) return 'deny';
  return 'allow';
}
