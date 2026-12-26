// The usage card in the app's sidebar, above "Learn the code": the plan, how much is used, a bar, and when it comes
// back. Only the numbers the app already has: Free's free changes of the week (freeReplies) and a paid plan's share
// of the month (usedPercent, resetsAt). Pure, so tests can read it.
import type { BillingStatus } from './billingApi';
import { formatDate, lang, t } from '../i18n';
import { freeRenewal, topUpLeftLine } from './billingCopy';

/** From this share the bar takes the warning colour. */
export const USAGE_WARN = 80;

export interface Usage {
  plan: 'free' | 'pro' | 'studio';
  /** 0 to 100, whole. */
  pct: number;
  /** ok; warn from 80%; full: nothing left until it comes back. */
  level: 'ok' | 'warn' | 'full';
  /** "Free plan", "Pro plan". */
  name: string;
  /** "40% used". */
  used: string;
  /** "2 of 5 free changes used this week · back Mon"; full: when they come back. */
  line: string;
  /** Free: the way to Pro. */
  upgrade: boolean;
}

type Status = Pick<BillingStatus, 'plan' | 'ok' | 'usedPercent' | 'resetsAt' | 'trial' | 'trialEndsAt' | 'freeReplies' | 'changes' | 'topUpLeftChanges'>;
const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(Number.isFinite(n) ? n : 0)));
const levelOf = (pct: number, out: boolean): Usage['level'] => (out || pct >= 100 ? 'full' : pct >= USAGE_WARN ? 'warn' : 'ok');

/**
 * The card's words and numbers, or null when there is nothing to show (no status yet, or Free from a server that does
 * not send its free changes). `timeZone` is for tests.
 */
export function usageOf(s: Status | null | undefined, now: number = Date.now(), timeZone?: string): Usage | null {
  if (!s) return null;
  if (s.plan === 'free') {
    const f = s.freeReplies;
    if (!f || !(f.total > 0)) return null;
    const usedCount = Math.max(0, Math.min(f.total, f.total - f.left));
    const pct = clamp((usedCount / f.total) * 100);
    // the free changes are used and a top-up goes on: say what is left of it, not when the free ones come back
    const bought = f.left <= 0 ? topUpLeftLine(s) : null;
    if (bought) return { plan: 'free', pct, level: 'ok', name: t('account.usage.free'), used: t('account.usage.used', { pct }), line: bought, upgrade: true };
    const level = levelOf(pct, f.left <= 0);
    const at = freeRenewal(f, now);
    const line = level === 'full'
      ? t('account.billing.freeNext', { count: f.total, weekday: formatDate(at, { weekday: 'long', timeZone }), date: formatDate(at, { month: 'long', day: 'numeric', timeZone }) })
      : t('account.usage.freeLine', { used: usedCount, count: f.total, day: formatDate(at, { weekday: lang() === 'ar' ? 'long' : 'short', timeZone }) });
    return { plan: 'free', pct, level, name: t('account.usage.free'), used: t('account.usage.used', { pct }), line, upgrade: true };
  }
  // the server's count of the period's changes ("18 of 50"), when it sends one; its share is the percent then
  const c = s.changes && s.changes.total > 0 ? { used: Math.max(0, Math.min(s.changes.total, Math.round(s.changes.used))), total: Math.round(s.changes.total) } : null;
  const pct = c ? clamp((c.used / c.total) * 100) : clamp(s.usedPercent);
  const level = levelOf(pct, !s.ok);
  const endIso = s.trial ? s.trialEndsAt ?? s.resetsAt : s.resetsAt;
  const end = endIso ? new Date(endIso) : null;
  const day = end && Number.isFinite(end.getTime()) ? formatDate(end, { day: 'numeric', month: 'short', timeZone }) : null;
  const line = level === 'full'
    ? (day ? t('account.usage.backOn', { day }) : t('account.usage.backSoon'))
    : c && day ? t(s.trial ? 'account.usage.trialCount' : 'account.usage.monthCount', { used: c.used, count: c.total, day })
      : day ? t(s.trial ? 'account.usage.trialLine' : 'account.usage.monthLine', { day }) : t(s.trial ? 'account.allowance.trialLabel' : 'account.allowance.monthLabel');
  return { plan: s.plan, pct, level, name: t(s.plan === 'studio' ? 'account.usage.studio' : 'account.usage.pro'), used: t('account.usage.used', { pct }), line, upgrade: false };
}
