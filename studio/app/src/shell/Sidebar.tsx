import { Mark } from '../brand/Mark';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import type { ProjectSummary, SongGroup } from '@shawarma/shared';
import { t } from '../i18n';
import { useFriend } from '../friend/store';
import { menuMove } from './keys';

/** Track actions offered in each row's menu (and the title menu); optional ones only show when provided. */
export interface ProjectActions {
  onOpen(id: string): void;
  onNew(): void;
  onRename(id: string): void;
  onDuplicate?(id: string): void;
  onDelete?(id: string): void;
  onReveal?(id: string): void;
  /** Opens the New track dialog on its Import tab. */
  onImport?(): void;
  /** Pins a track to the top of the sidebar, or unpins it. */
  onPin?(id: string, pinned: boolean): void;
  /** Moves a track into an album, or out of it (null). */
  onMove?(id: string, groupId: string | null): void;
  /** Opens Move to album… (a search, New album, No album and the albums) for a track. */
  onMoveTo?(id: string): void;
}

/**
 * A menu of actions (a track's ⋯, the title menu): focus moves to its first item (arrow keys move between
 * items, Home and End to the first and last), and Escape, a press outside it or focus leaving it closes it; Escape gives focus back to its button.
 */
export function ProjectMenu(props: { onClose(): void; children: ReactNode; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const onClose = useRef(props.onClose);
  onClose.current = props.onClose;
  useEffect(() => {
    const el = box.current!;
    el.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const owner = el.parentElement;   // the row or the title: its button toggles the menu itself
    const outside = (e: PointerEvent) => { if (!owner?.contains(e.target as Node)) onClose.current(); };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, []);
  const items = () => Array.from(box.current!.querySelectorAll<HTMLElement>('[role="menuitem"]'));
  const onKey = (e: ReactKeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      box.current!.parentElement?.querySelector<HTMLElement>('[aria-haspopup="menu"]')?.focus();
      onClose.current();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      const all = items().filter((x) => !x.hasAttribute('disabled'));
      menuMove(all, e.key);
    } else if (e.key === 'Tab') onClose.current();
  };
  return (
    <div ref={box} className={`menu${props.className ? ` ${props.className}` : ''}`} role="menu" onKeyDown={onKey}
      onBlur={(e) => { if (e.relatedTarget && !box.current!.parentElement?.contains(e.relatedTarget as Node)) onClose.current(); }}>
      {props.children}
    </div>
  );
}

/** The items of a track's menu, shared by the sidebar rows and the title menu. */
export function TrackMenuItems(props: ProjectActions & { track: ProjectSummary; groups?: SongGroup[]; close(): void }) {
  const p = props.track;
  const act = (fn?: (id: string) => void) => () => { props.close(); fn?.(p.id); };
  const album = props.groups?.find((g) => g.id === p.groupId);
  return (
    <>
      <button role="menuitem" onClick={act(props.onRename)}>{t('studio.rename')}</button>
      {props.onPin && <button role="menuitem" onClick={() => { props.close(); props.onPin!(p.id, !p.pinnedAt); }}>{p.pinnedAt ? t('studio.sidebar.unpin') : t('studio.sidebar.pin')}</button>}
      {props.onDuplicate && <button role="menuitem" onClick={act(props.onDuplicate)}>{t('studio.sidebar.duplicate')}</button>}
      {props.onReveal && <button role="menuitem" onClick={act(props.onReveal)}>{t('studio.sidebar.reveal')}</button>}
      {props.onImport && <button role="menuitem" onClick={() => { props.close(); props.onImport!(); }}>{t('studio.sidebar.import')}</button>}
      {/* one item however many albums there are: the dialog searches them (MoveDialog) */}
      {props.onMoveTo && <button role="menuitem" onClick={() => { props.close(); props.onMoveTo!(p.id); }}>{t('studio.sidebar.moveTo')}</button>}
      {props.onMove && album && <button role="menuitem" onClick={() => { props.close(); props.onMove!(p.id, null); }}>{t('studio.sidebar.removeFrom', { album: album.name })}</button>}
      {props.onDelete && <><div className="menu-divider" role="separator" /><button role="menuitem" className="danger" onClick={act(props.onDelete)}>{t('studio.sidebar.deleteItem')}</button></>}
    </>
  );
}

const byRecent = (a: ProjectSummary, b: ProjectSummary) => b.updatedAt.localeCompare(a.updatedAt);

/**
 * The left column, after Claude and Codex: the name, New track and Albums, then the tracks in plain one-line
 * rows: Pinned first, each album with its tracks, then Recents (the rest). The account sits at the foot.
 */
export function Sidebar(props: ProjectActions & {
  projects: ProjectSummary[]; projectId: string | null; disabled?: boolean; onSettings(): void; /** Absent: no close button (the simple phone app's My songs is a view, not a drawer). */ onCollapse?(): void;
  /** Hosted mode: the account menu, at the foot (it holds Settings and the Trash). */
  account?: ReactNode;
  /** Hosted on a laptop: the account (with Settings and the Trash) is in the track panel's top bar, not at the foot. */
  accountElsewhere?: boolean;
  /** Opens the Trash (deleted tracks); local mode shows it at the foot. */
  onTrash?(): void;
  /** The name of the collapse button (on a phone it closes the drawer). */
  collapseLabel?: string;
  /** Slid shut (desktop): kept in the page for the animation, out of reach for keyboard and screen readers. */
  closed?: boolean;
  /** Albums: the sections of the list, and the Albums dialog (one album, or all of them). */
  groups?: SongGroup[];
  onAlbums?(groupId?: string): void;
  /** Hosted: the usage card (account/UsageCard.tsx), at the foot above "Learn the code". */
  usage?: ReactNode;
  /** Hosted: the guides (/learn), opened in a new tab from the foot, above the account. */
  learnHref?: string;
  /** An album heading's "+": a new track in that album (Recents' "+" is onNew). */
  onNewIn?(groupId: string): void;
  /** An album's ⋯ > Colour: one of the six track colours, or none (null). */
  onColor?(groupId: string, color: number | null): void;
}) {
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => { if (searching) search.current?.focus(); }, [searching]);

  const sections = useMemo(() => {
    const q = query.trim().toLowerCase();
    const shown = [...props.projects].sort(byRecent).filter((p) => !q || p.name.toLowerCase().includes(q));
    const pinned = shown.filter((p) => p.pinnedAt).sort((a, b) => b.pinnedAt!.localeCompare(a.pinnedAt!));
    const rest = shown.filter((p) => !p.pinnedAt);
    const albums = (props.groups ?? [])
      .map((g) => ({ id: g.id, label: g.name, tracks: rest.filter((p) => p.groupId === g.id) }))
      .filter((s) => s.tracks.length > 0);   // empty albums live in the Albums dialog
    const inAlbum = new Set(albums.flatMap((s) => s.tracks.map((t) => t.id)));
    return [
      ...(pinned.length ? [{ id: 'pinned', label: t('studio.sidebar.pinned'), tracks: pinned, album: false }] : []),
      ...albums.map((a) => ({ ...a, album: true })),
      { id: 'recents', label: t('studio.sidebar.recents'), tracks: rest.filter((p) => !inAlbum.has(p.id)), album: false },
    ];
  }, [props.projects, props.groups, query]);
  const count = sections.reduce((n, s) => n + s.tracks.length, 0);
  const colorOf = (groupId?: string | null) => props.groups?.find((g) => g.id === groupId)?.color ?? null;

  const friendDots = useFriend().dots;
  const row = (p: ProjectSummary, inAlbum = false) => (
    <li key={p.id} className={menu === p.id ? 'menu-open' : undefined}>
      <button className={`project-item${p.id === props.projectId ? ' active' : ''}`} aria-current={p.id === props.projectId ? 'page' : undefined}
        aria-label={p.name} title={p.name} disabled={props.disabled} onClick={() => props.onOpen(p.id)}>
        {!inAlbum && <AlbumDot color={colorOf(p.groupId)} />}<span className="project-name">{p.name}</span>
        {friendDots[p.id] > 0 && <span className="friend-dot" role="img" aria-label={t('chat.pass.dot')} />}
      </button>
      <button className="btn btn-ghost btn-icon project-more" aria-label={t('studio.sidebar.moreFor', { name: p.name })} aria-haspopup="menu" aria-expanded={menu === p.id}
        disabled={props.disabled} onClick={() => setMenu(menu === p.id ? null : p.id)}>{MORE_ICON}</button>
      {menu === p.id && (
        <ProjectMenu onClose={() => setMenu(null)}>
          <TrackMenuItems {...props} track={p} close={() => setMenu(null)} />
        </ProjectMenu>
      )}
    </li>
  );

  return (
    <nav className="sidebar" aria-label={t('studio.sidebar.label')} inert={props.closed || undefined}>
      <div className="sidebar-head app-header">
        <span className="wordmark"><Mark size={26} />Shawarma</span>
        <div className="sidebar-head-tools">
          <button className="btn btn-ghost btn-icon" aria-label={t('studio.sidebar.find')} title={t('studio.sidebar.find')} aria-pressed={searching}
            onClick={() => { setSearching((s) => !s); setQuery(''); }}>{SEARCH_ICON}</button>
          {props.onCollapse && <button className="btn btn-ghost btn-icon" aria-label={props.collapseLabel ?? t('studio.sidebar.hide')} title={props.collapseLabel ?? t('studio.sidebar.hide')} onClick={props.onCollapse}>
            {props.collapseLabel ? CLOSE_ICON : PANEL_ICON}
          </button>}
        </div>
      </div>
      <div className="sidebar-actions">
        <button className="side-row new-project" disabled={props.disabled} onClick={props.onNew}>{PLUS_ICON}{t('studio.sidebar.newTrack')}</button>
        {props.onAlbums && <button className="side-row" disabled={props.disabled} onClick={() => props.onAlbums!()}>{ALBUM_ICON}{t('studio.sidebar.albums')}</button>}
        {searching && (
          <input ref={search} className="sidebar-search" type="search" placeholder={t('studio.sidebar.find')} aria-label={t('studio.sidebar.find')} value={query}
            onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { setSearching(false); setQuery(''); } }} />
        )}
      </div>
      <div className="project-sections">
        {!props.projectId && (
          <ul className="project-list"><li><span className="project-item active" aria-current="page"><span className="project-name">{t('studio.unsavedSketch')}</span></span></li></ul>
        )}
        {sections.map((s) => (s.tracks.length > 0 || s.id === 'recents') && (
          <section key={s.id} className="project-section" aria-label={s.label}>
            <div className="sidebar-label-row">
              {s.album && props.onAlbums
                ? <h2 className="sidebar-label"><button className="sidebar-label-link" onClick={() => props.onAlbums!(s.id)} title={t('studio.sidebar.openAlbumNamed', { name: s.label })}><AlbumDot color={colorOf(s.id)} />{s.label}</button></h2>
                : <h2 className="sidebar-label">{s.label}</h2>}
              {s.album && props.onColor && (
                <span className={`sidebar-label-menu${menu === `album:${s.id}` ? ' menu-open' : ''}`}>
                  <button className="btn btn-ghost btn-icon sidebar-label-new" aria-label={t('studio.sidebar.moreFor', { name: s.label })} aria-haspopup="menu" aria-expanded={menu === `album:${s.id}`}
                    disabled={props.disabled} onClick={() => setMenu(menu === `album:${s.id}` ? null : `album:${s.id}`)}>{MORE_ICON}</button>
                  {menu === `album:${s.id}` && (
                    <ProjectMenu onClose={() => setMenu(null)}>
                      {props.onAlbums && <button role="menuitem" onClick={() => { setMenu(null); props.onAlbums!(s.id); }}>{t('studio.sidebar.openAlbum')}</button>}
                      <div className="menu-label" id={`colour-${s.id}`}>{t('studio.sidebar.colour')}</div>
                      <div className="album-colors" role="group" aria-labelledby={`colour-${s.id}`}>
                        {[null, 1, 2, 3, 4, 5, 6].map((c) => (
                          <button key={c ?? 0} role="menuitemradio" aria-checked={colorOf(s.id) === c} aria-label={c ? colorNames()[c - 1] : t('studio.sidebar.noColour')}
                            className={`album-swatch${c ? ` c${c}` : ' none'}`} onClick={() => { setMenu(null); props.onColor!(s.id, c); }} />
                        ))}
                      </div>
                    </ProjectMenu>
                  )}
                </span>
              )}
              {/* like the Claude desktop app: a "+" at the right of the heading, shown on hover or focus */}
              {(s.id === 'recents' || (s.album && props.onNewIn)) && (
                <button className="btn btn-ghost btn-icon sidebar-label-new" aria-label={t('studio.sidebar.newIn', { name: s.label })} title={t('studio.sidebar.newIn', { name: s.label })} disabled={props.disabled}
                  onClick={() => (s.album ? props.onNewIn!(s.id) : props.onNew())}>{PLUS_ICON}</button>
              )}
            </div>
            <ul className="project-list">{s.tracks.map((t) => row(t, s.album))}</ul>
          </section>
        ))}
        {query && count === 0 && <p className="muted sidebar-empty">{t('studio.sidebar.noMatch', { query })}</p>}
      </div>
      <div className="sidebar-foot">
        {props.usage}
        {props.learnHref && <a className="side-row" href={props.learnHref} target="_blank" rel="noopener">{LEARN_ICON}{t('studio.sidebar.learn')}</a>}
        {props.account}
        {!props.account && !props.accountElsewhere && props.onTrash && <button className="side-row" onClick={props.onTrash} disabled={props.disabled}>{TRASH_ICON}{t('studio.sidebar.trash')}</button>}
        {!props.account && !props.accountElsewhere && <button className="side-row" aria-label={t('studio.sidebar.settings')} onClick={props.onSettings}>{SETTINGS_ICON}{t('studio.sidebar.settings')}</button>}
      </div>
    </nav>
  );
}

