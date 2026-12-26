// PAID: every run calls the Anthropic API. AI cost/speed check (sandbox, git-ignored): Shawarma's real agent
// (prompt, tools, edit/check loop) on the 24 cases in cost-cases.ts with each variant (model + effort). Only the
// model and effort in the request are swapped; everything else is production. Its own check service on a free port
// (never the dev one). Records per run: cost (priced by usage.ts), rounds, time to first event and to first words,
// total time, tool calls, final code, reply text. The key comes from the environment, never printed.
//   tsx eval/bench/cost-bench.ts <variant> [<variant> ...]     variants: opus-medium sonnet-low haiku-low ...
//   LIMIT=n, ONLY=s1,n2, CONC=4
import { spawn } from 'node:child_process';
import { writeFile, mkdir } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import type { ChatEvent } from '@shawarma/shared';
import { runAgent as runAgentV1, type StreamClient } from '../../src/ai/agent';
import { runAgent as runAgentV2 } from './agent-v2';
import { costUsd } from '../../src/ai/usage';
import { CASES } from './cost-cases';
import { chooseModel, routeRequest, ROUTER_MODEL } from '../../src/ai/router';

const MODELS: Record<string, string> = { opus: 'claude-opus-5-5', sonnet: 'claude-sonnet-5-5', haiku: 'claude-haiku-5-5' };
const here = path.dirname(fileURLToPath(import.meta.url));

async function startCheckService(): Promise<() => void> {
  const port = await new Promise<number>((res, rej) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); s.on('error', rej); });
  const serverDir = path.resolve(here, '../..');
  const child = spawn(path.join(serverDir, 'node_modules/.bin/tsx'), ['--import', './src/register.mjs', 'src/server.ts'], {
    cwd: path.resolve(serverDir, '../studio/check-service'), env: { ...process.env, CHECK_PORT: String(port), CHECK_KEY: '' }, stdio: ['ignore', 'ignore', 'inherit'],
  });
  const url = `http://127.0.0.1:${port}`;
  for (const end = Date.now() + 30_000; ;) {
    try { if ((await fetch(`${url}/health`)).ok) break; } catch { /* starting */ }
    if (Date.now() > end) throw new Error('check service did not start');
    await new Promise((r) => setTimeout(r, 150));
  }
  process.env.CHECK_SERVICE_URL = url;
  return () => child.kill();
}

const sdk = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

async function runOne(variant: string, c: (typeof CASES)[number]) {
  let [m, effort, ver] = variant.split('-');
  const runAgent = ver === 'v2' ? runAgentV2 : runAgentV1;
  let model = MODELS[m];
  let routerCost = 0, routerMs = 0, routed: any = null;
  if (variant === 'routed') {
    // the production router (src/ai/router.ts) on a real call, then the chosen model
    const rc: StreamClient = { stream: (p: any, o) => sdk.beta.messages.stream(p, o) as any };
    const r = await routeRequest(rc, c.message);
    routerCost = r.usage ? costUsd(r.usage, ROUTER_MODEL) : 0; routerMs = r.ms;
    routed = chooseModel({ tier: r.tier, unhappy: r.unhappy, undone: false, repeat: false, stickyLeft: 0, deep: false, alwaysBest: false });
    model = routed.model; effort = routed.effort;
  }
  const t0 = Date.now();
  let firstEvent = 0, firstText = 0, rounds = 0, cost = 0;
  const tok = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const tools: string[] = []; const errors: string[] = []; let reply = '';
  const client: StreamClient = {
    stream: (p: any, o) => {
      rounds++;
      const s: any = sdk.beta.messages.stream({ ...p, model, output_config: { effort } }, o);
      s.on('streamEvent', (e: any) => { if (!firstEvent && e.type === 'content_block_delta') firstEvent = Date.now() - t0; });
      s.finalMessage().then((msg: any) => {
        const u = msg.usage ?? {};
        cost += costUsd(u, model);
        tok.input += u.input_tokens ?? 0; tok.output += u.output_tokens ?? 0;
        tok.cacheRead += u.cache_read_input_tokens ?? 0; tok.cacheWrite += u.cache_creation_input_tokens ?? 0;
      }, () => {});
      return s;
    },
  };
  const emit = (e: ChatEvent) => {
    if (e.type === 'text') { if (!firstText && e.delta.trim()) firstText = Date.now() - t0; reply += e.delta; }
    if (e.type === 'tool') tools.push(e.name);
    if (e.type === 'error') errors.push(e.message);
  };
  const usage = { async assertUnderCap() {}, async record() { return 0; }, async spentToday() { return 0; } } as any;
  let finalCode = c.code, crashed = '';
  try {
    const out = await runAgent({ code: c.code, selection: null, message: c.message, history: [], deep: false, inspectReport: null },
      { client, usage, emit, maxTokens: 16_000, requestAnalysis: async () => { throw new Error('audio analysis is not available here'); } });
    finalCode = out.finalCode;
  } catch (e) { crashed = (e as Error).message; }
  await new Promise((r) => setTimeout(r, 50));   // let the last finalMessage() tally land
  cost += routerCost;
  return { variant, model, effort, route: routed?.reason, routerMs, id: c.id, song: c.song, message: c.message, kind: c.kind, tier: c.tier, expect: c.expect,
    secs: (Date.now() - t0 + routerMs) / 1000, firstEventSecs: (firstEvent + routerMs) / 1000, firstTextSecs: (firstText + routerMs) / 1000, rounds, cost, tok, tools,
    errors, crashed, reply: reply.trim(), baseCode: c.code, finalCode };
}

const variants = process.argv.slice(2);
let cases = CASES;
if (process.env.ONLY) cases = cases.filter((c) => process.env.ONLY!.split(',').includes(c.id));
if (process.env.LIMIT) cases = cases.slice(0, Number(process.env.LIMIT));
const stop = await startCheckService();
const jobs = variants.flatMap((v) => cases.map((c) => () => runOne(v, c)));
const rows: any[] = [];
const conc = Number(process.env.CONC ?? 4);
let next = 0;
await Promise.all(Array.from({ length: conc }, async () => {
  while (next < jobs.length) {
    const r = await jobs[next++]();
    rows.push(r);
    console.log(`${r.variant.padEnd(14)} ${r.id.padEnd(3)} $${r.cost.toFixed(4)} ${r.rounds}r first ${r.firstTextSecs.toFixed(1)}s total ${r.secs.toFixed(1)}s ${r.finalCode !== r.baseCode ? 'edit' : 'none'}${r.errors.length ? ' ERR ' + r.errors.join('; ').slice(0, 100) : ''}${r.crashed ? ' CRASH ' + r.crashed.slice(0, 100) : ''}`);
  }
}));
stop();
// results stay out of git (eval/out/ is ignored); the scripts and cases are tracked here
await mkdir(path.join(here, '../out/cost'), { recursive: true });
const file = path.join(here, '../out/cost', `run-${variants.join('+')}-${Date.now()}.json`);
await writeFile(file, JSON.stringify(rows, null, 2));
console.log('saved', file);
