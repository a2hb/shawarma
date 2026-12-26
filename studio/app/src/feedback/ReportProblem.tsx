// The "Report this problem" link under an error (report.ts); the time in the report is when the error showed.
import { useMemo } from 'react';
import { reportProblemUrl } from './report';
import { t } from '../i18n';

export function ReportProblem({ error }: { error: string }) {
  const href = useMemo(() => reportProblemUrl(error), [error]);
  return <a className="report-problem" href={href} target="_blank" rel="noopener">{t('studio.report.link')}</a>;
}
