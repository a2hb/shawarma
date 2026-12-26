// Assistant check. COSTS MONEY: it calls the Anthropic API about 40 times. It only runs with
// --confirm-spend and stops when the spend passes --max-usd (default 5). Not part of any test run.
//
//   tsx src/search/assistantCompare.ts [--confirm-spend] [--max-usd 5]
//
// For each of the 20 requests in eval/assistant-requests.json it runs the agent without and with
// search_examples (Strudel reference from the check service at CHECK_SERVICE_URL, which must be running) and records: did the first
// check_code pass, model rounds, cost, and the final diff. Writes eval/out/assistant-<time>.{json,md}.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hunks, type ChatEvent } from '@shawarma/shared';
import { runAgent, type StreamClient } from '../ai/agent';
import { streamClientFor } from '../ai/anthropic';
import { defaultKeyStore } from '../ai/keystore';
import { costUsd } from '../ai/usage';
import { createDb } from '../db';
import { parseArgs } from './commands';
import { bindSearch } from './index';
import { LocalEmbedder } from './localEmbedder';

const SERVER = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');

interface Plan { songs: { id: string; file: string }[]; requests: { song: string; message: string }[] }
interface Run { firstCheckOk: boolean | null; rounds: number; costUsd: number; diff: string; error?: string }

async function main(): Promise<number> {
  const a = parseArgs(process.argv.slice(2));
  const plan: Plan = JSON.parse(await readFile(path.join(SERVER, 'eval/assistant-requests.json'), 'utf8'));
  const maxUsd = typeof a['max-usd'] === 'string' ? Number(a['max-usd']) : 5;
  if (!a['confirm-spend']) {
    console.log(`This would run ${plan.requests.length * 2} assistant turns on the company/owner key (estimated under $${maxUsd}).`);
    console.log('Nothing was sent. Re-run with --confirm-spend to do it.');
    return 0;
  }
  const songs = new Map<string, string>();
  for (const s of plan.songs) songs.set(s.id, await readFile(path.join(SERVER, s.file), 'utf8'));

  const key = await defaultKeyStore().get();
  if (!key) throw new Error('No Anthropic key in the key store.');
  const db = createDb();
  const embedder = new LocalEmbedder();
  const userId = '00000000-0000-0000-0000-000000000001';   // no private chunks: the reference only
  let spent = 0;
  const usage = {
    async assertUnderCap() { if (spent >= maxUsd) throw new Error(`stopped: spent $${spent.toFixed(2)} of the $${maxUsd} limit`); },
    async record(model: string, u: any) { const c = costUsd(u, model); spent += c; return c; },
    async spentToday() { return spent; },
  } as any;

  const runOnce = async (code: string, message: string, withSearch: boolean): Promise<Run> => {
    const real = streamClientFor(key);
    let rounds = 0;
    const client: StreamClient = { stream: (p, o) => { rounds++; return real.stream(p, o); } };
    let firstCheckOk: boolean | null = null;
    const emit = (e: ChatEvent) => {
      if (e.type === 'tool' && e.name === 'check_code' && firstCheckOk === null) firstCheckOk = !/error/.test(e.summary);
    };
    try {
      const r = await runAgent(
        { code, selection: null, message, history: [], deep: false, inspectReport: null },
        { client, usage, emit, requestAnalysis: async () => { throw new Error('audio analysis is not available in this check'); }, ...(withSearch ? { search: bindSearch(db, embedder, userId) } : {}) },
      );
      const diff = hunks(code, r.finalCode).filter((h) => h.kind === 'change').map((h) => `- ${h.removed.trimEnd().replace(/\n/g, '\n- ')}\n+ ${h.added.trimEnd().replace(/\n/g, '\n+ ')}`).join('\n');
      return { firstCheckOk, rounds, costUsd: r.costUsd, diff };
    } catch (e) {
      return { firstCheckOk, rounds, costUsd: 0, diff: '', error: (e as Error).message };
    }
  };

  const rows: { song: string; message: string; without: Run; with: Run }[] = [];
  try {
    for (const req of plan.requests) {
      const code = songs.get(req.song)!;
      const without = await runOnce(code, req.message, false);
      const withS = await runOnce(code, req.message, true);
      rows.push({ song: req.song, message: req.message, without, with: withS });
      console.log(`${req.song}: ${req.message} | without ${without.firstCheckOk} ${without.rounds}r $${without.costUsd.toFixed(3)} | with ${withS.firstCheckOk} ${withS.rounds}r $${withS.costUsd.toFixed(3)}`);
    }
  } finally {
    await embedder.close();
    await db.end();
  }
  const pass = (k: 'without' | 'with') => rows.filter((r) => r[k].firstCheckOk).length;
  const sum = (k: 'without' | 'with', f: (r: Run) => number) => rows.reduce((s, r) => s + f(r[k]), 0);
  const md = [
    `# Assistant check ${new Date().toISOString()}`, '',
    `| | without search | with search |`, `|---|---|---|`,
    `| first check passed | ${pass('without')}/${rows.length} | ${pass('with')}/${rows.length} |`,
    `| model rounds | ${sum('without', (r) => r.rounds)} | ${sum('with', (r) => r.rounds)} |`,
    `| cost | $${sum('without', (r) => r.costUsd).toFixed(2)} | $${sum('with', (r) => r.costUsd).toFixed(2)} |`, '',
    ...rows.flatMap((r) => [`## ${r.song}: ${r.message}`, '', '### without search', '```diff', r.without.error ?? r.without.diff, '```', '### with search', '```diff', r.with.error ?? r.with.diff, '```', '']),
  ].join('\n');
  const out = path.join(SERVER, 'eval/out');
  await mkdir(out, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  await writeFile(path.join(out, `assistant-${stamp}.json`), JSON.stringify(rows, null, 2));
  await writeFile(path.join(out, `assistant-${stamp}.md`), md);
  console.log(`spent $${spent.toFixed(2)}; report in ${out}`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().then((c) => process.exit(c), (e) => { console.error((e as Error).message); process.exit(1); });
}
