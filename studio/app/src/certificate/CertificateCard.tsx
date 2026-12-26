// Downloads' third card (hosted): this track's rights certificate. Get one after the first download, open its public
// page, save it as text, and choose whether the public name is on it (off until the maker turns it on).
import { useCallback, useEffect, useState } from 'react';
import { certificatePath } from '@shawarma/shared';
import { lang, t } from '../i18n';
import { appErrorText } from '../songs/pageError';
import { saveLink } from '../export/partsApi';
import { certificateFile, getTrackCertificate, makeTrackCertificate, showMakerName, type CertificateCardView } from './api';
import '../export/partsPack.css';
import './certificate.css';

export function CertificateCard({ projectId, refreshKey }: { projectId: string; refreshKey: number }) {
  const [view, setView] = useState<CertificateCardView | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    setView(null); setError('');
    // a server from before the certificates has none: no card
    getTrackCertificate(projectId).then((v) => { if (live) setView(v); }, () => {});
    return () => { live = false; };
  }, [projectId, refreshKey]);
  const run = useCallback(async (f: () => Promise<CertificateCardView>) => {
    setBusy(true); setError('');
    try { setView(await f()); } catch (e) { setError(appErrorText(e)); } finally { setBusy(false); }
  }, []);
  return view && <CertificateCardBody view={view} error={error} busy={busy} onGet={() => void run(() => makeTrackCertificate(projectId))} onShowName={(on) => void run(() => showMakerName(projectId, on))} />;
}

export function CertificateCardBody({ view, error, busy, onGet, onShowName }: { view: CertificateCardView; error: string; busy: boolean; onGet(): void; onShowName(on: boolean): void }) {
  const c = view.certificate;
  return (
    <section className="parts-card cert-card" aria-labelledby="cert-card-title">
      <div className="parts-head">
        <div className="parts-intro">
          <h3 id="cert-card-title">{t('studio.certificate.title')}</h3>
          <p className="muted">{t('studio.certificate.what')}</p>
        </div>
        {!(c && view.current) && <button type="button" className={`btn ${c ? 'btn-outline' : 'btn-primary'} parts-main`} disabled={busy} aria-busy={busy} onClick={onGet}>{t(c ? 'studio.certificate.again' : 'studio.certificate.get')}</button>}
      </div>
      {c && (
        <>
          <dl className="game-list">
            <div className="game-row"><dt>{t('studio.certificate.number')}</dt><dd><bdi dir="ltr">{c.id}</bdi></dd></div>
          </dl>
          {!view.current && <p className="muted parts-note">{t('studio.certificate.older')}</p>}
          <label className="switch-row cert-name">
            <span>{t('studio.certificate.name')}<small>{c.showName && c.maker ? <bdi>{c.maker}</bdi> : t('studio.certificate.nameHint')}</small></span>
            <input type="checkbox" switch="" role="switch" checked={c.showName} disabled={busy} onChange={(e) => onShowName(e.target.checked)} />
          </label>
          <div className="game-more">
            <a className="btn btn-outline" href={certificatePath(c.id, lang())} target="_blank" rel="noopener">{t('studio.certificate.open')}</a>
            <button type="button" className="btn btn-ghost" onClick={() => saveLink(certificateFile(c.id), `certificate-${c.id}.txt`)}>{t('studio.certificate.save')}</button>
          </div>
        </>
      )}
      {error && <p role="alert" className="err-text parts-note">{error}</p>}
    </section>
  );
}
