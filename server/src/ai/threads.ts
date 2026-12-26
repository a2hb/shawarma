// Message threads: the API keeps the conversation of a chat, so each round sends only the messages since the last
// response instead of the whole conversation again.
// https://platform.claude.com/docs/en/build-with-claude/message-threads
//
// withThreads wraps the Claude client only (inside withBackup: the backup always gets the full conversation).
// The agent still hands it the FULL request every round; the wrapper remembers what the thread already holds
// (its message count, a hash of those messages, the last response id, and a fingerprint of the fixed fields
// plus system and tools) and rewrites the request:
//  - create:   the full request + thread {type:'create'};
//  - continue: only the messages after what the thread holds + thread {type:'continue', previous_message_id},
//              without system and tools (the API refuses them on a continue).
// Every request carries both betas and the top-level cache_control (fixed fields of a thread).
// A continue the API cannot take (thread_not_found, thread_already_continued, thread_continue_in_flight,
// thread_fingerprint_mismatch) is replayed once as a create; thread_unsupported_request is sent without
// thread, and the client stays unthreaded. These errors come before the reply starts, so nothing was shown.
// After a refusal, a fallback-model reply (a fallback_message entry in usage.iterations), a max_tokens cut,
// or any error, the next request is a create. ThreadMemory carries a thread from one chat turn to the next.
import { createHash } from 'node:crypto';
import type { StreamClient } from './agent';

export const THREADS_BETA = 'message-threads-2026-08-12';
/** The API forgets a thread 5 minutes after its last stored response; continue only well inside that. */
export const THREAD_TTL_MS = 5 * 60_000;
const SAFE_MS = THREAD_TTL_MS - 30_000;

const REPLAY = new Set(['thread_not_found', 'thread_already_continued', 'thread_continue_in_flight', 'thread_fingerprint_mismatch']);

/** What a thread holds: its last response, how many messages of the conversation, their hash, the fixed fields. */
export interface ThreadState { id: string; count: number; hash: string; fp: string; at: number }

/** One request to the API: its thread mode, its size, the full conversation's size, and time to first token. */
export interface RoundLog {
  mode: 'create' | 'continue' | 'replay' | 'unthreaded';
  bytes: number;
  fullBytes: number;
  messages: number;
  model: string;
  ttftMs: number | null;
  ms: number;
  ok: boolean;
  errorCode?: string;
  inputTokens?: number;
  cacheReadTokens?: number;
}

/** The error_code of a thread error (error.details.error_code), or null. */
export function threadErrorCode(e: unknown): string | null {
  const body = (e as { error?: any } | null)?.error;
  const code = body?.error?.details?.error_code ?? body?.details?.error_code;
  return typeof code === 'string' ? code : null;
}

/** JSON with sorted keys, so a history read back from storage hashes the same as the one sent. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).filter((k) => (v as any)[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as any)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const hashOf = (messages: unknown[]) => sha(canonical(messages));

/** The fields a thread fixes at its create (and system and tools, which only the create sends). */
function fingerprint(p: any): string {
  return sha(canonical({
    model: p.model, tool_choice: p.tool_choice, thinking: p.thinking, output_config: p.output_config, context_management: p.context_management,
    mcp_servers: p.mcp_servers, cache_control: p.cache_control ?? null, betas: [...new Set([...(p.betas ?? []), THREADS_BETA])].sort(),
    fallbacks: p.fallbacks, system: p.system, tools: p.tools,
  }));
}

/** Threads carried between chat turns, by chat (owner + project): at most `max`, each for its 5 minutes. */
export class ThreadMemory {
  private map = new Map<string, ThreadState>();
  private max: number;
  private ttlMs: number;
  private now: () => number;
  constructor(opts: { max?: number; ttlMs?: number; now?: () => number } = {}) {
    this.max = opts.max ?? 500;
    this.ttlMs = opts.ttlMs ?? SAFE_MS;
    this.now = opts.now ?? Date.now;
  }
  get(key: string): ThreadState | null {
    const s = this.map.get(key);
    if (!s) return null;
    if (this.now() - s.at >= this.ttlMs) { this.map.delete(key); return null; }
    return s;
  }
  set(key: string, s: ThreadState) {
    this.map.delete(key);
    this.map.set(key, s);
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value!);
  }
  delete(key: string) { this.map.delete(key); }
}

type Listener = (...args: any[]) => void;
type Stream = ReturnType<StreamClient['stream']>;

const withBeta = (p: any) => ({ ...p, betas: [...new Set([...(p.betas ?? []), THREADS_BETA])], cache_control: p.cache_control ?? { type: 'ephemeral' } });
const unthreaded = (p: any) => p;
const createOf = (p: any) => ({ ...withBeta(p), thread: { type: 'create' } });
function continueOf(p: any, s: ThreadState) {
  const { system: _s, tools: _t, ...rest } = withBeta(p);
  return { ...rest, messages: p.messages.slice(s.count), thread: { type: 'continue', previous_message_id: s.id } };
}

