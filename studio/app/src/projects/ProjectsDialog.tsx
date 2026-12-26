// Albums (Claude's projects): folders of tracks. A project has a memory (what Shawarma
// should know for every song in it) and the sounds to build with; the assistant gets both for any song
// in the project. A page in place of the chat and the song panel (the sidebar stays): the list first,
// then one album: its name, colour, memory, tracks and sounds. Changes save as you go.
import { useEffect, useRef, useState } from 'react';
import type { ProjectSummary, SongGroup } from '@shawarma/shared';
import { createGroup, deleteGroup, listGroups, updateGroup } from '../api';
import { PaletteEditor } from './PaletteEditor';
import { AlbumDot, colorNames } from '../shell/Sidebar';
import { t } from '../i18n';
import { appErrorText } from '../songs/pageError';

export interface ProjectsDialogProps {
  songs: ProjectSummary[];
  /** Plays a palette pick (▶), and stops it. */
  play(code: string): void;
  stop(): void;
  /** Open a project straight away (e.g. the current song's). */
  initialId?: string | null;
  onOpenSong(id: string): void;
  /** New chat inside the project. */
  onNewChat(groupId: string): void;
  onClose(): void;
  /** Download album (ZIP): one MP3 per song; `downloading`: how far it is, for the album being downloaded. */
  onDownloadAlbum?(groupId: string): void;
  downloading?: { groupId: string; text: string } | null;
  /** Song export is Pro: the button says so (it opens the upgrade prompt). */
  downloadNote?: string;
  /** The song open behind the page ("Back to <name>"); null on an unsaved sketch. */
  backTo?: string | null;
  /** The albums changed here (name, colour…): the sidebar follows. */
  onGroups?(groups: SongGroup[]): void;
}

