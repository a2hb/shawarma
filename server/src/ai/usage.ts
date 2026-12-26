import type { Audience } from '../billing/budgets';
import type { Queryable } from '../db';

type Rate = { input: number; output: number; cacheRead: number; cacheWrite: number }; // USD per 1M tokens
const rate = (input: number, output: number, cacheRead = input / 10): Rate => ({ input, output, cacheRead, cacheWrite: input * 1.25 });

// First-party list prices (cache writes = 5-minute TTL, 1.25x input). Used to price each iteration by the
// model that actually served it when a server-side fallback ran.
const RATES: Record<string, Rate> = {
  'claude-opus-5-6': rate(4, 20, 0.2),
  'claude-opus-5-5': rate(4, 20, 0.2),
  'claude-opus-5': rate(5, 25),
  'claude-opus-4-8': rate(5, 25),
  'claude-opus-4-7': rate(5, 25),
  'claude-opus-4-6': rate(5, 25),
  'claude-fable-5-1': rate(10, 50, 0.25),
  'claude-fable-5': rate(10, 50),
  'claude-sonnet-5-6': rate(2, 10, 0.1),
  'claude-sonnet-5-5': rate(2, 10, 0.1),
  'claude-sonnet-5': rate(2, 10, 0.2),
  'claude-sonnet-4-6': rate(3, 15),
  'claude-haiku-5-5': rate(0.1, 0.5),
  'claude-haiku-4-5': rate(1, 5),
};
const DEFAULT_MODEL = 'claude-opus-5-5';

/** The backup's model, when one is set (ai/fallback.ts adds it): no price is known, so its replies cost the person nothing. */
export const FREE_MODELS = new Set<string>();
// an unknown model is priced at the most expensive known rate so the daily cap errs on the safe side
const UNKNOWN_RATE = RATES['claude-fable-5-1'];

type Tokens = { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null };
type Iteration = Tokens & { type?: string; model?: string | null };
export type Usage = Tokens & { iterations?: Iteration[] | null };

function priced(u: Tokens, r: Rate): number {
  return (
    ((u.input_tokens ?? 0) * r.input +
      (u.output_tokens ?? 0) * r.output +
      (u.cache_read_input_tokens ?? 0) * r.cacheRead +
      (u.cache_creation_input_tokens ?? 0) * r.cacheWrite) /
    1_000_000
  );
}

const rateFor = (model: string | null | undefined, fallback: string) => RATES[model ?? fallback] ?? (model ? UNKNOWN_RATE : RATES[fallback] ?? UNKNOWN_RATE);

/**
 * Estimated cost of one response. When usage.iterations reports a server-side fallback (a
 * `fallback_message` entry), each iteration is priced by the model that served it; otherwise the
 * whole response is priced at the requested model's rate.
 */
export function costUsd(u: Usage, model: string = DEFAULT_MODEL): number {
  if (FREE_MODELS.has(model)) return 0;
  const its = u.iterations ?? [];
  if (its.some((i) => i.type === 'fallback_message')) {
    return its.reduce((sum, i) => sum + priced(i, rateFor(i.model, model)), 0);
  }
  return priced(u, rateFor(model, DEFAULT_MODEL));
}

/**
 * The most one model round can cost: all of `maxTokens` written at `model`'s output rate, and the request
 * (`requestChars` long: system prompt, tools, history) read at the cache-write rate, the dearest way to read it.
 * Shared daily caps reserve this while the round runs (billing/spend.ts).
 */
export function roundCeilingUsd(model: string, maxTokens: number, requestChars: number): number {
  return costUsd({ input_tokens: 0, output_tokens: maxTokens, cache_creation_input_tokens: Math.ceil(requestChars / CHARS_PER_TOKEN) }, model);
}

/**
 * The reserve a turn needs before it starts: the first round's ceiling as `roundCeilingUsd` works it out, at the
 * cheapest model the turn may run on, with only the request's own text as the request (the round's real request is
 * longer, so its reserve is at least this). A turn whose shared pool cannot hold this cannot run one round, so it is
 * refused before it starts instead of stopping in its first round.
 */
export function turnReserveUsd(model: string, maxTokens: number, request: string): number {
  return roundCeilingUsd(model, maxTokens, request.length);
}

export class SpendCapError extends Error {}

/** Hosted mode: a plan or daily limit stops the turn (before it starts, or between model rounds). */
export class SpendStopError extends Error {
  constructor(message: string, readonly code: 'pro_required' | 'allowance' | 'global_cap' | 'trial_cap' | 'taste_cap', readonly canUpgrade = false) {
    super(message);
  }
}

/** YYYY-MM-DD of a moment in the server's local time zone (the user's day: this is a local app). */
export function localDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** What the agent needs for one chat: price and record each response, and the daily cap. */
export interface UsageMeter {
  record(model: string, usage: Usage): Promise<number>;
  spentToday(): Promise<number>;
  /**
   * Called before every model round; throws to stop the turn. `estimateUsd` is what the round is
   * expected to cost (hosted mode reserves it against the shared daily caps until it is recorded).
   */
  assertUnderCap(estimateUsd?: number): Promise<void>;
}

