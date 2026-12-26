// PAID: the grader calls the Anthropic API (Opus, 3 gradings a case). Grades a cost-bench run (sandbox,
// git-ignored), then scores four routers on it.
//  1. Mechanical checks per run: the final code runs (own check service), it changed when it should and not
//     when it shouldn't, and the case's exact check (tempo etc.).
//  2. A grader (Opus 5.5, high effort) sees ALL variants of one case at once, shuffled and unlabelled, and
//     scores each: did it do what was asked (1-5), does it make musical sense (1-5), would the person keep it.
//  3. Routers, each picking a variant per request: rules, a local embedding model (nomic, already shipped for
//     search) with nearest-neighbour labels, a Haiku classifier call, and a cascade (Haiku first, Sonnet
//     when Haiku's code fails the mechanical checks). Cost and pass rate come from the measured runs.
//   tsx eval/bench/cost-grade.ts <run.json>
import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { hunks } from '@shawarma/shared';
import { inspect, knownSounds } from '../../src/check/client';
import { GRADINGS, GradeError, majorityGrade, soundsNote, type Grade } from './grading';
import { costUsd } from '../../src/ai/usage';
import { LocalEmbedder } from '../../src/search/localEmbedder';
import { CASES, type Tier } from './cost-cases';
import { TRAIN } from './router-train';

const here = path.dirname(fileURLToPath(import.meta.url));
const sdk = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
const files = process.argv.slice(2);
const runs: any[] = [];
for (const [i, f] of files.entries()) for (const r of JSON.parse(await readFile(f, 'utf8'))) runs.push({ ...r, rep: i });
const keyOf = (r: any) => `${r.id}#${r.rep}`;
const byCase = new Map<string, any[]>();
for (const r of runs) byCase.set(keyOf(r), [...(byCase.get(keyOf(r)) ?? []), r]);

