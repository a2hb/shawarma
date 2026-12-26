import { randomUUID } from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import { applyEdit, EditError, friendlyApiError, type AnalysisReport, type ChatEvent, type FriendlyError, type InspectReport, type Range } from '@shawarma/shared';
import { MAX_ANALYSIS_SEC, MAX_OUTPUT_TOKENS, MAX_TOOL_ROUNDS, MODEL, ROUND_ESTIMATE_USD } from '../../src/config';
import { inspect, queryEvents } from '../../src/check/client';
import { formatSearchResults, parseSearchInput, type SearchFn } from '../../src/search/tool';
import { systemPromptFor as basePrompt, toolsFor } from '../../src/ai/prompt';
import { formatListen, listen } from '../../src/ai/listen';
import { listenCard } from '../../src/ai/listenCard';
import { FREE_MODELS, SpendStopError, StreamTally, type UsageMeter } from '../../src/ai/usage';

export type StreamClient = {
  stream(params: any, opts?: { signal?: AbortSignal }): {
    on(ev: 'text', cb: (d: string) => void): unknown;
    on(ev: 'streamEvent', cb: (event: any, snapshot: any) => void): unknown;
    finalMessage(): Promise<any>;
  };
};

export function anthropicStreamClient(client: Anthropic): StreamClient {
  return { stream: (params, opts) => client.beta.messages.stream(params, opts) };
}

export interface AgentDeps {
  client: StreamClient;
  usage: UsageMeter;
  requestAnalysis(fromSec: number, toSec: number, code: string): Promise<AnalysisReport>;
  emit(e: ChatEvent): void;
  signal?: AbortSignal;
  /** The project's own sample names, so checks do not call them unknown sounds. */
  extraSounds?: Iterable<string>;
  /** The user the song checks are for (the check service takes users in turn). */
  checkUser?: string;
  /** Example search bound to the current user (search/index.ts bindSearch); without it the tool is not offered. */
  search?: SearchFn;
  /** Most output tokens per model round (default MAX_OUTPUT_TOKENS; hosted mode uses less). */
  maxTokens?: number;
  /** Most model rounds per turn (default MAX_TOOL_ROUNDS). */
  maxRounds?: number;
  /** Turns an API error into what the person sees (default friendlyApiError; hosted mode also alerts the operator). */
  explainError?: (raw: string) => FriendlyError;
}

export interface AgentInput {
  code: string;
  selection: Range | null;
  message: string;
  history: Anthropic.Beta.BetaMessageParam[];
  deep: boolean;
  inspectReport: InspectReport | null;
  /** Said before the code, e.g. that the previous turn was stopped by the user (see history.ts). */
  preface?: string;
  /** The request must not change the song (/review, /explain, /ideas): propose_edit is refused. */
  noEdits?: boolean;
}

function userTurn(input: AgentInput): string {
  const sel = input.selection
    ? `\n\nSELECTED RANGE (chars ${input.selection.from}-${input.selection.to}, edit only inside it):\n${input.code.slice(input.selection.from, input.selection.to)}`
    : '';
  const report = input.inspectReport ? `\n\nLATEST CHECK REPORT:\n${JSON.stringify(input.inspectReport)}` : '';
  const preface = input.preface ? `${input.preface}\n\n` : '';
  return `${preface}CURRENT CODE:\n${input.code}${sel}${report}\n\nREQUEST:\n${input.message}`;
}

// Sandbox copy of src/ai/agent.ts (eval only) with two levers:
//  3. propose_edit's result carries the code check, so edit and check are one round.
//  6. the model says one short sentence before its first tool call (first words sooner).
function systemPromptFor(o: { search: boolean }): string {
  return basePrompt(o)
    .replace('- After your last propose_edit, call check_code. If it reports problems you caused, fix them before finishing.',
      '- Every propose_edit result ends with a check of the whole working copy (errors, unknown sounds, section map). If it reports problems you caused, fix them before finishing. Call check_code only to check without editing.')
    .replace('How you work:\n', 'How you work:\n- Before your first tool call, write one short sentence (under 12 words) saying what you are about to do.\n');
}

