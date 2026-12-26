// How far can the rating be trusted? No model call. Four checks on the measured corpus (run corpus.ts, then run-corpus.ts):
//  1. every deliberate fault scores below its original (and the score it should hit moves)
//  2. the same track measured twice gives the same rating (--repeat: renders 12 tracks again)
//  3. shipped tracks pass, and how that compares with the engine's
//  4. agreement with the older 1-5 marks a model gave (rank correlation, dev and held halves apart)
import { DIMENSIONS, accept, rate, type Dimension, type Rating } from '../../src/rate/score';
import { startCheckService } from './checkService';
import type { Track } from './corpus';
import { CODE_DAMAGE, FRESH_DAMAGE, SOUND_DAMAGE } from './damage';
import { cached, measureAll, type Measured } from './measure';
import { brokenOf, isBase, jobOf, loadCorpus } from './run-corpus';

const r2 = (x: number) => Math.round(x * 100) / 100;
export const mean = (v: readonly number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN);
const ranks = (v: readonly number[]) => v.map((x) => v.filter((y) => y < x).length + (v.filter((y) => y === x).length - 1) / 2);
/** Spearman's rank correlation: 1 = same order, 0 = none. */
export function spearman(a: readonly number[], b: readonly number[]): number {
  const x = ranks(a), y = ranks(b), mx = mean(x), my = mean(y);
  const top = x.reduce((s, v, i) => s + (v - mx) * (y[i] - my), 0);
  const under = Math.sqrt(x.reduce((s, v) => s + (v - mx) ** 2, 0) * y.reduce((s, v) => s + (v - my) ** 2, 0));
  return under ? top / under : 0;
}
/** A measured track's rating, without a model's marks. */
export const rateMeasured = (m: Measured, loop = false): Rating => rate({ notes: m.notes, audio: m.audio, loop, missing: m.missing });

