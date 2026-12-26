import react from '@vitejs/plugin-react';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { defineConfig, searchForWorkspaceRoot, type Plugin } from 'vite';
import { inlineModuleImports, runtimeOriginGate } from './src/dev/runtimeCors';
import { reportOriginTag, umamiTag, withAnalytics } from './src/seo/analytics';
import { withExperiment } from './src/seo/experimentTag';
import { releaseVersion } from './src/releaseVersion';

const sharedSrc = `/@fs${path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../shared/src')}/`;
const serverPort = Number(process.env.SHAWARMA_SERVER_PORT ?? 8787);
// The node_modules that holds the app's packages. Inside the private repo that is the parent
// workspace's, outside studio/, which Vite's own workspace root would not let the dev server read
// (the font files were refused).
const resolvedVite = createRequire(import.meta.url).resolve('vite');
const depsRoot = resolvedVite.slice(0, resolvedVite.indexOf(`${path.sep}node_modules${path.sep}`) + '/node_modules'.length);

/** Gate + inline-import rewrite for the opaque-origin song runtime; see src/dev/runtimeCors.ts. */
function runtimeFrame(): Plugin {
  const gate = runtimeOriginGate({ sharedSrcPrefix: sharedSrc });
  return {
    name: 'shawarma-runtime-frame',
    configureServer: (server) => { server.middlewares.use(gate); },
    configurePreviewServer: (server) => { server.middlewares.use(gate); },
    transformIndexHtml: {
      order: 'post',
      handler: (html, ctx) => (ctx.filename.endsWith('runtime.html') ? inlineModuleImports(html) : html),
    },
  };
}

/**
 * `SHAWARMA_PREVIEW_SITE=1 vite preview` serves the prerendered public pages at their real paths
 * (/, /privacy, ...) the way the server does for signed-out visitors, and the 404 page with status 404
 * for any other address without a file extension; used for Lighthouse runs and layout checks.
 */
function previewPublicSite(): Plugin {
  return {
    name: 'shawarma-preview-public-site',
    configurePreviewServer: (server) => {
      if (process.env.SHAWARMA_PREVIEW_SITE !== '1') return;
      const outDir = path.resolve(server.config.root, server.config.build.outDir);
      // the prerender's list of pages (both languages; scripts/prerender.mjs writes it)
      const list = JSON.parse(readFileSync(path.join(outDir, 'site/pages.json'), 'utf8')) as { pages: Record<string, string>; drafts: Record<string, string>; notFound: Record<string, string> };
      const files = new Map(Object.entries({ ...list.pages, ...list.drafts }));
      server.middlewares.use((req, res, next) => {
        const [pathname, query] = (req.url ?? '/').split('?');
        // a public page's markdown copy (seo/markdown.ts), as the server sends it
        const page = pathname === '/index.md' ? '/' : pathname.endsWith('.md') ? pathname.slice(0, -3) : null;
        if (page !== null && (page in list.pages || (page.endsWith('/index') && page.slice(0, -'/index'.length) in list.pages))) {
          res.setHeader('content-type', 'text/markdown; charset=utf-8');
          res.end(readFileSync(path.join(outDir, 'site', pathname)));
          return;
        }
        const file = files.get(pathname);
        if (file) req.url = query === undefined ? file : `${file}?${query}`;
        else if (path.extname(pathname) === '' && !pathname.startsWith('/api/') && !pathname.startsWith('/auth/')) {
          res.statusCode = 404;
          res.setHeader('content-type', 'text/html; charset=utf-8');
          res.end(readFileSync(path.join(outDir, list.notFound[pathname === '/ar' || pathname.startsWith('/ar/') ? 'ar' : 'en'])));
          return;
        }
        next();
      });
    },
  };
}

/**
 * dist/build.json: which build this is ({ commit, version }). A page compares it with the build it is from and
 * reloads once when they differ (src/seo/staleBuild.ts): TikTok shows a copy of the landing page it stored
 * before the tap, which can be releases old. The release is part of it: the same commit built under another
 * release has other file names (src/build.ts is in the bundle), so the old copy's chunks are gone too.
 */
function buildStamp(): Plugin {
  return {
    name: 'shawarma-build-stamp',
    apply: 'build',
    generateBundle(options) {
      if (options.format !== 'es' || this.environment?.config.build.ssr) return;
      this.emitFile({ type: 'asset', fileName: 'build.json', source: JSON.stringify({ commit: process.env.VITE_STUDIO_COMMIT ?? '', version: releaseVersion(process.env.VITE_APP_VERSION) }) });
    },
  };
}

/**
 * After a client build, prerender the public pages and write robots.txt + sitemap.xml into the same
 * outDir (scripts/prerender.mjs, a separate process so it gets its own Vite SSR loader). PUBLIC_URL sets
 * every absolute URL in them.
 */
