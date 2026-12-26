// The backup model: when Claude refuses a request because of a limit (the account's spend limit or credit,
// a rate limit, or overload) before any of the reply arrived, the same request goes to the backup
// (any provider with an Anthropic-compatible /v1/messages: BACKUP_AI_KEY, BACKUP_AI_MODEL, BACKUP_AI_URL), so the assistant
// keeps answering instead of stopping. Once a turn has fallen back it stays on the backup (Claude is still
// at its limit). Its usage is recorded under its own model at $0 (usage.ts: no price is known for it).
// Its reasoning ("thinking") blocks are dropped from the reply, and Claude's from what is sent to it: each
// model's are only valid in its own conversation, and Claude refuses foreign ones.
import Anthropic from '@anthropic-ai/sdk';
import { anthropicStreamClient, type StreamClient } from './agent';
import { FREE_MODELS } from './usage';

export interface BackupConfig { apiKey: string; model: string; baseURL: string }

/** BACKUP_AI_KEY, BACKUP_AI_MODEL and BACKUP_AI_URL from the environment, the key removed from it; null unless all are set. */
export function backupFromEnv(env: NodeJS.ProcessEnv = process.env): BackupConfig | null {
  const apiKey = env.BACKUP_AI_KEY?.trim();
  const model = env.BACKUP_AI_MODEL?.trim();
  const baseURL = env.BACKUP_AI_URL?.trim();
  delete env.BACKUP_AI_KEY;
  if (apiKey && model && baseURL) FREE_MODELS.add(model);
  return apiKey && model && baseURL ? { apiKey, model, baseURL } : null;
}

const SPEND = /credit balance|usage limit|spend limit|spending limit/i;

/** A refusal the backup should answer instead: spend limit or credit, rate limit, overload. */
export function isLimitError(e: unknown): boolean {
  if (!(e instanceof Anthropic.APIError)) return false;
  const body = e.error as { error?: { type?: string; message?: string } } | undefined;
  const type = body?.error?.type ?? '';
  const detail = body?.error?.message ?? e.message;
  return e.status === 429 || e.status === 529 || type === 'rate_limit_error' || type === 'overloaded_error' || SPEND.test(detail);
}

type Listener = (...args: any[]) => void;
type Stream = ReturnType<StreamClient['stream']>;

const withoutThinking = (content: any) =>
  Array.isArray(content) ? content.filter((b: any) => b?.type !== 'thinking' && b?.type !== 'redacted_thinking') : content;

/**
 * The request as the backup takes it: its model, no Anthropic-only options (betas, server-side fallbacks, effort,
 * message threads, top-level cache_control), no Claude thinking blocks. It is always the full conversation.
 */
export function backupParams(p: any, model: string): any {
  const { betas: _b, fallbacks: _f, output_config: _o, thread: _t, cache_control: _c, ...rest } = p;
  return { ...rest, model, messages: (p.messages ?? []).map((m: any) => ({ ...m, content: withoutThinking(m.content) })) };
}

/**
 * Whether the backup answers at all: GET <url>/v1/models every `everyMs` (any HTTP answer counts; a refused or
 * timed-out connection does not). A provider may only take connections from networks it allows, so a server outside
 * them would otherwise hang on every fallback until the connection timed out.
 */
export function backupReachability(c: BackupConfig, opts: { everyMs?: number; timeoutMs?: number; onChange?: (ok: boolean) => void; fetch?: typeof fetch } = {}) {
  let ok = false;
  const probe = async () => {
    const now = await (opts.fetch ?? fetch)(`${c.baseURL.replace(/\/+$/, '')}/v1/models`, { signal: AbortSignal.timeout(opts.timeoutMs ?? 8000) })
      .then(() => true, () => false);
    if (now !== ok) { ok = now; opts.onChange?.(ok); }
    return ok;
  };
  const timer = setInterval(() => void probe(), opts.everyMs ?? 10 * 60_000);
  timer.unref?.();
  return { ok: () => ok, probe, stop: () => clearInterval(timer) };
}

/**
 * Claude, with `backup` answering when Claude refuses for a limit before the reply starts (and `available()`
 * says the backup can be reached; otherwise Claude's refusal stands, as without a backup).
 */
export function withBackup(primary: StreamClient, backup: StreamClient, model: string, onFallback?: (e: unknown) => void, available: () => boolean = () => true): StreamClient {
  let fellBack = false;   // for the life of this client (one chat turn): Claude stays at its limit
  const fromBackup = (p: any, o: any) => {
    const s = backup.stream(backupParams(p, model), o);
    return { s, final: () => s.finalMessage().then((m: any) => ({ ...m, model: m.model ?? model, content: withoutThinking(m.content) })) };
  };
  return {
    stream(params: any, opts?: { signal?: AbortSignal }): Stream {
      const listeners: [string, Listener][] = [];
      let current: Stream;
      let final: () => Promise<any>;
      if (fellBack) ({ s: current, final } = fromBackup(params, opts));
      else { current = primary.stream(params, opts); final = () => current.finalMessage(); }
      let started = false;
      const attach = (s: Stream) => { for (const [ev, cb] of listeners) (s.on as any)(ev, cb); };
      const facade: any = {
        on(ev: string, cb: Listener) {
          listeners.push([ev, cb]);
          (current.on as any)(ev, ev === 'streamEvent' ? (e: any, snap: any) => { if (e?.type === 'message_start') started = true; cb(e, snap); } : cb);
          return facade;
        },
        async finalMessage() {
          try {
            return await final();
          } catch (e) {
            if (fellBack || started || opts?.signal?.aborted || !isLimitError(e) || !available()) throw e;
            fellBack = true;
            onFallback?.(e);
            const b = fromBackup(params, opts);
            current = b.s;
            attach(current);
            return b.final();
          }
        },
      };
      return facade as Stream;
    },
  };
}

/** The backup's stream client: the Anthropic SDK pointed at the backup's Anthropic-compatible API. */
export const backupStreamClient = (c: BackupConfig): StreamClient =>
  anthropicStreamClient(new Anthropic({ apiKey: c.apiKey, authToken: null, baseURL: c.baseURL }));
