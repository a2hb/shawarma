// The servers behind the screenshots: the hosted e2e's own list (playwright.hosted.config.ts webServer) read from the
// checkout being shot, less the two dev servers. Its own ports and databases (SHOTS_PORT), so it never meets the e2e's
// or anyone's dev server. Fake Google, fake Polar, fake AI: nothing here reaches production or a real model.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** Every port of the hosted e2e, moved to a range of our own (e2e-hosted/env.ts reads these). */
export function portEnv(base) {
  return {
    E2E_HOSTED_SERVER_PORT: String(base), E2E_HOSTED_CHECK_PORT: String(base + 1), E2E_HOSTED_PROD_PORT: String(base + 2), E2E_HOSTED_PACKS_PORT: String(base + 3),
    E2E_HOSTED_RENDER_PORT: String(base + 5), E2E_HOSTED_OIDC_PORT: String(base + 6), E2E_HOSTED_POLAR_PORT: String(base + 7), E2E_HOSTED_APP_PORT: String(base + 8),
  };
}

/** Loads the checkout's own modules (its routes, words, fixtures, e2e settings) the way its prerender does. */
export async function loadCheckout(checkout, base) {
  Object.assign(process.env, portEnv(base));
  const appDir = path.join(checkout, 'studio/app');
  const require = createRequire(path.join(appDir, 'package.json'));
  if (!fs.existsSync(path.join(appDir, 'node_modules'))) throw new Error(`${checkout} has no node_modules: run \`pnpm install --frozen-lockfile\` there first`);
  const { createServer } = await import(pathToFileURL(path.join(path.dirname(require.resolve('vite/package.json')), 'dist/node/index.js')).href);
  const vite = await createServer({
    root: appDir, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom',
    optimizeDeps: { noDiscovery: true, include: [] }, cacheDir: path.join(appDir, 'node_modules/.vite-shots'),
  });
  try {
    const load = (f) => vite.ssrLoadModule(f);
    const [routes, en, ar, stress, env, config, shared] = await Promise.all([
      load('/src/seo/routes.ts'), load('/src/i18n/en.ts'), load('/src/i18n/ar.ts'), load('/e2e-hosted/stressFixture.ts'), load('/e2e-hosted/env.ts'), load('/playwright.hosted.config.ts'), load('/@fs' + path.join(checkout, 'studio/shared/src/index.ts')),
    ]);
    const { silenceAudio } = await load('/e2e/silence.ts');
    return { appDir, routes, words: { en: en.en, ar: ar.ar }, stress, env: { ...env }, servers: config.default.webServer, libraryPages: shared.LIBRARY_PAGES ?? [], silenceAudio };
  } finally { await vite.close(); }
}

const listening = (port) => new Promise((resolve) => {
  const s = net.connect({ port, host: '127.0.0.1' }, () => { s.destroy(); resolve(true); });
  s.on('error', () => resolve(false));
});
const portOf = (s) => s.port ?? Number(new URL(s.url).port);

/** Starts what the shots need and waits for each; returns stop(), which ends only the processes started here. */
export async function startServers(target, logDir) {
  fs.mkdirSync(logDir, { recursive: true });
  const skip = new Set([target.env.appPort, target.env.serverPort]);   // the dev pair: the built app on the production server is what people get
  const list = target.servers.filter((s) => !skip.has(portOf(s)));
  for (const s of list) if (await listening(portOf(s))) throw new Error(`port ${portOf(s)} is in use: another shots run? (SHOTS_PORT=<n> moves this one)`);
  const children = [];
  const stop = async () => {
    for (const c of children) if (c.exitCode === null) { try { process.kill(-c.pid, 'SIGTERM'); } catch { /* gone */ } }
    await new Promise((r) => setTimeout(r, 1500));
    for (const c of children) if (c.exitCode === null) { try { process.kill(-c.pid, 'SIGKILL'); } catch { /* gone */ } }
  };
  try {
    await Promise.all(list.map(async (s) => {
      const port = portOf(s);
      const log = path.join(logDir, `server-${port}.log`);
      const out = fs.openSync(log, 'w');
      const child = spawn(s.command, { cwd: target.appDir, shell: true, detached: true, stdio: ['ignore', out, out], env: process.env });
      fs.closeSync(out);
      children.push(child);
      const until = Date.now() + 300_000;
      while (!(await listening(port))) {
        if (child.exitCode !== null) throw new Error(`the server for port ${port} stopped; see ${log}`);
        if (Date.now() > until) throw new Error(`the server for port ${port} did not start; see ${log}`);
        await new Promise((r) => setTimeout(r, 300));
      }
    }));
  } catch (e) { await stop(); throw e; }
  return { stop };
}

/** SQL on the production server's own throwaway database. */
export function database(target) {
  const pg = createRequire(path.join(target.appDir, '../../server/package.json'))('pg');
  const pool = new pg.Pool({ connectionString: target.env.databaseUrl.replace(/\/[^/]+$/, `/${target.env.prodDbName}`), max: 6 });
  return { sql: async (text, values = []) => (await pool.query(text, values)).rows, end: () => pool.end() };
}
