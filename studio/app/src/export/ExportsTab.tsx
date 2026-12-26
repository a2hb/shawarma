import { useCallback, useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { ConfirmDialog } from '../projects/Modal';
import { type ExportEntry, deleteExport, exportFileUrl, listExports, revealInFinder } from '../projects/api';
import './exports.css';
import { ReportProblem } from '../feedback/ReportProblem';
import { formatDate, t } from '../i18n';
import { rich } from '../i18n/rich';
import { CertificateCard } from '../certificate/CertificateCard';
import { GameCard, type GameAsk, type ThemeFrom } from './GameFiles';
import { PartsCard } from './PartsPack';
import { appErrorText } from '../songs/pageError';

export const formatBytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(0)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`;

export const formatDuration = (sec: number | null) => {
  if (sec === null || !Number.isFinite(sec)) return '';
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

const formatWhen = (iso: string) => {
  const d = new Date(iso);
  return t('studio.history.dayTime', { day: formatDate(d, { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }), time: formatDate(d, { hour: '2-digit', minute: '2-digit' }) });
};

const kindLabel = (kind: 'wav' | 'mp3' | 'small' | 'mp4') => ({ wav: 'WAV', mp3: 'MP3', small: t('studio.exports.smallMp3'), mp4: t('studio.exports.mp4Video') })[kind];

/** The browser can hand a video file to the phone's share sheet (iOS: Save Video puts it in Photos). */
export const canShareVideo = () => {
  try { return typeof navigator.share === 'function' && Boolean(navigator.canShare?.({ files: [new File([''], 'clip.mp4', { type: 'video/mp4' })] })); } catch { return false; }
};

/**
 * Phones: Save to Photos through the share sheet with the MP4 itself. The file is fetched ahead, so the tap
 * shares it at once (Safari wants the share inside the tap); where sharing fails, the file downloads instead.
 */
function SaveToPhotos(props: { url: string; file: string; name: string }) {
  const blob = useRef<Promise<File> | null>(null);
  const fetchFile = () => (blob.current ??= fetch(props.url, { credentials: 'same-origin' }).then(async (r) => {
    if (!r.ok) throw new Error(`status ${r.status}`);
    return new File([await r.blob()], props.file, { type: 'video/mp4' });
  }));
  useEffect(() => { void fetchFile().catch(() => { blob.current = null; }); }, [props.url]);
  const download = () => { const a = document.createElement('a'); a.href = props.url; a.download = props.file; document.body.append(a); a.click(); a.remove(); };
  const save = async () => {
    try {
      const file = await fetchFile();
      if (!navigator.canShare?.({ files: [file] })) { download(); return; }
      await navigator.share({ files: [file] });
    } catch (e) {
      if ((e as Error).name !== 'AbortError') download();   // closing the share sheet is not a failure
    }
  };
  return <button type="button" className="btn btn-outline" aria-label={t('studio.exports.saveNamed', { name: props.name })} onClick={() => void save()}>{t('studio.app.saveToPhotos')}</button>;
}

/**
 * The video's first moments as its picture before it plays: Safari draws nothing for preload="metadata" alone,
 * so it is moved a little way in once the metadata is there, and back to the start when it plays.
 */
const posterFrame = {
  onLoadedMetadata: (e: SyntheticEvent<HTMLVideoElement>) => {
    const v = e.currentTarget;
    if (v.currentTime > 0 || v.dataset.poster) return;
    v.dataset.poster = 'shown';
    v.currentTime = Math.min(0.1, (v.duration || 1) / 2);
  },
  onPlay: (e: SyntheticEvent<HTMLVideoElement>) => {
    const v = e.currentTarget;
    if (v.dataset.poster !== 'shown') return;
    v.dataset.poster = 'played';
    v.currentTime = 0;
  },
};

/**
 * Past exports of the open project, newest first. Each has a native audio player (nothing loads or
 * plays until the user presses play) and Delete; on this Mac Reveal in Finder, hosted a Download per
 * file (there is no project folder to open). `retentionDays`: the plan deletes exports older than that
 * (Free), said once above the list.
 */
export function ExportsTab(props: {
  projectId: string | null; refreshKey: number; onNotice(text: string): void; onExport?(): void; exporting?: boolean; retentionDays?: number | null;
  hosted?: boolean;
  /** A phone: a video is offered as Save to Photos (the share sheet) where the browser can share files. */
  phone?: boolean;
  /** The parts pack on a plan without it: the upgrade dialog (PartsPack.tsx). */
  onPartsWall?(): void;
  /** The game files (GameFiles.tsx): their wall, what the card asks the chat, and whether the track is a set of scenes. */
  onGameWall?(): void; onGameAsk?: GameAsk; theme?: ThemeFrom; scenes?: boolean;
}) {
  const [list, setList] = useState<ExportEntry[] | null>(null);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<ExportEntry | null>(null);
  const { projectId, onNotice } = props;

  const load = useCallback(async () => {
    if (!projectId) { setList(null); return; }
    try { setList(await listExports(projectId)); setError(''); } catch (e) { setError(t('studio.exports.loadFailed', { error: appErrorText(e) })); }
  }, [projectId]);
  useEffect(() => { void load(); }, [load, props.refreshKey]);

  const reveal = async (file?: string) => {
    if (!projectId) return;
    try { await revealInFinder(projectId, file); } catch (e) { onNotice(t('studio.exports.revealFailed', { error: appErrorText(e) })); }
  };
  const remove = async (e: ExportEntry) => {
    setConfirm(null);
    if (!projectId) return;
    try { await deleteExport(projectId, e.name); onNotice(t('studio.exports.deleted', { name: e.name })); } catch (err) { onNotice(t('studio.exports.deleteFailed', { name: e.name, error: appErrorText(err) })); }
    await load();
  };

  const [shareVideo] = useState(() => Boolean(props.phone && props.hosted) && canShareVideo());
  if (!projectId) return <div className="exports-empty muted">{t('studio.exports.noProject')}</div>;
  return (
    <div className="exports-tab">
      <div className="exports-head">
        <h2>{t('studio.app.tabExports')}</h2>
        {!props.hosted && <button className="btn btn-outline" onClick={() => void reveal()}>{t('studio.exports.openFolder')}</button>}
      </div>
      <PartsCard projectId={projectId} onWall={props.onPartsWall ?? (() => {})} />
      <GameCard projectId={projectId} onWall={props.onGameWall ?? (() => {})} onAsk={props.onGameAsk} scenes={Boolean(props.scenes)} theme={props.theme} />
      {props.hosted && <CertificateCard projectId={projectId} refreshKey={props.refreshKey} />}
      {props.retentionDays != null && <p className="exports-note muted">{t('studio.exports.retention', { count: props.retentionDays })}</p>}
      {error && <div role="alert" className="err-text">{error} <ReportProblem error={error} /></div>}
      {list && list.length === 0 && (
        <div className="exports-empty">
          <p>{props.hosted
            ? t('studio.exports.emptyHosted')
            : t('studio.exports.emptyLocal')}</p>
          {props.onExport && <button className="btn btn-primary" disabled={props.exporting} onClick={props.onExport}>{t('studio.exports.exportTrack')}</button>}
        </div>
      )}
      <ul className="export-list" aria-label={t('studio.exports.label')}>
        {list?.map((e) => {
          const playable = e.files.find((f) => f.kind === 'mp3') ?? e.files.find((f) => f.kind === 'wav') ?? e.files[0];
          return (
            <li key={e.name} className="export-item">
              <div className="export-top">
                <span className="export-name" title={e.name}>{e.name}</span>
                <span className="export-meta">
                  {e.durationSec !== null && <span>{formatDuration(e.durationSec)}</span>}
                  <span>{formatWhen(e.createdAt)}</span>
                </span>
              </div>
              {playable?.kind === 'mp4'
                ? <video className="export-video-player" controls preload="metadata" playsInline src={exportFileUrl(projectId, playable.file)} aria-label={t('studio.sounds.play', { name: e.name })} {...posterFrame} />
                : playable && <audio className="export-audio" controls preload="none" src={exportFileUrl(projectId, playable.file)} aria-label={t('studio.sounds.play', { name: e.name })} />}
              <div className="export-bottom">
                <span className="export-files">
                  {e.files.map((f) => <span key={f.file} className="pill" title={f.file}>{kindLabel(f.kind)} · {formatBytes(f.bytes)}</span>)}
                </span>
                <span className="export-actions">
                  {props.hosted
                    ? e.files.map((f) => f.kind === 'mp4' && shareVideo ? (
                      <SaveToPhotos key={f.file} url={exportFileUrl(projectId, f.file)} file={f.file.split('/').pop()!} name={e.name} />
                    ) : (
                      <a key={f.file} className="btn btn-outline" href={exportFileUrl(projectId, f.file)} download={f.file.split('/').pop()}
                        aria-label={t('studio.exports.downloadAs', { name: e.name, kind: kindLabel(f.kind) })}>{t('studio.exports.download', { kind: kindLabel(f.kind) })}</a>
                    ))
                    : <button className="btn btn-outline" onClick={() => void reveal(e.files[0].file)} aria-label={t('studio.exports.revealNamed', { name: e.name })}>{t('studio.sidebar.reveal')}</button>}
                  <button className="btn btn-outline danger" onClick={() => setConfirm(e)} aria-label={t('studio.sounds.deleteNamed', { name: e.name })}>{t('studio.delete')}</button>
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      {confirm && (
        <ConfirmDialog title={t('studio.exports.deleteTitle')} confirmLabel={t('studio.exports.deleteTitle')} danger onClose={() => setConfirm(null)} onConfirm={() => remove(confirm)}>
          <p>{rich('studio.exports.deleteAsk', { name: confirm.name, files: confirm.files.map((f) => f.file).join(', '), b: (c) => <strong>{c}</strong> })}</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