/** Characters per token for estimates (English text and JSON run at about 4). */
const CHARS_PER_TOKEN = 4;

/**
 * Usage of one streamed response, so a reply that is stopped or fails mid-stream is still paid for.
 * Fed the SDK's stream events: message_start carries the input usage, message_delta the output so far,
 * and the content deltas are counted as a floor for the output (message_delta only comes at the end).
 */
export class StreamTally {
  private snapshot: Usage | null = null;
  private chars = 0;

  onEvent = (event: any, snapshot?: any): void => {
    if (event?.type === 'message_start') this.snapshot = { ...(event.message?.usage ?? snapshot?.usage ?? {}) };
    else if (event?.type === 'message_delta' && this.snapshot && event.usage) {
      for (const [k, v] of Object.entries(event.usage)) if (v != null) (this.snapshot as any)[k] = v;
    } else if (event?.type === 'content_block_delta') {
      const d = event.delta ?? {};
      this.chars += String(d.text ?? d.partial_json ?? d.thinking ?? '').length;
    }
  };

  /** Whether the API started answering (message_start arrived): the input was processed and is billed. */
  get started(): boolean { return this.snapshot !== null; }

  /**
   * Best known usage of the response so far. Before message_start the input is estimated from the
   * request's size (`requestChars`); the output is at least the streamed text over CHARS_PER_TOKEN.
   */
  usage(requestChars: number): Usage {
    const counted = Math.ceil(this.chars / CHARS_PER_TOKEN);
    if (!this.snapshot) return { input_tokens: Math.ceil(requestChars / CHARS_PER_TOKEN), output_tokens: counted };
    return { ...this.snapshot, output_tokens: Math.max(this.snapshot.output_tokens ?? 0, counted) };
  }
}

/** Start and end of the local calendar day containing `d` (the user's day: midnight in the server's time zone). */
export function localDayBounds(d: Date): { start: Date; end: Date } {
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const end = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
  return { start, end };
}

/**
 * AI spend per model call, in the usage_events table (one row per response, priced by costUsd), and
 * the local-mode daily cap on it. Hosted mode adds plan allowances on top of the same rows.
 */
export class UsageLedger {
  /** `now` is injectable for tests; the daily cap resets at local midnight, not UTC midnight. */
  constructor(private db: Queryable, private capUsd: number, private now: () => Date = () => new Date()) {}

  get cap(): number { return this.capUsd; }
  setCap(usd: number): void { this.capUsd = usd; }

  /**
   * Records one response for `userId` (and the project it was for, if any); returns its cost in USD.
   * `freeTaste`: it was for one of Free's free replies (counted in that daily pool). `audience`: who it was
   * for (billing/budgets.ts); `visitorId` instead of `userId` for a song made before signing up.
   */
  async record(userId: string | null, projectId: string | null, model: string, usage: Usage,
    o: { freeTaste?: boolean; audience?: Audience; visitorId?: string; apiKeyId?: string; oauthConnectionId?: string } = {}): Promise<number> {
    const cost = costUsd(usage, model);
    // through the API (agentApi/): the key or OAuth connection it came through (migration 032)
    const via = o.apiKeyId || o.oauthConnectionId;
    await this.db.query(
      `insert into usage_events (user_id, project_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, created_at, free_taste, audience, visitor_id${via ? ', api_key_id, oauth_connection_id' : ''})
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12${via ? ', $13, $14' : ''})`,
      [userId, projectId, model, usage.input_tokens ?? 0, usage.output_tokens ?? 0, usage.cache_read_input_tokens ?? 0, usage.cache_creation_input_tokens ?? 0, cost, this.now(),
        o.freeTaste ?? false, o.audience ?? (o.freeTaste ? 'free' : null), o.visitorId ?? null, ...(via ? [o.apiKeyId ?? null, o.oauthConnectionId ?? null] : [])],
    );
    return cost;
  }

  /** Spend today (local day) of one user, or of everyone when `userId` is omitted. */
  async spentToday(userId?: string): Promise<number> {
    const { start, end } = localDayBounds(this.now());
    const r = await this.db.query<{ spent: number }>(
      `select coalesce(sum(cost_usd), 0)::float8 as spent from usage_events
       where created_at >= $1 and created_at < $2 and ($3::uuid is null or user_id = $3)`,
      [start, end, userId ?? null],
    );
    return r.rows[0].spent;
  }

  async assertUnderCap(userId?: string): Promise<void> {
    const spent = await this.spentToday(userId);
    if (spent >= this.capUsd) throw new SpendCapError(`daily AI cap reached: $${spent.toFixed(2)} of $${this.capUsd.toFixed(2)}`);
  }

  /** The agent's view for one user's chat in one project. */
  meter(userId: string, projectId: string | null): UsageMeter {
    return {
      record: (model, usage) => this.record(userId, projectId, model, usage),
      spentToday: () => this.spentToday(userId),
      assertUnderCap: () => this.assertUnderCap(userId),   // local mode: the estimate does not matter
    };
  }
}
