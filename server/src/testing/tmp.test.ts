import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { removeTempDirs, tempCount, tempDir, tempDirSync, tempPath } from './tmp';

test('every temp folder and file the helper makes is removed by the teardown, and nothing else', async () => {
  const keep = fs.mkdtempSync(path.join(os.tmpdir(), 'not-the-helpers-'));
  try {
    const a = await tempDir('tmp-test-');
    const b = tempDirSync('tmp-test-');
    const f = tempPath(`tmp-test-${process.pid}.txt`);
    fs.writeFileSync(path.join(a, 'x.wav'), 'x');
    fs.writeFileSync(f, 'x');
    expect(tempCount()).toBe(3);
    await removeTempDirs();
    for (const p of [a, b, f]) expect(fs.existsSync(p), p).toBe(false);
    expect(fs.existsSync(keep)).toBe(true);
    expect(tempCount()).toBe(0);
  } finally { fs.rmSync(keep, { recursive: true, force: true }); }
});

test('the unit run has its own temp dir (check/globalSetup.ts), removed when the run ends', () => {
  expect(process.env.SHAWARMA_TEST_RUN).toMatch(/^[0-9a-f]{8}$/);
  expect(os.tmpdir()).toContain(`shawarma-test-run-${process.env.SHAWARMA_TEST_RUN}`);
});
