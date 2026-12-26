import type { InspectReport, IssueKind } from '@shawarma/shared';
import { t, type MessageKey } from '../i18n';

/** What each check problem means, in a few plain words (the full message is the badge's tooltip). */
const KIND_LABEL: Record<IssueKind, MessageKey> = {
  eval_error: 'studio.checks.evalError',
  shadowed_name: 'studio.checks.shadowedName',
  no_events: 'studio.checks.noEvents',
  empty_section: 'studio.checks.emptySection',
  missing_note: 'studio.checks.missingNote',
  unknown_sound: 'studio.checks.unknownSound',
  truncated: 'studio.checks.truncated',
  multiple_arrange: 'studio.checks.multipleArrange',
  harmony_drift: 'studio.checks.harmonyDrift',
  clash: 'studio.checks.clash',
  flam: 'studio.checks.flam',
  unplayed: 'studio.checks.unplayed',
};

export function CheckBadges({ report, offline }: { report: InspectReport | null; offline: boolean }) {
  if (offline) return <span className="badge warn">{t('studio.checks.offline')}</span>;
  if (!report) return <span className="badge">{t('studio.checks.checking')}</span>;
  if (report.issues.length === 0) return <span className="badge ok" title={t('studio.checks.passTitle')}>✓<span className="badge-text">{t('studio.checks.pass')}</span></span>;
  return (
    <span className="badges">
      {report.issues.map((i, k) => (
        <span key={k} className={`badge ${i.kind === 'eval_error' ? 'err' : 'warn'}`} title={i.message}>⚠ {KIND_LABEL[i.kind] ? t(KIND_LABEL[i.kind]) : i.kind.replace('_', ' ')}</span>
      ))}
    </span>
  );
}
