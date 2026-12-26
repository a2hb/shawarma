// The Code tab's status bar: run selection, the song's sections, visual presets and tempo on the left
// (folded into a "more" menu when the panel is narrow), then the notice, checks and the level meter.
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { InspectReport } from '@shawarma/shared';
import type { EditorHandle } from './Editor';
import { CheckBadges } from '../checks/CheckBadges';
import { LevelMeter } from '../meter/LevelMeter';
import { sectionOutline } from './outline';
import { fmtTime } from './sectionWidgets';
import { DEFAULT_CPS, describeTempo, nudgeTempo, readTempo } from './tempo';
import { VISUALS, activeVisuals, toggleVisual } from '../visuals/presets';
import './statusbar.css';
import { t } from '../i18n';

interface Props {
  editor: RefObject<EditorHandle | null>;
  code: string;
  report: InspectReport | null;
  inspected: { report: InspectReport; code: string } | null;
  inspectOffline: boolean;
  notice: string;
  /** Some code is selected: the run button plays only that part, otherwise the whole song. */
  hasSelection: boolean;
  onRunSelection(): void;
  /** The song is playing: the run button becomes a red Stop all that cuts the sound at once. */
  playing?: boolean;
  /** The sound browser is shown under the code (instead of in its own tab). */
  splitSounds: boolean;
  onToggleSplitSounds(): void;
  onError(e: unknown): void;
}

/** A <details> popover that closes on Escape and on a click outside it. */
/** Closes a <details> menu on Escape (focus back on its summary) and on a pointer press outside it. */
export function useDismissableDetails(ref: RefObject<HTMLDetailsElement | null>) {
  // the element is looked up on each event, not when this mounts: a menu rendered later (the export
  // options appear once a project is open) is covered too
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const el = ref.current;
      if (el?.open && !el.contains(e.target as Node)) el.open = false;
    };
    const onKey = (e: KeyboardEvent) => {
      const el = ref.current;
      if (e.key !== 'Escape' || !el?.open || !el.contains(document.activeElement)) return;
      el.open = false;
      el.querySelector('summary')?.focus();
      e.stopPropagation();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey, true); };
  }, [ref]);
}

function Popover(props: { label: ReactNode; title: string; ariaLabel?: string; className?: string; children: ReactNode; onOpen?(): void; testId?: string }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useDismissableDetails(ref);
  return (
    <details ref={ref} className={`popover status-pop ${props.className ?? ''}`} data-testid={props.testId}
      onToggle={(e) => { if ((e.currentTarget as HTMLDetailsElement).open) props.onOpen?.(); }}>
      <summary className="btn btn-ghost" title={props.title} aria-label={props.ariaLabel}>{props.label}</summary>
      <div className="popover-panel">{props.children}</div>
    </details>
  );
}

export function SectionsPanel({ editor, code, inspected, onError }: Pick<Props, 'editor' | 'code' | 'inspected' | 'onError'>) {
  // the map describes the code it was made for; positions come from the current code when it still fits
  const map = inspected?.report.map ?? null;
  const items = sectionOutline(code, map);
  if (!items.length) {
    return <p className="muted status-note">{t('studio.status.noSections')}</p>;
  }
  return (
    <ul className="status-list" aria-label={t('studio.status.sections')}>
      {items.map(({ section, pos }) => (
        <li key={section.index} className="status-item">
          <button type="button" className="status-item-main" disabled={pos === null} title={pos === null ? t('studio.status.notFound') : t('studio.status.goTo', { name: section.label })}
            onClick={() => pos !== null && editor.current?.jumpTo(pos)}>
            <span className="status-item-label">{section.label}</span>
            <span className="status-item-meta">{fmtTime(section.startSec)}</span>
          </button>
          <button type="button" className="status-item-play" aria-label={t('studio.status.playFrom', { name: section.label })} title={t('studio.status.playFrom', { name: section.label })}
            onClick={() => editor.current?.playFrom(section.startCycle).catch(onError)}>▶</button>
        </li>
      ))}
    </ul>
  );
}

export function VisualsPanel({ editor, code }: Pick<Props, 'editor' | 'code'>) {
  const sel = editor.current?.getSelection() ?? { from: 0, to: 0 };
  const on = activeVisuals(code, sel);
  const toggle = (fn: (typeof VISUALS)[number]['fn']) => {
    const e = editor.current;
    if (!e) return;
    const edit = toggleVisual(e.getCode(), e.getSelection(), fn);
    if (edit) e.edit(edit, { focus: false });
  };
  return (
    <>
      <ul className="status-list" aria-label={t('studio.status.visuals')}>
        {VISUALS.map((v) => (
          <li key={v.fn}>
            <button type="button" aria-pressed={on.has(v.fn)} aria-label={t(v.label)} className="status-item-main status-check" onClick={() => toggle(v.fn)}>
              <span className="status-tick" aria-hidden="true">{on.has(v.fn) ? '✓' : ''}</span>
              <span className="status-item-label">{t(v.label)}</span>
              <code className="status-item-meta">.{v.fn}()</code>
            </button>
          </li>
        ))}
      </ul>
      <p className="muted status-note">{t('studio.status.appliesTo')}</p>
    </>
  );
}

