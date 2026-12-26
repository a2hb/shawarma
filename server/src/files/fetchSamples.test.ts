// deploy/fetch-samples.mts: where a sample map's (URL-encoded) paths land on disk, and that no map entry
// can write outside the folder.
import path from 'node:path';
import { expect, test } from 'vitest';

const mod = '../../../deploy/fetch-samples.mts';
const { localPath } = await import(mod as string) as { localPath: (dir: string, ...parts: string[]) => string | null };

test('map paths are decoded into the folder; escapes are refused', () => {
  const dir = '/srv/packs';
  expect(localPath(dir, 'VCSL', 'Aerophones/Ball%20Whistle/Long-001.wav')).toBe(path.join(dir, 'VCSL/Aerophones/Ball Whistle/Long-001.wav'));
  expect(localPath(dir, 'uzu-drumkit', 'bd/10_bd.wav')).toBe(path.join(dir, 'uzu-drumkit/bd/10_bd.wav'));
  for (const bad of ['../../etc/passwd', '%2e%2e/%2e%2e/x', '/etc/passwd', 'a%00b', '%E0%A4%A']) {
    expect(localPath(dir, 'x', bad), bad).toBe(bad === '/etc/passwd' ? path.join(dir, 'x/etc/passwd') : null);
  }
});