export async function runAgent(input: AgentInput, deps: AgentDeps) {
  let working = input.code;
  let selection = input.selection ? { ...input.selection } : null;
  const summary: string[] = [];
  const proposalId = randomUUID();
  const scope = input.selection ? { selection: { ...input.selection } } : {};
  let editedSinceCheck = false;
  let reminded = false;
  let fixAsked = false;   // the code did not run when the model stopped: it gets one round to fix it
  let lastCheck: { code: string; rep: InspectReport } | null = null;
  const check = async (c: string) => {
    if (lastCheck?.code === c) return lastCheck.rep;
    const rep = await inspect(c, { extraSounds: deps.extraSounds, user: deps.checkUser });
    lastCheck = { code: c, rep };
    return rep;
  };
  let cost = 0;
  const messages: Anthropic.Beta.BetaMessageParam[] = [...input.history, { role: 'user', content: userTurn(input) }];

  const maxRounds = deps.maxRounds ?? MAX_TOOL_ROUNDS;
  let lastRoundCost = 0;
  let prevHadText = false;
  try {
    for (let round = 0; round < maxRounds; round++) {
      if (deps.signal?.aborted) break;
      // every round, not only the first: a limit reached mid-turn stops the turn here
      await deps.usage.assertUnderCap(lastRoundCost || ROUND_ESTIMATE_USD);
      const params = {
        model: MODEL,
        max_tokens: deps.maxTokens ?? MAX_OUTPUT_TOKENS,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: input.deep ? 'high' : 'medium' },
        system: [{ type: 'text', text: systemPromptFor({ search: !!deps.search }), cache_control: { type: 'ephemeral' } }],
        tools: toolsFor({ search: !!deps.search }),
        tool_choice: { type: 'auto' },
        messages: withCacheBreakpoint(messages),
      };
      const stream = deps.client.stream(params, { signal: deps.signal });
      const tally = new StreamTally();
      stream.on('streamEvent', tally.onEvent);
      let sepSent = round === 0 || !prevHadText;
      let hadText = false;
      stream.on('text', (delta) => {
        if (!sepSent) {
          sepSent = true;
          deps.emit({ type: 'text', delta: '\n\n' });
        }
        hadText = true;
        deps.emit({ type: 'text', delta });
      });
      let msg: any;
      try {
        msg = await stream.finalMessage();
      } catch (e) {
        // stopped or failed mid-stream: what was used so far is still paid for. An API error before
        // the answer started (no message_start) is not billed; a stop before it may already be.
        if (tally.started || deps.signal?.aborted) {
          const partial = tally.usage(JSON.stringify(params).length);
          cost += await deps.usage.record(MODEL, partial).catch((err) => {
            console.warn('could not record the usage of a stopped reply:', (err as Error).message);
            return 0;
          });
        }
        throw e;
      }
      prevHadText = hadText;
      // a reply from the backup model (ai/fallback.ts) is recorded under it, at its own (zero) price
      lastRoundCost = await deps.usage.record(typeof msg.model === 'string' && FREE_MODELS.has(msg.model) ? msg.model : MODEL, msg.usage);
      cost += lastRoundCost;
      // an empty assistant message is invalid mid-conversation; consecutive user messages are fine
      if (msg.content.length > 0) messages.push({ role: 'assistant', content: msg.content });
      if (deps.signal?.aborted) break;

      if (msg.stop_reason === 'refusal') {
        deps.emit({ type: 'error', message: 'The model declined this request.' });
        break;
      }
      if (msg.stop_reason === 'max_tokens') {
        deps.emit({ type: 'error', message: 'The reply was cut off (max tokens).' });
        break;
      }
      const uses = msg.content.filter((b: any) => b.type === 'tool_use');
      if (uses.length === 0) {
        if (editedSinceCheck && !reminded && round < maxRounds - 1) {
          reminded = true;
          messages.push({ role: 'user', content: 'You changed the code but did not call check_code after your last edit. Call check_code now and fix any problems.' });
          continue;
        }
        // never hand over code that does not run without one attempt at fixing it
        if (working !== input.code && !fixAsked && round < maxRounds - 1) {
          const rep = await check(working).catch(() => null);
          if (rep && !rep.ok) {
            fixAsked = true;
            deps.emit({ type: 'tool', name: 'check_code', summary: 'auto-check: the code does not run, fixing it' });
            messages.push({ role: 'user', content: `The code you are handing over does not run: ${rep.error ?? 'evaluation failed'}. Fix it with propose_edit, then call check_code.` });
            continue;
          }
        }
        break;
      }

      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const use of uses) {
        try {
          const out = await runTool(use.name, use.input);
          results.push({ type: 'tool_result', tool_use_id: use.id, content: out });
        } catch (e) {
          results.push({ type: 'tool_result', tool_use_id: use.id, content: (e as Error).message, is_error: true });
        }
      }
      messages.push({ role: 'user', content: results });
    }
  } catch (e) {
    if (e instanceof SpendStopError) {
      deps.emit({ type: 'error', message: e.message, code: e.code, ...(e.canUpgrade ? { canUpgrade: true } : {}) });
    } else if (!deps.signal?.aborted) {
      const f = (deps.explainError ?? friendlyApiError)((e as Error).message);
      deps.emit({ type: 'error', message: f.message, ...(f.auth ? { code: 'auth' as const } : {}) });
    }
  }

  const spentToday = () => deps.usage.spentToday().catch(() => 0);
  if (deps.signal?.aborted) {
    // a stopped turn still hands over the edits it made so far, marked partial (and unchecked)
    if (working !== input.code) deps.emit({ type: 'proposal', id: proposalId, baseCode: input.code, code: working, summary, partial: true, ...scope });
    deps.emit({ type: 'done', costUsd: cost, spentTodayUsd: await spentToday(), stopped: true });
    return { finalCode: working, history: messages, costUsd: cost, aborted: true };
  }

  // the automatic check is reported next to the summary, not in it (the summary becomes the version message).
  // It runs on unchecked edits, and is always shown when the handed-over code does not run.
  let checkNote: string | undefined;
  if (working !== input.code) {
    try {
      const rep = await check(working);
      if (editedSinceCheck || !rep.ok) {
        const n = rep.ok ? rep.issues.length : 1;
        deps.emit({ type: 'tool', name: 'check_code', summary: rep.ok ? `auto-check: ${n} issues` : 'auto-check: errors found' });
        checkNote = rep.ok ? `auto-check: ${n} issues` : `auto-check: error: ${rep.error ?? 'unknown'}`;
      }
    } catch (e) {
      checkNote = `auto-check failed: ${(e as Error).message}`;
    }
  }

  if (working !== input.code) deps.emit({ type: 'proposal', id: proposalId, baseCode: input.code, code: working, summary, ...scope, ...(checkNote ? { check: checkNote } : {}) });
  deps.emit({ type: 'done', costUsd: cost, spentTodayUsd: await spentToday() });
  return { finalCode: working, history: messages, costUsd: cost, aborted: false };

  async function runTool(name: string, raw: any): Promise<string> {
    switch (name) {
      case 'propose_edit': {
        if (input.noEdits) throw new EditError('This request asked for no changes to the code: answer in words (offer the change instead).');
        if (!raw || typeof raw !== 'object') throw new EditError('propose_edit needs an object input');
        const { reason } = raw;
        if (typeof reason !== 'string') throw new EditError('propose_edit needs a string reason');
        // either an exact unique `find` text or a {from, to} character range of the working copy
        const r = applyEdit(working, raw, selection ?? undefined);
        working = r.code;
        if (selection) selection = { from: selection.from, to: selection.to + r.delta };
        summary.push(reason);
        editedSinceCheck = true;
        deps.emit({ type: 'tool', name, summary: reason });
        // the edits so far, so the user can watch the proposal take shape while the turn runs
        deps.emit({ type: 'proposal_partial', id: proposalId, baseCode: input.code, code: working, summary: [...summary], ...scope });
        const sel = selection ? `; the selection is now chars ${selection.from}-${selection.to}` : '';
        const rep = await check(working);
        editedSinceCheck = false;
        deps.emit({ type: 'tool', name: 'check_code', summary: rep.ok ? `${rep.issues.length} notes` : 'errors found' });
        return `applied to working copy: the replacement is now chars ${r.range.from}-${r.range.to} (later offsets shifted by ${r.delta})${sel}\nCheck of the working copy now: ${JSON.stringify(rep)}`;
      }
      case 'check_code': {
        const rep = await check(working);
        editedSinceCheck = false;
        deps.emit({ type: 'tool', name, summary: rep.ok ? `${rep.issues.length} notes` : 'errors found' });
        return JSON.stringify(rep);
      }
      case 'query_events': {
        if (!raw || typeof raw !== 'object') throw new EditError('query_events needs an object input');
        const { from_cycle: fc, to_cycle: tc, sound } = raw;
        if (typeof fc !== 'number' || typeof tc !== 'number' || !Number.isFinite(fc) || !Number.isFinite(tc) || fc < 0 || fc >= tc)
          throw new EditError('query_events needs finite numbers with 0 <= from_cycle < to_cycle');
        if (sound !== undefined && typeof sound !== 'string') throw new EditError('query_events sound must be a string');
        const q = await queryEvents(working, fc, tc, sound, { user: deps.checkUser });
        deps.emit({ type: 'tool', name, summary: `${q.events.length} events${q.clipped ? ' (clipped)' : ''}` });
        // a clipped listing leads with the note so the model cannot mistake it for the whole window
        return q.clipped ? `${q.note}\n${JSON.stringify(q)}` : JSON.stringify(q);
      }
      case 'request_audio_analysis': {
        if (!raw || typeof raw !== 'object') throw new EditError('request_audio_analysis needs an object input');
        const { from_sec: fs, to_sec: ts } = raw;
        if (typeof fs !== 'number' || typeof ts !== 'number' || !Number.isFinite(fs) || !Number.isFinite(ts) || fs < 0 || fs >= ts)
          throw new EditError('request_audio_analysis needs finite numbers with 0 <= from_sec < to_sec');
        // the browser renders this window offline: bound it by the song length (+5 s tail), hard cap 600 s
        const durationSec = (await check(working).catch(() => null))?.map?.durationSec;
        const maxTo = Math.min((durationSec ?? MAX_ANALYSIS_SEC) + 5, MAX_ANALYSIS_SEC);
        const to = Math.min(ts, maxTo);
        if (fs >= to) throw new EditError(`request_audio_analysis from_sec must be below ${to} s (the song is ${durationSec ?? 'at most ' + MAX_ANALYSIS_SEC} s long)`);
        deps.emit({ type: 'tool', name, summary: `rendering ${fs}-${to}s` });
        const report = await deps.requestAnalysis(fs, to, working);
        // the browser measured how it sounds: findings + the picture for the chat (an older app sends levels only)
        const heard = listen(report);
        if (!heard) return JSON.stringify(report);
        deps.emit({ type: 'card', ...listenCard(heard) });
        return formatListen(heard, report);
      }
      case 'offer_ideas': {
        const ideas = raw && typeof raw === 'object' && Array.isArray(raw.ideas) ? raw.ideas.filter((x: unknown): x is string => typeof x === 'string' && x.trim().length > 0) : [];
        if (!ideas.length) throw new EditError('offer_ideas needs a non-empty array of strings');
        deps.emit({ type: 'chips', items: ideas.slice(0, 4).map((x: string) => x.trim().slice(0, 80)) });
        return 'Shown to the user as buttons under your reply. Still write your answer in words.';
      }
      case 'search_examples': {
        if (!deps.search) throw new Error(`unknown tool ${name}`);
        const q = parseSearchInput(raw);
        const results = await deps.search(q);
        deps.emit({ type: 'tool', name, summary: `${results.length} examples for "${q.query.slice(0, 60)}"` });
        return formatSearchResults(results);
      }
      default:
        throw new Error(`unknown tool ${name}`);
    }
  }
}

// Request-only copy with a cache breakpoint on the last block of the last message (history stays clean).
function withCacheBreakpoint(messages: Anthropic.Beta.BetaMessageParam[]): Anthropic.Beta.BetaMessageParam[] {
  const last = messages[messages.length - 1];
  const blocks: any[] = typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : [...(last.content as any[])];
  blocks[blocks.length - 1] = { ...blocks[blocks.length - 1], cache_control: { type: 'ephemeral' } };
  return [...messages.slice(0, -1), { ...last, content: blocks }];
}
