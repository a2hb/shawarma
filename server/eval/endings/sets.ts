// The tune measure over sets of scenes: npx tsx eval/endings/sets.ts <sets.json> [json of { id, code }]
// For each set: how alike each scene is to the second scene (the level), and to the same scene of the other sets (the
// control: tunes that have nothing to do with each other).
import fs from 'node:fs';
import { findScenes, type NoteRow } from '../../../studio/shared/src/index';
import { melodyLikeness, setLikeness } from '../../../studio/shared/src/likeness';
import { startCheckService } from '../engine/checkService';

const sets = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')) as { id: string; code: string }[];
const stop = await startCheckService();
const post = async (where: string, body: unknown) => (await fetch(`${process.env.CHECK_SERVICE_URL}${where}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json() as Promise<any>;
const all: { id: string; names: string[]; rows: NoteRow[][] }[] = [];
for (const s of sets) {
  const scenes = findScenes(s.code);
  if (!scenes.length) { console.log(s.id, 'has no scenes'); continue; }
  const rows: NoteRow[][] = [];
  for (const x of scenes) {
    const r = await post('/notes', { code: s.code, fromCycle: x.startCycle, toCycle: x.startCycle + Math.min(x.cycles, 8) });
    if (r.error) console.log(s.id, x.name, r.error);
    rows.push(r.notes ?? []);
  }
  all.push({ id: s.id, names: scenes.map((x) => x.name), rows });
}
stop();
for (const s of all) {
  const l = setLikeness(s.rows);
  const others = all.filter((o) => o !== s).flatMap((o) => o.rows.map((r) => melodyLikeness(s.rows[Math.min(1, s.rows.length - 1)], r)));
  others.sort((a, b) => a - b);
  console.log(`${s.id.padEnd(20)} ${s.names.join(', ')}\n   like the ${s.names[1]}: ${l.map((x) => x.toFixed(2)).join('  ')}   lowest ${Math.min(...l).toFixed(2)}   control: middle ${(others[others.length >> 1] ?? 0).toFixed(2)} highest ${(others.at(-1) ?? 0).toFixed(2)}`);
}
process.exit(0);
