// Draws the waveforms of the players on /learn/examples (src/landing/learn/ExamplePlayer.tsx): the loudness of each example
// recording in 64 steps, 0..1, into src/landing/learn/peaks.json by the recording's hash. Run it after `learn-audio`
// changed an example (examplePlayer.test.ts says so), then commit the file. Needs ffmpeg.
//
//   node studio/app/scripts/learn-peaks.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const clips = JSON.parse(fs.readFileSync(path.join(app, 'src/landing/learn/audio.json'), 'utf8'));
const STEPS = 64;
const out = {};
for (const [key, c] of Object.entries(clips)) {
  if (!key.startsWith('example-')) continue;
  const pcm = execFileSync('ffmpeg', ['-loglevel', 'error', '-nostdin', '-i', path.join(app, 'public/learn-audio', c.file), '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], { maxBuffer: 1 << 28 });
  const n = Math.floor(pcm.length / 2);
  const rms = Array.from({ length: STEPS }, (_, i) => {
    const from = Math.floor((i * n) / STEPS), to = Math.floor(((i + 1) * n) / STEPS);
    let sum = 0;
    for (let k = from; k < to; k++) sum += (pcm.readInt16LE(k * 2) / 32768) ** 2;
    return Math.sqrt(sum / Math.max(1, to - from));
  });
  const top = Math.max(...rms) || 1;
  out[c.hash] = rms.map((v) => Math.round((v / top) * 100) / 100);
}
fs.writeFileSync(path.join(app, 'src/landing/learn/peaks.json'), `${JSON.stringify(out)}\n`);
console.log(`${Object.keys(out).length} waveforms`);
