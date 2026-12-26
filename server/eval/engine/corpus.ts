// The tracks the rating is calibrated on, none of which need a model call:
//  - shipped: the hand-checked tracks of the public "Made for" pages and the starting templates
// writes eval/out/engine/corpus.json. OLD_OUT = the folder with that benchmark's results.
//   OLD_OUT=/path/to/server/eval/out tsx eval/engine/corpus.ts
import fs from 'node:fs';
import path from 'node:path';
import { TEMPLATES } from '../../../studio/app/src/projects/templates';
import { inspect } from '../../src/check/client';
import { startCheckService } from './checkService';
import { OUT } from './spend';

export interface Track { id: string; from: 'shipped' | 'engine'; request: string; code: string; cycles: number; sections: { start: number; cycles: number; label: string }[]; cps: number; model?: string; base?: string; music?: number; note?: string; half: 'dev' | 'held' }

const hash = (s: string) => { let h = 2166136261; for (const ch of s) h = Math.imul(h ^ ch.codePointAt(0)!, 16777619) >>> 0; return h; };

async function shipped(): Promise<{ id: string; request: string; code: string }[]> {
  const dir = path.resolve(import.meta.dirname, '../../../studio/app/src/landing/made');
  const out: { id: string; request: string; code: string }[] = TEMPLATES.filter((t) => t.id !== 'empty-beat').map((t) => ({ id: `t-${t.id}`, request: `${t.name}: ${t.sound}`, code: t.code }));
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.ts') && !/\.ar\.ts$|test|types|index/.test(x))) {
    const mod = await import(path.join(dir, f)).catch(() => ({}));
    const seen = new Set<unknown>();
    const walk = (v: any) => {
      if (!v || typeof v !== 'object' || seen.has(v)) return;
      seen.add(v);
      if (typeof v.code === 'string' && /setcpm/.test(v.code) && typeof v.name === 'string') out.push({ id: `m-${v.id ?? v.key ?? v.name}`, request: `${v.name}: ${v.sound ?? ''}`, code: v.code });
      for (const x of Array.isArray(v) ? v : Object.values(v)) walk(x);
    };
    walk(mod);
  }
  return [...new Map(out.map((x) => [x.code, x])).values()];
}

function engine(): { id: string; request: string; code: string; base: string; model: string; music?: number; note?: string }[] {
  const dir = path.join(process.env.OLD_OUT ?? path.resolve(import.meta.dirname, '../out'), 'cost');
  const marks = new Map<string, { music: number; note: string }>();
  const files = fs.readdirSync(dir).map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
  for (const j of files) for (const r of Array.isArray(j) ? j : j.runs ?? []) {
    const music = r.music ?? (typeof r.musical === 'number' ? r.musical : undefined);
    if (typeof music === 'number' && r.finalCode) marks.set(r.finalCode, { music, note: r.gradeNote ?? r.why ?? '' });
  }
  const out = new Map<string, ReturnType<typeof engine>[number]>();
  for (const j of files) for (const r of Array.isArray(j) ? j : j.runs ?? []) {
    if (r.expect !== 'edit' || !r.finalCode || r.finalCode === r.baseCode || out.has(r.finalCode)) continue;
    out.set(r.finalCode, { id: `e-${r.id}-${hash(r.finalCode).toString(36)}`, request: r.message, code: r.finalCode, base: r.baseCode, model: r.model, ...marks.get(r.finalCode) });
  }
  return [...out.values()];
}

if (process.argv[1]?.endsWith('corpus.ts')) {
  const stop = await startCheckService();
  const rows: Track[] = [];
  const raw = [...(await shipped()).map((x) => ({ ...x, from: 'shipped' as const })), ...engine().map((x) => ({ ...x, from: 'engine' as const }))];
  let next = 0, bad = 0;
  await Promise.all(Array.from({ length: 3 }, async (_, w) => {
    while (next < raw.length) {
      const x = raw[next++];
      const rep = await inspect(x.code, { user: `corpus${w}` }).catch((e) => ({ ok: false, error: String(e) }) as any);
      if (!rep.ok) { bad++; continue; }
      const secs = rep.map ? rep.map.sections.map((s: any) => ({ start: s.startCycle, cycles: s.cycles, label: s.label })) : [];
      const cycles = rep.map ? rep.map.sections.reduce((n: number, s: any) => Math.max(n, s.startCycle + s.cycles), 0) : 8;
      rows.push({ ...x, cycles, sections: secs, cps: 0, half: hash(x.id) % 2 ? 'held' : 'dev' } as Track);
    }
  }));
  stop();
  rows.sort((a, b) => a.id.localeCompare(b.id));
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'corpus.json'), JSON.stringify(rows));
  console.log(`${rows.length} tracks (${rows.filter((r) => r.from === 'shipped').length} shipped, ${rows.filter((r) => r.music !== undefined).length} with marks), ${bad} did not run`);
  process.exit(0);
}
