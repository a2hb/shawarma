// The phone layout (at most 700px wide, or at most 500px tall: a phone held sideways), after the Claude app, then
// thumb first: the screen is the chat. On top only ☰ "My tracks"; at the foot, on the message box, the play bar
// [Play, name, time, seek line, ⋯] (PlayerView `thumb`). The track opens as a sheet over the chat (its player and
// parts), ⋯ opens one list of what is not the chat, and My tracks is a screen of its own. Exactly one scroll area on
// each screen (phone.css).
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import './phone.css';
import { tokenValue } from '../theme/tokens';
import { useModalFocus } from './dialog';
import { phoneQuery } from './phoneQuery';
import { t } from '../i18n';

export { phoneQuery };

/** Below this width the sidebar does not fit beside the chat and the song: it slides in over them. */
export const narrowQuery = () => `(width < ${tokenValue('--bp-narrow')})`;

/** Whether a media query matches (follows resizes and rotation). */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (cb) => { const m = window.matchMedia(query); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb); },
    () => window.matchMedia(query).matches,
  );
}

/** Whether the window is phone-sized. */
export const usePhone = () => useMedia(phoneQuery());

/**
 * The visible part of the window, as --vv-h and --vv-top on the page, and whether the keyboard looks open.
 * The on-screen keyboard shrinks the visible part; iOS Safari also pans it down (visualViewport.pageTop) to show
 * the focused field, without resizing the page, so the app moves down with it (phone.css), or it would sit above
 * the screen's top edge with an empty band under it. The composer and a waiting change sit at the app's foot, so
 * they ride right above the keyboard.
 */
export function useVisualViewport(enabled: boolean): boolean {
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!enabled || !vv) return;
    const root = document.documentElement;
    let tallest = vv.height;
    let width = vv.width;
    const update = () => {
      if (vv.width !== width) { width = vv.width; tallest = vv.height; }   // rotated: start over
      tallest = Math.max(tallest, vv.height);
      root.style.setProperty('--vv-h', `${Math.round(vv.height)}px`);
      root.style.setProperty('--vv-top', `${Math.max(0, Math.round(vv.pageTop))}px`);
      setKeyboard(vv.height < tallest * 0.75);
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
      root.style.removeProperty('--vv-h');
      root.style.removeProperty('--vv-top');
      setKeyboard(false);
    };
  }, [enabled]);
  return keyboard;
}

/** The top bar: one control, ☰ with its name "My tracks". Play and More are in the play bar, by the thumb. */
export function PhoneBar(props: { onTracks(): void; tracksButton: RefObject<HTMLButtonElement | null> }) {
  return (
    <header className="phone-bar">
      <button ref={props.tracksButton} type="button" className="phone-round labelled" aria-haspopup="dialog" onClick={props.onTracks}><MenuIcon /><span>{t('studio.app.tabMyTracks')}</span></button>
    </header>
  );
}

/** Escape closes, focus moves in on open, stays inside (Tab), and goes back to `returnTo` on close (shell/dialog.tsx). */
function useDialogFocus(box: RefObject<HTMLElement | null>, returnTo: RefObject<HTMLElement | null> | undefined, onClose: () => void) {
  useModalFocus(box, onClose, {
    returnTo, preventScroll: true,
    initial: () => box.current?.querySelector<HTMLElement>('[aria-current="page"]') ?? box.current?.querySelector<HTMLElement>('button:not(:disabled), a[href], input'),
  });
}

/**
 * A panel sliding in from the start side over a scrim (the sidebar on a tablet). Escape or a tap on the
 * scrim closes it; focus moves into it on open, stays inside, and goes back to `returnTo` on close.
 */
