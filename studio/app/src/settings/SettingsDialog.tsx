import { useEffect, useRef, useState, type ReactNode } from 'react';
import { type AppSettings, getSettings, removeApiKey, saveApiKey, setDailyCap } from '../api';
import { EditorSettings } from './EditorSettings';
import { AudioSettings } from './AudioSettings';
import { LearningSettings } from './LearningSettings';
import { MailSettings } from './MailSettings';
import { PushSettings } from '../push/PushSettings';
import { ModelSettings } from './ModelSettings';
import { ReplySettings } from './ReplySettings';
import './settings.css';
import { AppearanceSettings } from './AppearanceSettings';
import { t } from '../i18n';
import { CloseIcon } from '../shell/PhoneShell';
import { useBigSheet } from '../shell/bigSheet';
import { DialogFrame } from '../shell/dialog';
import { appErrorText } from '../songs/pageError';

export type SettingsSection = 'claude' | 'appearance' | 'editor' | 'audio';
const sections = (): { id: SettingsSection; label: string }[] => [
  { id: 'claude', label: t('studio.settings.assistant') },
  { id: 'appearance', label: t('studio.settings.appearance') },
  { id: 'editor', label: t('studio.settings.editor') },
  { id: 'audio', label: t('studio.settings.audio') },
];

type Status = { kind: 'ok' | 'err'; text: string } | null;

/** What an Anthropic key starts with (a format, the same in every language). */
const KEY_SHAPE = 'sk-ant-…';

/**
 * Settings in three sections: Assistant (API key + daily cap, or the plan when hosted; learning; hosted: emails about my track), Editor (prefs.ts) and Audio (output device).
 * The key only lives in this input's state until it is submitted; it is cleared
 * after a save and never stored in the browser. The server keeps it in the macOS Keychain.
 * On a phone it rises from the foot as a sheet (shell/bigSheet.css); a laptop keeps the dialog.
 */
