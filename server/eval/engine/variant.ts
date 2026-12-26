// Tests a change to a building block without a model: the stored tracks the assistant built on it get the same change
// written in, are rendered again, and rated. Tracks where the text is no longer there are left out.
//   tsx eval/engine/variant.ts     (edit VARIANTS)
import fs from 'node:fs';
import path from 'node:path';
import { accept } from '../../src/rate/score';
import { mean, rateMeasured } from './calibrate';
import { startCheckService } from './checkService';
import type { Track } from './corpus';
import { cached, measureAll, type Job } from './measure';
import { OUT } from './spend';

type Swap = [from: string, to: string];
const BRIGHT: Swap = ['.s("gm_acoustic_guitar_nylon").lpf(2000)', '.s("gm_acoustic_guitar_nylon").lpf(6000)'];
const OUD: Swap = ['.s("gm_acoustic_guitar_nylon").lpf(2000).decay(.3).sustain(.2)', '.s("oud")'];
const OUD_SOFT: Swap = [`${OUD[0]}.gain(.6)`, '.s("oud").gain(.45)'];   // the level the shipped oud tracks use
const RIQ: Swap = ['s("white").struct("[~ x]*8").hpf(8000).decay(.04).sustain(0).gain(.08)', 's("riq_jingle").struct("[~ x]*8").gain(.35)'];
/** The Maqam groove template (its tune sat in the low-mids behind a filter): what replaces what. */
export const VARIANTS: Record<string, Swap[]> = { now: [], bright: [BRIGHT], oud: [OUD], 'oud+riq': [OUD, RIQ], 'oud .45': [OUD_SOFT] };
const PER_HALF = 10;

const all: Track[] = JSON.parse(fs.readFileSync(path.join(OUT, 'corpus.json'), 'utf8'));
const swaps = [...new Set(Object.values(VARIANTS).flat())];
const built = all.filter((t) => t.from === 'engine' && swaps.every((s) => t.code.includes(s[0])));
const tpl = all.find((t) => t.id === 't-maqam')!;
const picked = [...(['dev', 'held'] as const).flatMap((h) => built.filter((t) => t.half === h).slice(0, PER_HALF)), tpl];
const job = (t: Track, v: Swap[]): Job => ({ code: v.reduce((c, [a, b]) => c.replaceAll(a, b), t.code), cycles: t.cycles, sections: t.sections });
const stop = await startCheckService();
await measureAll(picked.flatMap((t) => Object.values(VARIANTS).map((v) => job(t, v))));
stop();
for (const [name, v] of Object.entries(VARIANTS)) for (const [set, f] of [['template', (t: Track) => t.from === 'shipped'], ['dev', (t: Track) => t.from === 'engine' && t.half === 'dev'], ['held', (t: Track) => t.from === 'engine' && t.half === 'held']] as const) {
  const m = picked.filter(f).map((t) => cached(job(t, v))).filter((x) => x?.ok).map((x) => ({ r: rateMeasured(x!), a: x!.audio! }));
  const b = (k: 'bass' | 'lowMid' | 'mid' | 'high') => mean(m.map((x) => x.a.tone.bands[k])).toFixed(2);
  console.log(`${name.padEnd(8)} ${set.padEnd(8)} n ${m.length} | total ${mean(m.map((x) => x.r.total)).toFixed(2)} | mix ${mean(m.map((x) => x.r.scores.mix!)).toFixed(2)} | technical ${mean(m.map((x) => x.r.scores.technical!)).toFixed(2)} | passes ${m.filter((x) => accept(x.r).ok).length} | bass/low-mid/mid/high ${b('bass')}/${b('lowMid')}/${b('mid')}/${b('high')}`);
}
process.exit(0);
