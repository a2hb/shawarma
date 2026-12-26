import { startTransition, useEffect, useRef, type ReactNode } from 'react';
import { t } from '../i18n';

export interface WorkTab { id: string; label: string; content: ReactNode; badge?: ReactNode; /** A line on what it is (the laptop's More menu). */ hint?: string }

/**
 * The right column (Claude's artifact panel): tabs for the code and its tools. Every tab stays
 * mounted (the editor keeps its state and the runtime keeps playing); only the active one shows.
 * `strip`: the tabs offered in the head (all of them by default; a phone shows only More's there).
 * With no tabs and no tools to show, the head goes. `foot`: a row under the tabs (a phone's More: the computer link).
 * `lead`: the start of the head when there is no tab row (a laptop: the way back to the Player, and what is shown).
 */
export function WorkPanel(props: { tabs: WorkTab[]; active: string; onActive(id: string): void; tools?: ReactNode; strip?: string[]; foot?: ReactNode; lead?: ReactNode; inert?: boolean }) {
  const strip = props.strip ? props.tabs.filter((t) => props.strip!.includes(t.id)) : props.tabs;
  const inStrip = (id: string) => strip.some((t) => t.id === id);
  return (
    <section className="work" inert={props.inert} aria-label={t('studio.app.tabTrack')}>
      {(strip.length > 0 || props.tools) && (
        <div className="work-head">
          {props.lead}
          {strip.length > 0 && (
            <div className="tabs" role="tablist" aria-label={t('studio.work.panels')}>
              {strip.map((t) => (
                <button key={t.id} role="tab" id={`tab-${t.id}`} aria-selected={t.id === props.active} aria-controls={`panel-${t.id}`}
                  className={`tab${t.id === props.active ? ' active' : ''}`} onClick={() => props.onActive(t.id)}>
                  {t.label}{t.badge}
                </button>
              ))}
            </div>
          )}
          <div className="work-tools">{props.tools}</div>
        </div>
      )}
      {props.tabs.map((t) => (
        <div key={t.id} role="tabpanel" id={`panel-${t.id}`} {...(inStrip(t.id) ? { 'aria-labelledby': `tab-${t.id}` } : { 'aria-label': t.label })}
          className="work-body" hidden={t.id !== props.active}>
          {t.content}
        </div>
      ))}
      {props.foot}
    </section>
  );
}

/**
 * A vertical drag handle that resizes the column after it (width kept in localStorage). While dragging,
 * the width goes straight to the grid's --work-w once a frame (no React render per move; --work-w is not inherited,
 * tokens.css, so only the grid is restyled); the app takes the final width when the pointer comes up, in a transition.
 */
export function Splitter(props: { inert?: boolean; width: number; min: number; max: number; onWidth(w: number): void }) {
  const start = useRef<{ x: number; w: number; last: number; frame: number; grid: HTMLElement | null } | null>(null);
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const s = start.current;
      if (!s) return;
      s.last = Math.min(props.max, Math.max(props.min, s.w - (e.clientX - s.x)));
      if (!s.frame) s.frame = requestAnimationFrame(() => { s.frame = 0; s.grid?.style.setProperty('--work-w', `${s.last}px`); });
    };
    const up = () => {
      const s = start.current;
      if (!s) return;
      start.current = null;
      if (s.frame) cancelAnimationFrame(s.frame);
      document.body.classList.remove('resizing');
      if (s.last === s.w) return;
      // the grid shows the final width at once; the app takes it in a transition, a render that gives way to the next
      // frame: in the pointer's own event it re-rendered the whole app before the page could paint
      s.grid?.style.setProperty('--work-w', `${s.last}px`);
      startTransition(() => props.onWidth(s.last));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
  }, [props.min, props.max, props.onWidth]);
  return (
    <div className="splitter" inert={props.inert} role="separator" aria-orientation="vertical" aria-label={t('studio.work.resize')} tabIndex={0}
      aria-valuenow={Math.round(props.width)} aria-valuemin={props.min} aria-valuemax={props.max}
      onPointerDown={(e) => {
        start.current = { x: e.clientX, w: props.width, last: props.width, frame: 0, grid: e.currentTarget.parentElement };
        document.body.classList.add('resizing'); e.preventDefault();
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') props.onWidth(Math.min(props.max, props.width + 32));
        if (e.key === 'ArrowRight') props.onWidth(Math.max(props.min, props.width - 32));
      }} />
  );
}

/** A horizontal drag handle between the code and the sounds under it (the sounds' share kept by the caller). */
export function RowSplitter(props: { share: number; onShare(share: number): void }) {
  const drag = useRef<{ y: number; share: number; height: number } | null>(null);
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      props.onShare(Math.min(0.8, Math.max(0.2, d.share - (e.clientY - d.y) / d.height)));
    };
    const up = () => { drag.current = null; document.body.classList.remove('resizing-rows'); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  }, [props.onShare]);
  return (
    <div className="row-splitter" role="separator" aria-orientation="horizontal" aria-label={t('studio.work.resizeSounds')} tabIndex={0}
      aria-valuenow={Math.round(props.share * 100)} aria-valuemin={20} aria-valuemax={80}
      onPointerDown={(e) => {
        const box = e.currentTarget.parentElement!.getBoundingClientRect();
        drag.current = { y: e.clientY, share: props.share, height: box.height };
        document.body.classList.add('resizing-rows');
        e.preventDefault();
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp') props.onShare(Math.min(0.8, props.share + 0.05));
        if (e.key === 'ArrowDown') props.onShare(Math.max(0.2, props.share - 0.05));
      }} />
  );
}
