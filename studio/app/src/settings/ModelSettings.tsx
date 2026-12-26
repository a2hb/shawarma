import { useEffect, useState } from 'react';
import { getAiModel, setAiModel, type AiModel } from '../api';
import { t } from '../i18n';
import { appErrorText } from '../songs/pageError';

/**
 * Hosted: "Always use the best model" (paid Pro only). Shawarma otherwise picks a model per request
 * (server/src/ai/router.ts): a fast one for small changes, the most capable one for arrangements and
 * whenever a reply misses.
 */
export function ModelSettings() {
  const [m, setM] = useState<AiModel | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { getAiModel().then(setM).catch(() => setM(null)); }, []);
  if (!m) return null;

  const toggle = async (alwaysBest: boolean) => {
    // the switch moves at once; it goes back if the server refuses
    const before = m;
    setM({ ...m, alwaysBest }); setBusy(true); setError(null);
    try { setM(await setAiModel(alwaysBest)); }
    catch (e) { setM(before); setError(appErrorText(e)); }
    finally { setBusy(false); }
  };

  return (
    <section className="modal-section">
      <h3>{t('studio.settings.model')}</h3>
      <label className="switch-row settings-check">
        <span>{t('studio.settings.bestModel')}</span>
        <input type="checkbox" switch="" role="switch" checked={m.alwaysBest} disabled={busy || !m.available} onChange={(e) => void toggle(e.target.checked)} />
      </label>
      <p className="muted">{m.available ? t('studio.settings.bestModelHint') : t('studio.settings.paidPro')}</p>
      {error && <div role="status" className="err-text">{error}</div>}
    </section>
  );
}
