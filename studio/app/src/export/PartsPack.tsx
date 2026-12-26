// The parts pack: one zip with each part of the track as its own WAV, the whole track, a MIDI file, a file that
// loops with no gap and the sound credits. On a laptop it is the first card of the Downloads tab (PartsCard); on a
// phone a line of the ⋯ list. On Free both show a Pro mark and open the upgrade dialog with "The parts pack is part
// of Pro" (`onWall`); the server refuses it too. The pack is made on the server, one file after another; the card
// asks how far it is every 2 seconds while it is made.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ServerError } from '../api';
import { t } from '../i18n';
import { track } from '../seo/track';
import { useBigSheet } from '../shell/bigSheet';
import { DialogFrame } from '../shell/dialog';
import { CloseIcon, type MenuAction } from '../shell/PhoneShell';
import { formatBytes } from './ExportsTab';
import { deleteParts, downloadPack, getParts, makeParts, packBusy, packProgress, packReady, packRows, type PackKind, type PackView } from './partsApi';
import './partsPack.css';
import { appErrorText } from '../songs/pageError';

const POLL_MS = 2000;

/** One track's pack: the server's view of it, kept fresh while the pack is made. */
export function usePartsPack(projectId: string | null, opts: { onWall(): void; kind?: PackKind }) {
  const { kind = 'parts' } = opts;
  const [view, setView] = useState<PackView | null>(null);
  const [error, setError] = useState('');
  const [asking, setAsking] = useState(false);
  const wall = useRef(opts.onWall);
  wall.current = opts.onWall;
  // the pack this page asked for: `parts-made` is counted when it is ready
  const asked = useRef<string | null>(null);
  const take = useCallback((v: PackView) => {
    setView(v);
    if (v.pack?.status === 'done' && asked.current === v.pack.id) {
      asked.current = null;
      if (kind === 'game') track('game-made', { layers: v.pack.manifest?.game?.layers ? 'yes' : 'no' });
      else track('parts-made', { parts: String(v.pack.manifest?.files.filter((f) => f.kind === 'part').length ?? 0) });
    }
  }, [kind]);
  const load = useCallback(async () => {
    if (!projectId) { setView(null); return; }
    try { take(await getParts(projectId, kind)); setError(''); } catch (e) { setError(appErrorText(e)); }
  }, [projectId, take, kind]);
  useEffect(() => { setView(null); setError(''); void load(); }, [load]);
  const busy = packBusy(view);
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => { void load(); }, POLL_MS);
    return () => clearInterval(timer);
  }, [busy, load]);

  const request = async () => {
    if (!projectId || asking) return;
    setAsking(true);
    try {
      const v = await makeParts(projectId, kind);
      if (v.pack && v.pack.status !== 'done') asked.current = v.pack.id;
      take(v);
      setError('');
    } catch (e) {
      if (e instanceof ServerError && e.code === `pro_${kind}`) { if (kind === 'parts') showWall(wall.current); else wall.current(); return; }
      setError(appErrorText(e));
    } finally { setAsking(false); }
  };
  const remove = async () => {
    if (!projectId) return;
    try { await deleteParts(projectId, kind); asked.current = null; await load(); } catch (e) { setError(appErrorText(e)); }
  };
  return { view, error, asking, busy, request, remove, reload: load };
}

/** The upgrade dialog for the pack (counted). */
function showWall(onWall: () => void) {
  track('parts-paywall');
  onWall();
}

export const DownloadGlyph = () => (
  <svg className="ic ic-4" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 3.5v9M6.5 9 10 12.5 13.5 9M4 16h12" /></svg>
);
/** The ⋯ list's icon for the pack: three sliders, one line each (the line icons of PhoneShell). */
export const PartsIcon = () => (
  <svg className="phone-icon ic ic-5" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3.5 5.5h13M3.5 10h13M3.5 14.5h13" /><path d="M7 4v3M13 8.5v3M8.5 13v3" />
  </svg>
);

/** The files of the pack, one row each: a part's colour, the file's name, what it is (laptop) and its size. */
export function PartsList(props: { view: PackView; phone?: boolean }) {
  const rows = packRows(props.view);
  return (
    <ul className="parts-list" aria-label={t('studio.parts.files')}>
      {rows.map((r) => (
        <li key={r.file} className="parts-row">
          <span className={`parts-dot${r.colour ? '' : ' plain'}`} style={r.colour ? { ['--lane' as string]: r.colour } : undefined} aria-hidden="true" />
          <span className="parts-file"><bdi dir="ltr">{r.file}</bdi></span>
          {!props.phone && <span className="parts-what">{r.what}</span>}
          {r.bytes !== undefined && <span className="parts-size">{formatBytes(r.bytes)}</span>}
        </li>
      ))}
    </ul>
  );
}

