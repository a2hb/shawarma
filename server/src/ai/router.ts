// Picks the model for each chat request (docs: the "Shawarma AI: cheaper and faster replies" plan, half the cost).
//  - A small Haiku call sizes the request (small / normal / big) and says whether the person seems unhappy
//    with the last reply. It picked the right size 23/24 times and spotted unhappiness 24/24, in about 1 s.
//  - Small asks go to Haiku, new parts to Sonnet (low effort), arrangements, rewrites and listening to Opus.
//  - When a chat goes badly (unhappy, the last change rejected or undone, the same thing asked again) the
//    request goes to Opus, and so do the next ESCALATE_FOLLOW_UPS requests in that project.
//  - Think deeper, and paid Pro's "Always use the best model", always use Opus. So does a failed router call.
//  - Fix 5: the router also says what the request changes (its scope and the parts of the code it names), so a
//    request about one part gets an edit budget (ai/scope.ts); and a chat keeps its model: a later request never drops
//    below the model the chat is on within ESCALATE_WINDOW_MS (switching tiers made the prompt cache cold, about
//    $0.05-0.10 a switch). Moving up (a bigger request, an escalation) is still allowed.
import type { StreamClient } from './agent';
import { MODEL } from '../config';
import { SCOPES, type Scope } from './scope';

export type Tier = 'small' | 'normal' | 'big';
export type Effort = 'low' | 'medium' | 'high';

export const ROUTER_MODEL = 'claude-haiku-5-5';
export const TIER_MODELS: Record<Tier, { model: string; effort: Effort }> = {
  small: { model: 'claude-haiku-5-5', effort: 'low' },
  normal: { model: 'claude-sonnet-5-5', effort: 'low' },
  big: { model: MODEL, effort: 'medium' },
};
/** Requests that stay on Opus after the one that moved a chat up. */
export const ESCALATE_FOLLOW_UPS = 2;
/** A move up older than this no longer keeps later requests on Opus. */
export const ESCALATE_WINDOW_MS = 60 * 60 * 1000;
/** Cosine similarity (server embedding model) above which a request repeats one of the last two. */
export const REPEAT_SIMILARITY = 0.84;
const ROUTER_TIMEOUT_MS = 5000;

const EXAMPLES: [string, Tier][] = [
  ['speed it up to 140', 'small'], ['turn the kick down a bit', 'small'], ['use a 909 kick instead', 'small'], ['remove the hi-hats', 'small'],
  ['add some delay to the lead', 'small'], ['what does lpf mean?', 'small'], ['tell me a joke', 'small'], ['set it to 90 bpm', 'small'],
  ['add a counter melody', 'normal'], ['write a funky bassline for this', 'normal'], ['add strings that follow the chords', 'normal'], ['make it happier', 'normal'],
  ['add a fill at the end of every fourth bar', 'normal'], ['make this a whole track with verse and chorus', 'big'], ['add an intro and an outro', 'big'],
  ['turn this into a techno track', 'big'], ['does the drop hit hard enough?', 'big'], ['the low end sounds muddy', 'big'],
];

/** Why a person seems unhappy, as the router reads their message (route_events.issue). */
export const ISSUES = ['wrong_result', 'angry', 'not_heard', 'missing_sound', 'broken', 'slow', 'confused'] as const;
export type Issue = (typeof ISSUES)[number];

export const ROUTER_SYSTEM = `You route requests in a music code editor to an assistant tier, and notice unhappy users.
Tiers:
- small: one obvious change (tempo, volume, mute, swap a sound, more reverb), a question or explanation, or an off-topic request.
- normal: write new musical material or rework one part (add a bassline, chords, melody, percussion, make it darker).
- big: change the song's structure or rewrite it (full song, sections, arrangement, genre change, alternating parts), or anything about how it sounds or the mix (muddy, too loud, does the drop hit), which needs listening.
scope: what the request changes in the code: one_part (one instrument or layer, e.g. "slower oud", "the kick is too loud"), several_parts (two or three named parts), whole_track (structure, genre, tempo of everything, a rewrite, the mix), none (a question, no change). parts: the names from "Parts in the code" that the request is about (only for one_part or several_parts; the oud's line may be a const named after its melody, so pick the part that plays it).
unhappy: true when the person seems unhappy with the previous reply: says it is wrong or broken, repeats themselves ("still", "again", "I said"), or is frustrated.
issue: only when unhappy, the main reason: wrong_result (says it is wrong, not what they asked), angry (swearing, shouting, insults), not_heard (the change made no audible difference), missing_sound (an instrument or sound they want is not there), broken (an error, a reply cut off, nothing plays), slow (it takes too long), confused (does not understand the app or the reply).
Examples:
${EXAMPLES.map(([m, t]) => `"${m}" -> ${t}`).join('\n')}`;

