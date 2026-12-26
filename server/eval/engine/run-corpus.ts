// Measures the calibration corpus and its damaged versions (no model call, about 20 minutes on a laptop).
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { startCheckService } from './checkService';
import type { Track } from './corpus';
import { CODE_DAMAGE, FRESH_DAMAGE, type CodeDamage } from './damage';
import { cached, measureAll, type Job } from './measure';
import { OUT } from './spend';

const order = (t: Track) => parseInt(createHash('sha1').update(t.id).digest('hex').slice(0, 6), 16);
/** Most engine tracks taken for each mark (2, 3, 4, 5): the marks are spread evenly instead of mostly 4. */
const PER_MARK = 18;
/** Three in five of the shipped tracks, and the same number of the engine's tracks for each mark (picked by hash, the same every time). */
export function loadCorpus(): Track[] {
  const all: Track[] = JSON.parse(fs.readFileSync(path.join(OUT, 'corpus.json'), 'utf8'));
  const marked = [2, 3, 4, 5].flatMap((m) => all.filter((t) => t.from === 'engine' && t.music === m).sort((a, b) => order(a) - order(b)).slice(0, PER_MARK));
  return [...all.filter((t) => t.from === 'shipped' && order(t) % 5 < 3), ...marked].sort((a, b) => order(a) - order(b));
}
/** The originals the faults are put on: about a fifth of the shipped tracks and of the engine's tracks marked 5. */
export const isBase = (t: Track) => (t.from === 'shipped' || (t.music ?? 0) >= 5) && order(t) % 5 === 0;
export const jobOf = (t: Track, again?: string): Job => ({ code: t.code, cycles: t.cycles, sections: t.sections, sound: isBase(t), ...(again ? { again } : {}) });

/** A base track's damaged versions (its own measurement must be there). */
export function brokenOf(t: Track, faults: readonly CodeDamage[] = CODE_DAMAGE): { damage: CodeDamage; job: Job }[] {
  const m = cached(jobOf(t));
  if (!m?.notes) return [];
  return faults.flatMap((d) => { const code = d.make(t.code, m.notes!, t.cycles, []); return code ? [{ damage: d, job: { code, cycles: t.cycles, sections: t.sections } }] : []; });
}

if (process.argv[1]?.endsWith('run-corpus.ts')) {
  const stop = await startCheckService();
  let tracks = loadCorpus();
  if (process.argv[2]) tracks = tracks.slice(0, Number(process.argv[2]));
  // the originals the faults are put on, and their damaged versions, first: the rest only widens the comparison
  const bases = tracks.filter(isBase);
  await measureAll(bases.map((t) => jobOf(t)));
  await measureAll(bases.flatMap((t) => brokenOf(t).map((b) => b.job)));
  await measureAll(tracks.map((t) => jobOf(t)));
  await measureAll(bases.filter((t) => t.half === 'held').flatMap((t) => brokenOf(t, FRESH_DAMAGE).map((b) => b.job)));
  stop();
  process.exit(0);
}
