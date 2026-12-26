// Proof of the game files with real sound (not a test: it needs the render page and a check service, and takes minutes).
// It runs the pack's own runs for a few very different tracks, opens the zip, and measures: the step at the loop's
// join beside the steps inside it, the second and third time round against each other, the layers against the whole,
// and the peak of every way the layers can play together.
//
//   (cd studio/app && npx vite build -c vite.render.config.ts)
//   CHECK_SERVICE_URL=http://127.0.0.1:8899 npx tsx src/render/gameProof.dev.ts <empty folder> [track name | site | site-files]
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { LAYERS, loopFrames, loopOf } from '@shawarma/shared';
import { readZip } from '../files/zipWriter';
import { addUp, peakOf, seamOf } from './gameAudio';
import { gameRecipe } from './gamePack';
import { HELPERS, helperFiles, playerFiles } from './gamePlayer';
import { renderTo, type PackDeps, type PackRow, type PackRun, type StateJson } from './partsPack';
import type { RenderFn } from './index';

const [out, only] = process.argv.slice(2);
if (!out) throw new Error('which folder?');
const root = path.resolve(import.meta.dirname, '../../../studio');

// `site-files`: only copies the player and the example page to the site's folder (after a change to one of them)
if (only === 'site-files') {
  for (const [f, body] of Object.entries(await playerFiles())) await fs.writeFile(path.join(root, 'app/public/game', f), body);
  for (const [to, body] of Object.entries(await helperFiles())) await fs.writeFile(path.join(root, 'app/public/game', HELPERS[to as keyof typeof HELPERS]), body);
  process.exit(0);
}

const TRACKS: Record<string, string> = {
  // reverb and echo ring over the join; a part leads in
  'house': `setcpm(124/4)
const drums = s("bd*4, [~ sd]*2, hh*8").bank("909").gain(.8)
const bass = note("<a1 f1 c2 g1>*4").s("sawtooth").lpf(500).gain(.5)
const pad = note("<[a3,c4,e4] [f3,a3,c4] [c4,e4,g4] [g3,b3,d4]>").s("triangle").attack(.1).release(.8).gain(.4).room(.6)
const lead = note("<[a4 c5 e5 c5] [f4 a4 c5 a4]>").s("square").lpf(2200).gain(.25).delay(.4)
arrange([4, stack(pad, bass)], [8, stack(drums, bass, pad, lead)], [4, pad])`,
  // two parts: the drums are taken apart
  'two parts': `setcpm(90/4)
const beat = s("bd ~ sd ~, hh*8").bank("808")
const keys = note("<[d4,f4,a4] [bb3,d4,f4]>").s("sine").room(.8).gain(.5)
stack(beat, keys)`,
  // an oud line in hijaz over hand drums; an odd speed, so a bar is not a whole number of samples
  'oud': `setcpm(97/4)
const drums = s("darbuka_doum ~ darbuka_tek ~ darbuka_doum darbuka_doum darbuka_tek ~")
const melody = note("<[d4 eb4 f#4 g4] [a4 g4 f#4 eb4]>").s("oud").room(.3)
const bass = note("d2*2").s("triangle").gain(.6)
const hats = s("riq_jingle*8").gain(.3)
stack(drums, melody, bass, hats)`,
  // scenes, with a Win that plays once
  'scenes': `setcpm(110/4)
const soft = note("<[e4,g4,b4] [c4,e4,g4]>").s("triangle").room(.5).gain(.4)
const low = note("<e2 c2>*4").s("sawtooth").lpf(400).gain(.5)
const kit = s("bd*4, [~ sd]*2, hh*8").bank("808").gain(.7)
const won = note("g4 b4 e5 ~").s("square").lpf(3000).gain(.3)
arrange(
  [4, soft], // scene: Menu - calm
  [8, stack(soft, low, kit)], // scene: Level - moving
  [4, stack(low, kit.fast(2))], // scene: Boss - heavy
  [1, won], // scene: Win - bright
)`,
};

// the track of ours on the site's example page (/game/example.html); `site` as the track name writes it there
const SITE = `setcpm(104/4)
const drums = s("bd ~ [~ bd] ~, ~ sd ~ sd, hh*8").bank("808").gain(.75)
const bass = note("<d2 bb1 f2 c2>*4").s("sawtooth").lpf(700).gain(.4)
const pad = note("<[d4,f4,a4] [d4,f4,bb4] [c4,f4,a4] [c4,e4,g4]>").s("triangle").attack(.05).release(.6).gain(.35).room(.4)
const lead = note("<[a4 d5 f5 e5] [d5 f5 bb5 a5] [c5 f5 a5 g5] [g5 e5 c5 e5]>*2").s("square").lpf(2600).decay(.2).sustain(.3).gain(.2).delay(.25)
arrange([2, stack(pad, bass)], [4, stack(drums, bass, pad, lead)])`;
if (only === 'site') for (const k of Object.keys(TRACKS)) delete TRACKS[k];
if (only === 'site') TRACKS.site = SITE;

const load = (file: string) => import(pathToFileURL(path.join(root, 'render-service/src', file)).href);
const { startStatic } = await load('static.mjs');
const { browserRenderer } = await load('browser.mjs');
const packs = path.join(out, 'packs');
await fs.mkdir(packs, { recursive: true });
for (const f of ['piano', 'vcsl', 'uzu-drumkit', 'mridangam']) await fs.writeFile(path.join(packs, `${f}.json`), '{}');
const site = await startStatic({ dist: path.join(root, 'app/dist-render'), kits: path.join(root, 'app/public/kits'), packs, packsPublicUrl: null });
const browser = browserRenderer({ origin: site.origin, allowSamples: site.allowSamples });
const render: RenderFn = (req, o) => browser(req, { ...o, signal: o.signal ?? new AbortController().signal });

