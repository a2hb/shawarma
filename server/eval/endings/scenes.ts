// The sound of a set's scenes, as the game pack makes them (a repeating scene is rendered twice over and its second time
// kept; a scene that plays once has its tail): npx tsx eval/endings/scenes.ts <sets.json> <folder>
// Prints for each scene: the step at the loop point beside the steps inside it, the longest quiet gap, the level, the
// peak, and how quiet a scene that plays once is at its end. Writes <folder>/<id>.wav: the five scenes after each other.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { asSceneOpens, findScenes, gameScenes, lastExpression, sceneProgram } from '../../../studio/shared/src/index';
import { seamOf } from '../../src/render/gameAudio';
import { loudPart, readWav, rms, type Wav, writeWav16 } from './measure';

const here = path.dirname(fileURLToPath(import.meta.url));
const [file, out] = process.argv.slice(2);
const sets = JSON.parse(fs.readFileSync(file, 'utf8')) as { id: string; code: string }[];
fs.mkdirSync(out, { recursive: true });
const TAIL = 2.5;
const jobs = sets.flatMap((s) => {
  const once = gameScenes(s.code);
  return findScenes(s.code).map((x, i) => {
    const cps = (x.cpm ?? 30) / 60, plays = Boolean(once[i]?.once);
    const one = sceneProgram(s.code, x).replace(/\n;\(([^\n]*)\)$/, '\n$1'), last = lastExpression(one)!;
    const tail = Math.ceil(TAIL * cps * 4) / 4;
    const code = asSceneOpens(plays ? `${one.slice(0, last.from)}arrange([${x.cycles}, ${last.text}], [${tail}, silence])` : one, once[i]);
    return { id: s.id, scene: x.name, plays, bars: x.cycles, cps, code, cycles: plays ? x.cycles + tail : x.cycles * 2, maxSeconds: 400, out: path.join(out, `${s.id}-${i}.f32.wav`) };
  });
});
if (process.env.SHOW) { console.log(jobs[0].code.slice(-900)); process.exit(0); }
fs.writeFileSync(path.join(out, 'jobs.json'), JSON.stringify(jobs));
const r = spawnSync('node', [path.join(here, '../engine/render.mjs'), path.join(out, 'jobs.json'), '3'], { encoding: 'utf8', maxBuffer: 1 << 26, env: { ...process.env, SOUNDS_ONLY_KEPT: '1' } });
const said = new Map(r.stdout.trim().split('\n').filter((x) => x.startsWith('{')).map((x) => { const j = JSON.parse(x); return [j.out as string, j] as const; }));
const db = (x: number) => 20 * Math.log10(Math.max(1e-6, x));
const tour = new Map<string, Float32Array[][]>();
let bad = 0;
for (const j of jobs) {
  const s = said.get(j.out);
  if (!s?.ok || s.missing?.length) { bad++; console.log(`${j.id} ${j.scene}: not measured (${s?.missing?.length ? `sounds not on this machine: ${s.missing.join(', ')}` : s?.error ?? r.stderr.slice(0, 200)})`); continue; }
  const w = readWav(j.out);
  fs.rmSync(j.out);
  const pass = Math.round((j.bars / j.cps) * w.rate);
  const part: Wav = { rate: w.rate, channels: j.plays ? w.channels : w.channels.map((c) => c.slice(pass, 2 * pass)) };
  const n = part.channels[0].length, both = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { both[2 * i] = part.channels[0][i]; both[2 * i + 1] = part.channels[1][i]; }
  let peak = 0;
  for (const v of both) peak = Math.max(peak, Math.abs(v));
  const loud = loudPart(part), len = n / w.rate;
  let gap = 0, run = 0;
  for (let t = 0; t < (j.plays ? j.bars / j.cps - 1 : len); t += 0.05) { run = rms(part, t, t + 0.05) < loud * 0.01 ? run + 0.05 : 0; gap = Math.max(gap, run); }
  const seam = j.plays ? null : seamOf(both).ratio, end = db(rms(part, len - 0.1, len)) - db(loud);
  const faults = [...(seam !== null && seam > 1 ? ['a click at the loop point'] : []), ...(gap > 0.6 ? [`a gap of ${gap.toFixed(1)} s`] : []), ...(j.plays && end > -35 ? ['cut at the end'] : []), ...(peak > 1 ? [`peak ${db(peak).toFixed(1)} dB`] : [])];
  if (faults.length) bad++;
  console.log(`${j.id.padEnd(12)} ${j.scene.padEnd(7)} ${len.toFixed(1).padStart(5)} s  level ${db(loud).toFixed(1).padStart(6)}  peak ${db(peak).toFixed(1).padStart(5)}  gap ${gap.toFixed(2)}  ${seam === null ? `end ${end.toFixed(0).padStart(4)} dB` : `loop step ${seam.toFixed(2)}`}  ${faults.length ? `FAILS: ${faults.join('; ')}` : 'ok'}`);
  // the tour: four bars of a repeating scene, faded at its cut; a scene that plays once whole
  const take = j.plays ? n : Math.min(n, Math.round((4 / j.cps) * w.rate)), g = Math.min(0.12 / loud, 0.95 / peak);
  tour.set(j.id, [...(tour.get(j.id) ?? []), part.channels.map((c) => c.slice(0, take).map((v, i) => v * g * Math.min(1, (take - i) / (0.4 * w.rate))))]);
}
for (const [id, parts] of tour) {
  const channels = [0, 1].map((c) => { const x = new Float32Array(parts.reduce((s, p) => s + p[0].length + 22050, 0)); let at = 0; for (const p of parts) { x.set(p[c], at); at += p[c].length + 22050; } return x; });
  writeWav16(path.join(out, `${id}.wav`), { rate: 44100, channels });
}
console.log(`\n${jobs.length - bad} of ${jobs.length} scenes pass`);
