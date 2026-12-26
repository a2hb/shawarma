// What /mcp answers without a token: enough for an agent or a directory to see what Shawarma is, read the guide and
// try music code, and nothing that belongs to a person. Named messages only; everything else keeps the 401 and its
// challenge, which is what starts the sign-in when an agent calls a private tool.
//   - two locks: the gate here (an HTTP 401 before the MCP server runs), and doors.ts mcpServer, where a private tool
//     without a caller throws whatever the gate let through;
//   - a wrong or expired token is never "no token": any Authorization header at all goes to bearerAuth;
//   - no model, nothing saved. check_code runs in the check service, with its own time limit, in one turn shared by
//     everyone without a token, and has limits of its own (per network and for all together).
import type { Context } from 'hono';
import { clientIp, hitRate, type RateRule } from '../auth/limits';
import type { Queryable } from '../db';

/** The tools anyone may call. A tool not named here needs a signed-in person (doors.ts reads this list). */
export const OPEN_TOOLS: ReadonlySet<string> = new Set(['guide', 'list_sounds', 'check_code']);
const OPEN_METHODS: ReadonlySet<string> = new Set(['initialize', 'ping', 'notifications/initialized', 'tools/list']);

/** The check service's turn for callers without a token: one for all of them, so people's own checks come first. */
export const OPEN_CHECK_USER = 'open-mcp';

export interface OpenRates {
  /** Messages without a token, per network. */
  message: RateRule;
  /** check_code without a token, per network. */
  check: RateRule;
  /** check_code without a token, from everyone together. */
  checkAll: RateRule;
}

type Message = { method?: unknown; params?: { name?: unknown; clientInfo?: { name?: unknown }; _meta?: { 'io.modelcontextprotocol/clientInfo'?: { name?: unknown } } } };
const toolOf = (m: unknown): unknown => ((m as Message | null)?.method === 'tools/call' ? (m as Message).params?.name : undefined);

/** One message that needs nobody signed in. */
export function isOpenMessage(m: unknown): boolean {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return false;
  const { method } = m as Message;
  if (typeof method !== 'string') return false;
  if (method === 'tools/call') { const name = toolOf(m); return typeof name === 'string' && OPEN_TOOLS.has(name); }
  return OPEN_METHODS.has(method);
}

/**
 * `server/discover`, the first question of apps protocol (Claude Code 2.1.346 asks it before `initialize`). Shawarma
 * does not have it. It is refused like everything not named, but in the words of a server that lacks the method
 * (-32601), not with the 401: an app takes a 401 here as "sign in first" and never sees the open door. Nothing runs
 * and nothing is told. Alone only, never in a batch.
 */
export const isDiscoverProbe = (body: unknown): boolean => Boolean(body) && typeof body === 'object' && !Array.isArray(body) && (body as Message).method === 'server/discover';
export function noDiscover(body: unknown): object {
  const id = (body as { id?: unknown }).id;
  return { jsonrpc: '2.0', id: typeof id === 'string' || typeof id === 'number' ? id : null, error: { code: -32601, message: 'Method not found' } };
}

/** A whole body: every message of a batch must be open, and there is at least one. */
export const isOpenBody = (body: unknown): boolean => (Array.isArray(body) ? body.length > 0 && body.every(isOpenMessage) : isOpenMessage(body));

/**
 * Apps that start their sign-in only when the first message is refused, so for them the door stays shut as before:
 *  - Cursor: a 401 that comes after an answered `initialize` never opens its sign-in (its staff's advice is to
 *    refuse `initialize` itself);
 *  - ChatGPT: a late sign-in needs its own message inside a 200 answer (developers.openai.com/apps-sdk/build/auth),
 *    not the 401 the MCP specification and Claude use.
 * This is only about when they ask the person to sign in. It protects nothing: a client that hides its name gets the
 * open messages, as anyone does.
 */
const SIGNS_IN_FIRST = /^(cursor|openai|chatgpt)/i;
export function signsInFirst(c: Context, body?: unknown): boolean {
  if (SIGNS_IN_FIRST.test(c.req.header('user-agent') ?? '')) return true;
  return (Array.isArray(body) ? body : [body]).some((m) => {
    const p = (m as Message | null | undefined)?.params;
    return [p?.clientInfo?.name, p?._meta?.['io.modelcontextprotocol/clientInfo']?.name].some((n) => typeof n === 'string' && SIGNS_IN_FIRST.test(n));
  });
}

/** Counts every message of an open body; the seconds to wait when one is over a limit, else 0. */
export async function openLimit(c: Context, db: Queryable, rates: OpenRates, body: unknown): Promise<number> {
  const ip = clientIp(c);
  for (const m of Array.isArray(body) ? body : [body]) {
    const keys: [string, RateRule][] = [[`mcpOpen:ip:${ip}`, rates.message]];
    if (toolOf(m) === 'check_code') keys.push([`mcpOpenCheck:ip:${ip}`, rates.check], ['mcpOpenCheck:all', rates.checkAll]);
    for (const [key, rule] of keys) {
      const hit = await hitRate(db, key, rule);
      if (!hit.ok) return hit.retryAfterSec;
    }
  }
  return 0;
}
