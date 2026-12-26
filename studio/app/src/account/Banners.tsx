// One-line notices over the app (hosted mode): a failed payment, a trial about to be charged or comped Pro
// about to end (billingLine), a named test's banner (testBanner), and Terms/Privacy updated since this person last accepted them (dismiss = accepted).
import { useEffect, useState } from 'react';
import { acknowledgeLegal } from './accountApi';
import type { BillingStatus } from './billingApi';
import { billingLine, testBanner } from './billingCopy';
import { noteTestBanner } from './TestAsk';
import { href, t } from '../i18n';
import { rich } from '../i18n/rich';
import { appErrorText } from '../songs/pageError';

export function BillingBanner(props: { billing: BillingStatus | null; onManageBilling(): Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  const line = props.billing ? billingLine(props.billing) : null;
  // a named test: its quiet banner on every day of the test, with the end date and the price after it
  const test = testBanner(props.billing);
  const inTest = Boolean(test);
  useEffect(() => { if (inTest) noteTestBanner(); }, [inTest]);
  if (test && !line?.banner) {
    return <div className="app-banner test-banner" role="status" data-testid="test-banner"><span><strong><bdi>{test.name}</bdi>.</strong> {test.text}</span></div>;
  }
  if (!line?.banner) return null;
  return (
    <div className={`app-banner${line.tone === 'alert' ? ' alert' : ''}`} role={line.tone === 'alert' ? 'alert' : 'status'}>
      <span>{error ?? line.text}</span>
      {line.action && <button className="btn btn-outline" onClick={() => void props.onManageBilling().catch((e) => setError(appErrorText(e)))}>{line.action}</button>}
    </div>
  );
}

export function LegalBanner(props: { changed: ('terms' | 'privacy')[] }) {
  const [shown, setShown] = useState(props.changed.length > 0);
  if (!shown) return null;
  return (
    <div className="app-banner" role="status">
      <span>
        {rich(props.changed.includes('terms') ? (props.changed.includes('privacy') ? 'account.legal.both' : 'account.legal.terms') : 'account.legal.privacy', {
          terms: (c) => <a href={href('/terms')} target="_blank" rel="noopener">{c}</a>,
          privacy: (c) => <a href={href('/privacy')} target="_blank" rel="noopener">{c}</a>,
        })}
      </span>
      <button className="btn btn-ghost" aria-label={t('account.dismiss')} onClick={() => { setShown(false); void acknowledgeLegal().catch(() => {}); }}>{t('account.legal.gotIt')}</button>
    </div>
  );
}
