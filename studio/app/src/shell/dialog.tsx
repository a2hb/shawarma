import { useEffect, useRef, type ReactNode, type RefObject } from 'react';

/**
 * The one modal behaviour for every in-app dialog and sheet: focus moves in on open, Tab and Shift+Tab stay inside,
 * focus that lands outside (a click on the page behind, a script) is pulled back in, Escape closes, and focus goes
 * back to where it was (or `returnTo`) on close. Dialogs stack: only the newest one acts, so a wall opened from the
 * parts sheet keeps Tab and Escape to itself.
 */
const stack: HTMLElement[] = [];
const top = () => stack[stack.length - 1];

/** What Tab reaches inside `box`, in order: enabled, shown, and only the checked radio of a group (or its first). */
export function tabbables(box: HTMLElement): HTMLElement[] {
  const all = Array.from(box.querySelectorAll<HTMLElement>('button, a[href], input, textarea, select, summary, [tabindex]'))
    .filter((x) => x.tabIndex >= 0 && !x.hasAttribute('disabled') && !x.closest('[inert]') && x.getClientRects().length > 0);
  return all.filter((x) => {
    if (!(x instanceof HTMLInputElement) || x.type !== 'radio' || !x.name) return true;
    const group = all.filter((y): y is HTMLInputElement => y instanceof HTMLInputElement && y.type === 'radio' && y.name === x.name);
    const checked = group.find((y) => y.checked);
    return checked ? checked === x : group[0] === x;
  });
}

export function useModalFocus(box: RefObject<HTMLElement | null>, onClose: () => void, opts: {
  /** where focus starts when nothing inside has it yet (a child's autoFocus wins); default: the first tabbable, else the box */
  initial?: () => HTMLElement | null | undefined;
  /** where focus goes on close; default: what had it on open */
  returnTo?: RefObject<HTMLElement | null>;
  preventScroll?: boolean;
} = {}) {
  const close = useRef(onClose);
  close.current = onClose;
  const options = useRef(opts);
  options.current = opts;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const o = options.current;
    const before = (o.returnTo?.current ?? document.activeElement) as HTMLElement | null;
    const focus = (x: HTMLElement | null | undefined) => x?.focus({ preventScroll: o.preventScroll });
    stack.push(el);
    if (!el.contains(document.activeElement)) {
      const first = o.initial?.() ?? tabbables(el)[0];
      if (first) focus(first);
      else { if (!el.hasAttribute('tabindex')) el.tabIndex = -1; focus(el); }
    }
    const onKey = (e: KeyboardEvent) => {
      if (top() !== el) return;
      if (e.key === 'Escape') {
        if (e.isComposing || e.keyCode === 229) return;   // Escape that cancels an input method's text is not a close
        e.stopPropagation(); e.preventDefault(); close.current(); return;
      }
      if (e.key !== 'Tab') return;
      const items = tabbables(el);
      if (!items.length) { e.preventDefault(); focus(el); return; }
      const [a, z] = [items[0], items[items.length - 1]];
      const at = document.activeElement;
      if (!el.contains(at)) { e.preventDefault(); focus(e.shiftKey ? z : a); }
      else if (e.shiftKey && (at === a || at === el)) { e.preventDefault(); focus(z); }
      else if (!e.shiftKey && at === z) { e.preventDefault(); focus(a); }
    };
    const onFocusIn = (e: FocusEvent) => {
      // focus outside the newest dialog (not inside a dialog stacked above it): back in
      if (top() !== el || !(e.target instanceof Node) || el.contains(e.target)) return;
      if (e.target instanceof Element && e.target.closest('[role=dialog], dialog, [popover]')) return;
      focus(tabbables(el)[0] ?? el);
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('focusin', onFocusIn);
      const i = stack.lastIndexOf(el);
      if (i >= 0) stack.splice(i, 1);
      // back where it was, unless the page moved focus on purpose meanwhile (a dialog opened from this one)
      if (before?.isConnected && (!document.activeElement || document.activeElement === document.body || el.contains(document.activeElement))) focus(before);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * The dialog frame most in-app dialogs share: the dimmed backdrop (a click on it closes), the panel with its
 * dialog name, and the modal behaviour above. `phone`: the big sheet from the foot of the screen (bigSheet.css).
 */
export function DialogFrame(props: {
  labelledBy: string; onClose(): void; phone?: boolean; className?: string;
  initial?: () => HTMLElement | null | undefined; children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  useModalFocus(box, props.onClose, { initial: props.initial });
  return (
    <div className={`modal-backdrop${props.phone ? ' sheet-backdrop' : ''}`} onMouseDown={(e) => { if (e.target === e.currentTarget) props.onClose(); }}>
      <div ref={box} tabIndex={-1} className={`modal${props.className ? ` ${props.className}` : ''}${props.phone ? ' big-sheet' : ''}`} role="dialog" aria-modal="true" aria-labelledby={props.labelledBy}>
        {props.children}
      </div>
    </div>
  );
}
