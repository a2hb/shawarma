// PAID: the judge calls the Anthropic API (Opus, 3 scores a reply). Grades a production-like run (cost-bench.ts
// routed, SOUND_PACKS=hosted): the code runs with the hosted packs (no unknown sounds), it changed when it should,
// the reply reads clean (no tool names, no thinking out loud, BPM not cpm), and an Opus judge scores each reply 1-5
// for doing what was asked and sounding right. SOUND_PACKS=hosted tsx eval/bench/fair-grade.ts <run.json>
import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { inspect, knownSounds } from '../../src/check/client';
import { GRADINGS, GradeError, majorityScore, parseScore, soundsNote, type Score } from './grading';
import { CASES } from './cost-cases';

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

const stopCheck = await startCheckService();
// the hosted sound list (SOUND_PACKS=hosted), so the judge never marks a bundled sound as made up
const SOUNDS = soundsNote((await knownSounds()) ?? []);
const sdk = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
const rows: any[] = JSON.parse(await readFile(process.argv[2], 'utf8'));
const SLOP: [RegExp, string][] = [
  [/propose_edit|check_code|search_examples|request_audio_analysis|tool/i, 'names a tool'],
  [/\b(let me|i'll|i will|now i|first,? i|i need to|i'm going to)\b/i, 'thinks out loud'],
  [/\bcpm\b|cycles per/i, 'says cpm'],
  [/unknown|not available|isn't available|doesn't exist|bank name/i, 'reports a missing sound'],
  [/strudel/i, 'says Strudel'],
];
const out: any[] = [];
for (const r of rows) {
  const c = CASES.find((x) => x.id === r.id)!;
  const rep = await inspect(r.finalCode, {});
  const runs = rep.ok && !rep.issues.some((i) => i.kind === 'eval_error' || i.kind === 'unknown_sound');
  const changed = r.finalCode !== r.baseCode;
  const shapeOk = c.expect === 'edit' ? changed && runs : !changed;
  const exact = c.check ? c.check(r.finalCode) : null;
  const slop = SLOP.filter(([re]) => re.test(r.reply)).map(([, w]) => w);
  const ask = async (): Promise<Score | undefined> => {
    const judge = await sdk.messages.create({
      model: 'claude-opus-5-5', max_tokens: 800, output_config: { effort: 'low' } as any,
      messages: [{ role: 'user', content: `A music app's assistant edits a Strudel song when asked. Score its work. ${SOUNDS} Every sound in the code after the edit was checked against that list.\n\nREQUEST: ${c.message}\n\nCODE BEFORE:\n${r.baseCode}\n\nCODE AFTER:\n${r.finalCode}\n\nREPLY SHOWN TO THE PERSON:\n${r.reply || '(none)'}\n\nAnswer with one line of JSON only: {"did":1-5,"musical":1-5,"words":1-5,"why":"one short sentence"}. did = did it do what was asked; musical = would it sound right for the request; words = is the reply short, plain and useful to a non-programmer.` }],
    } as any);
    try { return parseScore((judge.content.find((b: any) => b.type === 'text') as any)?.text ?? ''); }
    catch (e) { if (e instanceof GradeError) return undefined; throw e; }
  };
  const scores: (Score | undefined)[] = [];
  for (let i = 0; i < GRADINGS; i++) scores.push(await ask());
  // a missing score is an error for this row (left out of the averages), never a 0
  let score: Partial<Score> & { gradeError?: string } = {};
  try { score = majorityScore(scores); } catch (e) { if (!(e instanceof GradeError)) throw e; score = { gradeError: e.message }; }
  const row = { id: r.id, kind: c.kind, model: r.model, route: r.route, cost: r.cost, secs: r.secs, runs, shapeOk, exact, slop, ...score, unknown: rep.issues.filter((i) => i.kind === 'unknown_sound').map((i) => i.message), reply: r.reply };
  out.push(row);
  console.log(`${r.id.padEnd(3)} ${String(r.model).replace('claude-', '').padEnd(14)} ${shapeOk ? 'ok ' : 'BAD'} ${exact === false ? 'EXACT-FAIL ' : ''}did ${score.did} mus ${score.musical} words ${score.words} $${r.cost.toFixed(4)} ${r.secs.toFixed(1)}s ${slop.length ? 'SLOP ' + slop.join(',') : ''} ${row.unknown.length ? 'UNKNOWN ' + row.unknown.join('; ').slice(0, 80) : ''}`);
}
await writeFile(process.argv[2].replace(/\.json$/, '.graded.json'), JSON.stringify(out, null, 2));
const n = out.length, graded = out.filter((r) => !r.gradeError);
const avg = (k: string) => (graded.reduce((a, r) => a + r[k], 0) / graded.length).toFixed(2);
console.log(`\n${n} requests · shape ok ${out.filter((r) => r.shapeOk).length}/${n} · exact ${out.filter((r) => r.exact === true).length}/${out.filter((r) => r.exact !== null).length} · slop ${out.filter((r) => r.slop.length).length} · grading errors ${n - graded.length} · did ${avg('did')} musical ${avg('musical')} words ${avg('words')} · $${out.reduce((a, r) => a + r.cost, 0).toFixed(2)} total`);
stopCheck();