const pcmOf = (b: Buffer) => { const n = b.readUInt32LE(40) / 2; return Float32Array.from({ length: n }, (_, i) => b.readInt16LE(44 + i * 2) / 32767); };
const diff = (a: Float32Array, b: Float32Array) => { let d = 0; for (let i = 0; i < Math.max(a.length, b.length); i++) d = Math.max(d, Math.abs((a[i] ?? 0) - (b[i] ?? 0))); return d; };
const db = (x: number) => (x > 0 ? `${(20 * Math.log10(x)).toFixed(1)} dB` : 'silence');

for (const [name, code] of Object.entries(TRACKS)) {
  if (only && only !== name) continue;
  const dir = path.join(out, name.replace(/\W+/g, '-'));
  await fs.mkdir(dir, { recursive: true });
  const d = {
    db: { query: async () => ({ rows: [], rowCount: 1 }) }, store: { exportPath: async (_o: string, _s: string, f: string) => path.join(out, f), listExports: async () => [], sampleNames: async () => [] },
    render, config: { maxSeconds: 180, minFreeBytes: 1 }, tmpDir: out, available: true, termsUrl: 'https://shawarma.example/terms', packs: 'hosted',
  } as unknown as PackDeps;
  const plan = gameRecipe.plan(code, name);
  const row = { id: 'pk_proof', owner_id: 'proof', project_id: 'p', code, kind: 'game', step: 0, steps: plan.steps, plan: plan.json } as unknown as PackRow;
  const state: StateJson = {};
  const signal = new AbortController().signal;
  const run: PackRun = { d, row, slug: 's', dir, state, signal, sized: () => {}, render: (c, o) => renderTo(d, row, 's', c, { ...o, signal, stop: new AbortController(), timeoutMs: 120_000 }) };
  const t0 = Date.now();
  for (; !(await gameRecipe.run(run)); row.step++);
  const zip = new Map((await readZip(path.join(out, plan.json.zip))).map((f) => [f.name, f.data]));
  console.log(`\n== ${name}: ${row.step + 1} runs, ${((Date.now() - t0) / 1000).toFixed(1)} s, zip ${((await fs.stat(path.join(out, plan.json.zip))).size / 1e6).toFixed(1)} MB`);
  const sheet = JSON.parse(zip.get('web/track.json')!.toString());
  console.log(`   ${sheet.bpm} BPM, ${sheet.key}; files: ${[...zip.keys()].filter((f) => !f.endsWith('.ogg')).join(', ')}`);
  for (const [f, b] of zip) {
    if (!f.endsWith('.wav') || f.startsWith('stingers/') || /_intro\.wav$/.test(f)) continue;
    const pcm = pcmOf(b);
    const s = seamOf(pcm);
    console.log(`   ${f.padEnd(20)} ${String(pcm.length / 2).padStart(8)} samples, peak ${db(peakOf(pcm))}, join step ${s.seam.toFixed(5)}, 99.9% of steps inside are under ${s.inside.toFixed(5)}`);
  }
  const named = (piece: string) => [...zip].find(([f]) => f.endsWith(`_${piece}.wav`))?.[1];
  const intro = named('intro');
  if (intro) {
    const a = pcmOf(intro); const b = pcmOf((named('boss') ?? named('loop'))!);
    console.log(`   from the intro into the loop: a step of ${Math.max(Math.abs(a[a.length - 2] - b[0]), Math.abs(a[a.length - 1] - b[1])).toFixed(5)}`);
  }
  if (only === 'site') {
    const site = path.join(root, 'app/public/game');
    await fs.rm(site, { recursive: true, force: true });
    await fs.mkdir(site, { recursive: true });
    for (const [f, b] of zip) if (f.startsWith('web/')) await fs.writeFile(path.join(site, f.slice(4)), f === 'web/track.json' ? b.toString().replace('"title": "site"', '"title": "The long road"') : b);
  }
  // the second and the third time round are the same sound: the loop is steady, nothing builds up
  const g = state.game as { items: { id: string; what: string; start: number; cycles: number }[] };
  const it = g.items.find((i) => i.what === 'loop' || i.id === 'scene-1')!;
  const frames = loopFrames(it.cycles, state.cps!, 48000);
  const pass = async (n: number) => { const f = path.join(out, `pass${n}.f32`); await run.render(loopOf(code, it.start, it.cycles), { cycles: it.cycles * (n + 1) + 0.25, maxSeconds: 200, file: f, skipFrames: frames * n, takeFrames: frames }); const b = await fs.readFile(f); await fs.rm(f); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
  const [p2, p3] = [await pass(1), await pass(2)];
  console.log(`   second time round against the third: ${db(diff(p2, p3) / peakOf(p2))} below the peak`);
  const layers = LAYERS.map((l) => named(l));
  if (layers.every(Boolean)) {
    const [a, b, c] = layers.map((x) => pcmOf(x!));
    console.log(`   layers: ${[a, b, c].map((x) => x.length / 2).join(' / ')} samples`);
    console.log(`   peaks together: calm+tense ${db(peakOf(addUp(a, b)))}, calm+fight ${db(peakOf(addUp(a, c)))}, all ${db(peakOf(addUp(a, b, c)))}`);
    console.log(`   all three against the whole track's own render: biggest difference ${db(diff(addUp(a, b, c), pcmOf((named('boss') ?? named('loop'))!)))}`);
  }
}
site.server.close();
process.exit(0);
