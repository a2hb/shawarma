// Rates a benchmark run (eval/engine/generate.ts): measures each track, asks the judge when --judge is given (PAID, about
// $0.001 a track), and prints a table by group and half. With a second run it prints the difference, worst first.
//   tsx eval/engine/rate-run.ts <run> [--judge] [--than <older run>]
import fs from 'node:fs';
import path from 'node:path';
import { inspect } from '../../src/check/client';
import { judge, type JudgeMarks } from '../../src/rate/judge';
import { accept, DIMENSIONS, rate, type Rating } from '../../src/rate/score';
import { mean } from './calibrate';
import { startCheckService } from './checkService';
import type { Made } from './generate';
import { cached, measureAll, type Job } from './measure';
import { CASES } from './requests';
import { client, OUT } from './spend';

interface Rated { made: Made; rating: Rating; ok: boolean; why: string[] }
const dirOf = (run: string) => path.join(OUT, 'runs', run);
const load = (run: string): Rated[] => JSON.parse(fs.readFileSync(path.join(dirOf(run), 'rated.json'), 'utf8'));
const none = (why: string): Rating => ({ scores: Object.fromEntries(DIMENSIONS.map((d) => [d, null])) as Rating['scores'], total: 0, blocking: [why], reasons: [], judged: false });
const f2 = (x: number) => (Number.isFinite(x) ? x.toFixed(2) : '-');
const caseOf = (id: string) => CASES.find((c) => c.id === id)!;

function line(name: string, v: Rated[]): void {
  if (!v.length) return;
  const scores = DIMENSIONS.flatMap((d) => {
    const s = v.map((x) => x.rating.scores[d]).filter((x): x is number => x !== null);
    return s.length ? [`${d} ${f2(mean(s))}`] : [];
  });
  console.log(`${name.padEnd(9)} n ${String(v.length).padStart(3)} | total ${f2(mean(v.map((x) => x.rating.total)))} | accepted ${v.filter((x) => x.ok).length} | $${mean(v.map((x) => x.made.usd)).toFixed(4)} | ${mean(v.map((x) => x.made.secs)).toFixed(1)} s | ${scores.join(', ')}`);
}

function table(rows: Rated[]): void {
  for (const g of [...new Set(CASES.map((c) => c.group))]) line(g, rows.filter((r) => caseOf(r.made.id).group === g));
  for (const h of ['dev', 'held']) line(h, rows.filter((r) => caseOf(r.made.id).half === h));
  line('all', rows);
}

if (process.argv[1]?.endsWith('rate-run.ts')) {
  const run = process.argv[2];
  const than = process.argv.includes('--than') ? process.argv[process.argv.indexOf('--than') + 1] : null;
  const made: Made[] = fs.readdirSync(dirOf(run)).filter((f) => f.endsWith('.made.json')).map((f) => JSON.parse(fs.readFileSync(path.join(dirOf(run), f), 'utf8')));
  const stop = await startCheckService();
  const jobs = new Map<Made, Job>();
  for (const m of made) {
    if (!m.code) continue;
    const rep = await inspect(m.code, { user: 'rate-run' });
    if (!rep.ok) continue;
    const sections = rep.map?.sections.map((s) => ({ start: s.startCycle, cycles: s.cycles, label: s.label })) ?? [];
    jobs.set(m, { code: m.code, sections, cycles: sections.reduce((a, s) => Math.max(a, s.start + s.cycles), 0) || 8 });
  }
  await measureAll([...jobs.values()]);
  stop();
  const cl = process.argv.includes('--judge') ? await client(`judge:${run}`) : null;
  const rows: Rated[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < made.length) {
      const m = made[next++], j = jobs.get(m), x = j ? cached(j) : null, loop = caseOf(m.id).loop;
      let marks: JudgeMarks | null = null;
      if (cl && x) marks = await judge({ request: m.message, code: m.code, baseCode: m.baseCode, loop, notes: x.notes, audio: x.audio }, { client: cl });
      const rating = x?.notes ? rate({ notes: x.notes, audio: x.audio, judge: marks, loop, missing: x.missing }) : none(m.code ? 'it does not run' : 'no track');
      const v = accept(rating);
      rows.push({ made: m, rating, ok: v.ok, why: v.why });
    }
  }));
  rows.sort((a, b) => a.made.id.localeCompare(b.made.id));
  fs.writeFileSync(path.join(dirOf(run), 'rated.json'), JSON.stringify(rows, null, 1));
  table(rows);
  if (than) {
    const old = new Map(load(than).map((r) => [`${r.made.id}-${r.made.rep}`, r]));
    console.log(`\nbefore (${than})`);
    table([...old.values()]);
    const moved = rows.flatMap((r) => { const o = old.get(`${r.made.id}-${r.made.rep}`); return o ? [{ id: r.made.id, by: r.rating.total - o.rating.total, why: r.why[0] ?? '' }] : []; }).sort((a, b) => a.by - b.by);
    console.log(`\nbetter ${moved.filter((x) => x.by > 0.1).length}, worse ${moved.filter((x) => x.by < -0.1).length}; worst:`);
    for (const x of moved.slice(0, 8)) console.log(`  ${x.id} ${f2(x.by)} ${x.why}`);
  }
  process.exit(0);
}
