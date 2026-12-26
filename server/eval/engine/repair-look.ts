// How many of a run's tracks the measured rating refuses (no model call), with the render and from the notes alone, and
// why; and what a render costs in time. The run must be measured already (rate-run.ts).
//   tsx eval/engine/repair-look.ts <run>...
import fs from 'node:fs';
import path from 'node:path';
import { inspect } from '../../src/check/client';
import { accept, rate } from '../../src/rate/score';
import { startCheckService } from './checkService';
import type { Made } from './generate';
import { cached } from './measure';
import { OUT } from './spend';
const stop = await startCheckService();
for (const run of process.argv.slice(2)) {
  const dir = path.join(OUT, 'runs', run);
  let n = 0, sound = 0, notes = 0;
  const lines: string[] = [], ms: number[] = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.made.json'))) {
    const m: Made = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    if (!m.code) continue;
    const rep = await inspect(m.code, { user: 'look' });
    const sections = rep.map?.sections.map((s) => ({ start: s.startCycle, cycles: s.cycles, label: s.label })) ?? [];
    const x = cached({ code: m.code, sections, cycles: sections.reduce((a, s) => Math.max(a, s.start + s.cycles), 0) || 8 });
    if (!x) continue;
    n++;
    if (x.renderMs) ms.push(x.renderMs);
    const a = accept(rate({ notes: x.notes, audio: x.audio, missing: x.missing })), b = accept(rate({ notes: x.notes, audio: null }));
    if (!b.ok) notes++;
    if (!a.ok) { sound++; lines.push(`   ${m.id}: ${a.why.join('; ')}${b.ok ? '' : '  [seen in the notes too]'}`); }
  }
  ms.sort((p, q) => p - q);
  console.log(`${run}: of ${n}, refused with the sound ${sound}, from the notes alone ${notes}; a render takes ${(ms[ms.length >> 1] / 1000).toFixed(1)} s (one in ten over ${(ms[Math.floor(ms.length * 0.9)] / 1000).toFixed(1)} s)`);
  console.log(lines.join('\n'));
}
stop();
process.exit(0);
