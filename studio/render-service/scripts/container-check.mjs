// The render worker's container, for real: starts the image the way deploy/docker-compose.yml does (read-only,
// no capabilities, an internal network with no internet, the packs read-only, the given CPU and memory limits),
// renders songs through it from a second container on that network, converts the PCM with the server's own
// export path (server/src/http/exports.ts convertPcm) and checks the files: length, peak and RMS of the decoded
// MP3. Prints one JSON line per song with the render time and the container's peak memory.
//
//   node scripts/container-check.mjs --image shawarma-render:test --packs /path/to/packs \
//     [--cpus 2] [--memory 1536m] [--song name=<file with code>:<cycles>:<maxSeconds>]...
//
// Needs Docker and ffmpeg. Uses a fresh container per song (so its memory peak is that song's).
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(n); return i < 0 ? d : args[i + 1]; };
const image = flag('--image', 'shawarma-render:test');
const packs = flag('--packs', null);
const cpus = flag('--cpus', '2');
const memory = flag('--memory', '1536m');
const clientImage = flag('--client-image', 'node:22.23.3-bookworm-slim');
const songs = args.flatMap((a, i) => (a === '--song' ? [args[i + 1]] : [])).map((s) => {
  const [name, rest] = s.split('=');
  const [file, cycles, maxSeconds] = rest.split(':');
  return { name, code: fs.readFileSync(file, 'utf8'), cycles: Number(cycles), maxSeconds: Number(maxSeconds) };
});
if (!songs.length) songs.push({ name: 'simple-beat-8s', code: 'setcpm(30)\n\ns("bd*4, [~ hh]*4").gain(.8)\n', cycles: 4, maxSeconds: 60 });

const docker = (...a) => execFileSync('docker', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const net = `shw-render-check-${process.pid}`;
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'render-check-'));
const key = 'container-check-key';

// the client: posts the song and writes the PCM to /out/<name>.f32 and the summary to /out/<name>.json
fs.writeFileSync(path.join(work, 'client.mjs'), `
import fs from 'node:fs';
const [name, body] = [process.argv[2], fs.readFileSync('/out/' + process.argv[2] + '.req.json', 'utf8')];
const t0 = Date.now();
const res = await fetch('http://render:8793/render', { method: 'POST', headers: { 'x-render-key': '${key}', 'content-type': 'application/json' }, body });
if (!res.ok) { console.error(res.status, await res.text()); process.exit(1); }
const out = fs.openSync('/out/' + name + '.f32', 'w');
let buf = Buffer.alloc(0), summary = null;
for await (const c of res.body) {
  buf = Buffer.concat([buf, c]);
  while (buf.length >= 5 && buf.length >= 5 + buf.readUInt32LE(1)) {
    const t = String.fromCharCode(buf[0]), len = buf.readUInt32LE(1), p = buf.subarray(5, 5 + len);
    if (t === 'P') fs.writeSync(out, p); else if (t === 'D') summary = JSON.parse(p); else { console.error('render failed', p.toString()); process.exit(1); }
    buf = buf.subarray(5 + len);
  }
}
fs.closeSync(out);
fs.writeFileSync('/out/' + name + '.json', JSON.stringify({ ...summary, wallMs: Date.now() - t0 }));
`);

