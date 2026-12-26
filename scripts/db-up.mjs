// Starts the local Postgres (docker compose) and waits until it accepts connections. If the
// shawarma-postgres container is already up (from any checkout or worktree), it is reused.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
// CI brings its own Postgres (a service container) and says where with SHAWARMA_TEST_DATABASE_URL
if (process.env.SHAWARMA_TEST_DATABASE_URL) {
  console.log('SHAWARMA_TEST_DATABASE_URL is set: using that Postgres, not the local Docker one');
  process.exit(0);
}
const run = (args) => execFileSync('docker', args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
const ready = () => {
  try { return run(['exec', 'shawarma-postgres', 'pg_isready', '-U', 'shawarma', '-d', 'shawarma']).includes('accepting'); } catch { return false; }
};
if (!ready()) {
  try {
    // a fixed project name, so every checkout manages the same container and volume
    run(['compose', '-p', 'shawarma', '-f', fileURLToPath(new URL('../docker-compose.yml', import.meta.url)), 'up', '-d', '--wait', 'postgres']);
  } catch (e) {
    console.error('Could not start the local Postgres. Is Docker Desktop running?\n' + (e.stderr?.toString() ?? e.message));
    process.exit(1);
  }
}
console.log('Postgres is up on 127.0.0.1:54329');