const ROUTE_TOOL = {
  name: 'route',
  description: 'The tier for this request and whether the person seems unhappy.',
  input_schema: {
    type: 'object',
    properties: {
      tier: { type: 'string', enum: ['small', 'normal', 'big'] }, unhappy: { type: 'boolean' },
      issue: { type: 'string', enum: [...ISSUES] },
      scope: { type: 'string', enum: [...SCOPES] },
      parts: { type: 'array', items: { type: 'string' }, maxItems: 8 },
    },
    required: ['tier', 'unhappy'],
    additionalProperties: false,
  },
};

export interface RouterResult {
  tier: Tier | null;   // null: the call failed or gave no answer (the request then goes to Opus)
  unhappy: boolean;
  /** Why, when unhappy (ISSUES); null otherwise. Kept with the turn for the admin view and the loop: no text. */
  issue: Issue | null;
  /** What the request changes (fix 5); null when the router did not say. */
  scope: Scope | null;
  /** The parts of the code it names (only names that are in the code). */
  parts: string[];
  ms: number;
  usage: any | null;
}

/** The Haiku call. Never throws: a failure, a timeout or an odd answer gives tier null. */
export async function routeRequest(client: StreamClient, message: string, opts: { signal?: AbortSignal; timeoutMs?: number; parts?: string[] } = {}): Promise<RouterResult> {
  const t0 = Date.now();
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? ROUTER_TIMEOUT_MS);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  try {
    const msg = await client.stream({
      model: ROUTER_MODEL,
      max_tokens: 300,
      system: [{ type: 'text', text: ROUTER_SYSTEM, cache_control: { type: 'ephemeral' } }],
      tools: [ROUTE_TOOL],
      tool_choice: { type: 'auto' },
      messages: [{ role: 'user', content: `Request: ${message.slice(0, 2000)}${opts.parts?.length ? `\nParts in the code: ${opts.parts.join(', ')}` : ''}\nCall the route tool.` }],
    }, { signal }).finalMessage();
    const input = (msg?.content ?? []).find((b: any) => b?.type === 'tool_use' && b.name === 'route')?.input ?? {};
    const tier = ['small', 'normal', 'big'].includes(input.tier) ? (input.tier as Tier) : null;
    const unhappy = input.unhappy === true;
    const issue = unhappy && (ISSUES as readonly string[]).includes(input.issue) ? (input.issue as Issue) : null;
    const scope = (SCOPES as readonly string[]).includes(input.scope) ? (input.scope as Scope) : null;
    const known = new Set(opts.parts ?? []);
    const parts: string[] = scope && Array.isArray(input.parts) ? [...new Set<string>((input.parts as unknown[]).filter((p): p is string => typeof p === 'string' && known.has(p)))] : [];
    return { tier, unhappy, issue, scope, parts, ms: Date.now() - t0, usage: msg?.usage ?? null };
  } catch {
    return { tier: null, unhappy: false, issue: null, scope: null, parts: [], ms: Date.now() - t0, usage: null };
  }
}

export interface RouteSignals {
  tier: Tier | null;
  unhappy: boolean;
  /** The person rejected or undid the previous turn's change. */
  undone: boolean;
  /** The request repeats one of the last two (embedding similarity). */
  repeat: boolean;
  /** Requests left on Opus after an earlier move up (0 when none). */
  stickyLeft: number;
  deep: boolean;
  /** Paid Pro with "Always use the best model" on. */
  alwaysBest: boolean;
  /** The model this chat is on (pinnedModel), when pinning is on: a request never drops below it. */
  pinned?: string | null;
}