if (process.argv[1]?.endsWith('calibrate.ts')) {
  const all = loadCorpus().map((t) => ({ t, m: cached(jobOf(t)) })).filter((x): x is { t: Track; m: Measured } => Boolean(x.m?.ok));
  console.log(`${all.length} tracks measured`);

  console.log('\n1. DAMAGE   fault: tracks | total lower | the score it aims at lower | total before -> after | refused');
  // --half dev|held: the limits in score.ts were set looking at dev only
  const only = process.argv.includes('--half') ? process.argv[process.argv.indexOf('--half') + 1] : null;
  const tally = new Map<string, { hits: Dimension; n: number; lower: number; aimed: number; before: number[]; after: number[]; refused: number }>();
  const add = (id: string, hits: Dimension, a: Rating, b: Rating) => {
    const x = tally.get(id) ?? { hits, n: 0, lower: 0, aimed: 0, before: [], after: [], refused: 0 };
    tally.set(id, x);
    x.n++; x.before.push(a.total); x.after.push(b.total);
    if (b.total < a.total - 0.05 || b.blocking.length > a.blocking.length) x.lower++;
    if ((b.scores[hits] ?? 10) < (a.scores[hits] ?? 10) || b.blocking.length > a.blocking.length) x.aimed++;
    if (!accept(b).ok) x.refused++;
  };
  const missed: string[] = [];
  for (const { t, m } of all.filter((x) => isBase(x.t) && (!only || x.t.half === only))) {
    for (const b of [...brokenOf(t), ...brokenOf(t, FRESH_DAMAGE)]) {
      const d = cached(b.job);
      if (!d?.ok) continue;
      const x = rateMeasured(m), y = rateMeasured(d);
      add(b.damage.id, b.damage.hits, x, y);
      if (y.total >= x.total - 0.05 && !y.blocking.length) missed.push(`${b.damage.id} on ${t.id}`);
    }
    for (const d of SOUND_DAMAGE) if (m.damaged?.[d.id]) add(d.id, d.hits, rateMeasured(m, true), rate({ notes: m.notes, audio: m.damaged[d.id], loop: true }));
  }
  let n = 0, lower = 0;
  for (const id of [...CODE_DAMAGE, ...SOUND_DAMAGE, ...FRESH_DAMAGE].map((d) => d.id)) {
    const x = tally.get(id);
    if (!x) continue;
    n += x.n; lower += x.lower;
    console.log(`   ${id.padEnd(13)} ${String(x.n).padStart(3)} | ${x.lower}/${x.n} | ${x.hits} ${x.aimed}/${x.n} | ${r2(mean(x.before))} -> ${r2(mean(x.after))} | ${x.refused}/${x.n}`);
  }
  console.log(`   all: ${lower}/${n} (${Math.round((100 * lower) / Math.max(1, n))}%)`);
  if (process.argv.includes('--missed')) console.log(missed.join('\n'));

  console.log('\n3. GROUPS   tracks | total | passes | by score');
  const groups: [string, (t: Track) => boolean][] = [['shipped', (t) => t.from === 'shipped'], ...[2, 3, 4, 5].map((k) => [`engine, marked ${k}`, (t: Track) => t.from === 'engine' && t.music === k] as [string, (t: Track) => boolean])];
  for (const [name, f] of groups) {
    const rs = all.filter((x) => f(x.t)).map((x) => rateMeasured(x.m));
    console.log(`   ${name.padEnd(17)} ${rs.length} | ${r2(mean(rs.map((r) => r.total)))} | ${rs.filter((r) => accept(r).ok).length}/${rs.length} | ${DIMENSIONS.map((d) => { const v = rs.map((r) => r.scores[d]).filter((x): x is number => x !== null); return v.length ? `${d} ${r2(mean(v))}` : ''; }).filter(Boolean).join(', ')}`);
  }

  console.log('\n4. AGREEMENT with the old 1-5 marks for music (rank correlation)');
  for (const half of ['dev', 'held'] as const) {
    const v = all.filter((x) => x.t.music !== undefined && x.t.half === half).map((x) => ({ mark: x.t.music!, r: rateMeasured(x.m) }));
    console.log(`   ${half}: n ${v.length}, total ${r2(spearman(v.map((x) => x.mark), v.map((x) => x.r.total)))}, ${(['harmony', 'rhythm', 'arrangement', 'mix', 'variety'] as const).map((d) => `${d} ${r2(spearman(v.map((x) => x.mark), v.map((x) => x.r.scores[d]!)))}`).join(', ')}`);
  }

  if (process.argv.includes('--reasons')) {
    for (const from of ['shipped', 'engine'] as const) {
      const c = new Map<string, number>(), set = all.filter((x) => x.t.from === from);
      for (const { m } of set) for (const r of rateMeasured(m).reasons) { const k = `${r.dimension}: ${r.says.replace(/[\d.]+/g, '#').replace(/\(.*\)/, '')}`; c.set(k, (c.get(k) ?? 0) + 1); }
      console.log(`\nCOMMON FAULTS, ${from} (${set.length})`);
      for (const [k, v] of [...c].sort((a, b) => b[1] - a[1]).slice(0, 14)) console.log(`   ${String(v).padStart(4)}  ${k}`);
    }
  }

  if (process.argv.includes('--repeat')) {
    const stop = await startCheckService();
    const picked = all.slice(0, 12), again = picked.map((x) => jobOf(x.t, 'again'));
    await measureAll(again);
    const diffs = picked.map((x, i) => { const b = cached(again[i]); return b?.ok ? Math.abs(rateMeasured(x.m).total - rateMeasured(b).total) : NaN; }).filter(Number.isFinite);
    console.log(`\n2. REPEAT   ${diffs.length} tracks rendered twice: total moves by ${r2(mean(diffs))} on average, ${r2(Math.max(...diffs))} at most`);
    stop();
  }
  process.exit(0);
}
