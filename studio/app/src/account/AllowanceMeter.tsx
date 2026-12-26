import { useCallback, useEffect, useState } from 'react';
import { allowanceOut, formatDay, getBillingStatus, type BillingStatus } from './billingApi';
import './account.css';
import { formatDate, t } from '../i18n';
import { appErrorText } from '../songs/pageError';

/** Loads /api/billing/status; call `refresh` after a chat reply to update the meter. */
export function useBillingStatus(): { status: BillingStatus | null; error: string | null; refresh(): void } {
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(() => {
    getBillingStatus().then((s) => { setStatus(s); setError(null); }).catch((e: unknown) => setError(appErrorText(e)));
  }, []);
  useEffect(refresh, [refresh]);
  return { status, error, refresh };
}

/**
 * Pro's assistant use as a share of the allowance ("62% of this month's allowance used") and when it resets;
 * once it is used up, the server's message. On the trial the share is of the trial's allowance, and the
 * day it ends is in the billing line next to it, so the meter does not repeat it. Free has no allowance.
 */
export function AllowanceMeter(props: { status: BillingStatus }) {
  const s = props.status;
  if (s.plan === 'free') return null;
  const pct = Math.max(0, Math.min(100, Math.round(s.usedPercent)));
  const level = !s.ok ? ' out' : pct >= 80 ? ' high' : '';
  const trial = s.trial;
  // one way to say it everywhere: the count the sidebar's card shows (usage.ts), when the server sends one
  const end = trial ? s.trialEndsAt ?? s.resetsAt : s.resetsAt;
  const count = s.changes && s.changes.total > 0 && end
    ? t(trial ? 'account.usage.trialCount' : 'account.usage.monthCount', { used: Math.max(0, Math.min(s.changes.total, Math.round(s.changes.used))), count: Math.round(s.changes.total), day: formatDate(new Date(end), { day: 'numeric', month: 'short' }) })
    : null;
  return (
    <div className={`allowance${level}`}>
      <span className="allowance-used">{count ?? t(trial ? 'account.allowance.trialUsed' : 'account.allowance.monthUsed', { pct })}</span>
      <div className="allowance-bar" role="meter" aria-label={t(trial ? 'account.allowance.trialLabel' : 'account.allowance.monthLabel')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
        <div className="allowance-fill" style={{ width: `${pct}%` }} />
      </div>
      {!s.ok
        ? <span className="allowance-message" role="status">{allowanceOut(s) ?? s.message ?? t('account.allowance.out', { day: formatDay(s.resetsAt) })}</span>
        : !s.trial && !count && <span>{t('account.allowance.resets', { day: formatDay(s.resetsAt) })}</span>}
    </div>
  );
}
