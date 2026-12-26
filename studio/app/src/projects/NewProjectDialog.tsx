import { useState } from 'react';
import { Modal } from './Modal';
import { templatesFor } from './templates';
import { importName } from './importName';
import { ReportProblem } from '../feedback/ReportProblem';
import { formatNumber, lang, t } from '../i18n';
import { appErrorText } from '../songs/pageError';

export type NewProjectMode = 'template' | 'import';

/** Largest song file accepted by Import (a song is text; anything bigger is not one). */
const MAX_IMPORT_BYTES = 1024 * 1024;

/**
 * New project: a name plus a starting point, either one of the templates or imported code (a .js or
 * .strudel file). `onCreate` throws to show its error in the dialog.
 */
export function NewProjectDialog(props: { initialMode?: NewProjectMode; onCreate(name: string, code: string): Promise<void>; onClose(): void }) {
  const [mode, setMode] = useState<NewProjectMode>(props.initialMode ?? 'template');
  const [name, setName] = useState('');
  const TEMPLATES = templatesFor(lang());
  const [template, setTemplate] = useState(TEMPLATES[0].id);
  const [file, setFile] = useState<{ name: string; code: string } | null>(null);
  const [error, setError] = useState('');
  const [failed, setFailed] = useState(false);   // the error came from saving, not from checking the fields
  const [busy, setBusy] = useState(false);

  const pickFile = async (f: File | undefined) => {
    setError('');
    if (!f) return;
    if (f.size > MAX_IMPORT_BYTES) { setError(t('studio.newProject.tooBig', { name: f.name, mb: formatNumber(f.size / 1e6, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) })); return; }
    const code = await f.text();
    if (!code.trim()) { setError(t('studio.newProject.empty', { name: f.name })); return; }
    setFile({ name: f.name, code });
  };

  const submit = async () => {
    setError(''); setFailed(false);
    let code: string;
    let fallbackName: string;
    if (mode === 'template') {
      const tpl = TEMPLATES.find((x) => x.id === template) ?? TEMPLATES[0];
      code = tpl.code;
      fallbackName = tpl.name;
    } else if (file) {
      code = file.code;
      fallbackName = importName(file.name);
    } else {
      return;
    }
    const finalName = name.trim() || fallbackName;
    if (!/[\p{L}\p{N}]/u.test(finalName)) { setError(t('studio.newProject.needsLetter')); return; }
    setBusy(true);
    try {
      await props.onCreate(finalName.slice(0, 100), code);
    } catch (e) {
      setError(appErrorText(e)); setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const ready = mode === 'template' || Boolean(file);
  return (
    <Modal title={t('studio.sidebar.newTrack')} onClose={props.onClose} wide>
      <form className="new-project-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <label className="field">
          <span>{t('studio.albums.name')}</span>
          <input type="text" value={name} maxLength={100} autoFocus placeholder={mode === 'template' ? (TEMPLATES.find((x) => x.id === template)?.name ?? '') : file ? importName(file.name) : t('studio.newProject.imported')}
            onChange={(e) => setName(e.target.value)} aria-label={t('studio.newProject.projectName')} />
        </label>

        <div className="segmented" role="tablist" aria-label={t('studio.newProject.startFrom')}>
          <button type="button" role="tab" aria-selected={mode === 'template'} className={mode === 'template' ? 'active' : ''} onClick={() => { setMode('template'); setError(''); }}>{t('studio.newProject.template')}</button>
          <button type="button" role="tab" aria-selected={mode === 'import'} className={mode === 'import' ? 'active' : ''} onClick={() => { setMode('import'); setError(''); }}>{t('studio.newProject.import')}</button>
        </div>

        {mode === 'template' ? (
          <div className="template-list" role="radiogroup" aria-label={t('studio.newProject.template')}>
            {TEMPLATES.map((tpl) => (
              <label key={tpl.id} className={`template${tpl.id === template ? ' selected' : ''}`}>
                <input type="radio" name="template" value={tpl.id} checked={tpl.id === template} onChange={() => setTemplate(tpl.id)} />
                <span className="template-name">{tpl.name}</span>
                <span className="template-desc">{tpl.sound}</span>
              </label>
            ))}
          </div>
        ) : (
          <div className="import-box">
            <div className="row import-file">
              <label className="btn">
                {t('studio.newProject.chooseFile')}
                <input type="file" accept=".js,.strudel,.txt,text/javascript,text/plain" className="visually-hidden" aria-label={t('studio.newProject.trackFile')}
                  onChange={(e) => void pickFile(e.target.files?.[0])} />
              </label>
              {file && (
                <span className="pill" title={file.name}>
                  {file.name}
                  <button type="button" className="chip-x" aria-label={t('studio.newProject.removeFile', { name: file.name })} onClick={() => setFile(null)}>×</button>
                </span>
              )}
            </div>
          </div>
        )}

        {error && <div role="alert" className="err-text">{error}{failed && <> <ReportProblem error={error} /></>}</div>}
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={props.onClose}>{t('studio.cancel')}</button>
          <button type="submit" className="btn btn-primary" disabled={busy || !ready} aria-busy={busy}>{t('studio.newProject.create')}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Rename: one field, saved on Enter. `onRename` throws to show its error in the dialog. */
export function RenameDialog(props: { current: string; onRename(name: string): Promise<void>; onClose(): void }) {
  const [name, setName] = useState(props.current);
  const [error, setError] = useState('');
  const [failed, setFailed] = useState(false);   // the error came from saving, not from checking the fields
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const n = name.trim();
    setFailed(false);
    if (!n) { setError(t('studio.newProject.nameLength')); return; }
    if (n === props.current) { props.onClose(); return; }
    setBusy(true);
    try { await props.onRename(n); } catch (e) { setError(appErrorText(e)); setFailed(true); } finally { setBusy(false); }
  };
  return (
    <Modal title={t('studio.newProject.renameTitle')} onClose={props.onClose}>
      <form className="new-project-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <label className="field">
          <span>{t('studio.albums.name')}</span>
          <input type="text" value={name} maxLength={100} autoFocus aria-label={t('studio.newProject.projectName')}
            onFocus={(e) => e.currentTarget.select()} onChange={(e) => { setName(e.target.value); setError(''); }} />
        </label>
        {error && <div role="alert" className="err-text">{error}{failed && <> <ReportProblem error={error} /></>}</div>}
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={props.onClose}>{t('studio.cancel')}</button>
          <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()}>{t('studio.rename')}</button>
        </div>
      </form>
    </Modal>
  );
}
