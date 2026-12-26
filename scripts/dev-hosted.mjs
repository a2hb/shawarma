// `pnpm dev:hosted`: hosted Shawarma on this Mac, with stand-ins for Google and Polar.
//
// Starts the local Postgres, a dedicated database (shawarma_hosted, kept between runs), the fake Google
// sign-in (dev:oidc), the fake Polar (dev:polar), the server in hosted mode and the app (Vite), each with
// its output prefixed. Ctrl+C stops everything.
//
// Settings come from the environment, then from a .env file in the repo root (see .env.example):
//  - no ANTHROPIC_API_KEY: SHAWARMA_FAKE_AI=1 (a scripted assistant, no AI cost);
//  - GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET set and GOOGLE_ISSUER unset: real Google (no fake sign-in);
//  - POLAR_ACCESS_TOKEN set and POLAR_API_URL unset: the real Polar (POLAR_SERVER, default sandbox);
//    then the webhook must reach this computer (a tunnel), see docs/RUNNING.md.
// Ports: DEV_HOSTED_APP_PORT (5173), DEV_HOSTED_SERVER_PORT (8787), DEV_OIDC_PORT (8791), DEV_POLAR_PORT (8790), DEV_CHECK_PORT (8792).
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** KEY=value lines; # comments; optional quotes. Values already in the environment win. */
function loadDotEnv(file) {
  if (!existsSync(file)) return {};
  const out = {};
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trim().startsWith('#')) continue;
    out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}
const env = { ...loadDotEnv(path.join(root, '.env')), ...process.env };
const set = (k) => Boolean(env[k]?.trim());

const appPort = Number(env.DEV_HOSTED_APP_PORT || 5173);
const serverPort = Number(env.DEV_HOSTED_SERVER_PORT || 8787);
const oidcPort = Number(env.DEV_OIDC_PORT || 8791);
const polarPort = Number(env.DEV_POLAR_PORT || 8790);
const checkPort = Number(env.DEV_CHECK_PORT || 8792);
const dbName = env.DEV_HOSTED_DB || 'shawarma_hosted';
const publicUrl = env.PUBLIC_URL || `http://localhost:${appPort}`;

// the fakes' fixed local credentials (devOidc.ts DEV_OIDC_CLIENT, devPolar.ts DEV_POLAR_WEBHOOK_SECRET); not secrets
const DEV_CLIENT = { id: 'shawarma-dev-client', secret: 'shawarma-dev-client-secret' };
const DEV_WEBHOOK_SECRET = 'whsec_' + Buffer.from('shawarma-dev-polar-webhook-secret').toString('base64');

const realGoogle = set('GOOGLE_CLIENT_ID') && set('GOOGLE_CLIENT_SECRET') && !set('GOOGLE_ISSUER');
const realPolar = set('POLAR_ACCESS_TOKEN') && !set('POLAR_API_URL');
const fakeAi = !set('ANTHROPIC_API_KEY');

const serverEnv = {
  SHAWARMA_MODE: 'hosted',
  PORT: String(serverPort),
  CHECK_SERVICE_URL: `http://127.0.0.1:${checkPort}`,
  SHAWARMA_APP_PORT: String(appPort),
  PUBLIC_URL: publicUrl,
  DATABASE_URL: env.DATABASE_URL || `postgres://shawarma:shawarma@127.0.0.1:54329/${dbName}`,
  SHAWARMA_DATA_DIR: env.SHAWARMA_DATA_DIR || path.join(os.homedir(), 'ShawarmaData', 'hosted-files'),
  // local only: a fixed secret is fine on this Mac; production sets its own
  SESSION_SECRET: env.SESSION_SECRET || 'dev-hosted-session-secret-not-for-production-0123456789',
  ...(fakeAi ? { SHAWARMA_FAKE_AI: '1' } : {}),
  // no Resend key: emails (sign-in codes too) go to files here instead, one per address
  ...(set('RESEND_API_KEY') ? {} : { SHAWARMA_DEV_MAIL_DIR: env.SHAWARMA_DEV_MAIL_DIR || path.join(os.tmpdir(), 'shawarma-dev-mail') }),
  ...(realGoogle ? {} : {
    GOOGLE_ISSUER: env.GOOGLE_ISSUER || `http://127.0.0.1:${oidcPort}`,
    GOOGLE_CLIENT_ID: set('GOOGLE_ISSUER') ? env.GOOGLE_CLIENT_ID : DEV_CLIENT.id,
    GOOGLE_CLIENT_SECRET: set('GOOGLE_ISSUER') ? env.GOOGLE_CLIENT_SECRET : DEV_CLIENT.secret,
  }),
  ...(realPolar ? {} : {
    POLAR_API_URL: env.POLAR_API_URL || `http://127.0.0.1:${polarPort}`,
    POLAR_ACCESS_TOKEN: env.POLAR_ACCESS_TOKEN || 'dev',
    POLAR_SERVER: 'sandbox',
    POLAR_WEBHOOK_SECRET: env.POLAR_WEBHOOK_SECRET || DEV_WEBHOOK_SECRET,
    POLAR_PRODUCT_PRO_MONTHLY: env.POLAR_PRODUCT_PRO_MONTHLY || 'dev_pro_monthly',
    POLAR_PRODUCT_PRO_YEARLY: env.POLAR_PRODUCT_PRO_YEARLY || 'dev_pro_yearly',
    POLAR_PRODUCT_STUDIO_MONTHLY: env.POLAR_PRODUCT_STUDIO_MONTHLY || 'dev_studio_monthly',
    POLAR_PRODUCT_STUDIO_YEARLY: env.POLAR_PRODUCT_STUDIO_YEARLY || 'dev_studio_yearly',
  }),
};

