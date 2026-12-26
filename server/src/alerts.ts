// Operator alerts, posted to a Discord channel. One post per problem (the same key is not posted again for DEDUPE_MS), at most
// MAX_PER_DAY a Riyadh day, then one "storm" post and silence until the next day. The counts are kept in a small
// file (SHAWARMA_ALERT_MAIL_STATE, else <SHAWARMA_CACHE_DIR>/alert-mail.json), so
// a crash loop or a deploy does not reset them. reportSender: the reports channel (SHAWARMA_DISCORD_REPORTS_WEBHOOK)
// for news that is not a problem: new accounts, the contact form. Never throws and never waits long: an alert
// must not break the request that raised it.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { log } from './log';
import { BLUE, discordPost, ORANGE, RED } from './discord';

/**
 * title: put before the message in the post's title; click: a link added to the post;
 * key: what counts as the same problem (default: the message with its numbers taken out).
 */
export interface AlertOptions { title?: string; click?: string; key?: string }
export type AlertSender = (message: string, opts?: AlertOptions) => Promise<void>;

export const MAX_PER_DAY = 20;
export const DEDUPE_MS = 24 * 3600_000;

interface MailState { day: string; sent: number; storm: boolean; keys: Record<string, number> }

/** The Riyadh day (UTC+3, no daylight saving) of a time: the daily mail limit resets at midnight there. */
export const riyadhDay = (t: number) => new Date(t + 3 * 3600_000).toISOString().slice(0, 10);
export const alertKey = (message: string) => message.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().slice(0, 160);

export interface AlertPosterOptions {
  webhook: string | undefined;
  statePath?: string | null;
  doFetch?: typeof fetch;
  now?: () => number;
}

/** Posts alerts to Discord with the limits above; returns what it did (for the log and the tests). */
export function alertPoster(o: AlertPosterOptions): (message: string, opts?: AlertOptions) => Promise<'sent' | 'storm' | 'duplicate' | 'limit' | 'off' | 'failed'> {
  const webhook = o.webhook?.trim();
  const doFetch = o.doFetch ?? fetch;
  const now = o.now ?? Date.now;
  let state: MailState | null = null;
  const load = (): MailState => {
    if (state) return state;
    try {
      if (o.statePath) state = JSON.parse(readFileSync(o.statePath, 'utf8')) as MailState;
    } catch { /* no file yet, or a broken one: start again */ }
    if (!state || typeof state.day !== 'string' || typeof state.sent !== 'number' || typeof state.keys !== 'object') state = { day: '', sent: 0, storm: false, keys: {} };
    return state;
  };
  const save = () => {
    if (!o.statePath || !state) return;
    try {
      mkdirSync(path.dirname(o.statePath), { recursive: true });
      writeFileSync(o.statePath, JSON.stringify(state));
    } catch (e) { log.warn('alert state not saved', { err: e }); }
  };
  const send = (title: string, text: string, color: number) => discordPost(webhook!, { title, description: text, color }, { doFetch, now });
  return async (message, opts = {}) => {
    if (!webhook) return 'off';
    const t = now();
    const s = load();
    const day = riyadhDay(t);
    if (s.day !== day) { s.day = day; s.sent = 0; s.storm = false; }
    for (const [k, at] of Object.entries(s.keys)) if (t - at >= DEDUPE_MS) delete s.keys[k];
    const k = opts.key ?? alertKey(message);
    if (s.keys[k] !== undefined) return 'duplicate';
    if (s.sent >= MAX_PER_DAY) {
      if (s.storm) return 'limit';
      s.storm = true;
      save();
      try {
        await send(`Shawarma: alert storm, more than ${MAX_PER_DAY} alerts today`, `Shawarma raised more than ${MAX_PER_DAY} alerts today (Riyadh time). No more alert posts until midnight Riyadh. The newest:\n\n${message}\n\nAll of them are in the server log ("alert").`, ORANGE);
        return 'storm';
      } catch (e) { log.warn('alert post not delivered', { err: e }); return 'failed'; }
    }
    s.sent += 1;
    s.keys[k] = t;
    save();
    try {
      await send(`Shawarma: ${opts.title && opts.title !== 'Shawarma' ? `${opts.title}: ` : ''}${message.replace(/^Shawarma:\s*/, '')}`, `${message}${opts.click ? `\n\n${opts.click}` : ''}\n\n(Shawarma server alert. The same problem is not posted again for 24 hours.)`, RED);
      return 'sent';
    } catch (e) {
      // not delivered: the next alert about it may try again
      delete s.keys[k];
      s.sent -= 1;
      save();
      log.warn('alert post not delivered', { err: e });
      return 'failed';
    }
  };
}

let shared: ReturnType<typeof alertPoster> | null = null;
function envPoster(): ReturnType<typeof alertPoster> {
  if (!shared) {
    const cache = process.env.SHAWARMA_CACHE_DIR?.trim();
    const statePath = process.env.SHAWARMA_ALERT_MAIL_STATE?.trim() || (cache ? path.join(cache, 'alert-mail.json') : null);
    shared = alertPoster({ webhook: process.env.SHAWARMA_DISCORD_ALERTS_WEBHOOK, statePath });
  }
  return shared;
}

export function alertSender(post?: ReturnType<typeof alertPoster>): AlertSender {
  return async (message, opts = {}) => {
    log.warn('alert', { alert: message });
    try { await (post ?? envPoster())(message, opts); } catch (e) { log.warn('alert post not delivered', { err: e }); }
  };
}

/** A notice for the reports channel (news, not a problem). */
export type ReportSender = (title: string, text: string, opts?: { url?: string }) => Promise<void>;

/** Posts to the reports channel (SHAWARMA_DISCORD_REPORTS_WEBHOOK; unset: logged only). Never throws. */
export function reportSender(webhook?: string, doFetch?: typeof fetch): ReportSender {
  return async (title, text, opts = {}) => {
    const url = (webhook ?? process.env.SHAWARMA_DISCORD_REPORTS_WEBHOOK)?.trim();
    log.info('report', { report: title });
    if (!url) return;
    try { await discordPost(url, { title, description: text, color: BLUE, url: opts.url }, { doFetch }); } catch (e) { log.warn('report post not delivered', { err: e }); }
  };
}

/** A new account, to the reports channel: the sign-in method and a short hash of the id, never the address. Fire and forget. */
export function reportNewAccount(method: 'Google' | 'email code', userHash: string, send: ReportSender = reportSender()): void {
  void send('Shawarma: new account', `Signed up with ${method}. Account ${userHash}.`).catch(() => {});
}
