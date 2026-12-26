// PAID: calls the Anthropic API (eval/engine/spend.ts keeps the cap). Makes the benchmark's tracks the way the product
// makes them, and keeps the code, cost and time of each.
//   tsx eval/engine/generate.ts <run> --path member|visitor [--model claude-sonnet-5-6 --effort low (visitor only)] [--half dev|held] [--only g01,s02] [--rep 0] [--conc 5] [--stop] [--repair sound|notes]
// member  = a signed-in person's chat: the router's call, then the model and effort it picks, with the starter's groove
// visitor = the home page's box: the cheap model, 4 rounds, no router (demo/tryRoutes.ts). Boards are member only.
import fs from 'node:fs';
import path from 'node:path';
import { arabicHint, type ChatEvent } from '@shawarma/shared';
import { runAgent } from '../../src/ai/agent';
import { BOARD_NOTE } from '../../src/ai/prompt';
import { chooseModel, routeRequest, type Effort } from '../../src/ai/router';
import { budgetFor, partsOf } from '../../src/ai/scope';
import { pickStarter } from '../../src/ai/starter';
import { costUsd } from '../../src/ai/usage';
import { inspect, reference } from '../../src/check/client';
import { accept, rate } from '../../src/rate/score';
import { TRY_MODEL, FIRST_SONG_PREFACE, FREE_CHANGE_PREFACE } from '../../src/demo/tryRoutes';
import { startCheckService } from './checkService';
import { CASES, type EngineCase } from './requests';
import { cached, measureAll } from './measure';
import { client, OUT, spent } from './spend';

export interface Made {
  id: string; path: string; rep: number; code: string; baseCode: string; message: string;
  model: string; effort: string; route?: string; usd: number; coldUsd?: number; secs: number; rounds: number; firstCheckOk: boolean | null; fixRounds: number;
  tools: string[];
  /** When the first version that plays was ready (seconds into the turn): the earliest anything could sound. */
  firstSecs?: number;
  /** With --repair: the version before it, what it was told, and how long the listening took. */
  before?: string; told?: string; rateSecs?: number;
  /** What a tool answered when it refused: why an edit did not land. */
  refused: string[]; reply: string; error?: string;
}

const flag = (n: string, d = '') => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : process.argv[i + 1]; };

// --repair sound|notes: the measured rating (no judge) looks at the first version that plays, and when it is refused its
// reasons go back to the model once. --stop: the turn ends with the first version that plays (no goodbye round).
type Told = Pick<Made, 'before' | 'told' | 'rateSecs'>;
const reviewer = (got: Told) => async (code: string): Promise<string | null> => {
  const how = flag('repair');
  if (!how || got.before) return null;
  const t0 = Date.now();
  got.before = code;
  const rep = await inspect(code, { user: 'review' });
  const sections = rep.map?.sections.map((s) => ({ start: s.startCycle, cycles: s.cycles, label: s.label })) ?? [];
  const job = { code, sections, cycles: sections.reduce((a, s) => Math.max(a, s.start + s.cycles), 0) || 8 };
  await measureAll([job]);
  const x = cached(job);
  got.rateSecs = (Date.now() - t0) / 1000;
  const v = x && accept(rate({ notes: x.notes, audio: how === 'sound' ? x.audio : null, missing: x.missing }));
  if (!v || v.ok) return null;
  got.told = v.why.join('; ');
  return `The track plays. It was listened to, and this is wrong with it: ${got.told}. Fix exactly that with propose_edit, keep everything else as it is, then stop.`;
};

const noUsage = { assertUnderCap: async () => {}, record: async () => 0, spentToday: async () => 0 };

