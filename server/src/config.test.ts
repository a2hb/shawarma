import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { dropDatabaseAdminSecrets, parsePorts, resolveAppPorts, resolveCacheDir, resolveDailyCap } from './config';

test('cache dir: explicit env wins, fake AI uses a temp dir, else ~/.shawarma-cache', () => {
  expect(resolveCacheDir({ SHAWARMA_CACHE_DIR: '/x/cache', SHAWARMA_FAKE_AI: '1' })).toBe('/x/cache');
  expect(resolveCacheDir({ SHAWARMA_FAKE_AI: '1' })).toBe(path.join(os.tmpdir(), 'shawarma-fake-cache'));
  expect(resolveCacheDir({})).toBe(path.join(os.homedir(), '.shawarma-cache'));
});

test('app ports: default 5173, comma lists, garbage refused', () => {
  expect(parsePorts(undefined)).toEqual([5173]);
  expect(parsePorts(' ')).toEqual([5173]);
  expect(parsePorts('5197')).toEqual([5197]);
  expect(parsePorts('5173, 4173')).toEqual([5173, 4173]);
  expect(() => parsePorts('5173,x')).toThrow(/SHAWARMA_APP_PORT/);
  expect(() => parsePorts('70000')).toThrow();
});

test('production allows only the server\'s own origin unless app ports are set explicitly', () => {
  expect(resolveAppPorts({})).toEqual([5173]);                                         // dev
  expect(resolveAppPorts({ SHAWARMA_SERVE_APP: '1' })).toEqual([]);                    // pnpm start
  expect(resolveAppPorts({ SHAWARMA_SERVE_APP: '1', SHAWARMA_APP_PORT: '4173' })).toEqual([4173]);
  expect(resolveAppPorts({ SHAWARMA_APP_PORT: '5197' })).toEqual([5197]);
});

test('daily cap from the env fails closed to 5 unless it is a finite number >= 0', () => {
  expect(resolveDailyCap(undefined)).toBe(5);
  expect(resolveDailyCap('2.5')).toBe(2.5);
  expect(resolveDailyCap('0')).toBe(0);
  for (const bad of ['', '  ', 'abc', 'NaN', 'Infinity', '-1', '1e400', '5 dollars']) expect(resolveDailyCap(bad), bad).toBe(5);
});

test('export concurrency: SHAWARMA_EXPORT_CONCURRENCY, else half the CPUs (1 to 4)', async () => {
  const { resolveExportConcurrency } = await import('./config');
  expect(resolveExportConcurrency('3', 8)).toBe(3);
  expect(resolveExportConcurrency(undefined, 4)).toBe(2);
  expect(resolveExportConcurrency('', 1)).toBe(1);
  expect(resolveExportConcurrency('0', 32)).toBe(4);
  expect(resolveExportConcurrency('two', 6)).toBe(3);
});

test('database passwords other than DATABASE_URL leave the environment (ffmpeg and other children never see them)', () => {
  const env: NodeJS.ProcessEnv = { POSTGRES_PASSWORD: 'super', SHAWARMA_DB_PASSWORD: 'role', DATABASE_URL: 'postgres://shawarma:role@db/shawarma', PORT: '8787' };
  dropDatabaseAdminSecrets(env);
  expect(env).toEqual({ DATABASE_URL: 'postgres://shawarma:role@db/shawarma', PORT: '8787' });
  expect(process.env.POSTGRES_PASSWORD).toBeUndefined();
});
