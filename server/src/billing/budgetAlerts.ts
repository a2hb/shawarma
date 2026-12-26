// Operator alerts about the daily AI budgets that billing raises itself: an early warning when a budget reaches 80%
// of today's amount, and the comped-Pro budget being spent. (The 100% alerts for everyone not paying, the trial and
// the free replies are raised where the chat is refused, http/routes.ts.) Each alert is sent at most once per
// budget, level and UTC day, as an alert email (alerts.ts).
import { alertSender, type AlertSender } from '../alerts';

export type AlertPool = 'global' | 'trial' | 'taste' | 'comp' | 'visitor';

/** The share of a day's budget that raises the early warning. */
export const EARLY_WARNING_SHARE = 0.8;

const NAMES: Record<AlertPool, string> = {
  global: 'everyone not paying',
  trial: 'the trial',
  taste: "Free's free replies",
  comp: 'free Pro (comped by the operator)',
  visitor: 'visitors without an account',
};

let sender: AlertSender | null = null;
const sent = new Set<string>();

/** Tests: where the alerts go (null: back to the alert email). Also forgets which were sent. */
export function setBudgetAlertSender(s: AlertSender | null): void {
  sender = s;
  sent.clear();
}

function once(key: string, message: string): void {
  if (sent.has(key)) return;
  sent.add(key);
  if (sent.size > 500) sent.clear();
  void (sender ?? (sender = alertSender()))(message);
}

const day = (at: Date) => at.toISOString().slice(0, 10);
const usd = (n: number) => `$${n.toFixed(2)}`;

/** The early warning, once `spentUsd` reaches 80% of today's `capUsd` (nothing for a $0 budget). */
export function warnBudgetNear(pool: AlertPool, spentUsd: number, capUsd: number, at: Date): void {
  if (!(capUsd > 0) || spentUsd < capUsd * EARLY_WARNING_SHARE) return;
  once(`${pool}/80/${day(at)}`,
    `AI budget for ${NAMES[pool]} is at 80% for ${day(at)} (${usd(spentUsd)} of ${usd(capUsd)}). It pauses at 100% until midnight UTC. Add extra money in Admin, AI spending: /admin/ai-spending`);
}

/** The comped-Pro budget is spent for today. */
export function warnCompCap(at: Date): void {
  once(`comp/100/${day(at)}`,
    `AI budget for ${NAMES.comp} is spent for ${day(at)}; their chat is paused until midnight UTC, paying Pro is not affected. Raise it in Admin, Settings, Budgets (Free Pro) if it should be higher: /admin/settings`);
}

/** A named test's daily pool (billing/spend.ts) is at 80% of today's amount: once per test and UTC day. */
export function warnTestNear(testId: string, spentUsd: number, capUsd: number, at: Date): void {
  if (!(capUsd > 0) || spentUsd < capUsd * EARLY_WARNING_SHARE) return;
  once(`test:${testId}/80/${day(at)}`,
    `AI budget for a named test is at 80% for ${day(at)} (${usd(spentUsd)} of ${usd(capUsd)}). Its members' chat pauses at 100% until midnight UTC. See Admin, Free Pro: /admin/free-pro`);
}

/** A named test's daily pool is spent for today. */
export function warnTestCap(testId: string, at: Date): void {
  once(`test:${testId}/100/${day(at)}`,
    `AI budget for a named test is spent for ${day(at)}; its members' chat is paused until midnight UTC, nobody else is affected. Raise it in Admin, Settings, Budgets (Each named test) if it should be higher: /admin/settings. See Admin, Free Pro: /admin/free-pro`);
}

/** The named tests' members are paused by the day's backstop: what everyone not paying spent today, with the tests' own spend, reached it. */
export function warnTestBackstop(spentUsd: number, capUsd: number, at: Date): void {
  once(`test-backstop/100/${day(at)}`,
    `The named tests' members are paused until midnight UTC: today's AI spend of everyone not paying, counted with the tests' own (${usd(spentUsd)}), reached the day's budget (${usd(capUsd)}). Free accounts are not affected by the tests' spend. Add extra money in Admin, AI spending: /admin/ai-spending`);
}
