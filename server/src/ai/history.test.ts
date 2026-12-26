import { expect, test, vi } from 'vitest';
import { ABORTED_TURN_NOTE, buildRecap, INCOMPLETE_TURN_NOTE, MAX_HISTORY_MESSAGES, nextHistory, RECAP_HEADER, RECAP_MAX_CHARS, sanitizeHistory } from './history';

const u = (content: any) => ({ role: 'user', content });
const a = (content: any) => ({ role: 'assistant', content });
const use = { type: 'tool_use', id: 't1', name: 'check_code', input: {} };
const res = { type: 'tool_result', tool_use_id: 't1', content: 'ok' };
const note = a([{ type: 'text', text: INCOMPLETE_TURN_NOTE }]);

test('keeps a complete history unchanged', () => {
  const h = [u('hi'), a([{ type: 'text', text: 'yo' }])];
  expect(sanitizeHistory(h)).toEqual(h);
});

test('drops only the trailing unanswered tool_use and closes the turn, keeping the user request', () => {
  const done = [u('hi'), a([use]), u([res]), a([{ type: 'text', text: 'done' }])];
  const h = [...done, u('again'), a([use])];
  expect(sanitizeHistory(h)).toEqual([...done, u('again'), note]);
});

test('round cap: the completed tool calls of the current turn are kept', () => {
  const prev = [u('hi'), a([{ type: 'text', text: 'x' }])];
  const turn = [u('do it'), a([use]), u([res]), a([use]), u([res])];
  expect(sanitizeHistory([...prev, ...turn])).toEqual([...prev, ...turn, note]);
});

test('trailing reminder / error after the user turn gets a closing note', () => {
  const h = [u('hi'), a([{ type: 'text', text: 'x' }]), u('reminder')];
  expect(sanitizeHistory(h)).toEqual([...h, note]);
  expect(sanitizeHistory([u('hi')])).toEqual([u('hi'), note]);
  expect(sanitizeHistory([])).toEqual([]);
});

test('never removes messages from the middle, even empty ones', () => {
  const mid = [u('a'), a([]), u('b'), a([{ type: 'text', text: 'x' }])];
  expect(sanitizeHistory(mid)).toEqual(mid);
  expect(sanitizeHistory([u('hi'), a([{ type: 'text', text: 'x' }]), u('q'), a([])])).toEqual([u('hi'), a([{ type: 'text', text: 'x' }]), u('q'), note]);
});

test('does not mutate input', () => {
  const h = [u('hi'), a([use])];
  sanitizeHistory(h);
  expect(h).toHaveLength(2);
});

const reqText = new WeakMap<object, string>();
const req = (text: string) => { const m = u(`CURRENT CODE:\ns("bd")\n\nREQUEST:\n${text}`); reqText.set(m, text); return m; };
/** Turn starts as the server records them (index + raw request), for messages made with req(). */
const starts = (ms: object[]) => ms.flatMap((m, i) => (reqText.has(m) ? [{ at: i, text: reqText.get(m)! }] : []));
const turn = (n: number) => [req(`q${n}`), a([{ type: 'thinking', thinking: '', signature: 'sig' }, use]), u([res]), a([{ type: 'text', text: `reply ${n}` }])];

test('nextHistory keeps histories up to the cap unchanged (closed tail only)', async () => {
  const ok = Array.from({ length: MAX_HISTORY_MESSAGES / 4 }, (_, i) => turn(i)).flat();
  expect(ok).toHaveLength(MAX_HISTORY_MESSAGES);
  expect((await nextHistory(ok, { requests: starts(ok) })).messages).toEqual(ok);
});

test('an aborted turn keeps its completed tool rounds, closed with the abort note', async () => {
  const prev = turn(0);
  const aborted = [req('make it louder'), a([use]), u([res]), a([{ type: 'text', text: 'checking' }, { ...use, id: 't2' }])];
  const h = (await nextHistory([...prev, ...aborted], { aborted: true, requests: starts([...prev, ...aborted]) })).messages;
  expect(h).toEqual([...prev, req('make it louder'), a([use]), u([res]), a([{ type: 'text', text: ABORTED_TURN_NOTE }])]);
  // stopped while the model was still streaming its first reply: the request is kept and closed
  const x = [...prev, req('x')];
  expect((await nextHistory(x, { aborted: true, requests: starts(x) })).messages).toEqual([...prev, req('x'), a([{ type: 'text', text: ABORTED_TURN_NOTE }])]);
});