/** The six album colours (the player's track colours, --track-1 to 6), named for screen readers. */
export const colorNames = () => [t('studio.colour.orange'), t('studio.colour.blue'), t('studio.colour.green'), t('studio.colour.purple'), t('studio.colour.yellow'), t('studio.colour.teal')];
/** A small dot in an album's colour (nothing when it has none). */
export function AlbumDot({ color }: { color: number | null | undefined }) {
  return color ? <span className={`album-dot c${color}`} aria-hidden="true" /> : null;
}

// Drawn icons (text characters like ⚙ turn into colour emoji on Safari and iPhone)
const icon = (d: ReactNode) => <svg className="ic ic-4 side-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
export const TRASH_ICON = icon(<><path d="M2.5 4h11" /><path d="M6 4V2.5h4V4" /><path d="M3.8 4l.7 9.5h7l.7-9.5" /><path d="M6.7 6.8v4.4M9.3 6.8v4.4" /></>);
export const SETTINGS_ICON = icon(<><circle cx="8" cy="8" r="2.2" /><path d="M8 1.8v1.6M8 12.6v1.6M1.8 8h1.6M12.6 8h1.6M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M3.6 12.4l1.1-1.1M11.3 4.7l1.1-1.1" /></>);
const LEARN_ICON = icon(<><path d="M2.5 3.5c2-.8 3.8-.6 5.5.6 1.7-1.2 3.5-1.4 5.5-.6v9c-2-.8-3.8-.6-5.5.6-1.7-1.2-3.5-1.4-5.5-.6z" /><path d="M8 4.1v9" /></>);
const PLUS_ICON = icon(<path d="M8 3v10M3 8h10" />);
const ALBUM_ICON = icon(<><rect x="2" y="2" width="12" height="12" rx="2" /><circle cx="8" cy="8" r="2.5" /><circle cx="8" cy="8" r="0.6" /></>);
const SEARCH_ICON = icon(<><circle cx="7" cy="7" r="4.2" /><path d="M10.2 10.2L13.5 13.5" /></>);
const PANEL_ICON = icon(<><rect x="2" y="2.5" width="12" height="11" rx="2" /><path d="M6 2.5v11" /></>);
const CLOSE_ICON = icon(<path d="M4 4l8 8M12 4l-8 8" />);
const MORE_ICON = icon(<><circle cx="3.5" cy="8" r="0.9" fill="currentColor" /><circle cx="8" cy="8" r="0.9" fill="currentColor" /><circle cx="12.5" cy="8" r="0.9" fill="currentColor" /></>);
