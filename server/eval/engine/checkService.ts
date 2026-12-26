// The benchmark's own check service on a free port (never the dev one), with the hosted sound packs' names.
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export async function startCheckService(): Promise<() => void> {
  const port = await new Promise<number>((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => ok(p)); }); });
  const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const child = spawn(path.join(serverDir, 'node_modules/.bin/tsx'), ['--import', './src/register.mjs', 'src/server.ts'], {
    cwd: path.resolve(serverDir, '../studio/check-service'), env: { ...process.env, CHECK_PORT: String(port), CHECK_KEY: '', SOUND_PACKS: 'hosted' }, stdio: ['ignore', 'ignore', 'inherit'],
  });
  const url = `http://127.0.0.1:${port}`;
  for (const end = Date.now() + 30_000; ;) {
    try { if ((await fetch(`${url}/health`)).ok) break; } catch { /* starting */ }
    if (Date.now() > end) throw new Error('check service did not start');
    await new Promise((r) => setTimeout(r, 150));
  }
  process.env.CHECK_SERVICE_URL = url;
  return () => child.kill();
}