export function ProjectsDialog(props: ProjectsDialogProps) {
  const [groups, setGroups] = useState<SongGroup[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(props.initialId ?? null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { listGroups().then(setGroups, (e) => setError(appErrorText(e))); }, []);
  useEffect(() => { setOpenId(props.initialId ?? null); }, [props.initialId]);
  const open = groups?.find((g) => g.id === openId) ?? null;
  const onGroups = useRef(props.onGroups); onGroups.current = props.onGroups;
  const saved = (gs: SongGroup[]) => { setGroups(gs); onGroups.current?.(gs); };
  const page = useRef<HTMLElement>(null);
  useEffect(() => { page.current?.querySelector<HTMLElement>('h1')?.focus(); }, [openId]);
  // Escape goes back to the song (as the dialog did)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[role="dialog"]')) return;
      if ((e.target as HTMLElement)?.closest?.('[role="menu"]')) return;
      props.onClose();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  const make = async () => {
    setError(null);
    try {
      const g = await createGroup({ name: t('studio.albums.newAlbum') });
      setGroups((x) => { const gs = [g, ...(x ?? [])]; onGroups.current?.(gs); return gs; });
      setOpenId(g.id);
    } catch (e) { setError(appErrorText(e)); }
  };

  const back = props.backTo ? t('studio.albums.backTo', { name: props.backTo }) : t('studio.albums.backToTrack');
  return (
    <section ref={page} className="albums-page projects-dialog" aria-label={open ? t('studio.albums.albumNamed', { name: open.name }) : t('studio.sidebar.albums')}>
      <nav className="albums-crumbs" aria-label={t('studio.albums.whereYouAre')}>
        <button className="link-button" onClick={props.onClose}><svg className="ic ic-3 flip-rtl" viewBox="0 0 12 12" aria-hidden="true"><path d="M7.5 3L4.5 6l3 3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg> {back}</button>
        <span aria-hidden="true">·</span>
        {open ? <button className="link-button" onClick={() => setOpenId(null)}>{t('studio.sidebar.albums')}</button> : <span>{t('studio.sidebar.albums')}</span>}
        {open && <><span aria-hidden="true">/</span><span className="albums-crumb-here">{open.name}</span></>}
      </nav>
      {error && <p role="alert" className="err-text">{error}</p>}
      {!open && groups && (
        <>
          <div className="albums-title">
            <h1 tabIndex={-1}>{t('studio.sidebar.albums')}</h1>
            <button className="btn btn-primary" onClick={() => void make()}>{t('studio.albums.newAlbum')}</button>
          </div>
          <p className="muted">{t('studio.albums.intro')}</p>
          {groups.length === 0
            ? <p className="groups-empty">{t('studio.albums.none')}</p>
            : (
              <ul className="groups-list">
                {groups.map((g) => (
                  <li key={g.id}>
                    <button className="group-card" onClick={() => setOpenId(g.id)}>
                      <strong><AlbumDot color={g.color} />{g.name}</strong>
                      <span className="group-memory">{g.memory || t('studio.albums.noMemory')}</span>
                      <span className="muted">{t('studio.tracks', { count: g.songs })}{g.palette?.roles.length ? t('studio.albums.soundsCount', { count: g.palette.roles.length }) : ''}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
        </>
      )}
      {open && (
        <GroupPage key={open.id} group={open} songs={props.songs.filter((s) => s.groupId === open.id)} play={props.play} stop={props.stop}
          onSaved={saved} onError={setError}
          onOpenSong={(id) => { props.onOpenSong(id); props.onClose(); }}
          onNewChat={() => { props.onNewChat(open.id); props.onClose(); }}
          onDownload={props.onDownloadAlbum ? () => props.onDownloadAlbum!(open.id) : undefined} downloadNote={props.downloadNote}
          downloading={props.downloading ? (props.downloading.groupId === open.id ? props.downloading.text : '') : null}
          onDeleted={(gs) => { saved(gs); setOpenId(null); }} />
      )}
    </section>
  );
}

function GroupPage(props: {
  group: SongGroup; songs: ProjectSummary[]; play(code: string): void; stop(): void;
  onSaved(g: SongGroup[]): void; onError(m: string | null): void; onOpenSong(id: string): void; onNewChat(): void; onDeleted(g: SongGroup[]): void;
  onDownload?(): void; downloadNote?: string;
  /** null: no album is downloading; '': another one is; else how far this one is ("3 of 8"). */
  downloading?: string | null;
}) {
  const g = props.group;
  const [name, setName] = useState(g.name);
  const [memory, setMemory] = useState(g.memory);
  const [confirm, setConfirm] = useState(false);
  const [state, setState] = useState<'' | 'saving' | 'saved'>('');
  const timer = useRef(0);
  const last = useRef({ name: g.name, memory: g.memory });

  // saves as you go: a moment after typing stops, and when a field is left
  const save = async (next: { name?: string; memory?: string; color?: number | null }) => {
    window.clearTimeout(timer.current);
    const n = next.name ?? name, m = next.memory ?? memory;
    if (next.color === undefined && n === last.current.name && m === last.current.memory) return;
    props.onError(null); setState('saving');
    try {
      props.onSaved(await updateGroup(g.id, { name: n, memory: m, ...(next.color !== undefined ? { color: next.color } : {}) }));
      last.current = { name: n, memory: m }; setState('saved');
    } catch (e) { setState(''); props.onError(appErrorText(e)); }
  };
  const later = (next: { name?: string; memory?: string }) => { setState(''); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => void save(next), 800); };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const remove = async () => {
    if (!confirm) { setConfirm(true); return; }
    try { props.onDeleted(await deleteGroup(g.id)); } catch (e) { props.onError(appErrorText(e)); }
  };

  return (
    <>
      <div className="albums-title">
        <h1 tabIndex={-1}><AlbumDot color={g.color} />{g.name}</h1>
        <div className="groups-head-actions">
          {props.onDownload && props.songs.length > 0 && (
            <button className="btn btn-outline" disabled={props.downloading != null} aria-busy={Boolean(props.downloading)} onClick={props.onDownload}
              title={t('studio.albums.downloadTitle')}>{t('studio.albums.download')}{props.downloadNote ? ` · ${props.downloadNote}` : ''}</button>
          )}
          <button className="btn btn-primary" onClick={props.onNewChat}>{t('studio.albums.newTrackHere')}</button>
        </div>
      </div>
      {props.downloading && <p className="muted album-progress" role="status">{props.downloading}</p>}
      <div className="albums-columns">
        <div className="albums-col">
          <label className="field">
            <span>{t('studio.albums.name')}</span>
            <input type="text" value={name} maxLength={80} onChange={(e) => { setName(e.target.value); later({ name: e.target.value }); }} onBlur={() => void save({})} />
          </label>
          <div className="field">
            <span id={`album-colour-${g.id}`}>{t('studio.sidebar.colour')}</span>
            <div className="album-colors" role="radiogroup" aria-labelledby={`album-colour-${g.id}`}>
              {[null, 1, 2, 3, 4, 5, 6].map((c) => (
                <button key={c ?? 0} type="button" role="radio" aria-checked={(g.color ?? null) === c} aria-label={c ? colorNames()[c - 1] : t('studio.sidebar.noColour')}
                  className={`album-swatch${c ? ` c${c}` : ' none'}`} onClick={() => void save({ color: c })} />
              ))}
            </div>
          </div>
          <label className="field">
            <span>{t('studio.albums.memory')}</span>
            <textarea rows={5} value={memory} maxLength={4000} placeholder={t('studio.albums.memoryPlaceholder')}
              onChange={(e) => { setMemory(e.target.value); later({ memory: e.target.value }); }} onBlur={() => void save({})} />
          </label>
          <p className="muted albums-saved" aria-live="polite">{state === 'saving' ? t('studio.saving') : state === 'saved' ? t('studio.saved') : ''}</p>
          <h3>{t('studio.albums.tracksCount', { count: props.songs.length })}</h3>
          {props.songs.length === 0
            ? <p className="muted">{t('studio.albums.noTracks')}</p>
            : <ul className="group-songs">{props.songs.map((s) => <li key={s.id}><button className="link-button" onClick={() => props.onOpenSong(s.id)}>{s.name}</button></li>)}</ul>}
        </div>
        <div className="albums-col">
          <h3 className="palette-title">{t('studio.app.tabSounds')}</h3>
          <PaletteEditor group={g} onSaved={props.onSaved} play={props.play} stop={props.stop} />
        </div>
      </div>
      <div className="albums-delete">
        {confirm && <span className="muted">{t('studio.albums.tracksStay')}</span>}
        <button className={`btn ${confirm ? 'btn-danger' : 'btn-ghost'}`} onClick={() => void remove()}>{confirm ? t('studio.albums.deleteThis') : t('studio.albums.delete')}</button>
      </div>
    </>
  );
}