const results = [];
try {
  docker('network', 'create', '--internal', net);
  for (const s of songs) {
    const name = `render-check-${process.pid}-${s.name}`;
    docker('run', '-d', '--name', name, '--network', net, '--network-alias', 'render', '--init', '--read-only',
      '--tmpfs', '/tmp:size=256m', '--shm-size', '256m', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true',
      '--cpus', cpus, '--memory', memory, '--pids-limit', '512',
      '-e', `RENDER_KEY=${key}`, '-e', 'HOME=/tmp', '-e', 'RENDER_PACKS_DIR=/packs', '-e', 'RENDER_PACKS_PUBLIC_URL=https://shawarma.example/packs',
      ...(packs ? ['-v', `${packs}:/packs:ro`] : []), image);
    try {
      // healthy?
      for (let i = 0; ; i++) {
        const st = spawnSync('docker', ['exec', name, 'node', '-e', "fetch('http://127.0.0.1:8793/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]);
        if (st.status === 0) break;
        if (i > 60) throw new Error(`render container never got healthy:\n${docker('logs', name)}`);
        execFileSync('sleep', ['0.5']);
      }
      const idleMem = Number(docker('exec', name, 'cat', '/sys/fs/cgroup/memory.current'));
      fs.writeFileSync(path.join(work, `${s.name}.req.json`), JSON.stringify({ code: s.code, cycles: s.cycles, maxSeconds: s.maxSeconds, timeoutMs: 900_000 }));
      const t0 = Date.now();
      const c = spawnSync('docker', ['run', '--rm', '--network', net, '-v', `${work}:/out`, clientImage, 'node', '/out/client.mjs', s.name], { encoding: 'utf8' });
      if (c.status !== 0) throw new Error(`render of ${s.name} failed: ${c.stderr || c.stdout}\n${docker('logs', '--tail', '40', name)}`);
      const wallMs = Date.now() - t0;
      const peakMem = Number(docker('exec', name, 'cat', '/sys/fs/cgroup/memory.peak'));
      const summary = JSON.parse(fs.readFileSync(path.join(work, `${s.name}.json`), 'utf8'));
      // the server's own conversion (normalise, 24-bit WAV, MP3 320k), then decode the MP3 and measure it
      const f32 = path.join(work, `${s.name}.f32`);
      const convScript = path.join(work, 'convert.mts');
      fs.writeFileSync(convScript, `
        const { convertPcm, scanF32Peak } = await import(${JSON.stringify(path.join(repo, 'server/src/http/exports.ts'))});
        const peak = await scanF32Peak(${JSON.stringify(f32)});
        const r = await convertPcm(${JSON.stringify(f32)}, { channels: 2, sampleRate: ${summary.sampleRate}, peak, wav: ${JSON.stringify(f32 + '.wav')}, mp3: ${JSON.stringify(f32 + '.mp3')} });
        console.log(JSON.stringify(r));`);
      const conv = spawnSync(path.join(repo, 'server/node_modules/.bin/tsx'), [convScript], { encoding: 'utf8' });
      if (conv.status !== 0) throw new Error(`conversion failed: ${conv.stderr}`);
      const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', `${f32}.mp3`, '-f', 'f32le', '-ac', '2', '-ar', '48000', '-'], { maxBuffer: 1 << 30 });
      const dec = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4);
      let peak = 0, sum = 0;
      for (const v of dec) { const a = Math.abs(v); if (a > peak) peak = a; sum += v * v; }
      const db = (x) => Math.round(20 * Math.log10(x) * 10) / 10;
      const mp3Seconds = dec.length / 2 / 48000;
      results.push({
        song: s.name, cpus, memoryLimit: memory,
        audioSeconds: Math.round(summary.seconds * 100) / 100, mp3Seconds: Math.round(mp3Seconds * 100) / 100, truncated: summary.truncated,
        renderSec: Math.round(summary.renderMs / 100) / 10, requestSec: Math.round(wallMs / 100) / 10,
        realtimeFactor: Math.round((summary.seconds / (summary.renderMs / 1000)) * 10) / 10,
        idleMemMB: Math.round(idleMem / 2 ** 20), peakMemMB: Math.round(peakMem / 2 ** 20),
        mp3PeakDb: db(peak), mp3RmsDb: db(Math.sqrt(sum / dec.length)), mp3KB: Math.round(fs.statSync(`${f32}.mp3`).size / 1024),
        missing: summary.missing,
      });
      console.log(JSON.stringify(results.at(-1)));
    } finally {
      spawnSync('docker', ['rm', '-f', name]);
    }
  }
} finally {
  spawnSync('docker', ['network', 'rm', net]);
  fs.rmSync(work, { recursive: true, force: true });
}
fs.writeFileSync(flag('--json', path.join(os.tmpdir(), 'render-check.json')), JSON.stringify(results, null, 2));
