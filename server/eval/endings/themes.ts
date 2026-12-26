// Makes a one-theme set from each track by the rules (shared themeSet.ts), then measures it: is the code clean, and how
// alike are the scenes' tunes. npx tsx eval/endings/themes.ts <tracks.json> <out.json>
import fs from 'node:fs';
import { findScenes, type NoteRow, themeSet } from '../../../studio/shared/src/index';
import { setLikeness } from '../../../studio/shared/src/likeness';
import { startCheckService } from '../engine/checkService';

const tracks = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')) as { id: string; code: string }[];
const stop = await startCheckService();
const post = async (where: string, body: unknown) => (await fetch(`${process.env.CHECK_SERVICE_URL}${where}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json() as Promise<any>;
const out: { id: string; code: string }[] = [];
let good = 0;
for (const t of tracks) {
  const map = (await post('/inspect', { code: t.code })).map;
  const to = Math.min(32, map?.totalCycles ?? 16);
  const n = await post('/notes', { code: t.code, fromCycle: 0, toCycle: to });
  const r = themeSet({ code: t.code, rows: n.notes ?? [], from: 0, to, cps: n.cps, title: t.id });
  if (!r.ok) { console.log(`${t.id.padEnd(6)} no tune in it`); continue; }
  const look = await post('/inspect', { code: r.code });
  const rows: NoteRow[][] = [];
  for (const s of findScenes(r.code)) rows.push((await post('/notes', { code: r.code, fromCycle: s.startCycle, toCycle: s.startCycle + s.cycles })).notes ?? []);
  const l = setLikeness(rows);
  const ok = look.ok && !look.issues?.length && Math.min(...l) >= 0.75;
  if (ok) good++;
  out.push({ id: t.id, code: r.code });
  console.log(`${t.id.padEnd(6)} ${r.tune.band.padEnd(9)} from ${r.tune.sound.padEnd(26)} ${String(r.tune.notes.length).padStart(2)} notes in ${r.tune.bars} bars, grid ${r.tune.grid}  scale ${r.tune.scale.join(' ')}  roots ${r.tune.roots}  alike ${l.map((x) => x.toFixed(2)).join(' ')}  ${ok ? 'ok' : `FAILS ${look.error ?? ''} ${JSON.stringify(look.issues ?? []).slice(0, 300)}`}`);
}
stop();
fs.writeFileSync(process.argv[3], JSON.stringify(out));
console.log(`\n${good} of ${tracks.length} tracks gave a clean set with one theme`);
process.exit(0);