export function Drawer(props: { label: string; onClose(): void; returnTo: RefObject<HTMLElement | null>; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useDialogFocus(box, props.returnTo, props.onClose);
  return (
    <>
      <div className="drawer-scrim" aria-hidden="true" onClick={props.onClose} />
      <div ref={box} className="drawer" role="dialog" aria-modal="true" aria-label={props.label}>
        {props.children}
      </div>
    </>
  );
}

/**
 * A screen over the chat (the track's code, My tracks): a round ✕ and, when given, one more round control on top,
 * then its body, which is its one scroll area. `full`: the whole screen (My tracks); otherwise a sheet with the chat
 * dimmed above it.
 */
export function PhoneSheet(props: { label: string; onClose(): void; returnTo?: RefObject<HTMLElement | null>; end?: ReactNode; full?: boolean; className?: string; foot?: ReactNode; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useDialogFocus(box, props.returnTo, props.onClose);
  return (
    <>
      {!props.full && <div className="drawer-scrim" aria-hidden="true" onClick={props.onClose} />}
      <div ref={box} className={`phone-sheet${props.full ? ' full' : ''}${props.className ? ` ${props.className}` : ''}`} role="dialog" aria-modal="true" aria-label={props.label}>
        <div className="phone-sheet-head">
          <button type="button" className="phone-round" aria-label={t('studio.phone.close')} onClick={props.onClose}><CloseIcon /></button>
          {props.end}
        </div>
        <div className="phone-sheet-body">{props.children}</div>
        {props.foot}
      </div>
    </>
  );
}

export interface MenuAction { label: string; icon: ReactNode; run(): void; danger?: boolean; disabled?: boolean; note?: string }

/** The ⋯ list: one sheet from the foot of the screen, the track's name, then its actions (Delete in red). */
export function ActionSheet(props: { title: string; actions: MenuAction[]; onClose(): void; returnTo?: RefObject<HTMLElement | null> }) {
  const box = useRef<HTMLDivElement>(null);
  useDialogFocus(box, props.returnTo, props.onClose);
  return (
    <>
      <div className="drawer-scrim" aria-hidden="true" onClick={props.onClose} />
      <div ref={box} className="action-sheet" role="dialog" aria-modal="true" aria-label={props.title}>
        <span className="action-sheet-grab" aria-hidden="true" />
        <p className="action-sheet-title">{props.title}</p>
        {props.actions.map((a) => (
          <button key={a.label} type="button" className={`action-sheet-item${a.danger ? ' danger' : ''}`} disabled={a.disabled} onClick={() => { props.onClose(); a.run(); }}>
            {a.icon}<span>{a.label}</span>{a.note && <span className="action-sheet-note">{a.note}</span>}
          </button>
        ))}
      </div>
    </>
  );
}

// line icons, in the text colour (sized in CSS)
const icon = (d: ReactNode) => <svg className="phone-icon ic ic-5" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
export const MenuIcon = () => icon(<path d="M3.5 6h13M3.5 10h13M3.5 14h9" />);
export const PlayIcon = () => icon(<path d="M6.5 4.2v11.6L16 10z" fill="currentColor" stroke="none" />);
export const PauseIcon = () => icon(<path d="M7 4.5v11M13 4.5v11" strokeWidth="2.2" />);
export const MoreIcon = () => icon(<><circle cx="4.5" cy="10" r="1.1" fill="currentColor" /><circle cx="10" cy="10" r="1.1" fill="currentColor" /><circle cx="15.5" cy="10" r="1.1" fill="currentColor" /></>);
export const CloseIcon = () => icon(<path d="M5 5l10 10M15 5 5 15" />);
export const PlusIcon = () => icon(<path d="M10 4v12M4 10h12" />);
export const ShareIcon = () => icon(<><path d="M10 12.5V3.5M6.5 7 10 3.5 13.5 7" /><path d="M4.5 10.5v5a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-5" /></>);
export const DownloadIcon = () => icon(<path d="M10 3.5v9M6.5 9 10 12.5 13.5 9M4 16h12" />);
export const VideoIcon = () => icon(<><rect x="2.5" y="5" width="11" height="10" rx="2" /><path d="m13.5 9 4-2.5v7l-4-2.5" /></>);
export const CodeIcon = () => icon(<path d="m7 6-4 4 4 4M13 6l4 4-4 4" />);
export const PencilIcon = () => icon(<path d="M4 16l.8-3.2L13 4.6a1.6 1.6 0 0 1 2.3 0l.1.1a1.6 1.6 0 0 1 0 2.3l-8.2 8.2z" />);
export const TrashIcon = () => icon(<path d="M4 6h12M8 6V4.5h4V6M5.5 6l.8 10h7.4l.8-10" />);
export const LaptopIcon = () => icon(<><rect x="4" y="4.5" width="12" height="8.5" rx="1" /><path d="M2.5 15.5h15" /></>);
export const SearchIcon = () => icon(<><circle cx="9" cy="9" r="5" /><path d="m13 13 3.5 3.5" /></>);
export const WaveIcon = () => icon(<path d="M3 10v0M6 7v6M9 4v12M12 7.5v5M15 5.5v9M17.5 9v2" />);
export const ArrowUpIcon = () => icon(<path d="M10 16V4M5 9l5-5 5 5" strokeWidth="2.2" />);
export const ArrowDownIcon = () => icon(<path d="M10 4v12M5 11l5 5 5-5" />);
export const StopIcon = () => icon(<rect x="6" y="6" width="8" height="8" rx="1.5" fill="currentColor" stroke="none" />);
