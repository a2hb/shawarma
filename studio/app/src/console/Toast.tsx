import { useEffect, useRef } from 'react';
import { toastMs, toasts, useToast } from './toastStore';
import './toast.css';
import { t } from '../i18n';

/**
 * The latest notice, at the bottom of the song panel. It dismisses itself, paused while hovered or while focus is in it;
 * one with an action stays until dismissed. Focus inside it goes back where it came from when it closes (audit F4).
 */
export function ToastArea(props: { onOpenConsole(): void }) {
  const toast = useToast();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const box = useRef<HTMLDivElement>(null);
  const cameFrom = useRef<HTMLElement | null>(null);
  const hold = useRef({ hover: false, focus: false });
  const arm = () => {
    clearTimeout(timer.current);
    const ms = toast && toastMs(toast);
    if (toast && ms !== null && !hold.current.hover && !hold.current.focus) timer.current = setTimeout(() => toasts.dismiss(toast.id), ms);
  };
  useEffect(() => { hold.current = { hover: false, focus: false }; arm(); return () => clearTimeout(timer.current); }, [toast]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    // the toast went away with focus in it: focus goes back to where it was before the toast took it
    if (toast || !cameFrom.current) return;
    const back = cameFrom.current;
    cameFrom.current = null;
    if (back.isConnected && (document.activeElement === document.body || !document.activeElement)) back.focus({ preventScroll: true });
  }, [toast]);
  const dismiss = (id: number) => { toasts.dismiss(id); };
  return (
    <div className="toast-area" role="status" aria-live="polite">
      {toast && (
        <div key={toast.id} ref={box} className={`toast toast-${toast.kind}`}
          onMouseEnter={() => { hold.current.hover = true; clearTimeout(timer.current); }}
          onMouseLeave={() => { hold.current.hover = false; arm(); }}
          onFocus={(e) => {
            const from = e.relatedTarget;
            if (from instanceof HTMLElement && !e.currentTarget.contains(from)) cameFrom.current = from;
            hold.current.focus = true; clearTimeout(timer.current);
          }}
          onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) { hold.current.focus = false; arm(); } }}>
          <span className="toast-msg">{toast.message}</span>
          {toast.action && <button type="button" className="toast-link" onClick={() => { dismiss(toast.id); toast.action!.run(); }}>{toast.action.label}</button>}
          {toast.kind === 'error' && <button type="button" className="toast-link" onClick={() => { dismiss(toast.id); props.onOpenConsole(); }}>{t('studio.app.tabConsole')}</button>}
          <button type="button" className="toast-close" aria-label={t('studio.console.dismiss')} onClick={() => dismiss(toast.id)}>×</button>
        </div>
      )}
    </div>
  );
}