export type Pack = ReturnType<typeof usePartsPack>;

/** The notes under the list: why there is no MIDI file, an older version, the wait, a refusal. */
function PartsNotes(props: { pack: Pack }) {
  const { view, error } = props.pack;
  if (!view) return error ? <p role="alert" className="err-text parts-note">{error}</p> : null;
  const ready = packReady(view);
  const notes: ReactNode[] = [];
  if (view.tooMany) notes.push(<p key="many" className="muted parts-note">{t('studio.parts.tooMany', { count: view.tooMany, max: view.maxParts })}</p>);
  if (ready && !ready.current) notes.push(<p key="old" className="muted parts-note">{t('studio.parts.older')}</p>);
  if (ready && ready.manifest && !ready.manifest.midi) notes.push(<p key="midi" className="muted parts-note">{t('studio.parts.noMidi')}</p>);
  if (packBusy(view)) notes.push(<p key="wait" className="muted parts-note" aria-live="polite">{t('studio.parts.wait')}</p>);
  if (view.pack?.status === 'failed' && view.pack.code !== 'pack_cancelled') notes.push(<p key="failed" role="alert" className="err-text parts-note">{view.pack.error}</p>);
  if (error) notes.push(<p key="error" role="alert" className="err-text parts-note">{error}</p>);
  return <>{notes}</>;
}

/** The pack's one main action: Get the parts, how far it is, or Download the zip. */
function PartsAction(props: { pack: Pack; onWall(): void; phone?: boolean }) {
  const { view, busy, asking, request } = props.pack;
  if (!view) return null;
  const ready = packReady(view);
  const parts = view.files.filter((f) => f.kind === 'part').length;
  const get = () => {
    track('parts-open', { plan: view.allowed ? 'paid' : 'free', from: props.phone ? 'phone' : 'laptop' });
    if (!view.allowed) { showWall(props.onWall); return; }
    void request();
  };
  if (busy) {
    return <button type="button" className="btn btn-outline parts-main" disabled aria-busy="true">{packProgress(view)}</button>;
  }
  if (ready && (ready.current || !view.allowed)) {
    return (
      <button type="button" className="btn btn-primary parts-main" onClick={() => downloadPack(ready.url!, ready.file!, ready.manifest?.files.filter((f) => f.kind === 'part').length ?? parts)}>
        <DownloadGlyph />{t('studio.parts.download', { size: formatBytes(ready.bytes ?? 0) })}
      </button>
    );
  }
  return (
    <button type="button" className={`btn ${view.allowed ? 'btn-primary' : 'btn-outline'} parts-main`} disabled={asking || Boolean(view.tooMany)} onClick={get}>
      {ready ? t('studio.parts.again') : t('studio.parts.get')}
    </button>
  );
}

/** The quieter actions of a made pack: the older pack's download beside Make it again, Delete. */
function PartsMore(props: { pack: Pack }) {
  const { view, remove, busy } = props.pack;
  const ready = packReady(view);
  if (!view || (!ready && !busy)) return null;
  return (
    <span className="parts-more">
      {ready && !ready.current && view.allowed && (
        <button type="button" className="btn btn-ghost" onClick={() => downloadPack(ready.url!, ready.file!, ready.manifest?.files.filter((f) => f.kind === 'part').length ?? 0)}>
          {t('studio.parts.downloadOlder', { size: formatBytes(ready.bytes ?? 0) })}
        </button>
      )}
      <button type="button" className="btn btn-ghost danger" onClick={() => void remove()}>{busy ? t('studio.parts.stop') : t('studio.delete')}</button>
    </span>
  );
}

/**
 * Downloads' first card (laptop). Free: what the pack is, a Pro mark and Get the parts (the upgrade dialog). A paid
 * plan: the files it holds, then Get the parts, how far it is, or Download the zip with its size. Not shown where
 * the server cannot make packs.
 */
export function PartsCard(props: { projectId: string; onWall(): void }) {
  const pack = usePartsPack(props.projectId, { onWall: props.onWall });
  return <PartsCardBody pack={pack} onWall={props.onWall} />;
}

