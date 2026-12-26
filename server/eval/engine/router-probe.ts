// PAID (about $0.05). Why does the router give no answer, and what fixes it? Asks it the 60 requests as they are and with
// a change, and counts the empty answers with their stop reason. `max` = the most tokens of the answer.
import { ROUTER_MODEL, routeRequest } from '../../src/ai/router';
import { partsOf } from '../../src/ai/scope';
import { mean } from './calibrate';
import { CASES } from './requests';
import { client } from './spend';
const cl = await client('router');
for (const [name, change] of [['now', {}], ['max 1200', { max_tokens: 1200 }], ['low effort', { output_config: { effort: 'low' } }], ['low, max 1200', { output_config: { effort: 'low' }, max_tokens: 1200 }]] as [string, object][]) {
  const stops: Record<string, number> = {};
  const got: Record<string, string> = {};
  let failed = 0;
  const ms: number[] = [], out: number[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < CASES.length) {
      const c = CASES[next++];
      let stop = 'error or timeout';
      const spy: any = { stream: (p: any, o: any) => { const s: any = cl.stream({ ...p, ...change } as any, o); return { finalMessage: async () => { const m = await s.finalMessage(); stop = m.stop_reason; out.push(m.usage.output_tokens); return m; } }; } };
      const r = await routeRequest(spy, c.message, { parts: partsOf(c.code), timeoutMs: 15_000 });
      ms.push(r.ms);
      got[c.id] = `${r.tier}/${r.scope}`;
      if (!r.tier) { failed++; stops[stop] = (stops[stop] ?? 0) + 1; }
    }
  }));
  console.log(`${ROUTER_MODEL.slice(7)} ${name}: no answer ${failed}/${CASES.length} ${JSON.stringify(stops)} | ${mean(ms).toFixed(0)} ms | ${mean(out).toFixed(0)} tokens out, most ${Math.max(...out)}`);
  console.log('   new tracks read as one part:', CASES.filter((c) => c.group !== 'edit' && /one_part|several/.test(got[c.id])).map((c) => c.id).join(' '));
}
process.exit(0);