// ---- check service (own port) ---------------------------------------------------------------------------
const port = await new Promise<number>((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const serverDir = path.resolve(here, '../..');
const child = spawn(path.join(serverDir, 'node_modules/.bin/tsx'), ['--import', './src/register.mjs', 'src/server.ts'], { cwd: path.resolve(serverDir, '../studio/check-service'), env: { ...process.env, CHECK_PORT: String(port), CHECK_KEY: '' }, stdio: 'ignore' });
process.env.CHECK_SERVICE_URL = `http://127.0.0.1:${port}`;
for (const end = Date.now() + 30_000; ;) { try { if ((await fetch(`${process.env.CHECK_SERVICE_URL}/health`)).ok) break; } catch { /* */ } if (Date.now() > end) throw new Error('no check service'); await new Promise((r) => setTimeout(r, 150)); }

// ---- 1. mechanical ----------------------------------------------------------------------------------------
for (const r of runs) {
  const c = CASES.find((x) => x.id === r.id)!;
  const changed = r.finalCode !== r.baseCode;
  const rep: any = changed ? await inspect(r.finalCode).catch((e) => ({ ok: false, error: (e as Error).message })) : null;
  r.runs = changed ? !!rep.ok : true;
  r.runError = changed && !rep.ok ? String(rep.error ?? '').slice(0, 200) : undefined;
  r.exact = c.check ? (changed && c.check(r.finalCode)) : null;
  r.mech = !r.crashed && (c.expect === 'edit' ? changed && r.runs : !changed) && r.exact !== false;
}
console.log('mechanical done');

// ---- 2. grader ----------------------------------------------------------------------------------------
const diffOf = (a: string, b: string) => a === b ? '(no change to the code)' : hunks(a, b).filter((h) => h.kind === 'change').map((h) => `- ${h.removed.trimEnd().replace(/\n/g, '\n- ')}\n+ ${h.added.trimEnd().replace(/\n/g, '\n+ ')}`).join('\n');
const GRADE_TOOL = { name: 'grade', description: 'Grades for every candidate', input_schema: { type: 'object', properties: { grades: { type: 'array', items: { type: 'object', properties: {
  label: { type: 'string' }, task: { type: 'integer', minimum: 1, maximum: 5, description: 'did it do what was asked, without breaking or removing other things (5 = fully)' },
  music: { type: 'integer', minimum: 1, maximum: 5, description: 'musical quality and sense of the result in this song (5 = excellent)' },
  keep: { type: 'boolean', description: 'would the person keep this result' }, note: { type: 'string' } }, required: ['label', 'task', 'music', 'keep', 'note'] } } }, required: ['grades'] } } as const;
let graderCost = 0;
// the hosted sound list, so the grader never marks a bundled kit or sample as made up
const SOUNDS = soundsNote((await knownSounds()) ?? []);
/** One grading of every candidate of one case (shuffled, unlabelled); a candidate it leaves out stays undefined. */
async function gradeOnce(list: any[], c: (typeof CASES)[number]): Promise<Map<any, Grade>> {
  const shuffled = [...list].sort(() => Math.random() - 0.5);
  const labels = 'ABCDEFGH';
  const body = shuffled.map((r, i) => `### Candidate ${labels[i]}\nReply to the person:\n${r.reply || '(no words)'}\n\nCode change:\n${diffOf(r.baseCode, r.finalCode)}\n\nThe changed code runs: ${r.runs ? 'yes' : `NO (${r.runError})`}`).join('\n\n');
  const prompt = `You grade a music assistant inside a Strudel (live-coding music) editor. The person asked for a change to their song. Several assistants answered independently. Grade each candidate on its own merits, compared with what an expert Strudel musician would do. ${SOUNDS} ${c.expect === 'none' ? 'This request should be answered in words without changing the code (an explanation, or a polite one-line decline if it is off topic).' : 'This request should change the code.'}\n\nThe song before:\n\`\`\`js\n${c.code}\`\`\`\n\nThe request: "${c.message}"\n\n${body}\n\nYou must call the grade tool, with one entry per candidate.`;
  const msg: any = await sdk.messages.create({ model: 'claude-opus-5-5', max_tokens: 8000, output_config: { effort: 'high' } as any, tools: [GRADE_TOOL as any], tool_choice: { type: 'auto' }, messages: [{ role: 'user', content: prompt }] } as any);
  graderCost += costUsd(msg.usage, 'claude-opus-5-5');
  const got = new Map<any, Grade>();
  for (const g of msg.content.find((b: any) => b.type === 'tool_use')?.input?.grades ?? []) {
    const r = shuffled[labels.indexOf(String(g.label).trim().slice(-1))];
    if (r) got.set(r, { task: g.task, music: g.music, keep: g.keep, note: g.note });
  }
  return got;
}
async function gradeCase(key: string) {
  const list = byCase.get(key)!;
  const c = CASES.find((x) => x.id === list[0].id)!;
  const gradings: Map<any, Grade>[] = [];
  for (let i = 0; i < GRADINGS; i++) gradings.push(await gradeOnce(list, c).catch(() => new Map()));
  for (const r of list) {
    try { Object.assign(r, majorityGrade(gradings.map((g) => g.get(r))), { gradeError: undefined }); }
    catch (e) { if (!(e instanceof GradeError)) throw e; r.gradeError = e.message; }   // an error, not a fail
  }
}
const ids = [...byCase.keys()];
for (let i = 0; i < ids.length; i += 4) await Promise.all(ids.slice(i, i + 4).map(gradeCase));
const ungraded = runs.filter((r) => r.gradeError);
console.log(`ungraded runs (errors, left out of pass rates): ${ungraded.length}`);
// a run the grader did not grade has no verdict (null): it is neither a pass nor a fail
for (const r of runs) r.pass = r.gradeError ? null : r.mech && r.keep === true && r.task >= 4;
console.log(`graded, grader cost $${graderCost.toFixed(2)}`);

// ---- per-variant summary ----------------------------------------------------------------------------------
const variants = [...new Set(runs.map((r) => r.variant))];
/** The mean over graded runs only (an ungraded run is not a 0). */
const avgOf = (rs: any[], k: string) => { const g = rs.filter((r) => typeof r[k] === 'number'); return g.length ? g.reduce((s, r) => s + r[k], 0) / g.length : NaN; };
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : 0; };
const summary = variants.map((v) => {
  const rs = runs.filter((r) => r.variant === v);
  const by = (k: string) => rs.filter((r) => r.kind === k);
  return { variant: v, n: rs.length, avgCost: rs.reduce((s, r) => s + r.cost, 0) / rs.length, pass: rs.filter((r) => r.pass === true).length, graded: rs.filter((r) => r.pass !== null).length, mech: rs.filter((r) => r.mech).length,
    avgTask: avgOf(rs, 'task'), avgMusic: avgOf(rs, 'music'),
    medSecs: median(rs.map((r) => r.secs)), medFirstWords: median(rs.map((r) => r.firstTextSecs || r.secs)), medFirstToken: median(rs.map((r) => r.firstEventSecs)), avgRounds: rs.reduce((s, r) => s + r.rounds, 0) / rs.length,
    checkOnlyRounds: rs.reduce((s, r) => s + r.tools.filter((t: string) => t === 'check_code').length, 0) / rs.length,
    passByKind: Object.fromEntries([...new Set(CASES.map((c) => c.kind))].map((k) => [k, `${by(k).filter((r) => r.pass === true).length}/${by(k).filter((r) => r.pass !== null).length}`])) };
});
console.table(summary.map((s) => ({ ...s, avgCost: s.avgCost.toFixed(4), avgTask: s.avgTask.toFixed(2), avgMusic: s.avgMusic.toFixed(2), passByKind: JSON.stringify(s.passByKind) })));

if (process.env.SKIP_ROUTERS) { child.kill(); await writeFile(files[0].replace(/\.json$/, `.graded-${files.length}.json`), JSON.stringify({ summary, runs }, null, 2)); process.exit(0); }
// ---- 3. routers ---------------------------------------------------------------------------------------
const ORDER = ['haiku-low', 'haiku-medium', 'sonnet-low', 'sonnet-medium', 'opus-medium'].filter((v) => variants.includes(v));
const run = (key: string, v: string) => runs.find((r) => keyOf(r) === key && r.variant === v)!;
const UNITS = ids.map((key) => ({ key, i: CASES.findIndex((c) => c.id === key.split('#')[0]) }));
const oracle = Object.fromEntries(ids.map((id) => [id, ORDER.find((v) => run(id, v).pass) ?? 'opus-medium']));

function rulesRoute(msg: string): Tier {
  const m = msg.toLowerCase();
  if (/\b(full song|arrange|structure|intro|outro|verse|chorus|breakdown|section|rewrite|remake|turn (this|it) into|minutes?|bars long|genre|drum and bass|dnb|maqam)\b/.test(m) || m.length > 160) return 'big';
  if (/\b(bpm|tempo|faster|slower|slow|speed|louder|quieter|volume|mute|unmute|reverb|delay|swap|replace|change the sound|explain|what does|what is|how does|why)\b/.test(m) && m.length < 70) return 'small';
  return 'normal';
}

const embedder = new LocalEmbedder('nomic-text');
const trainVecs = await embedder.embed(TRAIN.map((t) => t.message), 'query');
const testVecs = await embedder.embed(CASES.map((c) => c.message), 'query');
const embedLatency: number[] = [];
async function embedRoute(i: number): Promise<Tier> {
  const t = Date.now(); await embedder.embed([CASES[i].message], 'query'); embedLatency.push(Date.now() - t);
  const sims = trainVecs.map((v, j) => ({ j, s: v.reduce((a, x, k) => a + x * testVecs[i][k], 0) })).sort((a, b) => b.s - a.s).slice(0, 5);
  const votes: Record<string, number> = {};
  for (const { j, s } of sims) votes[TRAIN[j].tier] = (votes[TRAIN[j].tier] ?? 0) + s;
  return Object.entries(votes).sort((a, b) => b[1] - a[1])[0][0] as Tier;
}

const ROUTE_TOOL = { name: 'route', description: 'Pick the tier', input_schema: { type: 'object', properties: { tier: { type: 'string', enum: ['small', 'normal', 'big'] } }, required: ['tier'] } } as const;
const ROUTER_SYSTEM = `You route requests in a Strudel music editor to an assistant tier. small: one obvious change (tempo, volume, mute, swap a sound, more reverb), or a question/explanation, or an off-topic request. normal: write new musical material or rework one part (add a bassline, chords, melody, percussion, make it darker). big: change the song's structure or rewrite it (full song, sections, arrangement, genre change, alternating parts). Examples:\n${TRAIN.slice(0, 18).map((t) => `"${t.message}" -> ${t.tier}`).join('\n')}`;
const haikuLatency: number[] = []; let haikuRouterCost = 0;
async function haikuRoute(msg: string): Promise<Tier> {
  const t = Date.now();
  const r: any = await sdk.messages.create({ model: 'claude-haiku-5-5', max_tokens: 300, system: [{ type: 'text', text: ROUTER_SYSTEM, cache_control: { type: 'ephemeral' } }], tools: [ROUTE_TOOL as any], tool_choice: { type: 'auto' }, messages: [{ role: 'user', content: `Request: ${msg}\nCall the route tool.` }] } as any);
  haikuLatency.push(Date.now() - t); haikuRouterCost += costUsd(r.usage, 'claude-haiku-5-5');
  return r.content.find((b: any) => b.type === 'tool_use')?.input?.tier ?? 'normal';
}

const MAPS: Record<string, Record<Tier, string>> = {
  'haiku-low/sonnet-low/opus': { small: 'haiku-low', normal: 'sonnet-low', big: 'opus-medium' },
  'haiku-medium/sonnet-medium/opus': { small: 'haiku-medium', normal: 'sonnet-medium', big: 'opus-medium' },
  'sonnet-low/sonnet-medium/opus': { small: 'sonnet-low', normal: 'sonnet-medium', big: 'opus-medium' },
};
const routes: Record<string, Tier[]> = { label: CASES.map((c) => c.tier), rules: CASES.map((c) => rulesRoute(c.message)), embed: [], haiku: [] };
for (let i = 0; i < CASES.length; i++) routes.embed.push(await embedRoute(i));
for (const c of CASES) routes.haiku.push(await haikuRoute(c.message));
await embedder.close?.();

const routerRows: any[] = [];
const tierAcc = (rs: Tier[]) => rs.filter((t, i) => t === CASES[i].tier).length;
const N = UNITS.length;
for (const [rname, picks] of Object.entries(routes)) for (const [mname, map] of Object.entries(MAPS)) {
  if (!Object.values(map).every((v) => variants.includes(v))) continue;
  const chosen = UNITS.map((u) => run(u.key, map[picks[u.i]]));
  const extra = rname === 'haiku' ? haikuRouterCost / CASES.length : 0;
  routerRows.push({ router: rname, map: mname, agreesWithLabel: `${tierAcc(picks)}/${CASES.length}`, pass: `${chosen.filter((r) => r.pass).length}/${N}`, avgCost: chosen.reduce((s, r) => s + r.cost, 0) / N + extra, medSecs: median(chosen.map((r) => r.secs)) });
}
for (const first of ['haiku-low', 'haiku-medium']) for (const second of ['sonnet-medium', 'opus-medium']) {
  if (!variants.includes(first) || !variants.includes(second)) continue;
  const res = UNITS.map((u) => { const a = run(u.key, first); return a.mech ? { pass: a.pass, cost: a.cost, secs: a.secs } : { pass: run(u.key, second).pass, cost: a.cost + run(u.key, second).cost, secs: a.secs + run(u.key, second).secs }; });
  routerRows.push({ router: 'cascade', map: `${first} then ${second}`, agreesWithLabel: '-', pass: `${res.filter((r) => r.pass).length}/${N}`, avgCost: res.reduce((s, r) => s + r.cost, 0) / N, medSecs: median(res.map((r) => r.secs)) });
}
const oracleRuns = UNITS.map((u) => run(u.key, oracle[u.key]));
routerRows.push({ router: 'oracle (cheapest that passed)', map: '-', agreesWithLabel: '-', pass: `${oracleRuns.filter((r) => r.pass).length}/${N}`, avgCost: oracleRuns.reduce((s, r) => s + r.cost, 0) / N, medSecs: median(oracleRuns.map((r) => r.secs)) });
console.table(routerRows.map((r) => ({ ...r, avgCost: r.avgCost.toFixed(4) })));
console.log(`router latency: embed median ${median(embedLatency)} ms; haiku median ${median(haikuLatency)} ms, cost per call $${(haikuRouterCost / CASES.length).toFixed(5)}`);
console.log('oracle', oracle);

child.kill();
const out = files[0].replace(/\.json$/, `.graded-${files.length}.json`);
await writeFile(out, JSON.stringify({ summary, routerRows, routes, oracle, graderCost, embedLatency: median(embedLatency), haikuLatency: median(haikuLatency), haikuRouterCost, runs }, null, 2));
console.log('saved', out);