/** The card itself, for one state of the pack. */
export function PartsCardBody(props: { pack: Pack; onWall(): void }) {
  const { pack } = props;
  const { view } = pack;
  if (!view?.available) return null;
  return (
    <section className="parts-card" aria-labelledby="parts-title">
      <div className="parts-head">
        <div className="parts-intro">
          <h3 id="parts-title">{t('studio.parts.title')}{!view.allowed && <span className="pill parts-pro">Pro</span>}</h3>
          <p className="muted">{t('studio.parts.what')}</p>
        </div>
        <PartsAction pack={pack} onWall={props.onWall} />
      </div>
      {view.allowed && <PartsList view={view} />}
      <PartsNotes pack={pack} />
      {view.allowed && <PartsMore pack={pack} />}
    </section>
  );
}

// ---- the phone's sheet ----------------------------------------------------------------------------------------------

type SheetState = { projectId: string; name: string } | null;
let sheet: SheetState = null;
const listeners = new Set<() => void>();
const setSheet = (s: SheetState) => { sheet = s; listeners.forEach((l) => l()); };
const useSheet = () => useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => sheet, () => null);

/** Opens the phone's parts sheet for a track. */
export const openPartsSheet = (projectId: string, name: string) => setSheet({ projectId, name });

/**
 * The ⋯ list's line, under Download MP3: "Get the parts", with a Pro mark on Free. Free opens the upgrade dialog at
 * once; a paid plan opens the sheet.
 */
export function partsAction(o: { projectId: string | null; name: string; free: boolean; onWall(): void }): MenuAction {
  return {
    label: t('studio.parts.get'), icon: <PartsIcon />, disabled: !o.projectId, ...(o.free ? { note: 'Pro' } : {}),
    run: () => {
      if (!o.projectId) return;
      if (o.free) { track('parts-open', { plan: 'free', from: 'phone' }); showWall(o.onWall); return; }
      openPartsSheet(o.projectId, o.name);
    },
  };
}

/** The phone's sheet: what the pack holds, then one button (Get the parts, how far it is, Download the zip). */
export function PartsSheetHost(props: { onWall(): void }) {
  const open = useSheet();
  if (!open) return null;
  return <PartsSheet key={open.projectId} projectId={open.projectId} name={open.name} onWall={props.onWall} onClose={() => setSheet(null)} />;
}

function PartsSheet(props: { projectId: string; name: string; onWall(): void; onClose(): void }) {
  const phone = useBigSheet();
  const wall = () => { props.onClose(); props.onWall(); };
  const pack = usePartsPack(props.projectId, { onWall: wall });
  const { view } = pack;
  // a plan that does not include it (it changed since the list was drawn): the upgrade dialog instead
  useEffect(() => { if (view && view.available && !view.allowed) { showWall(wall); } }, [view?.allowed, view?.available]); // eslint-disable-line react-hooks/exhaustive-deps
  return <PartsSheetBody pack={pack} name={props.name} phone={phone} onWall={wall} onClose={props.onClose} />;
}

/** The sheet itself, for one state of the pack. */
export function PartsSheetBody(props: { pack: Pack; name: string; phone: boolean; onWall(): void; onClose(): void }) {
  const { pack, phone } = props;
  const { view } = pack;
  const wall = props.onWall;
  return (
    <DialogFrame labelledBy="parts-sheet-title" className="parts-sheet" phone={phone} onClose={props.onClose} initial={() => document.querySelector<HTMLElement>('.parts-sheet')}>
        {phone && <span className="action-sheet-grab" aria-hidden="true" />}
        <div className="modal-head">
          <h2 id="parts-sheet-title">{t('studio.parts.title')}</h2>
          <button type="button" className="btn btn-ghost btn-icon" aria-label={t('studio.close')} onClick={props.onClose}><CloseIcon /></button>
        </div>
        <div className="parts-sheet-body">
          <p className="muted">{t('studio.parts.whatNamed', { name: props.name })}</p>
          {view?.available === false && <p className="muted parts-note">{t('studio.parts.unavailable')}</p>}
          {view?.allowed && <PartsList view={view} phone />}
          <PartsNotes pack={pack} />
          {view?.allowed && <PartsMore pack={pack} />}
        </div>
        {view?.available && view.allowed && <div className="parts-sheet-foot"><PartsAction pack={pack} onWall={wall} phone /></div>}
    </DialogFrame>
  );
}
