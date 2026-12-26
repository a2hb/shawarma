// The usage card in the sidebar, above "Learn the code", and its small ring when the sidebar is folded (account/usage.ts
// has the numbers and the words). Tokens only (account.css .usage-*).
import { t } from '../i18n';
import type { Usage } from './usage';
import './account.css';

export function UsageCard({ usage, onUpgrade }: { usage: Usage; onUpgrade?: () => void }) {
  return (
    <section className="usage-card" data-level={usage.level} aria-label={t('account.usage.label')}>
      <div className="usage-head">
        <span className="usage-plan">{usage.name}</span>
        <span className="usage-used">{usage.used}</span>
      </div>
      <div className="usage-bar" role="meter" aria-label={usage.name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={usage.pct} aria-valuetext={usage.used}>
        <span className="usage-fill" style={{ inlineSize: `${usage.pct}%` }} />
      </div>
      <p className="usage-line" role={usage.level === 'full' ? 'status' : undefined}>{usage.line}</p>
      {usage.upgrade && onUpgrade && <button type="button" className="usage-pro" onClick={onUpgrade}>{t('account.usage.getPro')}</button>}
    </section>
  );
}

/** The folded rail's ring: the same share, as a circle. Its words are for screen readers (and a tooltip). */
export function UsageRing({ usage }: { usage: Usage }) {
  const label = t('account.usage.ring', { plan: usage.name, used: usage.used });
  return (
    <span className="usage-ring" data-level={usage.level} role="img" aria-label={label} title={label}>
      <svg viewBox="0 0 36 36" aria-hidden="true">
        <circle className="usage-ring-track" cx="18" cy="18" r="15" pathLength="100" />
        <circle className="usage-ring-fill" cx="18" cy="18" r="15" pathLength="100" strokeDasharray={`${usage.pct} 100`} />
      </svg>
    </span>
  );
}
