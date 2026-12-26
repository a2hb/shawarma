// Client ID metadata documents (draft-ietf-oauth-client-id-metadata-document): a client's id is the https URL of a
// JSON document describing it. The server fetches it, so the fetch is kept to public addresses only (no requests
// into this server's own network: SSRF), https only, no redirects, a few seconds and at most 64 KB. The address is
// checked at connect time (the resolved IP), so a DNS name that changes between the check and the request cannot
// slip through.
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import type { ClientDocument } from '../options';

const MAX_BYTES = 64 * 1024;
const TIMEOUT_MS = 5000;

const v4 = (a: string) => a.split('.').map(Number);

/** An IPv6 address as its eight 16-bit groups (an embedded dotted IPv4 tail included), or null. */
function v6Groups(a: string): number[] | null {
  let s = a;
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (dotted) {
    if (!net.isIPv4(dotted[1])) return null;
    const [w, x, y, z] = v4(dotted[1]);
    s = `${s.slice(0, -dotted[1].length)}${((w << 8) | x).toString(16)}:${((y << 8) | z).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const part = (h: string) => (h ? h.split(':').map((g) => parseInt(g, 16)) : []);
  const head = part(halves[0]);
  const tail = halves.length === 2 ? part(halves[1]) : [];
  const fill = 8 - head.length - tail.length;
  if (halves.length === 1 ? head.length !== 8 : fill < 0) return null;
  const g = [...head, ...Array(halves.length === 2 ? fill : 0).fill(0), ...tail];
  return g.length === 8 && g.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffff) ? g : null;
}
const v4Of = (hi: number, lo: number) => `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;

/** Whether an IP address is a public unicast one (not loopback, private, link-local, CGNAT, multicast…). */
export function isPublicAddress(addr: string): boolean {
  const a = addr.toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIPv4(a)) {
    const [x, y] = v4(a);
    if (x === 0 || x === 10 || x === 127 || x >= 224) return false;
    if (x === 169 && y === 254) return false;
    if (x === 172 && y >= 16 && y <= 31) return false;
    if (x === 192 && y === 168) return false;
    if (x === 100 && y >= 64 && y <= 127) return false;   // shared address space (CGNAT)
    if (x === 192 && y === 0) return false;               // 192.0.0.0/24, 192.0.2.0/24
    if (x === 198 && (y === 18 || y === 19)) return false; // benchmarking
    return true;
  }
  if (net.isIPv6(a)) {
    // compared as numbers, so every spelling of one address (::ffff:127.0.0.1, ::ffff:7f00:1) is the same
    const g = v6Groups(a);
    if (!g) return false;
    const zeros = (n: number) => g.slice(0, n).every((x) => x === 0);
    if (zeros(8) || (zeros(7) && g[7] === 1)) return false;                 // :: and ::1
    if (zeros(5) && g[5] === 0xffff) return isPublicAddress(v4Of(g[6], g[7])); // IPv4-mapped ::ffff:0:0/96
    if (zeros(6)) return isPublicAddress(v4Of(g[6], g[7]));                 // IPv4-compatible ::/96
    if (g[0] === 0x2002) return isPublicAddress(v4Of(g[1], g[2]));         // 6to4 2002::/16
    if (g[0] === 0x64 && g[1] === 0xff9b) return false;                     // NAT64 64:ff9b::/96 (and /48)
    if (g[0] === 0x2001 && g[1] === 0) return false;                        // Teredo 2001::/32
    if (g[0] === 0x2001 && g[1] === 0xdb8) return false;                    // documentation
    if ((g[0] & 0xfe00) === 0xfc00) return false;   // unique local fc00::/7
    if ((g[0] & 0xffc0) === 0xfe80) return false;   // link-local
    if ((g[0] & 0xff00) === 0xff00) return false;   // multicast
    return true;
  }
  return false;
}

/** Whether `raw` may be a client ID metadata document URL: https, a path, no credentials or fragment, no local host. */
export function validClientIdUrl(raw: string): boolean {
  if (raw.length > 2000) return false;
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password || u.hash || raw.includes('#')) return false;
  if (u.pathname === '/' || !u.pathname) return false;
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return false;
  // a real client document lives at a DNS name; an IP literal skips the resolver's check (publicLookup)
  if (net.isIP(host)) return false;
  return true;
}

/** Resolves like dns.lookup, but refuses any name that leads to a non-public address. */
const publicLookup: typeof dns.lookup = ((hostname: string, options: any, cb: any) => {
  const done = typeof options === 'function' ? options : cb;
  dns.lookup(hostname, { all: true }, (err, addrs) => {
    if (err) return done(err);
    const list = addrs as dns.LookupAddress[];
    if (!list.length || !list.every((x) => isPublicAddress(x.address))) return done(new Error(`${hostname} is not a public address`));
    if (typeof options === 'object' && options?.all) return done(null, list);
    return done(null, list[0].address, list[0].family);
  });
}) as typeof dns.lookup;

/** The default fetch of a client ID metadata document. */
export function fetchClientDocument(url: string): Promise<ClientDocument> {
  if (!validClientIdUrl(url)) return Promise.reject(new Error('not a client ID metadata document URL'));
  return fetchDocument(url, https.get, TIMEOUT_MS);
}

/**
 * Fetches and parses the document with `get` (https.get; tests pass http.get). `deadlineMs` is for the whole
 * request: the socket's own timeout only fires when it goes quiet, and a server that sends a byte now and then
 * would keep it open for hours.
 */
export function fetchDocument(url: string, get: typeof https.get, deadlineMs: number): Promise<ClientDocument> {
  return new Promise((resolve, reject) => {
    const req = get(url, { lookup: publicLookup, timeout: deadlineMs, headers: { accept: 'application/json' } }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`the client document answered ${res.statusCode}`)); }
      let size = 0;
      const parts: Buffer[] = [];
      res.on('data', (b: Buffer) => {
        size += b.length;
        if (size > MAX_BYTES) { req.destroy(new Error('the client document is too large')); return; }
        parts.push(b);
      });
      res.on('end', () => {
        try {
          const maxAge = /max-age=(\d+)/.exec(String(res.headers['cache-control'] ?? ''))?.[1];
          resolve({ json: JSON.parse(Buffer.concat(parts).toString('utf8')), ...(maxAge ? { maxAgeSec: Number(maxAge) } : {}) });
        } catch { reject(new Error('the client document is not JSON')); }
      });
      res.on('error', reject);
    });
    const deadline = setTimeout(() => req.destroy(new Error('the client document took too long')), deadlineMs);
    req.on('close', () => clearTimeout(deadline));
    req.on('timeout', () => req.destroy(new Error('the client document took too long')));
    req.on('error', reject);
  });
}
