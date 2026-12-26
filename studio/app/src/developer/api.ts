// The Development page's and the consent screen's calls (server/src/agentApi/index.ts, oauth/server.ts). The
// session does these; an API key never can.
import { failure, OfflineError } from '../api';
import { lang, langHeaders, locale, t } from '../i18n';

export type Scope = 'songs:read' | 'songs:write' | 'songs:compose' | 'audio:export';
export interface Usage { requests: number; composes: number; writes: number; exports: number; costUsd: number }
export interface ApiKey { id: string; name: string; last4: string; scopes: Scope[]; createdAt: string; lastUsedAt: string | null; usage: Usage }
export interface Connection { id: string; clientName: string; clientId: string; redirectHost: string; scopes: Scope[]; createdAt: string; lastUsedAt: string | null; usage: Usage }
export interface DeveloperSummary {
  keys: ApiKey[];
  connections: Connection[];
  plan: 'free' | 'pro' | 'studio';
  mcpUrl: string;
  apiUrl: string;
  scopes: { scope: Scope; says: string }[];
  limits: { songsPerDay: number; writesPerDay: number; checksPerDay: number; maxProjects: number; maxKeys: number; canCompose: boolean; canExport: boolean; freeMp3?: { total: number; left: number } | null; freeReplies: { total: number; left: number } | null };
}
export interface ConsentRequest {
  client: { name: string; from: string | null; redirectHost: string; localOnly: boolean; verified: boolean };
  scopes: { scope: Scope; says: string }[];
}

export interface DeveloperApi {
  summary(): Promise<DeveloperSummary>;
  createKey(name: string): Promise<{ key: ApiKey; secret: string }>;
  revokeKey(id: string): Promise<void>;
  disconnect(id: string): Promise<void>;
}
export interface ConsentApi {
  request(id: string): Promise<ConsentRequest>;
  /** The person's answer; resolves to where the browser goes next (back to the app that asked). */
  decide(id: string, allow: boolean): Promise<string>;
}

async function call(url: string, init?: RequestInit, fetcher: typeof fetch = fetch): Promise<Response> {
  let res: Response;
  // the page's language goes along (the server's errors and the scopes' words are in it)
  const headers = new Headers(init?.headers);
  for (const [k, v] of Object.entries(langHeaders())) headers.set(k, v);
  try { res = await fetcher(url, { ...init, headers }); } catch { throw new OfflineError(); }
  if (!res.ok) throw await failure(res);
  return res;
}
const json = { 'content-type': 'application/json' };

export function developerApi(fetcher: typeof fetch = (...a) => fetch(...a)): DeveloperApi & ConsentApi {
  return {
    summary: async () => (await call('/api/developer', undefined, fetcher)).json(),
    createKey: async (name) => (await call('/api/developer/keys', { method: 'POST', headers: json, body: JSON.stringify({ name }) }, fetcher)).json(),
    revokeKey: async (id) => { await call(`/api/developer/keys/${encodeURIComponent(id)}`, { method: 'DELETE' }, fetcher); },
    disconnect: async (id) => { await call(`/api/developer/connections/${encodeURIComponent(id)}`, { method: 'DELETE' }, fetcher); },
    request: async (id) => (await call(`/api/oauth/requests/${encodeURIComponent(id)}`, undefined, fetcher)).json(),
    decide: async (id, allow) => ((await (await call(`/api/oauth/requests/${encodeURIComponent(id)}`, { method: 'POST', headers: json, body: JSON.stringify({ allow }) }, fetcher)).json()) as { redirect: string }).redirect,
  };
}

/** "2 hours ago", "yesterday", "12 Oct 2026": when a key was last used, in words. */
export function when(iso: string, now = new Date()): string {
  const at = new Date(iso);
  const min = Math.round((now.getTime() - at.getTime()) / 60_000);
  if (min < 1) return t('account.dev.justNow');
  if (min < 60) return t('account.dev.minutesAgo', { count: min });
  const h = Math.round(min / 60);
  if (h < 24) return t('account.dev.hoursAgo', { count: h });
  const d = Math.round(h / 24);
  if (d === 1) return t('account.dev.yesterday');
  if (d < 7) return t('account.dev.daysAgo', { count: d });
  return day(iso);
}
/** "12 Oct 2026" (English keeps the day first; other languages their own order, Western digits). */
export const day = (iso: string) => new Date(iso).toLocaleDateString(lang() === 'en' ? 'en-GB' : locale(), { day: 'numeric', month: 'short', year: 'numeric' });

/** A key's or app's use in the last 30 days, in one line. */
export function usageLine(u: Usage): string {
  if (!u.requests) return t('account.dev.usage.none');
  const calls = t('account.dev.usage.calls', { count: u.requests });
  const what = [
    u.composes && t('account.dev.usage.composed', { count: u.composes }),
    u.writes && t('account.dev.usage.written', { count: u.writes }),
    u.exports && t('account.dev.usage.exported', { count: u.exports }),
  ].filter(Boolean).join(', ');
  const money = u.costUsd > 0 ? t('account.dev.usage.money', { amount: `$${u.costUsd.toFixed(2)}` }) : t('account.dev.usage.noMoney');
  return t('account.dev.usage.line', { calls, what: what ? t('account.dev.usage.what', { list: what }) : '', money });
}
