import { useId, useRef, type ReactNode } from 'react';
import { useModalFocus } from '../shell/dialog';
import './projects.css';
import { t } from '../i18n';

/**
 * In-app dialog shell (same look as Settings): Escape or a click on the backdrop closes it, focus moves
 * into it on open and returns to where it was on close, Tab stays inside.
 */
export function Modal(props: { title: string; onClose(): void; children: ReactNode; wide?: boolean; className?: string }) {
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  // a child's autoFocus has already run; otherwise the first text field, else the main action
  useModalFocus(box, props.onClose, {
    initial: () => box.current?.querySelector<HTMLElement>('input[type=text], input:not([type]), textarea') ?? box.current?.querySelector<HTMLElement>('.modal-actions .btn:last-child'),
  });
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) props.onClose(); }}>
      <div ref={box} className={`modal${props.wide ? ' modal-wide' : ''}${props.className ? ` ${props.className}` : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <div className="modal-head">
          <h2 id={titleId}>{props.title}</h2>
          <button className="btn btn-ghost btn-icon" aria-label={t('studio.close')} onClick={props.onClose}>×</button>
        </div>
        {props.children}
      </div>
    </div>
  );
}

/** A yes/no question with a clear action label (e.g. "Delete track"). */
export function ConfirmDialog(props: {
  title: string; children: ReactNode; confirmLabel: string; danger?: boolean; onConfirm(): void | Promise<void>; onClose(): void;
}) {
  return (
    <Modal title={props.title} onClose={props.onClose}>
      <div className="modal-section">{props.children}</div>
      <div className="modal-actions">
        <button className="btn btn-ghost" onClick={props.onClose}>{t('studio.cancel')}</button>
        <button className={`btn ${props.danger ? 'btn-danger' : 'btn-primary'}`} autoFocus onClick={() => void props.onConfirm()}>{props.confirmLabel}</button>
      </div>
    </Modal>
  );
}