function prerenderPublicSite(): Plugin {
  let outDir = '';
  return {
    name: 'shawarma-prerender-public-site',
    apply: 'build',
    configResolved: (config) => { outDir = config.build.ssr ? '' : path.resolve(config.root, config.build.outDir); },
    closeBundle: {
      sequential: true,
      handler() {
        if (!outDir) return;
        const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'scripts/prerender.mjs');
        execFileSync(process.execPath, [script, '--outDir', outDir], { stdio: 'inherit' });
      },
    },
  };
}

/** public/x.js inline in the pages, or left out while it runs no experiment (src/seo/experimentTag.ts). */
function experiment(): Plugin {
  const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'public/x.js');
  return { name: 'shawarma-experiment', transformIndexHtml: { order: 'pre', handler: (html) => withExperiment(html, readFileSync(file, 'utf8')) } };
}

/**
 * Umami's script in the app shell and the public pages when VITE_UMAMI_WEBSITE_ID and VITE_UMAMI_SRC are
 * set, and the error tracker's origin when VITE_SENTRY_DSN is (src/seo/analytics.ts); the server's CSP
 * reads both from the page.
 */
function analytics(): Plugin {
  let tag = '';
  return {
    name: 'shawarma-analytics',
    // config.env has the VITE_ settings from the environment and .env files
    configResolved: (config) => {
      tag = [reportOriginTag(config.env.VITE_SENTRY_DSN), umamiTag(config.env.VITE_UMAMI_WEBSITE_ID, config.env.VITE_UMAMI_SRC)].filter(Boolean).join('\n    ');
    },
    transformIndexHtml: { order: 'post', handler: (html, ctx) => withAnalytics(html, ctx.filename, tag) },
  };
}

/**
 * The studio commit this build comes from (VITE_STUDIO_COMMIT, else `git rev-parse HEAD` in studio/), and
 * whether the tree had uncommitted changes: the /source page links that exact commit, and Help & feedback
 * sends it along. Empty outside git.
 */
function studioCommit(): void {
  const studioDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const git = (...args: string[]) => execFileSync('git', ['-C', studioDir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  if (process.env.VITE_STUDIO_COMMIT === undefined) {
    try {
      process.env.VITE_STUDIO_COMMIT = git('rev-parse', 'HEAD');
      process.env.VITE_STUDIO_DIRTY = git('status', '--porcelain', '--untracked-files=no') ? '1' : '';
    } catch { process.env.VITE_STUDIO_COMMIT = ''; }
  }
}
studioCommit();
/**
 * The release this build belongs to: the newest vX.Y.Z git tag of the platform repo, from VITE_APP_VERSION when CI
 * passes it, else read from git here. Empty outside git: no pill.
 */
function appVersion(): void {
  if (process.env.VITE_APP_VERSION !== undefined) return;
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  try {
    process.env.VITE_APP_VERSION = execFileSync('git', ['-C', root, 'tag', '--list', 'v*', '--merged', 'HEAD', '--sort=-v:refname'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n')[0].trim();
  } catch { process.env.VITE_APP_VERSION = ''; }
}
appVersion();

// the agent API (server/src/agentApi): the web API, the MCP server and its OAuth sign-in, on the dev server too
// the embed player and oEmbed (server/src/shares/embed.ts) are the server's too: the Share box's preview frame never
// loads the app itself on the dev server
const agentProxy = Object.fromEntries(['/v1', '/mcp', '/oauth', '/.well-known/oauth-protected-resource', '/.well-known/oauth-authorization-server', '/embed/', '/ar/embed/', '/oembed'].map((p) => [p, `http://127.0.0.1:${serverPort}`]));

export default defineConfig({
  plugins: [react(), runtimeFrame(), previewPublicSite(), prerenderPublicSite(), experiment(), analytics(), buildStamp()],
  server: { port: 5173, host: '127.0.0.1', fs: { allow: [searchForWorkspaceRoot(process.cwd()), depsRoot] }, proxy: { '/api': `http://127.0.0.1:${serverPort}`, '/auth': `http://127.0.0.1:${serverPort}`, '/kits': `http://127.0.0.1:${serverPort}`, ...agentProxy } },
  preview: { proxy: { '/api': `http://127.0.0.1:${serverPort}`, '/auth': `http://127.0.0.1:${serverPort}`, '/kits': `http://127.0.0.1:${serverPort}`, ...agentProxy } },
  // scan both pages up front so the runtime's deps don't trigger a mid-session re-optimise + reload
  optimizeDeps: { entries: ['index.html', 'runtime.html'] },
  build: {
    // site: the prerendered public pages' template (no app bundle); scripts/prerender.mjs fills it in
    rollupOptions: { input: { main: 'index.html', runtime: 'runtime.html', site: 'site/index.html', embed: 'embed.html' } },
    // no <link rel=modulepreload> injected for dynamic imports: in the runtime those preloads go out
    // without a Referer and the null-origin gate refuses them (the imports themselves load fine)
    modulePreload: { resolveDependencies: (_file, deps, ctx) => (ctx.hostType === 'js' ? [] : deps) },
  },
});
