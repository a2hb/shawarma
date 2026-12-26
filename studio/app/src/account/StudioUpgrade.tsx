import { useEffect, useState } from 'react';
import { getBillingStatus, openPortal, type BillingStatus } from './billingApi';
import { UpgradeDialog } from './UpgradeDialog';
import { ReportProblem } from '../feedback/ReportProblem';
import './account.css';
import { t } from '../i18n';
import { appErrorText } from '../songs/pageError';

/**
 * /billing/studio, /pricing's "Get Studio" (signed out, Root signs in first and comes back here). Free (or Pro
 * given by an operator): Studio's checkout, monthly or yearly. Paid Pro: the plan changes in Manage billing,
 * where the payment service charges only the difference. Already on Studio: says so.
 */
/** What /billing/studio offers someone: Studio's checkout, Manage billing (paid Pro), or nothing (already on Studio). */
export function studioStep(s: BillingStatus): 'checkout' | 'portal' | 'already' {
  if (s.plan === 'studio') return 'already';
  return s.canStudio || s.plan === 'free' ? 'checkout' : 'portal';
}

export function StudioUpgrade(props: { onContinue(): void; status?: () => Promise<BillingStatus>; initial?: BillingStatus; portal?: () => Promise<{ url: string }>; go?: (url: string) => void }) {
  const [s, setS] = useState<BillingStatus | null>(props.initial ?? null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = props.go ?? ((u: string) => window.location.assign(u));
  useEffect(() => { if (!props.initial) (props.status ?? getBillingStatus)().then(setS, (e: unknown) => setError(appErrorText(e))); }, []);

  if (s && studioStep(s) === 'checkout') {
    return (
      <main className="billing-success">
        <UpgradeDialog plan="studio" trialDays={s.trialDays} trialUsed={s.trialUsed} prices={s.prices} studioPrices={s.planPrices?.studio}
          canStudio canPro={s.plan === 'free'} onClose={props.onContinue} go={go}
          local={s.local} onPriceChanged={() => { void (props.status ?? getBillingStatus)().then(setS, () => {}); }} />
      </main>
    );
  }
  const manage = async () => {
    setBusy(true);
    try { go((await (props.portal ?? openPortal)()).url); } catch (e) { setError(appErrorText(e)); setBusy(false); }
  };
  return (
    <main className="billing-success">
      <div className="billing-success-card" role="status" aria-live="polite">
        {!s && !error && <h1>{t('common.loading')}</h1>}
        {s?.plan === 'studio' && <h1>{t('account.studio.already')}</h1>}
        {s && s.plan === 'pro' && <>
          <h1>{t('account.menu.toStudio')}</h1>
          <p>{t('account.studio.onPro')}</p>
        </>}
        {error && <p role="alert" className="err-text">{error} <ReportProblem error={error} /></p>}
        <div className="row">
          {s?.plan === 'pro' && <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void manage()}>{busy ? t('account.openingBilling') : t('account.manageBilling')}</button>}
          <button type="button" className={`btn ${s?.plan === 'pro' ? 'btn-outline' : 'btn-primary'}`} onClick={props.onContinue}>{t('account.backToTracks')}</button>
        </div>
      </div>
    </main>
  );
}