export function SettingsDialog(props: {
  settings: AppSettings | null; onChange(s: AppSettings): void; onClose(): void; section?: SettingsSection;
  /** Hosted mode: the plan and allowance, shown instead of the API key and daily cap. */
  hostedPanel?: ReactNode;
}) {
  const [section, setSection] = useState<SettingsSection>(props.section ?? 'claude');
  const [key, setKey] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const [cap, setCap] = useState(props.settings ? String(props.settings.dailyCapUsd) : '');
  const [capStatus, setCapStatus] = useState<Status>(null);
  const keyInput = useRef<HTMLInputElement>(null);
  const s = props.settings;
  const phone = useBigSheet();

  useEffect(() => {
    if (section === 'claude' && !props.hostedPanel) keyInput.current?.focus();
    // refresh today's spend when the dialog opens
    getSettings().then((fresh) => { props.onChange(fresh); setCap(String(fresh.dailyCapUsd)); }).catch(() => {});
  }, []);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try { await fn(); } finally { setBusy(false); }
  };
  const saveKey = () => run(async () => {
    const value = key.trim();
    if (!value) return;
    setStatus({ kind: 'ok', text: t('studio.settings.checkingKey') });
    try {
      const next = await saveApiKey(value);
      setKey('');
      setShow(false);
      props.onChange(next);
      setStatus({ kind: 'ok', text: t('studio.settings.keySaved', { hint: next.keyHint ?? '' }) });
    } catch (e) {
      setStatus({ kind: 'err', text: appErrorText(e) });
    }
  });
  const removeKey = () => run(async () => {
    try {
      props.onChange(await removeApiKey());
      setStatus({ kind: 'ok', text: t('studio.settings.keyRemoved') });
    } catch (e) {
      setStatus({ kind: 'err', text: appErrorText(e) });
    }
  });
  const saveCap = () => run(async () => {
    const n = Number(cap);
    if (cap.trim() === '' || !Number.isFinite(n) || n < 0) { setCapStatus({ kind: 'err', text: t('studio.settings.capInvalid') }); return; }
    try {
      const next = await setDailyCap(n);
      props.onChange(next);
      setCapStatus({ kind: 'ok', text: t('studio.settings.capSet', { amount: next.dailyCapUsd.toFixed(2) }) });
    } catch (e) {
      setCapStatus({ kind: 'err', text: appErrorText(e) });
    }
  });

  return (
    <DialogFrame labelledBy="settings-title" phone={phone} onClose={props.onClose}>
        {phone && <span className="action-sheet-grab" aria-hidden="true" />}
        <div className="modal-head">
          <h2 id="settings-title">{t('studio.sidebar.settings')}</h2>
          <button className="btn btn-ghost btn-icon" aria-label={t('studio.settings.close')} onClick={props.onClose}>{phone ? <CloseIcon /> : '×'}</button>
        </div>

        <nav className="settings-nav" role="tablist" aria-label={t('studio.settings.sections')}>
          {sections().map((x) => (
            <button key={x.id} type="button" role="tab" id={`settings-tab-${x.id}`} aria-selected={section === x.id} aria-controls={`settings-${x.id}`}
              className={`settings-tab${section === x.id ? ' on' : ''}`} onClick={() => setSection(x.id)}>{x.label}</button>
          ))}
        </nav>

        <div className="settings-body">
          <div role="tabpanel" id="settings-claude" aria-labelledby="settings-tab-claude" hidden={section !== 'claude'} className="settings-panel">
            {props.hostedPanel ?? <>
            <section className="modal-section">
              <h3>{t('studio.settings.apiKey')}</h3>
              <p className="muted">
                {s?.hasKey ? t('studio.settings.savedHint', { hint: s.keyHint ?? '' }) : t('studio.settings.noKey')}
                {s?.fakeAi && t('studio.settings.fakeAi')}
              </p>
              <form className="row" onSubmit={(e) => { e.preventDefault(); void saveKey(); }}>
                <input
                  ref={keyInput}
                  aria-label={t('studio.settings.apiKey')}
                  type={show ? 'text' : 'password'}
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                  placeholder={KEY_SHAPE}
                  autoComplete="off"
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  className="grow"
                />
                <button className="btn" type="button" onClick={() => setShow((v) => !v)} aria-pressed={show}>{show ? t('studio.settings.hide') : t('studio.settings.show')}</button>
                <button className="btn btn-primary" type="submit" disabled={busy || !key.trim()}>{t('studio.settings.saveKey')}</button>
              </form>
              {s?.hasKey && <button className="btn" disabled={busy} onClick={() => void removeKey()}>{t('studio.settings.removeKey')}</button>}
              {status && <div role="status" className={status.kind === 'err' ? 'err-text' : 'ok-text'}>{status.text}</div>}
            </section>

            <section className="modal-section">
              <h3>{t('studio.settings.cap')}</h3>
              <p className="muted">{s ? t('studio.settings.spentOf', { spent: (s.spentTodayUsd ?? 0).toFixed(2), cap: s.dailyCapUsd.toFixed(2) }) : t('studio.settings.spent', { spent: '0.00' })} </p>
              <form className="row" onSubmit={(e) => { e.preventDefault(); void saveCap(); }}>
                <span>$</span>
                <input aria-label={t('studio.settings.capLabel')} type="number" min={0} step={0.5} value={cap} onChange={(e) => setCap(e.target.value)} className="cap" />
                <button className="btn" type="submit" disabled={busy}>{t('studio.settings.saveCap')}</button>
              </form>
              {capStatus && <div role="status" className={capStatus.kind === 'err' ? 'err-text' : 'ok-text'}>{capStatus.text}</div>}
            </section>
            </>}
            <ReplySettings />
            {props.hostedPanel && <ModelSettings />}
            <LearningSettings />
            {props.hostedPanel && <MailSettings />}
            {props.hostedPanel && <PushSettings />}
          </div>
          <div role="tabpanel" id="settings-appearance" aria-labelledby="settings-tab-appearance" hidden={section !== 'appearance'} className="settings-panel">
            <AppearanceSettings />
          </div>
          <div role="tabpanel" id="settings-editor" aria-labelledby="settings-tab-editor" hidden={section !== 'editor'} className="settings-panel">
            {section === 'editor' && <EditorSettings />}
          </div>
          <div role="tabpanel" id="settings-audio" aria-labelledby="settings-tab-audio" hidden={section !== 'audio'} className="settings-panel">
            {section === 'audio' && <AudioSettings />}
          </div>
        </div>
    </DialogFrame>
  );
}
