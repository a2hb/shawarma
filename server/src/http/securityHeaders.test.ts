// The hosted pages' security headers: what the policies allow, and that the server sends them.
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { expect, test } from 'vitest';
import { registerAppStatic } from './appStatic';
import { appPolicy, embedPolicy, inlineScriptHashes, pageOrigins, pageSecurityHeaders, PERMISSIONS_POLICY, runtimePolicy } from './securityHeaders';
import { tempDir } from '../testing/tmp';

const directives = (csp: string) => Object.fromEntries(csp.split('; ').map((d) => { const [k, ...v] = d.split(' '); return [k, v]; }));
const opts = { publicOrigin: 'https://shawarma.example', samplesOrigin: 'https://shawarma.example' };

test('the app: scripts and connections to this origin only, no eval, framed only by itself', () => {
  const d = directives(appPolicy(opts));
  expect(d['script-src']).toEqual(["'self'"]);
  expect(d['connect-src']).toEqual(["'self'"]);
  expect(d['object-src']).toEqual(["'none'"]);
  expect(d['frame-ancestors']).toEqual(["'self'"]);
  // the guides' Listen buttons play recordings from this origin (/learn-audio/)
  expect(d['media-src']).toEqual(["'self'", 'blob:', 'data:']);
  expect(JSON.stringify(d)).not.toMatch(/unsafe-eval|b-cdn|github/);
  // on a loopback name the runtime frame comes from the other one (site isolation)
  expect(d['frame-src']).toEqual(["'self'", 'https://shawarma.example']);
  expect(directives(appPolicy({ publicOrigin: 'http://localhost:7205' }))['frame-src']).toEqual(["'self'", 'http://127.0.0.1:7205']);
});

test('the embed player (/embed/<id>): any site may frame it, everything else as the app (no eval, scripts from this origin)', () => {
  const d = directives(embedPolicy(opts, ["'sha256-abc'"], { scripts: ['https://u.example'], connect: [] }));
  expect(d['frame-ancestors']).toEqual(['*']);
  expect(d['script-src']).toEqual(["'self'", 'https://u.example', "'sha256-abc'"]);
  expect(d['media-src']).toEqual(["'self'", 'blob:', 'data:']);
  expect(d['frame-src']).toEqual(["'none'"]);
  expect(d['form-action']).toEqual(["'none'"]);
  expect(JSON.stringify(d)).not.toMatch(/unsafe-eval/);
  // the app and the song pages keep 'self'
  expect(directives(appPolicy(opts))['frame-ancestors']).toEqual(["'self'"]);
  // the embed's headers: the policy, and never an X-Frame-Options (it would win over frame-ancestors in old browsers)
  const h = pageSecurityHeaders(opts, '<html></html>', 'embed');
  expect(directives(h['Content-Security-Policy'])['frame-ancestors']).toEqual(['*']);
  expect(Object.keys(h).map((k) => k.toLowerCase())).not.toContain('x-frame-options');
});

test('the runtime: eval for song code, connections to this origin and to where the packs are', () => {
  const cdn = directives(runtimePolicy(opts));
  // no data:: `import('data:text/javascript,…')` would run code the loop guards never saw; worklets load from 'self'
  expect(cdn['script-src']).toEqual(["'self'", 'https://shawarma.example', "'unsafe-eval'"]);
  expect(cdn['script-src']).not.toContain('blob:');
  expect(cdn['connect-src']).toEqual(["'self'", 'https://shawarma.example', 'https://strudel.b-cdn.net', 'https://felixroos.github.io']);
  expect(cdn['default-src']).toEqual(["'none'"]);
  // self-hosted packs: no third party at all
  const own = directives(runtimePolicy({ ...opts, packsUrl: 'https://shawarma.example/packs' }));
  expect(own['connect-src']).toEqual(["'self'", 'https://shawarma.example']);
  expect(JSON.stringify(own)).not.toMatch(/b-cdn|github/);
  // on a loopback name the runtime is served from the other one, and fetches its own files from there (WebKit
  // matches 'self' to nothing in the sandboxed runtime: its sound list was refused in the iPhone test)
  const loop = directives(runtimePolicy({ publicOrigin: 'http://localhost:8989', packsUrl: 'http://127.0.0.1:8990/packs' }));
  expect(loop['connect-src']).toEqual(["'self'", 'http://localhost:8989', 'http://127.0.0.1:8989', 'http://127.0.0.1:8990']);
});

test('optional Umami and browser error reports: their origins come from the built page, nothing else', () => {
  const html = '<head><meta name="shawarma-connect" content="https://o1.ingest.sentry.io"><script defer src="https://umami.example/script.js" data-website-id="x"></script>'
    + '<script type="module" src="/assets/a.js"></script></head>';
  expect(pageOrigins(html)).toEqual({ scripts: ['https://umami.example'], connect: ['https://o1.ingest.sentry.io'] });
  const d = directives(pageSecurityHeaders(opts, html, false)['Content-Security-Policy']);
  expect(d['script-src']).toEqual(["'self'", 'https://umami.example']);
  expect(d['connect-src']).toEqual(["'self'", 'https://umami.example', 'https://o1.ingest.sentry.io']);
  // the runtime frame never gets them
  const r = directives(pageSecurityHeaders(opts, html, true)['Content-Security-Policy']);
  expect(JSON.stringify(r)).not.toMatch(/umami|sentry/);
  // plain builds: unchanged
  expect(pageOrigins('<script type="module" src="/assets/a.js"></script>')).toEqual({ scripts: [], connect: [] });
});

test('inline scripts are allowed by hash; JSON-LD and src scripts are not hashed', () => {
  const code = 'import "/assets/runtime-x.js";';
  const html = `<script type="module">${code}</script><script type="application/ld+json">{"a":1}</script><script type="module" src="/assets/a.js"></script>`;
  expect(inlineScriptHashes(html)).toEqual([`'sha256-${createHash('sha256').update(code).digest('base64')}'`]);
});

test('hosted pages carry the policies; assets and local mode do not', async () => {
  const dist = await tempDir('dist-csp-');
  await fs.writeFile(path.join(dist, 'index.html'), '<!doctype html><script type="module" src="/assets/a.js"></script>');
  await fs.writeFile(path.join(dist, 'runtime.html'), '<!doctype html><script type="module">import "/assets/r.js";</script>');
  await fs.mkdir(path.join(dist, 'assets'));
  await fs.writeFile(path.join(dist, 'assets', 'a.js'), '');
  const hosted = new Hono();
  registerAppStatic(hosted, dist, { publicHost: 'shawarma.example', security: { ...opts, packsUrl: 'https://shawarma.example/packs' } });
  const H = { headers: { host: 'shawarma.example' } };
  const page = await hosted.request('/', H);
  expect(page.status).toBe(200);
  expect(page.headers.get('content-security-policy')).toBe(appPolicy(opts));
  expect(page.headers.get('permissions-policy')).toBe(PERMISSIONS_POLICY);
  expect(page.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
  const rt = await hosted.request('/runtime.html', H);
  const d = directives(rt.headers.get('content-security-policy')!);
  expect(d['script-src']).toContain("'unsafe-eval'");
  expect(d['script-src'].some((s: string) => s.startsWith("'sha256-"))).toBe(true);
  expect(d['connect-src']).not.toContain('https://strudel.b-cdn.net');
  expect((await hosted.request('/assets/a.js', H)).headers.get('content-security-policy')).toBeNull();
  const local = new Hono();
  registerAppStatic(local, dist);
  expect((await local.request('/', { headers: { host: 'localhost:8787' } })).headers.get('content-security-policy')).toBeNull();
});
