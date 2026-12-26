// ffmpeg children never see the server's secrets: each one gets PATH (and nothing else) as its environment.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { convertPcm } from '../http/exports';
import { shareCardPng } from '../shares/card';
import { ffmpegEnv, spawnFfmpeg } from './ffmpeg';
import { tempDir } from '../testing/tmp';

let dir: string;
let oldPath: string | undefined;
/** A stand-in `ffmpeg` first on PATH: writes its environment to env.txt, then makes an empty output (its last argument). */
beforeEach(async () => {
  dir = await tempDir('ffmpeg-env-');
  const bin = path.join(dir, 'bin');
  await fs.mkdir(bin);
  await fs.writeFile(path.join(bin, 'ffmpeg'), `#!/bin/sh\nenv > "${dir}/env.txt"\nfor last; do :; done\n: > "$last"\n`, { mode: 0o755 });
  oldPath = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${oldPath}`;
  process.env.SHAWARMA_TEST_SECRET = 'do-not-pass-me';
});
afterEach(async () => {
  process.env.PATH = oldPath;
  delete process.env.SHAWARMA_TEST_SECRET;
  await fs.rm(dir, { recursive: true, force: true });
});
const childEnv = async () => (await fs.readFile(path.join(dir, 'env.txt'), 'utf8'));

test('the environment is PATH only', () => {
  expect(Object.keys(ffmpegEnv())).toEqual(['PATH']);
});

test('spawnFfmpeg gives the child no secret', async () => {
  const out = path.join(dir, 'x.png');
  await new Promise<void>((resolve, reject) => {
    const p = spawnFfmpeg(['-i', 'in', out]);
    p.on('error', reject);
    p.on('exit', () => resolve());
  });
  const env = await childEnv();
  expect(env.includes('SHAWARMA_TEST_SECRET')).toBe(false);   // never print the env: it can hold real secrets
  expect(env.includes('PATH=')).toBe(true);
});

test('the export MP3 step runs ffmpeg without the secrets', async () => {
  const f32 = path.join(dir, 'a.f32');
  await fs.writeFile(f32, Buffer.from(new Float32Array([0.1, 0.2, 0.1, 0.2]).buffer));
  await convertPcm(f32, { channels: 2, sampleRate: 48000, peak: 0.2, wav: path.join(dir, 'a.wav'), mp3: path.join(dir, 'a.mp3') });
  expect((await childEnv()).includes('SHAWARMA_TEST_SECRET')).toBe(false);
});

test('the share card runs ffmpeg without the secrets', async () => {
  await shareCardPng(dir, 'k', { name: 'n', maker: null, code: 's("bd")' });
  expect((await childEnv()).includes('SHAWARMA_TEST_SECRET')).toBe(false);
});
