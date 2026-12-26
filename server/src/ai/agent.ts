import { randomUUID } from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import { applyEdit, asksForLow, EditError, friendlyApiError, harmonyDrift, setLowLevel, type AnalysisReport, type ChatEvent, type FriendlyError, type InspectReport, type Lang, type Range } from '@shawarma/shared';
import { MAX_ANALYSIS_SEC, MAX_OUTPUT_TOKENS, MAX_TOOL_ROUNDS, MODEL } from '../config';
import { inspect, queryEvents, queryNotes } from '../check/client';
import { formatSearchResults, parseSearchInput, type SearchFn } from '../search/tool';
import { grooveFor, languageNote, systemPromptFor, toolsFor } from './prompt';
import { SIMPLE_BEAT } from './starter';
import { claimsLikeness, cleanFeel, namesIn } from './feel';
import { formatListen, listen } from './listen';
import { listenCard } from './listenCard';
import { ReplyCleaner, scrubCodeComments, scrubName } from './replyClean';
import { overBudget, type EditBudget } from './scope';
import { roundCeilingUsd, FREE_MODELS, SpendStopError, StreamTally, type UsageMeter } from './usage';

export type StreamClient = {
  stream(params: any, opts?: { signal?: AbortSignal }): {
    on(ev: 'text', cb: (d: string) => void): unknown;
    on(ev: 'streamEvent', cb: (event: any, snapshot: any) => void): unknown;
    finalMessage(): Promise<any>;
  };
};

/**
 * How a chat's client is built: `thread` sends its rounds as a message thread (ai/threads.ts), carried to the
 * chat's next turn under `thread.key` (without a key, within the turn only).
 */
export interface ClientOptions { thread?: { key?: string } }

export function anthropicStreamClient(client: Anthropic): StreamClient {
  return { stream: (params, opts) => client.beta.messages.stream(params, opts) };
}

export interface AgentDeps {
  client: StreamClient;
  usage: UsageMeter;
  requestAnalysis(fromSec: number, toSec: number, code: string): Promise<AnalysisReport>;
  emit(e: ChatEvent): void;
  signal?: AbortSignal;
  /**
   * Messages the person added while this reply runs, oldest first, taken (emptied) when read: after each step's
   * tool results, and before the reply would end, so a message never waits for a reply of its own.
   */
  takeSteers?(): { id: string; text: string }[];
  /** The project's own sample names, so checks do not call them unknown sounds. */
  extraSounds?: Iterable<string>;
  /** The user the song checks are for (the check service takes users in turn). */
  checkUser?: string;
  /** Example search bound to the current user (search/index.ts bindSearch); without it the tool is not offered. */
  search?: SearchFn;
  /** Logs a sound the person asked for that the library lacks (hosted: sound_gaps); without it the tool is not offered. */
  noteSoundGap?(gap: { sound: string; kind: 'sound' | 'effect'; usedInstead: string }): Promise<void>;
  /** Most output tokens per model round (default MAX_OUTPUT_TOKENS; hosted mode uses less). */
  maxTokens?: number;
  /** The model for this turn (default MODEL; hosted chat picks one per request, ai/router.ts). */
  model?: string;
  /** Effort for this turn (default: high for Think deeper, else medium). */
  effort?: 'low' | 'medium' | 'high';
  /** Most model rounds per turn (default MAX_TOOL_ROUNDS). */
  maxRounds?: number;
  /** Turns an API error into what the person sees (default friendlyApiError; hosted mode also alerts the operator). */
  explainError?: (raw: string) => FriendlyError;
  /** The person's language (the app's page, x-ui-lang): the replies are written in it (default English). */
  lang?: Lang;
  /**
   * First sound fast: the page plays the reply as it grows. After each edit the code so far is checked (off the turn's
   * path: the model never waits for it) and, when it runs, sent as a 'step'. An edit counts as soon as the model has
   * finished writing it, before its round ends. Without this the turn is as it always was.
   */
  steps?: boolean;
  /**
   * For a track nobody reads words with (a visitor's first): asked after each round whose edits play. Null ends the turn
   * there, without the round that only says goodbye; a text goes to the model, which works on. The caller limits how often.
   */
  review?(code: string): Promise<string | null>;
  /**
   * Fix 5: a request about one part (the router's scope, ai/scope.ts) may change only so much of the track. An edit that
   * would take the turn's changes past it is refused with words the model can act on, and the code stays as it was.
   */
  editBudget?: EditBudget | null;
}

