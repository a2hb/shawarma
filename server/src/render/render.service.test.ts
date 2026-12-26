// The whole path against a real render worker (RENDER_TEST_SERVICE_URL and RENDER_TEST_KEY; skipped otherwise):
// requestRender, the check service's pre-flight and inspect (started by the test setup), the worker's headless
// Chromium, the export conversion, the file in the project's exports. The MP3 is decoded and measured.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { runOnce } from '../jobs/queue';
import { useKit } from '../testkit';
import { getRender, initRender, renderConfigFromEnv, renderJobHandlers, requestRender, resetRender, serviceRenderer } from './index';
import { tempDir } from '../testing/tmp';

const url = process.env.RENDER_TEST_SERVICE_URL;
const kit = useKit();

test.skipIf(!url)('a real render: the Simple beat starter becomes a 16-second MP3 (its 8-cycle loop) at -1 dBFS in the project\'s exports', async () => {
  const k = kit();
  const tmp = await tempDir('render-real-');
  const deps = { db: k.db, store: k.store, tmpDir: tmp, config: renderConfigFromEnv({}), render: serviceRenderer(url!, process.env.RENDER_TEST_KEY ?? '') };
  initRender(deps);
  try {
    const p = await k.store.create(k.owner.id, 'Beat', 'setcpm(30) // 120 BPM\n\ns("bd*4, [~ hh]*4").gain(.8)\n');
    const versionId = (await k.store.headVersionId(k.owner.id, p.id))!;
    const { jobId } = await requestRender({ ownerId: k.owner.id, projectId: (await k.store.info(k.owner.id, p.id)).id, versionId, format: 'mp3' });
    expect(await runOnce(k.db, renderJobHandlers(deps), { maxAttempts: 2 })).toBe(true);
    const r = await getRender(jobId, k.owner.id);
    expect(r.status, r.error).toBe('done');
    const file = await k.store.exportPath(k.owner.id, p.id, decodeURIComponent(r.url!.split('/').pop()!));
    const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'f32le', '-ac', '2', '-ar', '48000', '-'], { maxBuffer: 1 << 28 });
    const f = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4);
    let peak = 0, sum = 0;
    for (const v of f) { peak = Math.max(peak, Math.abs(v)); sum += v * v; }
    // no arrange(): the app's fixed 8-cycle loop, 16 s at 0.5 cycles a second
    expect(Math.abs(f.length / 2 / 48000 - 16)).toBeLessThan(0.1);
    expect(20 * Math.log10(peak)).toBeGreaterThan(-2);
    expect(20 * Math.log10(Math.sqrt(sum / f.length))).toBeGreaterThan(-30);
  } finally {
    resetRender();
    await fs.rm(tmp, { recursive: true, force: true });
  }
}, 120_000);