/**
 * The Claude client, with each request sent as part of a message thread. `memory` and `key` carry the thread
 * to the chat's next turn; `log` gets one line per request (no content: sizes, mode, timing, codes).
 */
export function withThreads(primary: StreamClient, opts: { memory?: ThreadMemory; key?: string; log?: (l: RoundLog) => void; now?: () => number } = {}): StreamClient {
  const now = opts.now ?? Date.now;
  let state: ThreadState | null | undefined;   // undefined: not read from memory yet
  let off = false;                              // thread_unsupported_request, or the API cannot keep it: no thread for this client
  let lastWasReplay = false;                    // a continue that 404s right after a replay goes unthreaded
  const remember = (s: ThreadState | null) => {
    state = s;
    if (!opts.key || !opts.memory) return;
    if (s) opts.memory.set(opts.key, s); else opts.memory.delete(opts.key);
  };
  const current = () => {
    if (state === undefined) state = opts.key && opts.memory ? opts.memory.get(opts.key) : null;
    return state;
  };

  return {
    stream(params: any, sopts?: { signal?: AbortSignal }): Stream {
      const fp = fingerprint(params);
      const fullBytes = Buffer.byteLength(JSON.stringify(params));
      const listeners: [string, Listener][] = [];
      let mode: RoundLog['mode'];
      let body: any;
      const s = off ? null : current();
      if (off) { mode = 'unthreaded'; body = unthreaded(params); }
      else if (s && s.fp === fp && now() - s.at < SAFE_MS && params.messages.length >= s.count && hashOf(params.messages.slice(0, s.count)) === s.hash) {
        mode = 'continue';
        body = continueOf(params, s);
      } else { mode = 'create'; body = createOf(params); }
      if (mode !== 'unthreaded') remember(null);   // a response id is continued once; the reply sets the next one

      let inner!: Stream;
      let started = false;
      let t0 = 0;
      let ttft: number | null = null;
      const send = () => {
        t0 = now();
        ttft = null;
        started = false;
        inner = primary.stream(body, sopts);
        const first = () => { if (ttft === null) ttft = now() - t0; };
        (inner.on as any)('streamEvent', (e: any) => { if (e?.type === 'message_start') { started = true; first(); } });
        (inner.on as any)('text', first);
        for (const [ev, cb] of listeners) (inner.on as any)(ev, cb);
      };
      const logRound = (ok: boolean, msg?: any, err?: unknown) => {
        if (!opts.log) return;
        const code = err === undefined ? null : threadErrorCode(err);
        opts.log({
          mode, bytes: Buffer.byteLength(JSON.stringify(body)), fullBytes, messages: body.messages?.length ?? 0, model: params.model,
          ttftMs: ttft, ms: now() - t0, ok,
          ...(code ? { errorCode: code } : {}),
          ...(msg?.usage ? { inputTokens: msg.usage.input_tokens, cacheReadTokens: msg.usage.cache_read_input_tokens ?? 0 } : {}),
        });
      };
      send();

      const facade: any = {
        on(ev: string, cb: Listener) {
          listeners.push([ev, cb]);
          (inner.on as any)(ev, cb);
          return facade;
        },
        async finalMessage() {
          for (let tries = 0; ; tries++) {
            let msg: any;
            try {
              msg = await inner.finalMessage();
            } catch (e) {
              logRound(false, undefined, e);
              const code = threadErrorCode(e);
              const before = !started && !sopts?.signal?.aborted && tries < 2;
              if (before && mode !== 'unthreaded' && code === 'thread_unsupported_request') {
                off = true;
                mode = 'unthreaded';
                body = unthreaded(params);
              } else if (before && mode === 'continue' && code === 'thread_not_found' && lastWasReplay) {
                off = true;   // the API could not keep the conversation it was just sent
                mode = 'unthreaded';
                body = unthreaded(params);
              } else if (before && mode === 'continue' && code !== null && REPLAY.has(code)) {
                mode = 'replay';
                body = createOf(params);
              } else {
                remember(null);
                throw e;
              }
              send();
              continue;
            }
            logRound(true, msg);
            if (mode === 'unthreaded') return msg;
            lastWasReplay = mode === 'replay';
            const fellBack = Array.isArray(msg?.usage?.iterations) && msg.usage.iterations.some((i: any) => i?.type === 'fallback_message');
            // not stored, or never to be continued: the next request is a create with the full conversation
            if (!msg?.id || fellBack || msg.stop_reason === 'refusal' || msg.stop_reason === 'max_tokens') remember(null);
            else {
              const held = [...params.messages, { role: 'assistant', content: msg.content }];
              remember({ id: msg.id, count: held.length, hash: hashOf(held), fp, at: now() });
            }
            return msg;
          }
        },
      };
      return facade as Stream;
    },
  };
}