/** The most steps one reply sends (each is one check of the code so far). */
export const STEPS_PER_TURN = 12;

/** How a turn went, for route_events (ai/routing.ts recordTurn). firstCheckOk is null when nothing was checked. */
export interface TurnStats { firstCheckOk: boolean | null; fixRounds: number; toolRounds: number; turnMs: number }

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
  /** Said after the request, for this turn only (Arabic mode's picks, shared/arabic.ts arabicHint); no groove idea then. */
  hint?: string;
  /** No groove idea with a first request (a set of scenes for a game has its own setting: prompt.ts BOARD_NOTE). */
  noGroove?: boolean;
  /** The groove the page plays while this first reply is written (ai/starter.ts): the idea and the tempo follow it. */
  starter?: { id: string; style: string; bpm: number; code: string };
}

function userTurn(input: AgentInput): string {
  const sel = input.selection
    ? `\n\nSELECTED RANGE (chars ${input.selection.from}-${input.selection.to}, edit only inside it):\n${input.code.slice(input.selection.from, input.selection.to)}`
    : '';
  const report = input.inspectReport ? `\n\nLATEST CHECK REPORT:\n${JSON.stringify(input.inspectReport)}` : '';
  const preface = input.preface ? `${input.preface}\n\n` : '';
  // the first request of a chat gets one groove to start from; it is here, not in the cached system prompt
  const g = !input.history.length && !input.noEdits && !input.noGroove && !input.hint ? grooveFor(input.message, input.starter) : null;
  // the page already plays the starter at this tempo: a track at another tempo jumps the moment it lands
  const keep = input.starter && !input.noEdits ? `\n\nThe page plays a starter beat at ${input.starter.bpm} BPM while you write: keep the track at about ${input.starter.bpm} BPM unless the request asks for another tempo.` : '';
  const groove = g ? `\n\nGROOVE IDEA (only if the request needs a new beat; change it freely):\n${g.style}, about ${g.bpm} BPM: ${g.code}` : '';
  const hint = input.hint ? `\n\n${input.hint}` : '';
  return `${preface}CURRENT CODE:\n${input.code}${sel}${report}\n\nREQUEST:\n${input.message}${groove}${hint}${keep}`;
}

/** A missing sound's name as logged: letters and digits (any script), single spaces and hyphens, up to 4 words. */
const GAP_NAME = /^(?=.{1,40}$)[\p{L}\p{N}]+(?:[ -][\p{L}\p{N}]+){0,3}$/u;
/** What the model played instead: a library sound's name ("gm_sitar", "808:3"), or nothing. */
const USED_NAME = /^[\p{L}\p{N}_:. -]{1,40}$/u;
/** The most missing sounds one turn logs (the tool asks for one per request). */
const GAPS_PER_TURN = 2;

/** Characters a round writes before its words are streamed (notes to itself before a tool call are shorter). */
export const STREAM_AFTER = 160;

