import { useCallback, useEffect, useRef, useState } from 'react';
import { hunks, type VersionMeta } from '@shawarma/shared';
import { getProject, getVersion, renameVersion } from '../api';
import { ConfirmDialog } from '../projects/Modal';
import './history.css';
import { ReportProblem } from '../feedback/ReportProblem';
import { formatDate, t } from '../i18n';
import { rich } from '../i18n/rich';
import { appErrorText } from '../songs/pageError';
import { isEnter } from '../shell/keys';

const when = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const sameDay = d.toDateString() === new Date().toDateString();
  const time = formatDate(d, { hour: '2-digit', minute: '2-digit' });
  return sameDay ? t('studio.history.today', { time }) : t('studio.history.dayTime', { day: formatDate(d, { day: 'numeric', month: 'short' }), time });
};

/** Short label for a version: the person's name for it, else its message (initial and manual saves named plainly). */
export const versionLabel = (v: VersionMeta) => {
  if (v.name) return v.name;
  const m = v.message.trim();
  if (!m || m === 'manual save') return v.source === 'ai' ? t('studio.history.fromShawarma') : t('studio.saved');
  if (m === 'initial') return t('studio.history.created');
  // "Keep theirs" (friend/): the server's own message for a friend's version that was kept
  if (m === "a friend's version") return t('chat.pass.historyLabel');
  return m;
};

/** "V3": a version's number (its position when the server sends none). */
export const versionNumber = (v: VersionMeta, i: number) => `V${v.n ?? i + 1}`;

/**
 * The project's saved versions, newest first, numbered V1, V2… Each can be played without restoring it,
 * named, show what it changed (an inline diff against the version before it) and be restored into the
 * editor; restoring over unsaved edits asks first.
 */