export interface RouteChoice { model: string; effort: Effort; reason: string; escalated: boolean }

const OPUS = TIER_MODELS.big.model;
const TIER_ORDER: Tier[] = ['small', 'normal', 'big'];
const rankOf = (model: string) => TIER_ORDER.findIndex((t) => TIER_MODELS[t].model === model);

/** The model, effort and reason for one request (pure). */
export function chooseModel(s: RouteSignals): RouteChoice {
  const c = chooseUnpinned(s);
  // pinned: never drop below the chat's model (its prompt cache is warm); moving up is fine
  const pin = s.pinned ? rankOf(s.pinned) : -1;
  if (pin >= 0 && rankOf(c.model) >= 0 && rankOf(c.model) < pin) return { ...TIER_MODELS[TIER_ORDER[pin]], reason: 'pinned', escalated: false };
  return c;
}

/**
 * The model this chat is on: the newest routed model in this project within ESCALATE_WINDOW_MS (rows newest first),
 * else null. Think deeper and "Always use the best model" are the person's own one-off or paid choice: they set no pin.
 */
export function pinnedModel(recent: { model: string; reason?: string; created_at: Date }[], now: Date): string | null {
  const r = recent.find((e) => e.reason !== 'deep' && e.reason !== 'always_best');
  return r && now.getTime() - r.created_at.getTime() <= ESCALATE_WINDOW_MS ? r.model : null;
}

function chooseUnpinned(s: RouteSignals): RouteChoice {
  if (s.deep) return { model: OPUS, effort: 'high', reason: 'deep', escalated: false };
  if (s.alwaysBest) return { model: OPUS, effort: 'medium', reason: 'always_best', escalated: false };
  const trigger = s.undone ? 'undone' : s.unhappy ? 'unhappy' : s.repeat ? 'repeat' : null;
  if (trigger) return { model: OPUS, effort: 'medium', reason: `escalate:${trigger}`, escalated: true };
  if (s.stickyLeft > 0) return { model: OPUS, effort: 'medium', reason: 'escalate:sticky', escalated: false };
  if (!s.tier) return { model: OPUS, effort: 'medium', reason: 'router_failed', escalated: false };
  return { ...TIER_MODELS[s.tier], reason: `tier:${s.tier}`, escalated: false };
}

/**
 * Requests left on Opus, from this project's latest route events (newest first): the newest move up within
 * the window keeps the next ESCALATE_FOLLOW_UPS requests on Opus.
 */
export function stickyLeft(recent: { reason: string; created_at: Date }[], now: Date): number {
  const i = recent.findIndex((e) => e.reason.startsWith('escalate:') && e.reason !== 'escalate:sticky');
  if (i < 0 || now.getTime() - recent[i].created_at.getTime() > ESCALATE_WINDOW_MS) return 0;
  return Math.max(0, ESCALATE_FOLLOW_UPS - i);
}

/** Whether the previous turn's change was rejected or undone (chat.jsonl entries before the new request). */
export function lastChangeUndone(chat: { role?: unknown; [k: string]: unknown }[]): boolean {
  let lastUser = -1;
  chat.forEach((e, i) => { if (e.role === 'user') lastUser = i; });
  if (lastUser < 0) return false;
  // The newest decision about each proposal wins (rejected, then accepted after all, is not a rejection).
  const latest = new Map<string, unknown>();
  for (const e of chat.slice(lastUser + 1)) if (e.role === 'decision' && typeof e.proposalId === 'string') latest.set(e.proposalId, e.status);
  return [...latest.values()].some((s) => s === 'rejected' || s === 'reverted');
}

/** The person's last two requests in this project, newest first (chat.jsonl before the new request). */
export function lastRequests(chat: { role?: unknown; text?: unknown }[], n = 2): string[] {
  return chat.filter((e) => e.role === 'user' && typeof e.text === 'string').map((e) => e.text as string).slice(-n).reverse();
}

/** Cosine similarity of two L2-normalised vectors. */
export const cosine = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);