export async function runAgent(input: AgentInput, deps: AgentDeps) {
  let working = input.code;
  let selection = input.selection ? { ...input.selection } : null;
  const summary: string[] = [];
  const proposalId = randomUUID();
  const scope = input.selection ? { selection: { ...input.selection } } : {};
  let editedSinceCheck = false;
  let reminded = false;
  let gapsNoted = 0;  // note_missing_sound calls this turn (GAPS_PER_TURN)
  let fixAsked = false;   // the code did not run when the model stopped: it gets one round to fix it
  let lastCheck: { code: string; rep: InspectReport } | null = null;
  // how the turn went: the first check's result, rounds after a failing check, rounds with tools
  const startedAt = Date.now();
  let firstCheckOk: boolean | null = null;
  let fixRounds = 0;
  let toolRounds = 0;
  const stats = (): TurnStats => ({ firstCheckOk, fixRounds, toolRounds, turnMs: Date.now() - startedAt });
  // with steps, a check of the same code is made once (a step's check and the model's own check_code share it)
  const inspected = new Map<string, Promise<InspectReport>>();
  const inspectOnce = (c: string) => {
    let p = inspected.get(c);
    if (!p) {
      p = inspect(c, { extraSounds: deps.extraSounds, user: deps.checkUser });
      inspected.set(c, p);
      p.catch(() => { if (inspected.get(c) === p) inspected.delete(c); });
    }
    return p;
  };
  const check = async (c: string) => {
    if (lastCheck?.code === c) return lastCheck.rep;
    const rep = await (deps.steps ? inspectOnce(c) : inspect(c, { extraSounds: deps.extraSounds, user: deps.checkUser }));
    lastCheck = { code: c, rep };
    firstCheckOk ??= rep.ok;
    return rep;
  };
  // ---- the shared chord cycle: what the edits did to it (shared/harmony.mjs harmonyDrift) ----
  // "Slower oud" once put .slow(2) on the whole oud part: its 8-bar line became 16 bars over the bass's 8-bar chords and
  // only 24 of 96 bars still lined up. The check compares the notes before the turn with the working copy's, in the same
  // sections, and adds a harmony_drift issue for a part the edits moved off the chord cycle. Silent when it cannot run.
  let beforeNotes: Promise<{ notes: any[]; sections: { start: number; cycles: number; label: string }[] } | null> | null = null;
  const sectionsOf = (rep: InspectReport) => (rep.map
    ? rep.map.sections.map((x) => ({ start: x.startCycle, cycles: x.cycles, label: x.label }))
    : [{ start: 0, cycles: rep.checkedCycles, label: '' }]);
  const driftOf = async (c: string, rep: InspectReport) => {
    if (!rep.ok || rep.truncated || c === input.code) return [];
    try {
      beforeNotes ??= (async () => {
        const b = await inspectOnce(input.code);
        if (!b.ok || b.truncated) return null;
        const secs = sectionsOf(b);
        const total = secs.reduce((n, x) => Math.max(n, x.start + x.cycles), 0);
        const q = await queryNotes(input.code, 0, total, { user: deps.checkUser });
        return q.clipped ? null : { notes: q.notes, sections: secs };
      })().catch(() => null);
      const before = await beforeNotes;
      const secs = sectionsOf(rep);
      // only the same arrangement compares bar by bar
      if (!before || JSON.stringify(before.sections.map((x) => [x.start, x.cycles])) !== JSON.stringify(secs.map((x) => [x.start, x.cycles]))) return [];
      const total = secs.reduce((n, x) => Math.max(n, x.start + x.cycles), 0);
      const q = await queryNotes(c, 0, total, { user: deps.checkUser });
      if (q.clipped) return [];
      return harmonyDrift(before.notes, q.notes, secs).map((d) => ({ kind: d.kind, message: d.message }));
    } catch {
      return [];
    }
  };
  // ---- steps that play (deps.steps): the code so far, checked one at a time and never in the turn's way ----
  // The newest code waits while a check runs (an older one that was never checked is skipped). A step is sent only
  // when the check says the code runs, the same test the page makes before it keeps a finished change; code that does
  // not run sends nothing, so the page stays on the last step that did. Nothing is sent once the turn has ended.
  let stepsSent = 0;
  let stepsChecked = 0;
  let stepCode = input.code;
  let stepNext: { code: string; reasons: string[] } | null = null;
  let stepBusy = false;
  let turnEnded = false;
  const runs = (rep: InspectReport) => rep.ok && !rep.issues.some((i) => i.kind === 'eval_error');
  const stepSoon = (c: string, reasons: readonly string[]) => {
    if (!deps.steps || turnEnded) return;
    stepNext = { code: c, reasons: [...reasons] };
    if (stepBusy) return;
    stepBusy = true;
    void (async () => {
      try {
        while (stepNext && !turnEnded && !deps.signal?.aborted && stepsChecked < STEPS_PER_TURN) {
          const s: { code: string; reasons: string[] } = stepNext;
          stepNext = null;
          if (s.code === stepCode || s.code === input.code) continue;
          stepsChecked++;
          const rep = await inspectOnce(s.code).catch(() => null);
          if (!rep || !runs(rep) || turnEnded || deps.signal?.aborted) continue;
          stepCode = s.code;
          stepsSent++;
          deps.emit({ type: 'step', id: proposalId, n: stepsSent, afterMs: Date.now() - startedAt, baseCode: input.code, code: level(scrubCodeComments(s.code)), summary: changeList(s.reasons), ...scope });
        }
      } finally { stepBusy = false; }
    })();
  };
  let cost = 0;
  const model = deps.model ?? MODEL;
  const effort = deps.effort ?? (input.deep ? 'high' : 'medium');
  // a new track's kick and bass at the level our own tracks use (shared/lowLevel.ts): never on a change to a track, and
  // never when the person asked for a strong low end or a level
  // (a member's new track starts as the simple beat: it is a new track once it has a tune over that beat)
  const fresh = !input.code.trim(), onBeat = input.code.trim() === SIMPLE_BEAT.code.trim();
  const level = (c: string) => (!asksForLow(input.message) && (fresh || (onBeat && /\b(?:note|n|chord)\(/.test(c))) ? setLowLevel(c) : c);
  const messages: Anthropic.Beta.BetaMessageParam[] = [...input.history, { role: 'user', content: userTurn(input) }];

  const maxRounds = deps.maxRounds ?? MAX_TOOL_ROUNDS;
  const note = languageNote(deps.lang);
  let lastRoundCost = 0;
  // Only words meant for the person reach the chat: text the model writes in a round that goes on to call
  // tools is a note to itself ("Bank name is unknown; I'll try the default kit instead.") and is dropped.
  // A round's text is held until the round ends; the history still keeps it.
  let shown = false;
  // the last short answer said: a round after a nudge ("call check_code") often ends with the same sentence again,
  // which the reply would show twice ("Made it faster. Made it faster.")
  let lastSaid = '';
  // and the words that do reach it go through a last cleanup (replyClean.ts: cpm as BPM, no tool talk)
  // (and, once the reply described a feel, no sentence that claims likeness to a name of the request: ai/feel.ts)
  let feelShown = false;
  const requestNames = namesIn(input.message);
  const words = new ReplyCleaner((sentence) => feelShown && claimsLikeness(sentence, requestNames));
  const say = (text: string) => { const t = words.push(text); if (t) deps.emit({ type: 'text', delta: t }); };
  /** What the person added while this reply ran, as the model reads it ('' when nothing came). */
  const steers = () => {
    const s = deps.takeSteers?.() ?? [];
    if (!s.length) return '';
    deps.emit({ type: 'steered', ids: s.map((x) => x.id) });
    return `While you were working, the person added:\n${s.map((x) => x.text).join('\n')}\n\nTake it into account in this reply.`;
  };
  try {
    for (let round = 0; round < maxRounds; round++) {
      if ((lastCheck as { rep: InspectReport } | null)?.rep.ok === false) fixRounds++;   // set inside check()
      if (deps.signal?.aborted) break;
      const params = {
        model,
        max_tokens: deps.maxTokens ?? MAX_OUTPUT_TOKENS,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort },
        system: [
          { type: 'text', text: systemPromptFor({ search: !!deps.search, gaps: !!deps.noteSoundGap }), cache_control: { type: 'ephemeral' } },
          // the person's language, after the cached prompt (both languages share its cache)
          ...(note ? [{ type: 'text', text: note }] : []),
        ],
        tools: toolsFor({ search: !!deps.search, gaps: !!deps.noteSoundGap }),
        tool_choice: { type: 'auto' },
        // prompt caching: the API puts this breakpoint on the last cacheable block of each request, so every
        // round reads the conversation so far from the cache (a message thread can't move a breakpoint, ai/threads.ts)
        cache_control: { type: 'ephemeral' },
        messages: [...messages],
      };
      // every round, not only the first: a limit reached mid-turn stops the turn here. The round reserves what it
      // could cost at most (all of max_tokens on this model, and the whole request written to the cache), so many
      // rounds starting at once cannot pass a shared daily cap together
      await deps.usage.assertUnderCap(Math.max(lastRoundCost, roundCeilingUsd(model, params.max_tokens, JSON.stringify(params).length)));
      const stream = deps.client.stream(params, { signal: deps.signal });
      const tally = new StreamTally();
      stream.on('streamEvent', tally.onEvent);
      let roundText = '';
      let toolRound = false;
      stream.on('streamEvent', (e: any) => { if (e?.type === 'content_block_start' && e.content_block?.type === 'tool_use') toolRound = true; });
      // steps: an edit the model has finished writing is tried on a copy of the working code at once, before the
      // round ends (the round's edits are applied for real after it, as always). The copy is only what a step plays:
      // a round that breaks leaves the working code as it was.
      if (deps.steps && !input.noEdits) {
        let ahead = working;
        let aheadSel = selection ? { ...selection } : null;
        let aheadOk = true;
        const aheadReasons: string[] = [];
        const blocks = new Map<number, { edit: boolean; json: string }>();
        stream.on('streamEvent', (e: any) => {
          if (!aheadOk || typeof e?.index !== 'number') return;
          if (e.type === 'content_block_start' && e.content_block?.type === 'tool_use') blocks.set(e.index, { edit: e.content_block.name === 'propose_edit', json: '' });
          else if (e.type === 'content_block_delta' && e.delta?.type === 'input_json_delta') { const b = blocks.get(e.index); if (b) b.json += String(e.delta.partial_json ?? ''); }
          else if (e.type === 'content_block_stop') {
            const b = blocks.get(e.index);
            blocks.delete(e.index);
            if (!b?.edit) return;
            try {
              const raw = JSON.parse(b.json || '{}');
              if (!raw || typeof raw !== 'object' || typeof raw.reason !== 'string') throw new EditError('not an edit');
              const r = applyEdit(ahead, raw, aheadSel ?? undefined);
              if (deps.editBudget && overBudget(input.code, r.code, deps.editBudget)) throw new EditError('past the edit budget');
              ahead = r.code;
              if (aheadSel) aheadSel = { from: aheadSel.from, to: aheadSel.to + r.delta };
              aheadReasons.push(scrubName(raw.reason));
              stepSoon(ahead, [...summary, ...aheadReasons]);
            } catch {
              aheadOk = false;   // this edit will fail for real after the round too: no more steps from this round's copy
            }
          }
        });
      }
      // once a round has written STREAM_AFTER characters and called no tool it is the answer: stream the rest
      let streaming = false;
      stream.on('text', (delta) => {
        if (streaming) { say(delta); return; }
        roundText += delta;
        if (!toolRound && roundText.length >= STREAM_AFTER) {
          streaming = true;
          say(`${shown ? '\n\n' : ''}${roundText}`);
          shown = true;
          roundText = '';
        }
      });
      const flush = () => {
        if (streaming || toolRound || !roundText.trim()) return;
        if (roundText.trim() === lastSaid) { roundText = ''; return; }
        lastSaid = roundText.trim();
        say(`${shown ? '\n\n' : ''}${roundText}`);
        shown = true;
        roundText = '';
      };
      let msg: any;
      try {
        msg = await stream.finalMessage();
      } catch (e) {
        // stopped or failed mid-stream: what was used so far is still paid for. Before the answer started (no message_start)
        // nothing is known to be billed, an API error or a stop alike: no cost is recorded, so a stop in the first second
        // does not use up one of Free's free replies
        if (deps.signal?.aborted) flush();   // a stopped reply keeps the words it had
        if (tally.started) {
          const partial = tally.usage(JSON.stringify(params).length);
          cost += await deps.usage.record(model, partial).catch((err) => {
            console.warn('could not record the usage of a stopped reply:', (err as Error).message);
            return 0;
          });
        }
        throw e;
      }
      toolRound ||= msg.content.some((b: any) => b.type === 'tool_use');
      flush();
      // a reply from the backup model (ai/fallback.ts) is recorded under it, at its own (zero) price
      lastRoundCost = await deps.usage.record(typeof msg.model === 'string' && FREE_MODELS.has(msg.model) ? msg.model : model, msg.usage);
      cost += lastRoundCost;
      // an empty assistant message is invalid mid-conversation; consecutive user messages are fine
      if (msg.content.length > 0) messages.push({ role: 'assistant', content: msg.content });
      if (deps.signal?.aborted) break;

      if (msg.stop_reason === 'refusal') {
        deps.emit({ type: 'error', message: "Shawarma can't help with this one. Try asking another way." });
        break;
      }
      if (msg.stop_reason === 'max_tokens') {
        deps.emit({ type: 'error', message: 'That reply was too long to finish. Try asking for it in parts: the drums first, then the rest.' });
        break;
      }
      const uses = msg.content.filter((b: any) => b.type === 'tool_use');
      if (uses.length === 0) {
        // the reply would end here: a message the person added meanwhile is answered in it, not left waiting
        const added = round < maxRounds - 1 ? steers() : '';
        if (added) {
          messages.push({ role: 'user', content: added });
          continue;
        }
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

      toolRounds++;
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      const beforeTools = working;
      for (const use of uses) {
        try {
          const out = await runTool(use.name, use.input);
          results.push({ type: 'tool_result', tool_use_id: use.id, content: out });
        } catch (e) {
          results.push({ type: 'tool_result', tool_use_id: use.id, content: (e as Error).message, is_error: true });
        }
      }
      // the round's edits are in: a step (when they were already sent as they were written, this is the same code)
      if (working !== beforeTools) stepSoon(working, summary);
      let added = steers();
      if (deps.review && !added && working !== beforeTools && !results.some((r) => r.is_error)) {
        const rep = await check(working).catch(() => null);
        if (rep?.ok && !rep.issues.length) {
          editedSinceCheck = false;
          added = (await deps.review(shownCode()).catch(() => null)) ?? '';
          if (!added) { messages.push({ role: 'user', content: results }); break; }
        }
      }
      messages.push({ role: 'user', content: added ? [...results, { type: 'text', text: added }] : results });
    }
  } catch (e) {
    if (e instanceof SpendStopError) {
      deps.emit({ type: 'error', message: e.message, code: e.code, ...(e.canUpgrade ? { canUpgrade: true } : {}) });
    } else if (!deps.signal?.aborted) {
      const f = (deps.explainError ?? friendlyApiError)((e as Error).message);
      deps.emit({ type: 'error', message: f.message, ...(f.auth ? { code: 'auth' as const } : {}) });
    }
  }

  turnEnded = true;   // no step after this: what comes now is the change itself
  const rest = words.end();
  if (rest) deps.emit({ type: 'text', delta: rest });

  const spentToday = () => deps.usage.spentToday().catch(() => 0);
  if (deps.signal?.aborted) {
    // a stopped turn still hands over the edits it made so far, marked partial (and unchecked)
    if (working !== input.code) deps.emit({ type: 'proposal', id: proposalId, baseCode: input.code, code: shownCode(), summary: changeList(summary), partial: true, ...scope });
    deps.emit({ type: 'done', costUsd: cost, spentTodayUsd: await spentToday(), stopped: true });
    return { finalCode: shownCode(), history: messages, costUsd: cost, aborted: true, stats: stats() };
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
        // the card says something only when it matters to the person: the new code does not play
        if (!rep.ok) checkNote = `This version doesn't play: ${rep.error ?? 'the code has an error'}`;
      }
    } catch {
      // the check itself could not run: nothing the person can act on
    }
  }

  if (working !== input.code) deps.emit({ type: 'proposal', id: proposalId, baseCode: input.code, code: shownCode(), summary: changeList(summary), ...scope, ...(checkNote ? { check: checkNote } : {}) });
  deps.emit({ type: 'done', costUsd: cost, spentTodayUsd: await spentToday() });
  return { finalCode: shownCode(), history: messages, costUsd: cost, aborted: false, stats: stats() };

  /** The working copy as the person gets it: the language's name out of the comments the model wrote. */
  function shownCode(): string {
    return working === input.code ? working : level(scrubCodeComments(working));
  }

  async function runTool(name: string, raw: any): Promise<string> {
    switch (name) {
      case 'propose_edit': {
        if (input.noEdits) throw new EditError('This request asked for no changes to the code: answer in words (offer the change instead).');
        if (!raw || typeof raw !== 'object') throw new EditError('propose_edit needs an object input');
        if (typeof raw.reason !== 'string') throw new EditError('propose_edit needs a string reason');
        // the reason becomes the change list and the version message: the person reads it
        const reason = scrubName(raw.reason);
        // either an exact unique `find` text or a {from, to} character range of the working copy
        const r = applyEdit(working, raw, selection ?? undefined);
        // measured from the code the request found, so many small edits add up to the same budget as one big one
        const over = deps.editBudget ? overBudget(input.code, r.code, deps.editBudget) : null;
        if (over) throw new EditError(over);
        working = r.code;
        if (selection) selection = { from: selection.from, to: selection.to + r.delta };
        summary.push(reason);
        editedSinceCheck = true;
        deps.emit({ type: 'tool', name, summary: reason });
        // the edits so far, so the user can watch the proposal take shape while the turn runs
        deps.emit({ type: 'proposal_partial', id: proposalId, baseCode: input.code, code: shownCode(), summary: changeList(summary), ...scope });
        const sel = selection ? `; the selection is now chars ${selection.from}-${selection.to}` : '';
        return `applied to working copy: the replacement is now chars ${r.range.from}-${r.range.to} (later offsets shifted by ${r.delta})${sel}`;
      }
      case 'check_code': {
        const checked = await check(working);
        const drift = await driftOf(working, checked);
        const rep = drift.length ? { ...checked, issues: [...checked.issues, ...drift] } : checked;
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
        if (fs >= to) throw new EditError(`request_audio_analysis from_sec must be below ${to} s (the track is ${durationSec ?? 'at most ' + MAX_ANALYSIS_SEC} s long)`);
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
        deps.emit({ type: 'chips', items: ideas.slice(0, 4).map((x: string) => scrubName(x.trim()).slice(0, 80)) });
        return 'Shown to the user as buttons under your reply. Still write your answer in words.';
      }
      case 'describe_feel': {
        // "The feel": five plain lines for the card, the names of the request taken out (ai/feel.ts). Once a turn; lines
        // that do not hold up make no card, and the model is not asked again (no round for a card)
        const feel = feelShown ? null : cleanFeel(raw, input.message);
        if (feel) { feelShown = true; deps.emit({ type: 'feel', ...feel }); }
        return 'Shown to the person as a card. In your reply never name the artist or the work, and never say the track sounds like it: say what the track does.';
      }
      case 'search_examples': {
        if (!deps.search) throw new Error(`unknown tool ${name}`);
        const q = parseSearchInput(raw);
        const results = await deps.search(q);
        deps.emit({ type: 'tool', name, summary: `${results.length} examples for "${scrubName(q.query).slice(0, 60)}"` });
        return formatSearchResults(results);
      }
      case 'note_missing_sound': {
        if (!deps.noteSoundGap) throw new Error(`unknown tool ${name}`);
        const str = (v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase().replace(/\s+/g, ' ') : '');
        const sound = str(raw?.sound);
        if (!GAP_NAME.test(sound)) throw new EditError('note_missing_sound needs the plain name of one instrument or effect: letters, digits, spaces and hyphens, at most 40 characters and 4 words');
        if (gapsNoted >= GAPS_PER_TURN) throw new EditError('Already logged for this request. Carry on.');
        gapsNoted++;
        const used = str(raw?.used_instead);
        await deps.noteSoundGap({ sound, kind: raw?.kind === 'effect' ? 'effect' : 'sound', usedInstead: USED_NAME.test(used) ? used : '' });
        return 'Logged. Carry on with the closest thing; do not mention the log.';
      }
      default:
        throw new Error(`unknown tool ${name}`);
    }
  }
}

/** The change list the person reviews: the edits' reasons in order, a reason repeated N times shown once ("Remove comment (11 places)"). */
export function changeList(reasons: string[]): string[] {
  const counts = new Map<string, number>();
  for (const r of reasons) counts.set(r.trim().toLowerCase(), (counts.get(r.trim().toLowerCase()) ?? 0) + 1);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of reasons) {
    const k = r.trim().toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    const n = counts.get(k) ?? 1;
    out.push(n > 1 ? `${r.trim()} (${n} places)` : r);
  }
  return out;
}