export function TempoPanel({ editor, code, cps }: Pick<Props, 'editor' | 'code'> & { cps: number }) {
  const now = readTempo(code);
  const d = describeTempo(now?.cps ?? cps);
  const nudge = (steps: number) => {
    const e = editor.current;
    if (e) e.edit(nudgeTempo(e.getCode(), steps, cps), { focus: false });
  };
  // one nudge: a cycle a minute is 4 BPM; setcpm(124/4) moves by 1 BPM
  const unit = now?.fn === 'cps' ? t('studio.status.aLittle') : now?.den ? '1 BPM' : '4 BPM';
  return (
    <>
      <div className="tempo-row">
        <button type="button" className="btn btn-icon" aria-label={t('studio.status.slower')} title={t('studio.status.slowerBy', { unit })} onClick={(e) => nudge(e.shiftKey ? -5 : -1)}>−</button>
        <div className="tempo-value"><strong>{d.bpm}</strong> BPM</div>
        <button type="button" className="btn btn-icon" aria-label={t('studio.status.faster')} title={t('studio.status.fasterBy', { unit })} onClick={(e) => nudge(e.shiftKey ? 5 : 1)}>+</button>
      </div>
    </>
  );
}

export function StatusBar(props: Props) {
  const { editor, code, report, inspected, inspectOffline, notice, hasSelection, onRunSelection, onError, splitSounds, onToggleSplitSounds } = props;
  const [, rerender] = useState(0);
  const sections = inspected?.report.map?.sections.length ?? 0;
  const now = readTempo(code);
  const cps = now?.cps ?? inspected?.report.map?.cps ?? DEFAULT_CPS;
  const tempo = describeTempo(cps);
  const refresh = () => rerender((n) => n + 1);   // re-read the editor's selection when a menu opens

  const sectionsMenu = (
    <Popover label={<>{t('studio.status.sections')}{sections > 0 && <span className="status-count">{sections}</span>}</>} title={t('studio.status.sectionsTitle')} testId="sections-menu">
      <SectionsPanel editor={editor} code={code} inspected={inspected} onError={onError} />
    </Popover>
  );
  const visualsMenu = (
    <Popover label={t('studio.status.visuals')} title={t('studio.status.visualsTitle')} onOpen={refresh} testId="visuals-menu">
      <VisualsPanel editor={editor} code={code} />
    </Popover>
  );
  const tempoMenu = (
    <Popover label={<span className="tempo-readout">{tempo.bpm} BPM</span>} title={t('studio.status.tempoTitle', { bpm: tempo.bpm })} testId="tempo-menu">
      <TempoPanel editor={editor} code={code} cps={cps} />
    </Popover>
  );

  return (
    <footer className="status">
      {props.playing
        ? <button type="button" className="btn btn-stop" onClick={() => editor.current?.stop()} title={t('studio.status.stopTitle')}>
          <svg className="ic ic-2-5" viewBox="0 0 10 10" aria-hidden="true"><rect x="1" y="1" width="8" height="8" rx="1.5" fill="currentColor" /></svg>
          {t('studio.status.stopAll')}
        </button>
        : <button type="button" className="btn btn-go" onClick={onRunSelection} title={hasSelection ? t('studio.status.runSelectionTitle') : t('studio.status.runAllTitle')}>
          <svg className="ic ic-2-5x3" viewBox="0 0 10 12" aria-hidden="true"><path d="M1 1l8 5-8 5z" fill="currentColor" /></svg>
          {hasSelection ? t('studio.status.runSelection') : t('studio.status.runAll')}
        </button>}
      <div className="status-group status-tools">
        {sectionsMenu}
        {visualsMenu}
        {tempoMenu}
      </div>
      <Popover className="status-more" label="⋯" ariaLabel={t('studio.status.moreTools')} title={t('studio.status.moreTitle')} onOpen={refresh}>
        <h4>{t('studio.status.sections')}</h4>
        <SectionsPanel editor={editor} code={code} inspected={inspected} onError={onError} />
        <h4>{t('studio.status.visuals')}</h4>
        <VisualsPanel editor={editor} code={code} />
        <h4>{t('studio.status.tempo')}</h4>
        <TempoPanel editor={editor} code={code} cps={cps} />
      </Popover>
            <button type="button" className="btn btn-ghost split-toggle" aria-pressed={splitSounds} onClick={onToggleSplitSounds}
        title={splitSounds ? t('studio.status.splitOff') : t('studio.status.splitOn')}>
        <SplitIcon /><span className="split-label">{t('studio.status.soundsBelow')}</span>
      </button>
      <span className="keys"><kbd>⌘</kbd><kbd>⏎</kbd> {t('studio.sounds.keyPlay')} <kbd>⌘</kbd><kbd>.</kbd> {t('studio.status.keyStop')}</span>
      <span className="notice" title={notice} role="status">{notice}</span>
      <div className="status-group status-health">
        <CheckBadges report={report} offline={inspectOffline} />
        <LevelMeter />
      </div>
    </footer>
  );
}

const SplitIcon = () => (
  <svg className="ic ic-3-5" viewBox="0 0 14 14" aria-hidden="true">
    <rect x="1.5" y="1.5" width="11" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <path d="M1.5 7.5h11" stroke="currentColor" strokeWidth="1.4" />
    <rect className="ic-dim" x="2.2" y="8.2" width="9.6" height="3.6" rx="1" fill="currentColor" />
  </svg>
);
