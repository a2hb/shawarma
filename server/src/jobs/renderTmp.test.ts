import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { RENDER_TMP_MAX_AGE_MS, sweepRenderTmp } from './renderTmp';
import { tempDir } from '../testing/tmp';

test('the startup sweep keeps a render the other colour is still writing, and removes old leftovers', async () => {
  const dir = await tempDir('render-tmp-');
  try {
    await fs.writeFile(path.join(dir, 'rnd_live.f32'), 'pcm');
    await fs.writeFile(path.join(dir, 'rnd_old.f32'), 'pcm');
    const old = new Date(Date.now() - RENDER_TMP_MAX_AGE_MS - 60_000);
    await fs.utimes(path.join(dir, 'rnd_old.f32'), old, old);
    expect(await sweepRenderTmp(dir)).toEqual(['rnd_old.f32']);
    expect(await fs.readdir(dir)).toEqual(['rnd_live.f32']);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
