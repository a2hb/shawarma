// A sheet over the room: one thing at a time (the player link, a theme, notes). Esc and a tap outside close it.
import { useEffect, useRef, type ReactNode } from 'react';
import { t } from '../i18n';

export function Sheet({ title, onClose, children, own }: { title: string; onClose(): void; /** Shows the person's own words: left out of the site's visit recordings (rr-block). */ own?: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close.current(); } };
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('keydown', key, true); before?.focus?.(); };
  }, []);
  return (
    <div className={own ? 'tb-over rr-block' : 'tb-over'} onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} className="tb-sheet" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
        <header><h2>{title}</h2><button type="button" className="tb-tool tb-close" aria-label={t('table.close')} onClick={onClose}><svg className="tb-ic" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg></button></header>
        {children}
      </div>
    </div>
  );
}
