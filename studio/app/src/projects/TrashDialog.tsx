// The Trash: projects deleted from the list, with Restore and Delete forever. The rule, also on screen:
// trashed projects don't count toward the project limit, but their files count toward storage until they
// are deleted forever (hosted mode empties the trash after 30 days).
import { useEffect, useState } from 'react';
import type { ProjectSummary } from '@shawarma/shared';
import { deleteForever, listTrash, restoreProject, type TrashedProject } from './api';
import { Modal } from './Modal';
import { ReportProblem } from '../feedback/ReportProblem';
import { formatDate, formatNumber, t } from '../i18n';
import { appErrorText } from '../songs/pageError';

const size = (b: number) => (b < 1024 * 1024 ? `${formatNumber(Math.max(0, Math.round(b / 1024)))} KB` : `${formatNumber(b / 1024 / 1024, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`);

export function TrashDialog(props: { onClose(): void; onRestored(p: ProjectSummary): void; onNotice?(m: string): void }) {
  const [items, setItems] = useState<TrashedProject[] | null>(null);
  const [purgeDays, setPurgeDays] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [sure, setSure] = useState<string | null>(null);
  const load = () => listTrash().then((trash) => { setItems(trash.projects); setPurgeDays(trash.purgeDays); }).catch((e: unknown) => setError(appErrorText(e)));
  useEffect(() => { void load(); }, []);

  const act = async (uuid: string, fn: () => Promise<void>) => {
    setBusy(uuid); setError(null);
    try { await fn(); await load(); } catch (e) { setError(appErrorText(e)); } finally { setBusy(null); setSure(null); }
  };

  return (
    <Modal title={t('studio.sidebar.trash')} onClose={props.onClose} wide className="trash-dialog">
      {purgeDays ? <section className="modal-section"><p className="muted">{t('studio.trash.purge', { count: purgeDays })}</p></section> : null}
      <section className="modal-section">
        {items === null && !error && <p className="muted">{t('common.loading')}</p>}
        {items?.length === 0 && <p className="muted">{t('studio.trash.empty')}</p>}
        {!!items?.length && (
          <ul className="trash-list" aria-label={t('studio.trash.label')}>
            {items.map((p) => (
              <li key={p.uuid} className="trash-item">
                <div className="trash-what">
                  <strong>{p.name}</strong>
                  <span className="muted">
                    {t('studio.trash.deletedOn', { date: formatDate(new Date(p.trashedAt)) })}{p.bytes ? t('studio.trash.files', { size: size(p.bytes) }) : ''}
                    {p.daysLeft !== null && (p.daysLeft === 0 ? t('studio.trash.removedToday') : t('studio.trash.daysLeft', { count: p.daysLeft }))}
                  </span>
                </div>
                <div className="row">
                  <button className="btn btn-outline" disabled={busy !== null} aria-label={t('studio.trash.restoreNamed', { name: p.name })}
                    onClick={() => void act(p.uuid, async () => { const r = await restoreProject(p.uuid); props.onRestored(r); props.onNotice?.(t('studio.trash.restored', { name: r.name })); })}>{t('studio.app.draftRestore')}</button>
                  {sure === p.uuid
                    ? <button className="btn btn-danger" disabled={busy !== null} aria-label={t('studio.trash.reallyNamed', { name: p.name })}
                        onClick={() => void act(p.uuid, async () => { await deleteForever(p.uuid); props.onNotice?.(t('studio.trash.deleted', { name: p.name })); })}>{t('studio.trash.really')}</button>
                    : <button className="btn btn-ghost" disabled={busy !== null} aria-label={t('studio.trash.foreverNamed', { name: p.name })} onClick={() => setSure(p.uuid)}>{t('studio.trash.forever')}</button>}
                </div>
              </li>
            ))}
          </ul>
        )}
        {error && <div role="alert" className="err-text">{error} <ReportProblem error={error} /></div>}
      </section>
    </Modal>
  );
}
