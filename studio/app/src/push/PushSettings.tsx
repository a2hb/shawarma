// Settings: messages about my track. A switch per kind (for the account), and this device's own state: on (with
// "Turn off on this device"), off (with "Turn on on this device"), blocked in the browser, or not possible here (an
// iPhone before Add to Home Screen, an in-app browser). Hidden while messages are off at the server.
import { useEffect, useState } from 'react';
import { t } from '../i18n';
import { standalone, useCanPrompt } from './installPrompt';
import { disablePush, enablePush, loadPush, setPushKind, usePush } from './pushClient';
import { isIos, pushPossible } from './rules';
import { appErrorText } from '../songs/pageError';

export function PushSettings() {
  const push = usePush();
  const canPrompt = useCanPrompt();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { void loadPush(); }, []);
  if (!push.loaded || !push.on) return null;
  const d = { ua: navigator.userAgent, touchPoints: navigator.maxTouchPoints ?? 0, standalone: standalone(), canPrompt, pushApi: push.permission !== 'unsupported' };
  const possible = pushPossible(d);
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError(null);
    try { await fn(); } catch (e) { setError(appErrorText(e)); } finally { setBusy(false); }
  };
  const kinds = [['friend', 'studio.push.friend'], ['free', 'studio.push.free']] as const;
  return (
    <section className="modal-section push-settings" data-push-settings="">
      <h3>{t('studio.push.title')}</h3>
      {kinds.map(([k, label]) => (
        <label key={k} className="switch-row settings-check">
          <span>{t(label)}</span>
          <input type="checkbox" switch="" role="switch" checked={push.prefs[k]} disabled={busy} onChange={(e) => void act(() => setPushKind(k, e.target.checked))} />
        </label>
      ))}
      <div className="push-device">
        {push.subscribed ? (
          <>
            <p className="muted">{t('studio.push.onHere')}</p>
            <button type="button" className="btn btn-outline" disabled={busy} onClick={() => void act(disablePush)}>{t('studio.push.offHere')}</button>
          </>
        ) : !possible ? (
          <p className="muted push-note">{t(isIos(d.ua, d.touchPoints) && !d.standalone ? 'studio.push.iphone' : 'studio.push.notHere')}</p>
        ) : push.permission === 'denied' ? (
          <p className="muted push-note">{t('studio.push.blocked')}</p>
        ) : (
          <>
            <p className="muted">{t('studio.push.offNow')}</p>
            <button type="button" className="btn btn-outline" disabled={busy} onClick={() => void act(async () => { const r = await enablePush(); if (r === 'denied') setError(t('studio.push.blocked')); })}>{t('studio.push.onHereButton')}</button>
          </>
        )}
      </div>
      <p className="muted push-note">{t('studio.push.line')}</p>
      {error && <div role="status" className="err-text">{error}</div>}
    </section>
  );
}
