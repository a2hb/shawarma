// Files for AI readers and search engines that the server answers itself:
//  - IndexNow (Bing and the engines that share it), off unless SHAWARMA_INDEXNOW_KEY is set: the key file at
//    /<key>.txt, a robots.txt line that lets crawlers read it, and pingIndexNow, which the server runs once after it
//    starts and which sends the public pages whose sitemap lastmod changed since the last ping.
//  - /.well-known/google-connected-apps: Google Connected Console's domain proof (Gemini),
//    off unless SHAWARMA_GOOGLE_CONNECTED_APPS_TOKENS is set: {"verification_tokens": [...]}, 200, never a redirect.
// The markdown copies of the pages and llms.txt are plain files in dist (http/appStatic.ts serves them).
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Context, Env, Hono } from 'hono';
import { hostAllowed } from './guard';

export const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';

/** SHAWARMA_INDEXNOW_KEY as IndexNow allows it (8 to 128 letters, digits and dashes), or null: IndexNow is off. */
export function indexNowKey(raw: string | undefined): string | null {
  const k = raw?.trim() ?? '';
  return /^[A-Za-z0-9-]{8,128}$/.test(k) ? k : null;
}

/** SHAWARMA_GOOGLE_CONNECTED_APPS_TOKENS (comma- or space-separated console tokens), or null: the proof is off. */
export function googleConnectedAppsTokens(raw: string | undefined): string[] | null {
  const tokens = (raw ?? '').split(/[\s,]+/).filter(Boolean);
  return tokens.length && tokens.length <= 10 && tokens.every((t) => /^[A-Za-z0-9_.:=+\/-]{8,512}$/.test(t)) ? tokens : null;
}

export interface AiFilesOptions {
  /** The built app (robots.txt is read from here). */
  distDir?: string;
  indexNowKey: string | null;
  /** Google Connected Console's domain verification tokens (googleConnectedAppsTokens), or null/absent: off. */
  googleConnectedAppsTokens?: string[] | null;
  /** Hosted mode: PUBLIC_URL's host, answered besides localhost. */
  publicHost?: string;
  /**
   * Hosted mode: the built robots.txt and llms.txt with the lines of the machines' pages that do not exist taken out
   * (machines/presence.ts). Absent: the files as built.
   */
  machineFilter?: (file: 'robots' | 'llms', text: string) => Promise<string>;
}

const TEXT = 'text/plain; charset=utf-8';
/** A short text answer (no body for HEAD). */
const text = (c: Context, body: string) => {
  c.header('Content-Type', TEXT);
  c.header('Cache-Control', 'no-cache');
  c.header('X-Content-Type-Options', 'nosniff');
  return c.req.method === 'HEAD' ? c.body(null, 200) : c.body(body, 200);
};

export function registerAiFiles<E extends Env>(app: Hono<E>, opts: AiFilesOptions): void {
  const allowed = (host: string | undefined, url: string) => hostAllowed(host ?? new URL(url).host, opts.publicHost);
  const google = opts.googleConnectedAppsTokens;
  if (google?.length) {
    // the console reads it without the .json its download is named with; both answer
    app.on(['GET', 'HEAD'], ['/.well-known/google-connected-apps', '/.well-known/google-connected-apps.json'], (c) => {
      if (!allowed(c.req.header('host'), c.req.url)) return c.text('forbidden host', 403);
      c.header('Cache-Control', 'no-cache');
      c.header('X-Content-Type-Options', 'nosniff');
      return c.json({ verification_tokens: google }, 200);
    });
  }
  const key = opts.indexNowKey;
  if (key) {
    app.on(['GET', 'HEAD'], `/${key}.txt`, (c) => {
      if (!allowed(c.req.header('host'), c.req.url)) return c.text('forbidden host', 403);
      return text(c, key);
    });
  }
  if (!opts.distDir || (!key && !opts.machineFilter)) return;
  const dist = path.resolve(opts.distDir);
  const filter = opts.machineFilter ?? (async (_f: 'robots' | 'llms', t: string) => t);
  // the key is set at run time, robots.txt at build time: the server adds the key file's line under User-agent
  app.on(['GET', 'HEAD'], '/robots.txt', async (c) => {
    if (!allowed(c.req.header('host'), c.req.url)) return c.text('forbidden host', 403);
    const built = await fs.readFile(path.join(dist, 'robots.txt'), 'utf8').catch(() => null);
    if (built === null) return c.text('not found', 404);
    return text(c, await filter('robots', key ? built.replace(/^(User-agent: \*\n)/m, `$1Allow: /${key}.txt$\n`) : built));
  });
  if (!opts.machineFilter) return;
  app.on(['GET', 'HEAD'], '/llms.txt', async (c) => {
    if (!allowed(c.req.header('host'), c.req.url)) return c.text('forbidden host', 403);
    const built = await fs.readFile(path.join(dist, 'llms.txt'), 'utf8').catch(() => null);
    if (built === null) return c.text('not found', 404);
    return text(c, await filter('llms', built));
  });
}

/** The <loc> and <lastmod> of each <url> in a sitemap. */
export function sitemapEntries(xml: string): { url: string; lastmod: string }[] {
  const unescape = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  return [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].flatMap((m) => {
    const loc = /<loc>([^<]+)<\/loc>/.exec(m[1])?.[1];
    const lastmod = /<lastmod>([^<]+)<\/lastmod>/.exec(m[1])?.[1] ?? '';
    return loc ? [{ url: unescape(loc.trim()), lastmod: lastmod.trim() }] : [];
  });
}

export interface PingOptions {
  distDir: string;
  publicUrl: string;
  key: string;
  /** What was sent last (url -> lastmod), kept across releases (SHAWARMA_CACHE_DIR). */
  stateFile: string;
  fetch?: typeof globalThis.fetch;
  endpoint?: string;
}

/**
 * After a release: tell IndexNow about the public pages whose lastmod (dist/sitemap.xml) changed since the last
 * ping that IndexNow accepted. The first ping sends every page. Only for a public https address; a refused ping is
 * tried again at the next start.
 */
export async function pingIndexNow(o: PingOptions): Promise<{ sent: number; skipped?: string }> {
  const base = new URL(o.publicUrl);
  if (base.protocol !== 'https:' || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(base.hostname) || base.hostname.endsWith('.localhost')) return { sent: 0, skipped: 'not a public https address' };
  const pages = sitemapEntries(await fs.readFile(path.join(o.distDir, 'sitemap.xml'), 'utf8'));
  const last: Record<string, string> = await fs.readFile(o.stateFile, 'utf8').then((t) => JSON.parse(t) as Record<string, string>).catch(() => ({}));
  const changed = pages.filter((p) => p.url.startsWith(`${base.origin}/`) && last[p.url] !== p.lastmod).slice(0, 10_000);
  if (!changed.length) return { sent: 0, skipped: 'nothing changed' };
  const res = await (o.fetch ?? fetch)(o.endpoint ?? INDEXNOW_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ host: base.host, key: o.key, keyLocation: `${base.origin}/${o.key}.txt`, urlList: changed.map((p) => p.url) }),
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status !== 200 && res.status !== 202) return { sent: 0, skipped: `IndexNow answered ${res.status}` };
  const next = { ...last, ...Object.fromEntries(changed.map((p) => [p.url, p.lastmod])) };
  await fs.mkdir(path.dirname(o.stateFile), { recursive: true });
  const tmp = `${o.stateFile}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(next, null, 2));
  await fs.rename(tmp, o.stateFile);
  return { sent: changed.length };
}
