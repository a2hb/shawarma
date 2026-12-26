// The chat's model choice for one request (ai/router.ts decides; this gathers its signals and logs it):
// the router call and the repeat check run side by side, the stored route events say whether the chat was
// moved up to Opus lately, and every choice is written to route_events.
import type { Queryable } from '../db';
import type { Embedder } from '../search/embedder';
import { checkAllowance } from '../billing/allowance';
import { setting } from '../appSettings/store';
import { budgetFor, partsOf, type EditBudget } from './scope';
import type { StreamClient, TurnStats } from './agent';
import type { UsageMeter } from './usage';
import {
  chooseModel, cosine, lastChangeUndone, lastRequests, pinnedModel, REPEAT_SIMILARITY, routeRequest, ROUTER_MODEL, stickyLeft,
  type RouteChoice, type RouterResult,
} from './router';

type ChatEntry = { role?: unknown; [k: string]: unknown };

/**
 * Whether "Always use the best model" is open to this person: paid Pro or Studio only (not the trial, not a comp,
 * not a payment past due). The same rule as the allowance's `paying`, so the spend is never counted as non-paying.
 */
export async function alwaysBestAvailable(db: Queryable, userId: string, now: Date): Promise<boolean> {
  return (await checkAllowance(db, userId, now)).paying;
}

/** The setting as stored and whether it applies now (it is kept, but ignored, if Pro lapses). */
export async function alwaysBestSetting(db: Queryable, userId: string, now: Date): Promise<{ on: boolean; available: boolean }> {
  const [r, available] = await Promise.all([
    db.query<{ always_best_model: boolean }>('select always_best_model from users where id = $1', [userId]),
    alwaysBestAvailable(db, userId, now),
  ]);
  return { on: Boolean(r.rows[0]?.always_best_model), available };
}

export async function setAlwaysBest(db: Queryable, userId: string, on: boolean): Promise<void> {
  await db.query('update users set always_best_model = $2 where id = $1', [userId, on]);
}

/** Whether `request` asks again for one of the person's last two requests (false without an embedder). */
export async function repeatsRecent(embedder: Embedder | null | undefined, request: string, chat: ChatEntry[]): Promise<boolean> {
  const before = lastRequests(chat as { role?: unknown; text?: unknown }[]);
  if (!embedder || before.length === 0 || !request.trim()) return false;
  try {
    const [now, ...prev] = await embedder.embed([request, ...before], 'query');
    return prev.some((v) => cosine(now, v) >= REPEAT_SIMILARITY);
  } catch {
    return false;
  }
}

export interface PickInput {
  db: Queryable;
  client: StreamClient;
  embedder?: Embedder | null;
  usage: UsageMeter;
  userId: string;
  projectId: string;
  request: string;
  /** The track's code as the request finds it: its parts go to the router, and the edit budget is measured on it. */
  code?: string;
  /** chat.jsonl before this request was appended */
  chat: ChatEntry[];
  deep: boolean;
  /** hosted mode: paid Pro's setting can apply */
  hosted: boolean;
  now: Date;
  signal?: AbortSignal;
}

/** Picks the model for this request, records the router's own cost and the choice. */
export async function pickModel(o: PickInput): Promise<RouteChoice & { router: RouterResult | null; eventId: string; budget: EditBudget | null }> {
  const best = o.hosted && !o.deep ? await alwaysBestSetting(o.db, o.userId, o.now) : { on: false, available: false };
  const alwaysBest = best.on && best.available;
  const recent = await o.db.query<{ reason: string; model: string; created_at: Date }>(
    'select reason, model, created_at from route_events where project_id = $1 order by created_at desc, id desc limit 3', [o.projectId]);
  // hosted: the meter learns the person's pool and audience before the router's cost is recorded, so that cost is
  // counted where the person's spend is. A limit already reached skips the router: the turn's first round then stops
  // with the limit's message.
  const underCap = o.hosted && !o.deep && !alwaysBest ? await o.usage.assertUnderCap(0).then(() => true, () => false) : true;
  const skip = o.deep || alwaysBest || !underCap;   // Opus either way, or no money left: no router call
  const [router, repeat] = skip
    ? [null, false]
    : await Promise.all([routeRequest(o.client, o.request, { signal: o.signal, parts: partsOf(o.code ?? '') }), repeatsRecent(o.embedder, o.request, o.chat)]);
  if (router?.usage) await o.usage.record(ROUTER_MODEL, router.usage).catch(() => 0);
  const undone = lastChangeUndone(o.chat);
  const choice = chooseModel({
    tier: router?.tier ?? null, unhappy: router?.unhappy ?? false, undone, repeat,
    stickyLeft: stickyLeft(recent.rows, o.now), deep: o.deep, alwaysBest,
    pinned: setting('routePin') ? pinnedModel(recent.rows, o.now) : null,
  });
  // a request about one part (or a few) may change those parts plus a slack share of the track (ai/scope.ts)
  const budget = router && o.code ? budgetFor(router, o.code, setting('editBudgetPct')) : null;
  const event = await o.db.query<{ id: string }>(
    `insert into route_events (user_id, project_id, tier, unhappy, issue, undone, repeat, model, effort, reason, router_ms, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) returning id`,
    [o.userId, o.projectId, router?.tier ?? null, router?.unhappy ?? false, router?.issue ?? null, undone, repeat, choice.model, choice.effort, choice.reason, router?.ms ?? null, o.now],
  );
  return { ...choice, router, eventId: String(event.rows[0].id), budget };
}

/** Adds how the turn went to its route event (measurement only). */
export async function recordTurn(db: Queryable, eventId: string, s: TurnStats): Promise<void> {
  const small = (n: number) => Math.min(Math.max(0, Math.round(n)), 32767);
  await db.query('update route_events set first_check_ok = $2, fix_rounds = $3, tool_rounds = $4, turn_ms = $5 where id = $1',
    [eventId, s.firstCheckOk, small(s.fixRounds), small(s.toolRounds), Math.min(Math.max(0, Math.round(s.turnMs)), 2_147_483_647)]);
}