export function HistoryTab(props: {
  projectId: string | null; refreshKey: number; isDirty(): boolean; onRestore(code: string, version: VersionMeta): void;
  /** Plays a version's code (the editor's song is left as it is); onStop stops it. */
  onPlay?(code: string): Promise<void>; onStop?(): void;
  /** Starts a new track from a version (its code), in the same album. */
  onFork?(code: string, version: VersionMeta): void;
}) {
  const { projectId } = props;
  const [versions, setVersions] = useState<VersionMeta[] | null>(null);
  const [open, setOpen] = useState<Record<string, { before: string; after: string } | 'loading'>>({});
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<{ v: VersionMeta; code: string } | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [naming, setNaming] = useState<{ id: string; text: string } | null>(null);
  // leaving the tab stops a version that is playing
  const playingRef = useRef<string | null>(null);
  playingRef.current = playing;
  const stopRef = useRef(props.onStop);
  stopRef.current = props.onStop;
  useEffect(() => () => { if (playingRef.current) stopRef.current?.(); }, []);

  const load = useCallback(async () => {
    if (!projectId) { setVersions(null); return; }
    try { setVersions((await getProject(projectId)).versions); setError(''); } catch (e) { setError(t('studio.history.loadFailed', { error: appErrorText(e) })); }
  }, [projectId]);
  useEffect(() => { setOpen({}); }, [projectId]);
  useEffect(() => { void load(); }, [load, props.refreshKey]);

  const toggleDiff = async (v: VersionMeta, prev: VersionMeta | undefined) => {
    if (!projectId) return;
    if (open[v.id]) { setOpen(({ [v.id]: _, ...rest }) => rest); return; }
    setOpen((o) => ({ ...o, [v.id]: 'loading' }));
    try {
      const [after, before] = await Promise.all([getVersion(projectId, v.id), prev ? getVersion(projectId, prev.id) : Promise.resolve({ code: '' })]);
      setOpen((o) => ({ ...o, [v.id]: { before: before.code, after: after.code } }));
    } catch (e) {
      setOpen(({ [v.id]: _, ...rest }) => rest);
      setError(t('studio.history.versionFailed', { error: appErrorText(e) }));
    }
  };

  const play = async (v: VersionMeta) => {
    if (!projectId || !props.onPlay) return;
    if (playing === v.id) { setPlaying(null); props.onStop?.(); return; }
    try {
      const { code } = await getVersion(projectId, v.id);
      setPlaying(v.id);
      await props.onPlay(code);
    } catch (e) { setPlaying(null); setError(t('studio.history.playFailed', { error: appErrorText(e) })); }
  };
  const saveName = async () => {
    if (!projectId || !naming) return;
    const { id, text } = naming;
    setNaming(null);
    try { setVersions((await renameVersion(projectId, id, text)).versions); } catch (e) { setError(t('studio.history.renameFailed', { error: appErrorText(e) })); }
  };

  const fork = async (v: VersionMeta, num: string) => {
    if (!projectId || !props.onFork) return;
    try { props.onFork((await getVersion(projectId, v.id)).code, { ...v, name: v.name || num }); }
    catch (e) { setError(t('studio.history.versionFailed', { error: appErrorText(e) })); }
  };
  const restore = async (v: VersionMeta) => {
    if (!projectId) return;
    try {
      const { code } = await getVersion(projectId, v.id);
      if (props.isDirty()) setConfirm({ v, code }); else props.onRestore(code, v);
    } catch (e) { setError(t('studio.history.versionFailed', { error: appErrorText(e) })); }
  };

  if (!projectId) return <div className="history-empty muted">{t('studio.history.noProject')}</div>;
  // oldest first from the server; shown newest first, each diffed against the one before it
  const list = versions ?? [];
  return (
    <div className="history-tab">
      <div className="history-head"><h2>{t('studio.app.tabHistory')}</h2>{versions && <span className="muted">{t('studio.history.versions', { count: versions.length })}</span>}</div>
      {error && <div role="alert" className="err-text">{error} <ReportProblem error={error} /></div>}
      {versions && versions.length === 0 && <p className="history-empty muted">{t('studio.history.none')}</p>}
      <ol className="version-list" aria-label={t('studio.history.label')}>
        {[...list].reverse().map((v, i) => {
          const prev = list[list.length - 2 - i];
          const num = versionNumber(v, list.length - 1 - i);
          const isPlaying = playing === v.id;
          const diff = open[v.id];
          const changes = diff && diff !== 'loading' ? hunks(diff.before, diff.after).filter((h) => h.kind === 'change') : [];
          return (
            <li key={v.id} className={`version-item${isPlaying ? ' playing' : ''}`}>
              <div className="version-row">
                {props.onPlay && (
                  <button className="version-play" aria-label={t(isPlaying ? 'studio.palette.stopNamed' : 'studio.palette.playNamed', { name: num })} aria-pressed={isPlaying} onClick={() => void play(v)}>
                    {isPlaying
                      ? <svg className="ic ic-3" viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="2" width="8" height="8" rx="1.5" fill="currentColor" /></svg>
                      : <svg className="ic ic-3" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 1.5l7.5 4.5L3 10.5z" fill="currentColor" /></svg>}
                  </button>
                )}
                <span className="version-num">{num}</span>
                {naming?.id === v.id
                  ? <input className="version-name-input" aria-label={t('studio.history.nameFor', { name: num })} autoFocus maxLength={80} value={naming.text}
                      onChange={(e) => setNaming({ id: v.id, text: e.target.value })}
                      onKeyDown={(e) => { if (isEnter(e)) void saveName(); if (e.key === 'Escape') setNaming(null); }}
                      onBlur={() => void saveName()} />
                  : <span className="version-label" title={v.message}>{versionLabel(v)}</span>}
                <span className="version-time">{v.source === 'ai' ? t('chat.who') : t('studio.history.you')} · {when(v.createdAt)}</span>
              </div>
              <div className="version-actions">
                <button className="btn btn-outline" onClick={() => setNaming({ id: v.id, text: v.name ?? '' })} aria-label={t('studio.history.renameNamed', { name: num })}>{t('studio.rename')}</button>
                <button className="btn btn-outline" aria-expanded={Boolean(diff)} onClick={() => void toggleDiff(v, prev)}>{diff ? t('studio.history.hideChanges') : t('studio.history.showChanges')}</button>
                <button className="btn btn-outline" onClick={() => void restore(v)} aria-label={t('studio.history.restoreNamed', { name: versionLabel(v), time: when(v.createdAt) })}>{t('studio.app.draftRestore')}</button>
                {props.onFork && <button className="btn btn-outline" onClick={() => void fork(v, num)} aria-label={t('studio.history.forkNamed', { name: num })}>{t('studio.history.fork')}</button>}
              </div>
              {diff === 'loading' && <div className="muted">{t('common.loading')}</div>}
              {diff && diff !== 'loading' && (
                <div className="version-diff" aria-label={t('studio.history.changesIn', { name: versionLabel(v) })}>
                  {changes.length === 0 && <div className="muted">{prev ? t('studio.history.same') : t('studio.history.empty')}</div>}
                  {changes.map((h) => (
                    <pre key={h.id} className="hunk-ro">
                      {h.removed && <span className="del">{h.removed.replace(/\n$/, '').replace(/^/gm, '- ')}</span>}
                      {h.added && <span className="add">{h.added.replace(/\n$/, '').replace(/^/gm, '+ ')}</span>}
                    </pre>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {confirm && (
        <ConfirmDialog title={t('studio.history.replaceTitle')} confirmLabel={t('studio.history.restoreThis')} onClose={() => setConfirm(null)}
          onConfirm={() => { const c = confirm; setConfirm(null); props.onRestore(c.code, c.v); }}>
          <p>{rich('studio.history.replaceText', { name: versionLabel(confirm.v), b: (c) => <strong>{c}</strong> })}</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