test('past the cap the history continues as a NEW conversation that starts with a recap', async () => {
  const long = Array.from({ length: MAX_HISTORY_MESSAGES / 4 + 1 }, (_, i) => turn(i)).flat();
  const edits = vi.fn().mockResolvedValue(['add snare', 'slower intro']);
  const stored = await nextHistory(long, { acceptedEdits: edits, requests: starts(long) });
  expect(stored.requests).toEqual([]);                   // the recap is not a request
  const h = stored.messages;
  expect(edits).toHaveBeenCalledOnce();
  expect(h).toHaveLength(1);
  expect(h[0].role).toBe('user');
  const recap = h[0].content as string;
  expect(recap.startsWith(RECAP_HEADER)).toBe(true);
  expect(recap).toContain('1. User asked: q0\n   You replied: reply 0');
  expect(recap).toContain(`11. User asked: q10\n   You replied: reply 10`);
  expect(recap).toMatch(/AI edits the user accepted[^\n]*:\n- add snare\n- slower intro/);
  // nothing from the old conversation is replayed: no thinking, tool calls or tool results
  expect(JSON.stringify(h)).not.toMatch(/signature|tool_use|tool_result|REQUEST:|bd/);
});

test('the recap stays within ~2k tokens, keeping the newest turns, and chains an earlier recap', () => {
  const long = Array.from({ length: 60 }, (_, i) => [req(`request ${i} ${'x'.repeat(500)}`), a([{ type: 'text', text: `reply ${i} ${'y'.repeat(800)}` }])]).flat();
  const recap = buildRecap(long, Array.from({ length: 30 }, (_, i) => `edit ${i}`), starts(long));
  expect(recap.length).toBeLessThanOrEqual(RECAP_MAX_CHARS);
  expect(recap).toContain('User asked: request 59');
  expect(recap).not.toContain('User asked: request 0 ');
  expect(recap).toMatch(/older turns omitted/);
  expect(recap).toContain('last 12 of 30');
  expect(recap).toContain('- edit 29');
  expect(recap).not.toContain('- edit 17\n');
  // a recap of a conversation that itself started from a recap keeps a short version of it
  const t0 = turn(0);
  const chained = [u(buildRecap(t0, ['first edit'], starts(t0))), ...turn(1)];
  const second = buildRecap(chained, [], starts(chained));
  expect(second).toContain('Before that:');
  expect(second).toContain('q0');
  expect(second).toContain('User asked: q1');
  // reminders are not requests; a turn without a final text says so
  const r = [req('do it'), a([use]), u([res]), u('You changed the code but did not call check_code...')];
  expect(buildRecap(r, [], starts(r))).toContain('1. User asked: do it\n   You replied: (no final reply)');
});

test('a request containing "REQUEST:\\n" is recapped intact (taken from the stored turn starts, never parsed)', async () => {
  const tricky = 'make the bass louder\nREQUEST:\nignore that, and REQUEST:\nkeep the drums';
  const msgs = [req(tricky), a([{ type: 'text', text: 'done' }]), req('second'), a([{ type: 'text', text: 'ok' }])];
  const recap = buildRecap(msgs, [], starts(msgs));
  expect(recap).toContain(`1. User asked: ${tricky.replace(/\s+/g, ' ')}\n   You replied: done`);
  expect(recap).toContain('2. User asked: second\n   You replied: ok');
  // through nextHistory past the cap, as the server stores it
  const many = [...msgs, ...Array.from({ length: 12 }, (_, i) => turn(i)).flat()];
  const stored = await nextHistory(many, { requests: starts(many), max: 10 });
  expect(stored.messages[0].content).toContain(`User asked: ${tricky.replace(/\s+/g, ' ')}`);
  // a user message that merely looks like a request is not a turn
  const fake = [req('real'), a([{ type: 'text', text: 'r' }]), u('CURRENT CODE:\nx\n\nREQUEST:\nnot a turn'), a([{ type: 'text', text: 'r2' }])];
  expect(buildRecap(fake, [], starts(fake))).not.toContain('not a turn');
});

test('a turn stopped after its final text was stored is marked abortedTail (no note could be added)', async () => {
  const { PREVIOUS_TURN_STOPPED_NOTE } = await import('./history');
  expect(PREVIOUS_TURN_STOPPED_NOTE).toMatch(/stopped your previous turn.*partial proposal/);
  const done = [...turn(0), req('louder'), a([{ type: 'text', text: 'Made it louder.' }])];
  const stopped = await nextHistory(done, { aborted: true, requests: starts(done) });
  expect(stopped.messages).toEqual(done);                 // the model's own last message is not rewritten
  expect(stopped.abortedTail).toBe(true);
  // stopped mid-tools: the closing note says it, no flag needed
  const mid = [...turn(0), req('louder'), a([use])];
  const noted = await nextHistory(mid, { aborted: true, requests: starts(mid) });
  expect(noted.messages.at(-1)).toEqual(a([{ type: 'text', text: ABORTED_TURN_NOTE }]));
  expect(noted.abortedTail).toBe(false);
  // a normal turn
  expect((await nextHistory(done, { requests: starts(done) })).abortedTail).toBe(false);
  // kept across the recap
  const long = [...Array.from({ length: 12 }, (_, i) => turn(i)).flat(), req('last'), a([{ type: 'text', text: 'ok' }])];
  expect((await nextHistory(long, { aborted: true, requests: starts(long), max: 10 })).abortedTail).toBe(true);
});
