import { useState, type ReactNode } from 'react';
import { ProjectMenu } from './Sidebar';
import { t } from '../i18n';

/** One place the laptop's track panel can show from More (Code, Sounds, History, Downloads, Log), with a line on what it is. */
export interface PanelItem { id: string; label: string; hint?: string; badge?: ReactNode }

/**
 * The laptop's More: one menu for the code and the tools, each shown in the track panel with a way back to the
 * Player. The panel on screen is marked; `badge` (new errors in the Log) shows on the button as well.
 */
export function MoreMenu(props: { items: PanelItem[]; current: string | null; onPick(id: string): void; badge?: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="more-menu">
      <button type="button" className={`btn btn-outline more-button${open ? ' open' : ''}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {t('studio.panels.more')}{props.badge}
        <svg className="ic ic-3" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open && (
        <ProjectMenu className="more-list" onClose={() => setOpen(false)}>
          {props.items.map((it) => (
            <button key={it.id} type="button" role="menuitem" className="more-item" aria-current={it.id === props.current ? 'true' : undefined}
              onClick={() => { setOpen(false); props.onPick(it.id); }}>
              <strong>{it.label}{it.badge}</strong>
              {it.hint && <span>{it.hint}</span>}
            </button>
          ))}
        </ProjectMenu>
      )}
    </div>
  );
}

/** The way back at the start of the track panel's top bar: "‹ Player", then the name of what is shown ("Code", "Sounds"). */
export function PanelBack(props: { back: string; title: string; onBack(): void }) {
  return (
    <div className="panel-back">
      <button type="button" className="btn btn-ghost panel-back-button" onClick={props.onBack}>
        <svg className="ic ic-3 flip-rtl" viewBox="0 0 12 12" aria-hidden="true"><path d="M7.5 3L4.5 6l3 3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
        {props.back}
      </button>
      <h2 className="panel-title">{props.title}</h2>
    </div>
  );
}
