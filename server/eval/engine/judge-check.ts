// PAID (about $0.10). Does the model judge catch what the measurements miss? It marks each held original and its damaged
// copies, blind to which is which, with the request the track was made for. Most copies carry their fault as an extra
// call at the end of the code, which a reader can spot; the two "-written" ones do not: only they are a fair test. Then the whole rating, with and without it.
//   tsx eval/engine/judge-check.ts [--faults wrong-bars,loud-part,...]
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { judge, JUDGE_SYSTEM, type JudgeMarks } from '../../src/rate/judge';
import { accept, rate } from '../../src/rate/score';
import { mean } from './calibrate';
import type { Track } from './corpus';
import { CODE_DAMAGE, FRESH_DAMAGE, WRITTEN_DAMAGE } from './damage';
import { startCheckService } from './checkService';
import { cached, measureAll } from './measure';
import { brokenOf, isBase, jobOf, loadCorpus } from './run-corpus';
import { client, OUT } from './spend';

const want = process.argv.includes('--faults') ? process.argv[process.argv.indexOf('--faults') + 1].split(',') : ['wrong-bars-written', 'loud-part-written', 'wrong-bars', 'loud-part', 'bass-off-root', 'semitone', 'two-octaves-down', 'no-form'];
const half = process.argv.includes('--half') ? process.argv[process.argv.indexOf('--half') + 1] : 'held';
// marks are kept by the judge's own words, so a changed prompt is asked again
const file = path.join(OUT, `judged-damage-${half}-${createHash('sha1').update(JUDGE_SYSTEM).digest('hex').slice(0, 6)}.json`);
const kept: Record<string, JudgeMarks> = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
const cl = await client('judge:damage');
const bases = loadCorpus().filter((t) => isBase(t) && t.half === half && cached(jobOf(t))?.ok);
const stop = await startCheckService();
await measureAll(bases.flatMap((t) => brokenOf(t, WRITTEN_DAMAGE).map((b) => b.job)));
stop();
const rows = bases.flatMap((t) => [{ t, fault: 'none', again: 0, job: jobOf(t) }, { t, fault: 'none', again: 1, job: jobOf(t) }, ...brokenOf(t, [...CODE_DAMAGE, ...FRESH_DAMAGE, ...WRITTEN_DAMAGE]).filter((b) => want.includes(b.damage.id)).map((b) => ({ t, fault: b.damage.id, again: 0, job: b.job }))]).filter((r) => cached(r.job)?.ok);
const keyOf = (r: (typeof rows)[number]) => `${r.t.id}|${r.fault}|${r.again}`;
let next = 0;
await Promise.all(Array.from({ length: 4 }, async () => {
  while (next < rows.length) {
    const r = rows[next++], m = cached(r.job)!;
    if (kept[keyOf(r)]) continue;
    const marks = await judge({ request: r.t.request, code: r.job.code, notes: m.notes, audio: m.audio }, { client: cl });
    if (marks) kept[keyOf(r)] = marks; else console.log(`no marks: ${keyOf(r)}`);
  }
}));
fs.writeFileSync(file, JSON.stringify(kept, null, 1));

const full = (t: Track, fault: string, again = 0) => {
  const r = rows.find((x) => x.t === t && x.fault === fault && x.again === again), j = r && kept[keyOf(r)];
  if (!r || !j) return null;
  const m = cached(r.job)!, base = { notes: m.notes, audio: m.audio, missing: m.missing };
  return { j, with: rate({ ...base, judge: j }), without: rate(base) };
};
const sum = (j: JudgeMarks) => j.harmony + j.rhythm + j.arrangement + j.variety;
const line = (name: string, v: { a: NonNullable<ReturnType<typeof full>>; b: NonNullable<ReturnType<typeof full>> }[]) => {
  const n = v.length, c = (f: (x: (typeof v)[number]) => boolean) => `${v.filter(f).length}/${n}`;
  const h = (k: 'harmony' | 'fit') => `${mean(v.map((x) => x.a.j[k])).toFixed(1)}->${mean(v.map((x) => x.b.j[k])).toFixed(1)}`;
  console.log(`${name.padEnd(17)} judge lower ${c((x) => sum(x.b.j) < sum(x.a.j))}, higher ${c((x) => sum(x.b.j) > sum(x.a.j))} | harmony ${h('harmony')} fit ${h('fit')} | total lower: measured ${c((x) => x.b.without.total < x.a.without.total - 0.05)}, with judge ${c((x) => x.b.with.total < x.a.with.total - 0.05)} | refused: measured ${c((x) => !accept(x.b.without).ok)}, with judge ${c((x) => !accept(x.b.with).ok)}`);
};
const pairs = (fault: string, again = 0) => bases.flatMap((t) => { const a = full(t, 'none'), b = full(t, fault, again); return a && b ? [{ a, b }] : []; });
line('same track again', pairs('none', 1));
for (const f of want) line(f, pairs(f));
const same = pairs('none', 1);
console.log(`two markings of the same track differ by ${mean(same.map((x) => Math.abs(x.a.with.total - x.b.with.total))).toFixed(2)} on average, ${Math.max(...same.map((x) => Math.abs(x.a.with.total - x.b.with.total))).toFixed(2)} at most, in the total`);
const totals = same.flatMap((x) => [x.a.with.total, x.b.with.total]).sort((a, b) => a - b);
const bad = want.flatMap((f) => pairs(f)).map((x) => x.b.with.total).sort((a, b) => a - b);
for (const T of [5.5, 6, 6.25, 6.5, 6.75, 7, 7.25]) console.log(`limit ${T}: originals pass ${totals.filter((x) => x >= T).length}/${totals.length}, damaged pass ${bad.filter((x) => x >= T).length}/${bad.length}`);
process.exit(0);