// ---- processes ----
const COLORS = { db: 90, check: 34, oidc: 35, polar: 33, server: 36, app: 32 };
const children = [];
let stopping = false;

function prefixed(name, stream, out) {
  let buf = '';
  stream.on('data', (d) => {
    buf += d.toString();
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';
    for (const l of lines) out.write(`\x1b[${COLORS[name] ?? 37}m${name.padEnd(6)}\x1b[0m ${l}\n`);
  });
  stream.on('end', () => { if (buf) out.write(`${name.padEnd(6)} ${buf}\n`); });
}

function start(name, args, extraEnv = {}) {
  // only the server sees the company key (and removes it from its own env at startup)
  const { ANTHROPIC_API_KEY: _key, ...base } = env;
  const child = spawn('pnpm', args, { cwd: root, env: { ...(name === 'server' ? env : base), ...extraEnv, FORCE_COLOR: '1' }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  children.push(child);
  prefixed(name, child.stdout, process.stdout);
  prefixed(name, child.stderr, process.stderr);
  child.on('exit', (code, signal) => {
    if (stopping) return;
    console.error(`${name} stopped (${signal ?? `exit ${code}`}); stopping everything`);
    void stopAll(1);
  });
  return child;
}

async function stopAll(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const c of children) { try { process.kill(-c.pid, 'SIGTERM'); } catch { /* gone */ } }
  await new Promise((r) => setTimeout(r, 1500));
  for (const c of children) { try { process.kill(-c.pid, 'SIGKILL'); } catch { /* gone */ } }
  process.exit(code);
}
process.on('SIGINT', () => void stopAll(0));
process.on('SIGTERM', () => void stopAll(0));

// ---- go ----
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit', env });
run(process.execPath, ['scripts/db-up.mjs']);
run('pnpm', ['--filter', '@shawarma/server', 'exec', 'node', 'scripts/ensure-db.mjs', dbName]);

console.log(`
Hosted Shawarma on this Mac
  app       ${publicUrl}
  server    http://127.0.0.1:${serverPort} (hosted mode, database ${dbName})
  sign-in   ${realGoogle ? 'real Google' : `fake Google on http://127.0.0.1:${oidcPort}`}
  billing   ${realPolar ? `real Polar (${env.POLAR_SERVER || 'sandbox'})` : `fake Polar on http://127.0.0.1:${polarPort}`}
  AI        ${fakeAi ? 'fake (scripted replies; set ANTHROPIC_API_KEY for the real one)' : 'Anthropic, company key from ANTHROPIC_API_KEY'}
Ctrl+C stops everything.
`);

if (!realGoogle && !set('GOOGLE_ISSUER')) start('oidc', ['--filter', '@shawarma/server', 'dev:oidc'], { DEV_OIDC_PORT: String(oidcPort) });
if (!realPolar && !set('POLAR_API_URL')) {
  start('polar', ['--filter', '@shawarma/server', 'dev:polar'], {
    DEV_POLAR_PORT: String(polarPort),
    DEV_POLAR_WEBHOOK_URL: `http://127.0.0.1:${serverPort}/api/billing/polar/webhook`,
    POLAR_WEBHOOK_SECRET: serverEnv.POLAR_WEBHOOK_SECRET,
    POLAR_PRODUCT_PRO_MONTHLY: serverEnv.POLAR_PRODUCT_PRO_MONTHLY,
    POLAR_PRODUCT_PRO_YEARLY: serverEnv.POLAR_PRODUCT_PRO_YEARLY,
    POLAR_PRODUCT_STUDIO_MONTHLY: serverEnv.POLAR_PRODUCT_STUDIO_MONTHLY,
    POLAR_PRODUCT_STUDIO_YEARLY: serverEnv.POLAR_PRODUCT_STUDIO_YEARLY,
  });
}
// hosted offers only the cleanly licensed sample packs (the app learns it from /api/me)
start('check', ['--filter', '@shawarma/check-service', 'dev'], { CHECK_PORT: String(checkPort), SOUND_PACKS: 'hosted' });
start('server', ['--filter', '@shawarma/server', 'dev'], serverEnv);
start('app', ['--filter', '@shawarma/app', 'dev', '--port', String(appPort), '--strictPort'], { SHAWARMA_SERVER_PORT: String(serverPort) });
