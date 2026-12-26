// The install card and the ask for messages, over the chat box (the rules: rules.ts; the place among the chat's
// cards: chat/asks.ts, where both are the weakest). ChatPanel asks useAppAsk which may show, and draws <AppAskCard>
// when chat/asks.ts lets it.
import { useEffect, useState } from 'react';
import { t } from '../i18n';
import { rich } from '../i18n/rich';
import { track } from '../seo/track';
import { ShareIcon } from '../shell/PhoneShell';
import { promptInstall, standalone, useCanPrompt } from './installPrompt';
import { enablePush, loadPush, usePush } from './pushClient';
import { appAsk, installWay, pushPossible, type AppAskKind, type Device } from './rules';
import './push.css';

const MEMORY = 'shawarma.appAsk';
type Memory = { install?: string; push?: string };
const readMemory = (): Memory => { try { return JSON.parse(localStorage.getItem(MEMORY) ?? '{}') as Memory; } catch { return {}; } };
const remember = (k: AppAskKind) => { try { localStorage.setItem(MEMORY, JSON.stringify({ ...readMemory(), [k]: new Date().toISOString() })); } catch { /* private mode: shown again next time */ } };

// this visit (page load): the card on screen, and whether the install card was shown (the ask for messages waits then)
let showing: AppAskKind | null = null;
let installShownThisVisit = false;
const visitListeners = new Set<() => void>();
const setShowing = (k: AppAskKind | null) => { showing = k; if (k === 'install') installShownThisVisit = true; for (const l of visitListeners) l(); };

const device = (canPrompt: boolean): Device => ({
  ua: navigator.userAgent, touchPoints: navigator.maxTouchPoints ?? 0, standalone: standalone(), canPrompt,
  pushApi: 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window,
});

/**
 * Which card may show now. `hosted`: an account (messages exist only there); `moment`: the open track's chat holds a kept
 * change, is settled, and nothing runs. Loads this browser's messages state once per page (and keeps the device's
 * subscription fresh at the server).
 */
export function useAppAsk(o: { hosted: boolean; moment: boolean }): AppAskKind | null {
  const canPrompt = useCanPrompt();
  const push = usePush();
  const [, redraw] = useState(0);
  useEffect(() => { const l = () => redraw((n) => n + 1); visitListeners.add(l); return () => { visitListeners.delete(l); }; }, []);
  useEffect(() => { if (o.hosted) void loadPush(); }, [o.hosted]);
  if (!o.hosted) return null;
  return appAsk({
    device: device(canPrompt), moment: o.moment, memory: readMemory(), showing, installShownThisVisit,
    push: { on: push.loaded && push.on, permission: push.permission, subscribed: push.subscribed },
  });
}

export function AppAskCard({ which }: { which: AppAskKind }) {
  // shown: remembered on this device at once (once per device), and on screen for the rest of this visit
  useEffect(() => {
    remember(which);
    setShowing(which);
    track(which === 'install' ? 'install-ask' : 'push-ask', which === 'install' ? { way: installWay(device(true)) ?? 'none' } : {});
    return () => { if (showing === which) setShowing(null); };
  }, [which]);
  return which === 'install' ? <InstallCard /> : <PushAsk />;
}

const close = () => { showing = null; for (const l of visitListeners) l(); };
// a card that was closed stays closed: the memory says it was shown, and nothing is on screen
const closeFor = (k: AppAskKind) => { remember(k); close(); };

function InstallCard() {
  const canPrompt = useCanPrompt();
  const push = usePush();
  const [where, setWhere] = useState(false);
  const way = installWay(device(canPrompt)) ?? 'ios';
  // the messages sentence only when the installed app can really get them
  const promise = push.on && pushPossible({ ...device(canPrompt), standalone: true });
  const add = async () => {
    track('install-tap', { kind: 'add' });
    const r = await promptInstall();
    track('install-tap', { kind: r === 'accepted' ? 'installed' : 'dismissed' });
    closeFor('install');
  };
  return (
    <div className="app-ask" role="status" data-app-ask="install" data-way={way}>
      <div className="app-ask-top">
        <img src="/apple-touch-icon.png" alt="" />
        <strong>{t('chat.install.title')}</strong>
      </div>
      <p>{t('chat.install.line')}{promise ? ` ${t('chat.install.news')}` : ''}</p>
      {way === 'ios' && (
        <ol className="app-ask-steps">
          <li>{rich('chat.install.step1', { icon: <ShareIcon /> })}</li>
          <li>{t('chat.install.step2')}</li>
        </ol>
      )}
      {where && <p className="app-ask-where" data-where="">{rich('chat.install.where', { icon: <ShareIcon /> })}</p>}
      <div className="ask-foot"><div className="app-ask-actions">
        <button type="button" className="btn btn-outline" onClick={() => { track('install-tap', { kind: 'not-now' }); closeFor('install'); }}>{t('chat.install.notNow')}</button>
        {way === 'prompt'
          ? <button type="button" className="btn btn-primary" onClick={() => void add()}>{t('chat.install.add')}</button>
          : <button type="button" className="btn btn-primary" aria-expanded={where} onClick={() => { track('install-tap', { kind: 'show-where' }); setWhere((w) => !w); }}>{t('chat.install.showWhere')}</button>}
      </div></div>
    </div>
  );
}

function PushAsk() {
  const [result, setResult] = useState<'denied' | 'failed' | null>(null);
  const [busy, setBusy] = useState(false);
  const yes = async () => {
    setBusy(true);
    // the browser's own prompt opens from this tap, first thing
    const r = await enablePush();
    setBusy(false);
    track('push-tap', { kind: 'yes', result: r });
    if (r === 'on') closeFor('push'); else setResult(r);
  };
  return (
    <div className="app-ask" role="status" data-app-ask="push">
      <div className="app-ask-top">
        <img src="/apple-touch-icon.png" alt="" />
        <strong>{t('chat.pushAsk.title')}</strong>
      </div>
      <ul className="app-ask-kinds">
        <li>{t('chat.pushAsk.friend')}</li>
        <li>{t('chat.pushAsk.free')}</li>
      </ul>
      {result ? <p className="app-ask-note">{t(result === 'denied' ? 'chat.pushAsk.denied' : 'chat.pushAsk.failed')}</p> : <p>{t('chat.pushAsk.line')}</p>}
      <div className="ask-foot"><div className="app-ask-actions">
        <button type="button" className="btn btn-outline" onClick={() => { if (!result) track('push-tap', { kind: 'not-now' }); closeFor('push'); }}>{t(result ? 'chat.pushAsk.close' : 'chat.pushAsk.notNow')}</button>
        {!result && <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void yes()}>{t('chat.pushAsk.yes')}</button>}
      </div></div>
    </div>
  );
}
