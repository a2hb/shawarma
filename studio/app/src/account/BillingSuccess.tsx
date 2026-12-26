import { useEffect, useState } from 'react';
import { Mark } from '../brand/Mark';
import { formatDay, getBillingStatus, waitForPro, type WaitOptions } from './billingApi';
import './account.css';
import { t } from '../i18n';

type Phase = 'waiting' | 'pro' | 'studio' | 'trial' | 'timeout';

/**
 * The page Polar sends people back to (/billing/success?checkout_id=...). Payment is confirmed by
 * Polar's webhook, so this polls the plan for about 30 seconds until it shows Pro (or Pro's trial).
 */
export function BillingSuccess(props: { onContinue(): void; wait?: WaitOptions }) {
  const [phase, setPhase] = useState<Phase>('waiting');
  const [trialEnd, setTrialEnd] = useState<string | null>(null);

  useEffect(() => {
    const ac = new AbortController();
    void waitForPro({ timeoutMs: 30_000, ...props.wait, signal: ac.signal }).then(async (r) => {
      if (r === 'aborted') return;
      // the trial's end date, for "you won't be charged until …"
      if (r === 'trial') await (props.wait?.getStatus ?? getBillingStatus)().then((s) => setTrialEnd(s.trialEndsAt)).catch(() => {});
      setPhase(r);
    });
    return () => ac.abort();
  }, []);

  return (
    <main className="billing-success">
      <div className="billing-success-card" role="status" aria-live="polite">
        <span className="wordmark billing-success-mark"><Mark size={26} />Shawarma</span>
        {phase === 'waiting' && <>
          <h1>{t('account.success.confirming')}</h1>
          <p>{t('account.success.fewSeconds')}</p>
        </>}
        {phase === 'trial' && <>
          <h1>{t('account.success.trialStarted')}</h1>
          <p>{t('account.success.trialNext')}{trialEnd ? t('account.success.firstCharge', { day: formatDay(trialEnd) }) : ''}</p>
          <button type="button" className="btn btn-primary" onClick={props.onContinue}>{t('account.backToTracks')}</button>
        </>}
        {(phase === 'pro' || phase === 'studio') && <>
          <h1>{t(phase === 'studio' ? 'account.success.onStudio' : 'account.success.onPro')}</h1>
          <p>{t('account.success.thanks')}</p>
          <button type="button" className="btn btn-primary" onClick={props.onContinue}>{t('account.backToTracks')}</button>
        </>}
        {phase === 'timeout' && <>
          <h1>{t('account.success.notYet')}</h1>
          <p>{t('account.success.refreshHint')}</p>
          <div className="row">
            <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>{t('account.success.refresh')}</button>
            <button type="button" className="btn btn-outline" onClick={props.onContinue}>{t('account.backToTracks')}</button>
          </div>
        </>}
      </div>
    </main>
  );
}
