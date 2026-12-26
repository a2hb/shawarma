import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dropRunDatabases } from '../db/testing';

// Server tests that check real songs run against a real check service, started once for the whole run on
// a free loopback port (the workers inherit CHECK_SERVICE_URL).
let child: ChildProcess | undefined;
// The run's own id and temp dir: every test database is named with the id and every temp file of the workers lands in
// the dir (TMPDIR), so the run's end removes both, even after a hook timed out or a worker crashed (testing/tmp.ts).
let run = '';
let runTmp = '';

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => resolve(port));
    });
    s.on('error', reject);
  });
}

export async function setup() {
  run = randomBytes(4).toString('hex');
  runTmp = path.join(os.tmpdir(), `shawarma-test-run-${run}`);
  fs.mkdirSync(runTmp, { recursive: true });
  process.env.SHAWARMA_TEST_RUN = run;
  process.env.TMPDIR = runTmp;
  process.env.TMP = runTmp;
  process.env.TEMP = runTmp;
  const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const serviceDir = path.resolve(serverDir, '../studio/check-service');
  const port = await freePort();
  child = spawn(path.join(serverDir, 'node_modules/.bin/tsx'), ['--import', './src/register.mjs', 'src/server.ts'], {
    cwd: serviceDir,
    env: { ...process.env, CHECK_PORT: String(port), CHECK_KEY: '' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 30_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error('check service exited at startup');
    try {
      if ((await fetch(`${url}/health`)).ok) break;
    } catch { /* not up yet */ }
    if (Date.now() > deadline) throw new Error('check service did not start');
    await new Promise((r) => setTimeout(r, 150));
  }
  process.env.CHECK_SERVICE_URL = url;
  delete process.env.CHECK_KEY;
}

export async function teardown() {
  child?.kill('SIGTERM');
  await dropRunDatabases(run).catch((e) => console.warn(`could not drop this run's test databases: ${(e as Error).message}`));
  if (runTmp) fs.rmSync(runTmp, { recursive: true, force: true });
}
