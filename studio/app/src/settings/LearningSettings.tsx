import { useEffect, useState } from 'react';
import { forgetDecision, forgetLearning, getLearning, listDecisions, setLearning, type Learning, type RememberedDecision } from '../api';
import { t, type MessageKey } from '../i18n';
import { appErrorText } from '../songs/pageError';

const OUTCOME: Record<string, MessageKey> = { accepted: 'studio.learning.kept', partial: 'studio.learning.partly', rejected: 'studio.learning.turnedDown', reverted: 'studio.learning.undone' };

/** Hidden when the server has no example search to keep them in. */
export function LearningSettings() {
  const [l, setL] = useState<Learning | null>(null);
  const [list, setList] = useState<RememberedDecision[] | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { getLearning().then(setL).catch(() => setL(null)); }, []);
  if (!l?.available) return null;

  const act = async (f: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await f(); } catch (e) { setError(appErrorText(e)); } finally { setBusy(false); }
  };
  const toggle = (enabled: boolean) => act(async () => { await setLearning(enabled); setL({ ...l, enabled }); });
  const show = () => act(async () => setList(list ? null : await listDecisions()));
  const forgetOne = (d: RememberedDecision) => act(async () => {
    await forgetDecision(d.id);
    setList((x) => x?.filter((y) => y.id !== d.id) ?? null);
    setL({ ...l, remembered: Math.max(0, l.remembered - 1) });
  });
  const forgetAll = () => {
    if (!confirm) { setConfirm(true); return; }
    void act(async () => { await forgetLearning(); setL({ ...l, remembered: 0 }); setList(null); setConfirm(false); });
  };

  return (
    <section className="modal-section">
      <h3>{t('studio.learning.title')}</h3>
      <label className="switch-row settings-check">
        <span>{t('studio.learning.toggle')}</span>
        <input type="checkbox" switch="" role="switch" checked={l.enabled} disabled={busy} onChange={(e) => void toggle(e.target.checked)} />
      </label>
      <div className="row learning-row">
        <span className="muted">{t('studio.learning.remembered', { count: l.remembered })}</span>
        {l.remembered > 0 && <button className="btn btn-ghost" disabled={busy} aria-expanded={Boolean(list)} onClick={() => void show()}>{list ? t('studio.settings.hide') : t('studio.learning.see')}</button>}
      </div>
      {list && (
        <ul className="learning-list" aria-label={t('studio.learning.list')}>
          {list.map((d) => (
            <li key={d.id}>
              <div className="learning-item">
                <span className="learning-request">{t('common.quoted', { text: d.request || t('studio.learning.aChange') })}</span>
                <span className="muted">{t(OUTCOME[d.outcome] ?? 'studio.learning.kept')}{d.song ? ` · ${d.song}` : ''}{d.reason ? ` · ${d.reason}` : ''}</span>
              </div>
              <button className="btn btn-ghost" disabled={busy} aria-label={t('studio.learning.forgetNamed', { request: d.request })} onClick={() => void forgetOne(d)}>{t('studio.learning.forget')}</button>
            </li>
          ))}
        </ul>
      )}
      {list && l.remembered > 0 && (
        <div className="row">
          <button className={`btn${confirm ? ' btn-outline danger' : ''}`} disabled={busy} onClick={forgetAll}>{confirm ? t('studio.learning.forgetAllSure') : t('studio.learning.forgetAll')}</button>
          {confirm && <button className="btn btn-ghost" disabled={busy} onClick={() => setConfirm(false)}>{t('studio.learning.keepThem')}</button>}
        </div>
      )}
      {error && <div role="status" className="err-text">{error}</div>}
    </section>
  );
}
