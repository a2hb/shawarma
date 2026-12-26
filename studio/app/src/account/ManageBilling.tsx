import { useEffect, useState } from 'react';
import { openPortal } from './billingApi';
import './account.css';
import { t } from '../i18n';
import { appErrorText } from '../songs/pageError';

/**
 * /billing/manage, the "Manage billing" link in Shawarma's emails: opens the payment service's customer
 * portal for the signed-in person (signed out, Root signs them in first and comes back here).
 */
export function ManageBilling(props: { onContinue(): void; open?: () => Promise<{ url: string }>; go?: (url: string) => void }) {
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    (props.open ?? openPortal)()
      .then(({ url }) => (props.go ?? ((u) => window.location.assign(u)))(url))
      .catch((e: unknown) => setError(appErrorText(e)));
  }, []);
  return (
    <main className="billing-success">
      <div className="billing-success-card" role="status" aria-live="polite">
        {error === null ? <h1>{t('account.openingBilling')}</h1> : <>
          <h1>{t('account.manage.failed')}</h1>
          <p>{error}</p>
          <button type="button" className="btn btn-primary" onClick={props.onContinue}>{t('account.backToTracks')}</button>
        </>}
      </div>
    </main>
  );
}
