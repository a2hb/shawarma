import { DEFAULT_PREFS, FONT_SIZES, editorPrefs, useEditorPrefs, type EditorPrefs } from '../editor/prefs';
import { t } from '../i18n';
import { rich } from '../i18n/rich';

/** Editor preferences: saved in this browser and applied as you change them. */
export function EditorSettings() {
  const p = useEditorPrefs();
  const set = (patch: Partial<EditorPrefs>) => editorPrefs.set(patch);
  const toggle = (key: 'lineNumbers' | 'lineWrap' | 'autocomplete' | 'hoverDocs' | 'patternHighlight', label: string, hint?: string) => (
    <label className="switch-row settings-check">
      <span>{label}{hint && <span className="muted"> {hint}</span>}</span>
      <input type="checkbox" switch="" role="switch" checked={p[key]} onChange={(e) => set({ [key]: e.target.checked })} />
    </label>
  );
  const isDefault = (Object.keys(DEFAULT_PREFS) as (keyof EditorPrefs)[]).every((k) => p[k] === DEFAULT_PREFS[k]);

  return (
    <div className="settings-grid">
      <div className="settings-field">
        <label htmlFor="editor-font-size" className="settings-label">{t('studio.editorSettings.fontSize')}</label>
        <div className="row">
          <button type="button" className="btn btn-icon" aria-label={t('studio.editorSettings.smaller')} disabled={p.fontSize <= FONT_SIZES.min} onClick={() => set({ fontSize: Math.round(p.fontSize) - 1 })}>−</button>
          <input id="editor-font-size" type="number" min={FONT_SIZES.min} max={FONT_SIZES.max} step={0.5} value={p.fontSize}
            onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && e.target.value !== '') set({ fontSize: n }); }} className="font-size" />
          <button type="button" className="btn btn-icon" aria-label={t('studio.editorSettings.larger')} disabled={p.fontSize >= FONT_SIZES.max} onClick={() => set({ fontSize: Math.round(p.fontSize) + 1 })}>+</button>
          <span className="muted">px</span>
        </div>
      </div>

      <div className="settings-field">
        <label htmlFor="editor-keys" className="settings-label">{t('studio.editorSettings.keybindings')}</label>
        <select id="editor-keys" value={p.keybindings} onChange={(e) => set({ keybindings: e.target.value as EditorPrefs['keybindings'] })}>
          <option value="default">{t('studio.editorSettings.default')}</option>
          <option value="vim">{t('studio.editorSettings.vimName')}</option>
          <option value="emacs">{t('studio.editorSettings.emacsName')}</option>
        </select>
        {p.keybindings === 'vim' && <p className="muted settings-hint">{rich('studio.editorSettings.vim', { w: (c) => <kbd>{c}</kbd>, q: (c) => <kbd>{c}</kbd> })}</p>}
      </div>

      <div className="settings-field settings-checks">
        <span className="settings-label">{t('studio.editorSettings.display')}</span>
        {toggle('lineNumbers', t('studio.editorSettings.lineNumbers'))}
        {toggle('lineWrap', t('studio.editorSettings.wrap'))}
        {toggle('patternHighlight', t('studio.editorSettings.highlight'))}
      </div>

      <div className="settings-field settings-checks">
        <span className="settings-label">{t('studio.editorSettings.help')}</span>
        {toggle('autocomplete', t('studio.editorSettings.autocomplete'))}
        {toggle('hoverDocs', t('studio.editorSettings.hoverDocs'), t('studio.editorSettings.holdCtrl'))}
        <p className="muted settings-hint settings-keys">{rich('studio.editorSettings.find', { keys: <span dir="ltr"><kbd>⌘</kbd><kbd>F</kbd></span> })}</p>
      </div>

      <button type="button" className="btn btn-outline settings-reset" disabled={isDefault} onClick={() => editorPrefs.reset()}>{t('studio.editorSettings.reset')}</button>
    </div>
  );
}