export async function make(c: EngineCase, how: string, rep: number, run: string): Promise<Made> {
  let usd = 0, coldUsd = 0, rounds = 0;
  const cl = await client(`make:${run}`, (x, u, m) => {
    usd += x;
    // the first call as it costs with nobody before it in the last 5 minutes: the whole prompt written to the cache
    coldUsd += rounds++ ? x : costUsd({ ...u, iterations: null, cache_read_input_tokens: 0, cache_creation_input_tokens: (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) }, m);
  });
  const t0 = Date.now();
  let reply = '', error = '', code = '', firstSecs: number | undefined;
  const tools: string[] = [];
  const emit = (e: ChatEvent) => {
    if (e.type === 'text') reply += e.delta;
    if (e.type === 'tool') tools.push(e.name);
    if (e.type === 'error') error = e.message;
    if (e.type === 'step') firstSecs ??= (Date.now() - t0) / 1000;
    if (e.type === 'proposal') code = e.check ? '' : e.code;
  };
  const got: Told = {};
  const isEdit = c.group === 'edit';
  let model: string, effort: Effort, route: string | undefined;
  const noAudio = async () => { throw new Error('Listening is not available here: judge the track by check_code and query_events.'); };
  let stats: { firstCheckOk: boolean | null; fixRounds: number } = { firstCheckOk: null, fixRounds: 0 };
  let baseCode = c.code;
  const refusedIn = (history: any[]) => history.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b: any) => b.type === 'tool_result' && b.is_error).map((b: any) => String(b.content).slice(0, 300));
  let refused: string[] = [];
  const hint = c.arabic ? { hint: arabicHint(c.arabic, c.message) } : {};
  if (how === 'visitor') {
    model = flag('model') || TRY_MODEL.model; effort = (flag('effort') || TRY_MODEL.effort) as Effort;
    baseCode = isEdit ? c.code : '';
    const r = await runAgent(
      { code: baseCode, selection: null, message: c.message, history: [], deep: false, inspectReport: null, preface: isEdit ? FREE_CHANGE_PREFACE : FIRST_SONG_PREFACE, ...hint },
      { client: cl, usage: noUsage, emit, model, effort, maxRounds: TRY_MODEL.maxRounds, maxTokens: TRY_MODEL.maxTokens, checkUser: `bench:${c.id}:${rep}`, requestAnalysis: noAudio, lang: c.lang, steps: true, ...(process.argv.includes('--stop') || flag('repair') ? { review: reviewer(got) } : {}) },
    );
    stats = r.stats; refused = refusedIn(r.history);
  } else {
    const r0 = await routeRequest(cl, c.message, { parts: partsOf(c.code), timeoutMs: 15_000 });
    const pick = chooseModel({ tier: r0.tier, unhappy: r0.unhappy, undone: false, repeat: false, stickyLeft: 0, deep: false, alwaysBest: false });
    model = pick.model; effort = pick.effort; route = pick.reason;
    const starter = isEdit || c.board ? null : pickStarter(c.message, c.arabic);
    const budget = budgetFor(r0, c.code, 20);   // the product's default (editBudgetPct)
    const r = await runAgent(
      { code: c.code, selection: null, message: c.message, history: [], deep: false, inspectReport: null, ...(c.board ? { preface: BOARD_NOTE, noGroove: true } : {}), ...(starter ? { starter } : {}), ...hint },
      {
        client: cl, usage: noUsage, emit, model, effort, maxTokens: 32_000, checkUser: `bench:${c.id}:${rep}`, requestAnalysis: noAudio, lang: c.lang,
        ...(budget ? { editBudget: budget } : {}), noteSoundGap: async () => {},
        search: async (q) => (await reference(q.query, { limit: q.limit ?? 5 }).catch(() => [])).map((h) => ({ ...h, sounds: [] })) as any,
      },
    );
    stats = r.stats; refused = refusedIn(r.history);
  }
  const secs = (Date.now() - t0) / 1000;
  await new Promise((r) => setTimeout(r, 30));   // the last round's cost lands after its message
  return { id: c.id, path: how, rep, code, baseCode, message: c.message, model, effort, ...(route ? { route } : {}), usd, coldUsd, secs, ...(firstSecs ? { firstSecs } : {}), rounds, firstCheckOk: stats.firstCheckOk, fixRounds: stats.fixRounds, tools, refused, reply: reply.trim(), ...got, ...(error ? { error } : {}) };
}

async function main() {
  const run = process.argv[2];
  const how = flag('path', 'member');
  const rep = Number(flag('rep', '0'));
  let cases = CASES.filter((c) => (how === 'visitor' ? !c.board : true));
  if (flag('half')) cases = cases.filter((c) => c.half === flag('half'));
  if (flag('only')) cases = cases.filter((c) => flag('only').split(',').includes(c.id));
  const dir = path.join(OUT, 'runs', run);
  fs.mkdirSync(dir, { recursive: true });
  const stop = await startCheckService();
  let next = 0, usd = 0;
  await Promise.all(Array.from({ length: Number(flag('conc', '5')) }, async () => {
    while (next < cases.length) {
      const c = cases[next++];
      const file = path.join(dir, `${c.id}-${rep}.made.json`);
      if (fs.existsSync(file)) continue;
      try {
        const m = await make(c, how, rep, run);
        usd += m.usd;
        // an API error is not a track the engine made: left out, so a rerun tries it again
        if (m.error && !m.code && !m.usd) { console.log(`${c.id}-${rep} FAILED ${m.error.slice(0, 200)}`); continue; }
        fs.writeFileSync(file, JSON.stringify(m, null, 1));
        console.log(`${c.id}-${rep} $${m.usd.toFixed(4)} ${m.secs.toFixed(0)}s ${m.rounds}r ${m.route ?? ''} ${m.model.replace('claude-', '')}/${m.effort} ${m.code ? `${m.code.length} chars` : 'NO TRACK'} ${m.error ?? ''}`);
      } catch (e) { console.log(`${c.id}-${rep} FAILED ${(e as Error).message.slice(0, 200)}`); }
    }
  }));
  stop();
  console.log(`run cost $${usd.toFixed(3)}, all runs $${spent().toFixed(3)}`);
  process.exit(0);
}
if (process.argv[1]?.endsWith('generate.ts')) await main();
