// The render worker's real container (RENDER_CONTAINER_TEST=1; needs Docker, ffmpeg, the image and the packs):
// renders the Simple beat starter for 8 s and checks the MP3 made from it is that long and not silent.
//   RENDER_CONTAINER_TEST=1 RENDER_IMAGE=shawarma-render:test RENDER_PACKS=/path/to/packs pnpm --filter @shawarma/render-service test
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));

test.skipIf(process.env.RENDER_CONTAINER_TEST !== '1')('the container renders a known song into an MP3 of the right length that is not silent', () => {
  const out = path.join(os.tmpdir(), `render-container-test-${process.pid}.json`);
  execFileSync(process.execPath, [path.join(here, '../scripts/container-check.mjs'), '--image', process.env.RENDER_IMAGE ?? 'shawarma-render:test',
    ...(process.env.RENDER_PACKS ? ['--packs', process.env.RENDER_PACKS] : []), '--json', out], { stdio: 'inherit' });
  const [r] = JSON.parse(fs.readFileSync(out, 'utf8'));
  fs.rmSync(out, { force: true });
  expect(r.audioSeconds).toBe(8);
  expect(Math.abs(r.mp3Seconds - 8)).toBeLessThan(0.1);   // MP3 adds at most a frame of padding
  expect(r.mp3PeakDb).toBeGreaterThan(-3);                 // normalised to -1 dBFS
  expect(r.mp3PeakDb).toBeLessThan(0.5);
  expect(r.mp3RmsDb).toBeGreaterThan(-30);                 // a kick and hats: clearly not silence
  expect(r.missing).toEqual([]);
}, 300_000);
