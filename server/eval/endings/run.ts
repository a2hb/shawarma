// The sound proof of tracks made to an exact length. Renders with the product's own render page and only the sounds
// that are already on this machine.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeEnd, fitNoteRange, type FitSection, fitTrack, levelBuffers, type NoteRow, OPEN_TRACK } from '../../../studio/shared/src/index';
import { startCheckService } from '../engine/checkService';
import { endFaults, measureEnd, readWav, writeWav16 } from './measure';

const here = path.dirname(fileURLToPath(import.meta.url));
const [dir, ...rest] = process.argv.slice(2);
const old = rest.includes('before');
const OLD_RULE = './fit.before';
const before = old ? await import(OLD_RULE) : null;
const lengths = (rest.find((x) => /^\d/.test(x)) ?? '15,30,60,90').split(',').map(Number);
const out = path.join(dir, old ? 'before' : 'now');
fs.mkdirSync(out, { recursive: true });
const tracks = JSON.parse(fs.readFileSync(path.join(dir, 'tracks.json'), 'utf8')) as { id: string; code: string }[];
const stop = await startCheckService();
const post = async (where: string, body: unknown) => (await fetch(`${process.env.CHECK_SERVICE_URL}${where}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json() as Promise<any>;
const jobs: { code: string; out: string; cycles: number; maxSeconds: number; id: string; seconds: number; ring: number; nudge: number; cps: number }[] = [];
for (const t of tracks) {
  const i = await post('/inspect', { code: t.code });
  const map = i.map as { cps: number; sections: FitSection[] } | undefined;
  const sections = map?.sections.map((s) => ({ label: s.label, cycles: s.cycles })) ?? OPEN_TRACK;
  const range = fitNoteRange(sections);
  const n = await post('/notes', { code: t.code, fromCycle: range.from, toCycle: range.to }) as { cps: number; notes: NoteRow[]; error?: string };
  if (n.error) { console.log(t.id, 'cannot be read:', n.error); continue; }
  for (const seconds of lengths) {
    let code: string | null = null, cycles = 0, ring = 0, nudge = 0, cps = n.cps;
    if (old) {
      const r = map ? before!.fitPlan({ sections, cps: map.cps, seconds }) : null;
      if (r?.ok) { code = before!.fitCode(t.code, r.plan, seconds); cycles = r.plan.cycles; nudge = r.plan.nudge; cps = r.plan.cps; }
    } else {
      const r = fitTrack({ code: t.code, sections, cps: n.cps, seconds, rows: n.notes });
      if (r.ok) { code = r.code; cycles = r.plan.cycles; ring = r.plan.ring.seconds; nudge = r.plan.nudge; cps = r.plan.cps; }
    }
    if (!code) { console.log(`${t.id} ${seconds}s: no fit by rule`); continue; }
    fs.writeFileSync(path.join(out, `${t.id}-${seconds}.js`), code);
    jobs.push({ id: t.id, seconds, ring, nudge, cps, code, cycles, maxSeconds: seconds + 1, out: path.join(out, `${t.id}-${seconds}.f32.wav`) });
  }
}
stop();
fs.writeFileSync(path.join(out, 'jobs.json'), JSON.stringify(jobs));
const r = spawnSync('node', [path.join(here, '../engine/render.mjs'), path.join(out, 'jobs.json'), '3'], { encoding: 'utf8', maxBuffer: 1 << 26, env: { ...process.env, SOUNDS_ONLY_KEPT: '1' } });
if (r.stderr) console.error(r.stderr.slice(0, 2000));
const said = new Map(r.stdout.trim().split('\n').filter((x) => x.startsWith('{')).map((x) => { const j = JSON.parse(x); return [j.out as string, j] as const; }));
let good = 0, all = 0;
for (const j of jobs) {
  const s = said.get(j.out);
  if (!s?.ok || s.missing?.length) { console.log(`${j.id} ${j.seconds}s: not measured (${s?.missing?.length ? `sounds not on this machine: ${s.missing.join(', ')}` : s?.error})`); fs.rmSync(j.out, { force: true }); continue; }
  const w = readWav(j.out);
  // as the app makes the file: exactly the asked frames, levelled
  const frames = Math.round(j.seconds * w.rate);
  const cut = w.channels.map((c) => { const x = new Float32Array(frames); x.set(c.subarray(0, frames)); return x; });
  if (!old) closeEnd(cut, w.rate);
  const level = levelBuffers([cut[0], cut[1]], w.rate).channels as Float32Array[];
  const file = { rate: w.rate, channels: level };
  // the length is the render's own (what the code lasts), not the buffer's
  const m = { ...measureEnd(file, j.seconds, j.ring), lengthOff: Math.abs(w.channels[0].length / w.rate - j.seconds) };
  const faults = endFaults(m);
  all++; if (!faults.length) good++;
  writeWav16(j.out.replace('.f32.wav', '.wav'), file);
  fs.rmSync(j.out);
  console.log(`${j.id.padEnd(22)} ${String(j.seconds).padStart(3)}s  ring ${j.ring.toFixed(2)}  tempo ${(j.nudge * 100).toFixed(1).padStart(5)}%  land ${m.startDb.toFixed(1).padStart(5)}  fall ${m.fallDb.toFixed(0).padStart(3)}  last ${m.cutDb.toFixed(0).padStart(4)}  ${faults.length ? `FAILS: ${faults.join('; ')}` : 'ok'}`);
}
console.log(`\n${good} of ${all} end on purpose at the asked length (${old ? 'before' : 'now'})`);
process.exit(0);
