// "Music for my video": the open track fitted to a clip's exact length, by rule, on the device. A phone gets a sheet
// over the chat (its ⋯ list opens it); a laptop gets a card above the parts in the Track tab (the download options
// open it). The clip never leaves the device; the saved video is made on the device; the only thing sent to the
// server is "Download the track", a normal track download under the plan's rules.
import { type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { FIT_LENGTHS, type FitPlan, type InspectReport, MAX_CLIP_SEC, MAX_FIT_SEC, MAX_MARKS, MIN_CLIP_SEC, partLanes } from '@shawarma/shared';
import type { EditorHandle } from '../editor/Editor';
import { ServerError } from '../api';
import { CloseIcon, DownloadIcon, PauseIcon, PhoneSheet, PlayIcon, VideoIcon, WaveIcon } from '../shell/PhoneShell';
import { partNames } from '../player/partName';
import { rangeExportName } from '../export/range';
import { safeFileName } from '../export/zip';
import { track } from '../seo/track';
import { formatNumber, t } from '../i18n';
import { fitFacts, readTrackFacts, type TrackFacts } from '../export/exactLength';
import { type Clip, ClipError, checkLength, clock, readClip } from './clipFile';
import { deviceVideoType, recordVideo } from './record';
import { downloadFitted, type Pcm, renderFitted, SoundTooSlow, soundLimitMs, withSoundLimit } from './sound';
import { deviceVideoFits } from '../account/downloadRule';
import { bpmOf, cutAt, namedCut, sectionSpans } from './words';
import { shortLabels } from '../songs/parts';
import { SectionName } from '../player/SectionName';
import '../player/player.css';
import './video.css';
import { appErrorText } from '../songs/pageError';

export interface VideoDeps {
  phone: boolean;
  projectId: string | null;
  trackName: string;
  /** The editor's code and its check (the sections come from it; both must be of the same code). */
  inspected: { report: InspectReport; code: string } | null;
  editor: RefObject<EditorHandle | null>;
  /** Whether the track plays now (anything else that plays stops this one's clip). */
  playing: boolean;
  /** The track download's plan rule (Free: the download wall), as every download. */
  canDownload(): boolean;
  /** The download wall, as today. */
  onWall(): void;
  /** A paid plan, or this track paid for once, may turn the shawarma.example mark off; Free and the trial keep it (no switch). */
  canHideMark: boolean;
  /** The longest video saved on the device: 30 s on Free and the trial (as Video for TikTok), 60 s otherwise (account/downloadRule.ts). */
  maxVideoSec: number;
  /** Another download or video is being made. */
  busy: boolean;
  /** One change through the chat (the normal path, one free change on Free). */
  askChat(text: string): void;
  /** An iPhone that has not turned sound on yet says how (true: do not play). */
  soundLocked?(): boolean;
  onError(e: unknown): void;
  returnTo?: RefObject<HTMLElement | null>;
}

type Stage = 'add' | 'fitted' | 'saving' | 'ready';
type Fit =
  | { kind: 'none' }
  | { kind: 'ai'; why: 'sections' | 'tempo' }
  | { kind: 'ok'; plan: FitPlan; code: string; labels: string[] };

const PIECE_NAME = (seconds: number) => `video-${Math.round(seconds)}s`;

const download = (url: string, name: string) => {
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.append(a); a.click(); a.remove();
};

export function useMusicForVideo(d: VideoDeps): { open(): void; isOpen: boolean; sheet: ReactNode; card: ReactNode } {
  const [isOpen, setOpen] = useState(false);
  const [stage, setStage] = useState<Stage>('add');
  const [clip, setClip] = useState<Clip | null>(null);
  const [reading, setReading] = useState(false);
  const [length, setLength] = useState<number | null>(null);
  const [other, setOther] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [marks, setMarks] = useState<number[]>([]);
  const [progress, setProgress] = useState('');
  const [made, setMade] = useState<{ blob: Blob; url: string; name: string } | null>(null);
  const [mark, setMark] = useState(true);
  const [note, setNote] = useState('');
  const [trackBusy, setTrackBusy] = useState(false);
  const [playing, setPlayingState] = useState(false);
  const playingRef = useRef(false);
  const setPlaying = (v: boolean) => { playingRef.current = v; setPlayingState(v); };
  const videoRef = useRef<HTMLVideoElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const pcmCache = useRef<{ code: string; pcm: Pcm } | null>(null);
  const stopTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The video being made: another track, another clip or "start again" stops it (its result is not shown). */
  const recording = useRef<AbortController | null>(null);
  const seconds = clip?.seconds ?? length;
  const showMark = d.canHideMark ? mark : true;
  const deviceType = useMemo(() => (typeof window === 'undefined' ? null : deviceVideoType()), []);

  // the track that was open: a new track starts again
  useEffect(() => { reset(); setOpen(false); }, [d.projectId]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (clip) URL.revokeObjectURL(clip.url); }, [clip]);
  useEffect(() => () => { if (made) URL.revokeObjectURL(made.url); }, [made]);
  // something else played (or stopped) the track: the clip stops with it
  useEffect(() => { if (!d.playing && playing) stopPlay(false); }, [d.playing]);   // eslint-disable-line react-hooks/exhaustive-deps

  // the track's notes (its end is made of them), read once while the sheet is open
  const [facts, setFacts] = useState<TrackFacts | null>(null);
  useEffect(() => {
    // (before a track has loaded, what was read is empty: nothing is wrong with it)
    if (!isOpen || !d.inspected?.code.trim() || facts?.code === d.inspected.code) return;
    let gone = false;
    const { code, report } = d.inspected;
    readTrackFacts(code, report.map ?? null).then((f) => { if (!gone) setFacts(f); }, (e: unknown) => { if (!gone) setProblem(appErrorText(e)); });
    return () => { gone = true; };
  }, [isOpen, d.inspected]);   // eslint-disable-line react-hooks/exhaustive-deps
  const known = facts && facts.code === d.inspected?.code ? facts : null;
  const fit: Fit = useMemo(() => {
    if (!seconds || !known) return { kind: 'none' };
    const r = fitFacts(known, seconds, marks);
    if (!r.ok) return { kind: 'ai', why: r.reason === 'tempo' ? 'tempo' : 'sections' };
    return { kind: 'ok', plan: r.plan, code: r.code, labels: shortLabels(known.sections.map((s) => s.label)) };
  }, [known, seconds, marks]);
  // the end is a section of its own on the timeline; it is not one of the track's parts
  const lanes = useMemo(() => {
    if (fit.kind !== 'ok') return null;
    const l = partLanes(fit.code);
    const own = l.parts.map((p, i) => ({ p, i })).filter(({ p }) => !/^theEnd\d*$/.test(p.name));
    return { parts: own.map((x) => x.p), plays: own.map((x) => l.plays[x.i]) };
  }, [fit]);

  function reset() {
    recording.current?.abort();
    recording.current = null;
    stopPlay(true);
    setStage('add'); setClip(null); setLength(null); setOther(null); setProblem(null); setMarks([]); setMade(null); setNote(''); setProgress('');
    pcmCache.current = null;
  }
  function stopPlay(quiet: boolean) {
    if (stopTimer.current) clearTimeout(stopTimer.current);
    stopTimer.current = null;
    const v = videoRef.current;
    if (v) { v.pause(); v.currentTime = 0; }
    if (playingRef.current && !quiet) d.editor.current?.stop();
    setPlaying(false);
  }
  const close = () => { stopPlay(false); setOpen(false); };
  const open = () => { if (!d.projectId) return; setOpen(true); track('video-open'); };

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setReading(true); setProblem(null);
    try {
      const c = await readClip(file);
      setClip(c); setLength(null); setOther(null); setMarks([]);
    } catch (e) {
      const k = e instanceof ClipError ? e : new ClipError('unreadable');
      setProblem(k.kind === 'long' ? t('video.tooLong', { length: clock(k.seconds ?? 0), max: MAX_CLIP_SEC })
        : k.kind === 'short' ? t('video.tooShort', { min: MIN_CLIP_SEC }) : t('video.unreadable'));
    } finally { setReading(false); if (fileRef.current) fileRef.current.value = ''; }
  };
  const pickLength = (s: number) => {
    try { setLength(checkLength(s, MAX_FIT_SEC)); setProblem(null); } catch { setLength(null); setProblem(t('video.lengthBad', { min: MIN_CLIP_SEC, max: MAX_FIT_SEC })); }
    setClip(null); setMarks([]);
  };
  const toFit = () => {
    if (!seconds) return;
    setStage('fitted');
    if (fit.kind === 'ok') track('video-fit', { how: 'rule' });
  };
  const fitByAi = () => {
    if (!seconds) return;
    const len = clock(seconds);
    const cuts = marks.map(clock).join(', ');
    d.askChat(cuts ? t('video.aiAskCuts', { length: len, cuts }) : t('video.aiAsk', { length: len }));
    track('video-fit', { how: 'ai' });
    close();
  };

  const play = async () => {
    if (fit.kind !== 'ok' || !seconds) return;
    if (playingRef.current) { stopPlay(false); return; }
    if (d.soundLocked?.()) return;
    try {
      await d.editor.current?.play(fit.code);
      const v = videoRef.current;
      if (v) { v.currentTime = 0; await v.play().catch(() => {}); }
      setPlaying(true);
      stopTimer.current = setTimeout(() => stopPlay(false), seconds * 1000);
    } catch (e) { d.onError(e); }
  };

  const pcmFor = async (f: Extract<Fit, { kind: 'ok' }>, onProgress?: (x: number) => void) => {
    if (pcmCache.current?.code === f.code) return pcmCache.current.pcm;
    const pcm = await renderFitted(d.editor.current!, f.code, f.plan.cycles, f.plan.seconds, onProgress);
    pcmCache.current = { code: f.code, pcm };
    return pcm;
  };

  const save = async (withMark = showMark) => {
    if (fit.kind !== 'ok' || !clip || !deviceType || d.busy) return;
    if (!deviceVideoFits(clip.seconds, d.maxVideoSec)) { wall(); return; }
    // a browser starts sound only inside a tap: the recording's own sound context is made here, before any wait
    let ctx: AudioContext;
    try { ctx = new AudioContext({ sampleRate: 48000 }); } catch { ctx = new AudioContext(); }
    recording.current?.abort();
    const stop = new AbortController();
    recording.current = stop;
    stopPlay(false);
    setStage('saving'); setProblem(null); setProgress(t('video.makingSound'));
    try {
      // how far the sound is, and a time limit: it never sits on "Making the sound…" with no end
      const pcm = await withSoundLimit(pcmFor(fit, (x) => { if (!stop.signal.aborted) setProgress(t('video.makingSoundPart', { percent: Math.round(x * 100) })); }), soundLimitMs(fit.plan.seconds));
      const len = clock(clip.seconds);
      setProgress(t('video.making', { done: clock(0), length: len }));
      const blob = await recordVideo({
        clipUrl: clip.url, width: clip.width, height: clip.height, seconds: clip.seconds, pcm, mark: withMark, type: deviceType, ctx,
        onProgress: (s) => { if (!stop.signal.aborted) setProgress(t('video.making', { done: clock(s), length: len })); }, signal: stop.signal,
      });
      if (stop.signal.aborted) return;
      const name = `${safeFileName(d.trackName, 'track')} ${len.replace(':', '-')}.mp4`;
      setMade({ blob, url: URL.createObjectURL(blob), name });
      setStage('ready');
      track('video-save', { how: 'device' });
    } catch (e) {
      if (stop.signal.aborted) return;
      setProblem(e instanceof SoundTooSlow ? t('video.soundSlow') : t('video.failed', { error: appErrorText(e) }));
      setStage('fitted');
    } finally {
      if (recording.current === stop) recording.current = null;
      void ctx.close().catch(() => {});
    }
  };
  const toPhotos = async () => {
    if (!made) return;
    const file = new File([made.blob], made.name, { type: made.blob.type || 'video/mp4' });
    if (!navigator.canShare?.({ files: [file] })) { download(made.url, made.name); return; }
    await navigator.share({ files: [file] }).catch((e: Error) => { if (e.name !== 'AbortError') download(made.url, made.name); });
  };

  /** The download wall. A phone's sheet steps aside for it (the fit is kept: the ⋯ list's line opens it again as it was). */
  const wall = () => { if (d.phone) close(); d.onWall(); };
  const downloadTrack = async () => {
    if (fit.kind !== 'ok' || !d.projectId || trackBusy || d.busy) return;
    if (!d.canDownload()) { wall(); return; }
    setTrackBusy(true); setNote(t('video.downloading'));
    try {
      const pcm = await withSoundLimit(pcmFor(fit), soundLimitMs(fit.plan.seconds));
      const name = rangeExportName(d.projectId, { from: 0, to: fit.plan.cycles, label: '', suffix: PIECE_NAME(fit.plan.seconds) });
      const r = await downloadFitted(d.projectId, name ?? PIECE_NAME(fit.plan.seconds), pcm);
      download(r.url, r.file);
      setNote(t('video.trackDone', { file: r.file }));
      track('video-save', { how: 'track' });
    } catch (e) {
      if (e instanceof ServerError && e.code === 'pro_export') { setNote(''); wall(); }
      else setNote(e instanceof SoundTooSlow ? t('video.soundSlow') : t('video.failed', { error: appErrorText(e) }));
    } finally { setTrackBusy(false); }
  };

  // ---- pieces of the screen ----
  const len = seconds ? clock(seconds) : '';
  const named = fit.kind === 'ok' ? namedCut(fit.plan, fit.labels) : null;
  const ends = fit.kind === 'ok' ? t(fit.plan.endsOnBar ? 'video.endsBar' : 'video.endsBeat') : '';
  const cutWords = named ? (named.hit ? t('video.hit', { section: named.section, time: named.time }) : t('video.near', { section: named.section, time: named.time, cut: named.cut })) : '';
  const fileInput = (
    <input ref={fileRef} type="file" accept="video/*" hidden data-testid="video-file" onChange={(e) => void choose(e.target.files?.[0])} />
  );
  const lengthChips = (
    <div className="vf-group">
      <p className="vf-label">{t('video.noClip')}</p>
      <div className="vf-chips" role="group" aria-label={t('video.noClip')}>
        {FIT_LENGTHS.map((s) => (
          <button key={s} type="button" className="btn btn-outline vf-chip" aria-pressed={!clip && length === s && other === null} onClick={() => { setOther(null); pickLength(s); }}>{clock(s)}</button>
        ))}
        <button type="button" className="btn btn-outline vf-chip" aria-pressed={other !== null} onClick={() => { setOther(other ?? ''); setLength(null); setClip(null); }}>{t('video.other')}</button>
        {other !== null && (
          <input className="vf-other" type="number" inputMode="decimal" min={MIN_CLIP_SEC} max={MAX_FIT_SEC} step="0.1" value={other} aria-label={t('video.otherLabel')} placeholder={t('video.otherLabel')} autoFocus
            onChange={(e) => { setOther(e.target.value); if (e.target.value.trim()) pickLength(Number(e.target.value)); else setLength(null); }} />
        )}
      </div>
    </div>
  );
  const drop = (
    <div className="vf-drop">
      {clip
        ? <p className="vf-picked"><VideoIcon /><span>{t('video.clipTag')} · {clock(clip.seconds)}</span></p>
        : null}
      <button type="button" className={`btn ${clip ? 'btn-outline' : 'btn-primary'} vf-choose`} disabled={reading} aria-busy={reading} onClick={() => fileRef.current?.click()}>
        <VideoIcon />{reading ? t('video.reading') : clip ? t('video.change') : t('video.choose')}
      </button>
      <p>{t('video.upTo', { max: MAX_CLIP_SEC })}</p>
    </div>
  );
  const problemLine = problem && <p className="vf-problem" role="alert">{problem}</p>;
  const clipBox = (big = false) => (
    <div className={`vf-clip${big ? ' big' : ''}`} data-playing={playing ? 'true' : 'false'}>
      {clip && <video ref={videoRef} src={clip.url} muted playsInline preload="auto" className="vf-clip-video" />}
      {fit.kind === 'ok' && (
        <button type="button" className="vf-clip-play" aria-label={playing ? t('video.pause') : clip ? t('video.play') : t('video.playTrack')} aria-pressed={playing} onClick={() => void play()}>
          {playing ? <PauseIcon /> : <PlayIcon />}
        </button>
      )}
      <span className="vf-clip-tag"><span>{clip ? t('video.clipTag') : t('video.lengthTag')}</span><span>{len}</span></span>
    </div>
  );
  const timeline = fit.kind === 'ok' && seconds && (
    <div className="vf-time">
      <div className="player-arrange">
        <div className="player-row player-ruler vf-cuts">
          <span className="player-row-head player-ruler-label">{t('video.cuts')}</span>
          <div className="player-track vf-cut-line" role="button" tabIndex={0} aria-label={t('video.cutsLabel')} data-testid="video-cut-line"
            onClick={(e) => {
              if (e.target !== e.currentTarget) return;
              const r = e.currentTarget.getBoundingClientRect();
              const at = cutAt(e.clientX - r.left, r.width, seconds);
              if (at === null) return;
              if (marks.length >= MAX_MARKS) { setProblem(t('video.cutsFull', { max: MAX_MARKS })); return; }
              setProblem(null);
              setMarks((m) => [...m, at].sort((a, b) => a - b));
            }}>
            {marks.map((m) => {
              const snapped = fit.plan.marks.find((x) => x.at === m);
              return (
                <button key={m} type="button" className={`vf-cut${snapped?.hit ? ' hit' : ''}`} style={{ ['--at' as string]: m / seconds }} aria-label={t('video.cutAt', { time: clock(m) })}
                  data-time={snapped?.hit ? clock(snapped.landsAt) : undefined} onClick={() => setMarks((all) => all.filter((x) => x !== m))} />
              );
            })}
          </div>
        </div>
        <div className="player-row player-ruler">
          <span className="player-row-head player-ruler-label">{t('video.sections')}</span>
          <div className="player-track">
            {sectionSpans(fit.plan, fit.labels, t('video.theEnd')).map((s, i) => <span key={i} className="player-section vf-section" title={s.label} style={{ ['--at' as string]: s.at, ['--w' as string]: s.width }}><SectionName name={s.label} /></span>)}
          </div>
        </div>
        {lanes && lanes.parts.length > 0 && (
          <div className="player-lanes">
            {lanes.parts.map((p, i) => (
              <div key={p.id} className="player-row player-lane" style={{ ['--lane' as string]: `var(--track-${(i % 6) + 1})` }}>
                <div className="player-row-head"><span className="player-lane-name">{partNames(lanes.parts)[i].sound}</span></div>
                <div className="player-track">
                  {sectionSpans(fit.plan, fit.labels, t('video.theEnd')).map((s, k) => lanes.plays[i]?.[k] && <span key={k} className="player-block vf-block" style={{ ['--at' as string]: s.at, ['--w' as string]: s.width }} />)}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="vf-scale"><span>{clock(0)}</span><span>{len}</span></div>
    </div>
  );
  const noRule = fit.kind === 'ai' && (
    <div className="vf-ai" role="status">
      <strong>{t('video.noRule', { length: len })}</strong>
      <p>{t(fit.why === 'tempo' ? 'video.noRuleTempo' : 'video.noRuleSections')}</p>
      <button type="button" className="btn btn-primary" onClick={fitByAi}>{t('video.fitAi', { length: len })}</button>
      <p className="vf-hint">{t('video.fitAiNote')}</p>
    </div>
  );
  const canSaveVideo = Boolean(clip && deviceType);
  // a clip longer than the plan's video (Free: 0:30): a plain line and the two-offer wall instead of Save
  const overCap = Boolean(clip && !deviceVideoFits(clip.seconds, d.maxVideoSec));
  const capLine = canSaveVideo && overCap && fit.kind === 'ok' && (
    <p className="vf-hint" role="status" data-testid="video-cap">{t('video.freeCap', { max: clock(d.maxVideoSec) })}</p>
  );
  const capButton = (
    <button type="button" className="btn btn-primary vf-save" onClick={wall}>{t('video.freeCapMore')}</button>
  );
  const saveOrCap = overCap ? capButton : null;
  const saveButton = saveOrCap ?? (
    <button type="button" className="btn btn-primary vf-save" disabled={fit.kind !== 'ok' || stage === 'saving' || d.busy} aria-busy={stage === 'saving'} onClick={() => void save()}>
      <VideoIcon />{stage === 'saving' ? progress : t('video.save')}
    </button>
  );
  const trackButton = (label: string) => (
    <button type="button" className="btn btn-primary vf-save" disabled={fit.kind !== 'ok' || trackBusy || d.busy} aria-busy={trackBusy} onClick={() => void downloadTrack()}>
      <DownloadIcon />{label}
    </button>
  );
  const fallback = !canSaveVideo && fit.kind === 'ok' && (
    <div className="vf-fallback">
      <strong className="vf-fallback-title">{t('video.fallbackTitle')}</strong>
      {clip && <p className="vf-hint">{t('video.noDevice')}</p>}
      <p className="vf-hint">{t('video.fallbackSteps')}</p>
    </div>
  );
  const fitSide = fit.kind === 'ok' && (
    <div className="vf-fit-side">
      <span className="pill ok">{t('video.fits')}</span>
      <strong className="vf-name">{d.phone ? d.trackName : named?.hit ? t('video.cardTitleHit', { length: len, section: named.section, time: named.time }) : t('video.cardTitle', { length: len })}</strong>
      {d.phone
        ? <span className="vf-words"><span className="vf-meta">{t('video.meta', { length: len, bpm: bpmOf(fit.plan.cps) })}</span> {cutWords} {ends}</span>
        : <span className="vf-words">{t('video.meta', { length: len, bpm: bpmOf(fit.plan.cps) })} · {!named?.hit && cutWords} {ends}</span>}
    </div>
  );
  const ready = stage === 'ready' && made && (
    <div className="vf-ready">
      <video className="vf-made" src={made.url} controls playsInline aria-label={t('video.ready')} data-testid="video-made" />
      <strong>{t('video.ready')}</strong>
      <span className="vf-hint">{t('video.readyMeta', { length: len, mb: formatNumber(made.blob.size / 1e6, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) })}</span>
      <div className="vf-row-btns">
        {d.phone && <button type="button" className="btn btn-primary" onClick={() => void toPhotos()}>{t('video.toPhotos')}</button>}
        <button type="button" className={`btn ${d.phone ? 'btn-outline' : 'btn-primary'}`} onClick={() => download(made.url, made.name)}>{t('video.downloadMp4')}</button>
      </div>
      {/* Free and the trial: the mark is always on, and there is no switch (account/downloadRule.ts canHideVideoMark) */}
      {d.canHideMark
        ? (
          <label className="switch-row vf-mark">
            <span>{t('video.mark')}<small>{t('video.markPro')}</small></span>
            <input type="checkbox" switch="" role="switch" checked={showMark} onChange={(e) => { setMark(e.target.checked); void save(e.target.checked); }} />
          </label>
        )
        : <p className="vf-mark" data-testid="video-mark-on">{t('video.markOn')}<small>{t('video.markOnWhy')}</small></p>}
    </div>
  );
  const alone = (stage === 'ready' || stage === 'fitted') && fit.kind === 'ok' && (canSaveVideo || stage === 'ready') && (
    <div className="vf-group">
      <p className="vf-label">{t('video.trackAlone')}</p>
      <button type="button" className="track-card vf-alone" disabled={trackBusy || d.busy} aria-busy={trackBusy} onClick={() => void downloadTrack()}>
        <span className="track-card-tile"><WaveIcon /></span>
        <span className="track-card-text"><strong>{d.trackName}</strong><span>{t('video.trackRow', { length: len })}</span></span>
        <span className="vf-alone-icon"><DownloadIcon /></span>
      </button>
      {note && <p className="vf-hint" role="status">{note}</p>}
    </div>
  );

  // ---- the phone's sheet ----
  const sheetBody = stage === 'add'
    ? (
      <div className="vf-form">
        <h1 className="phone-sheet-title">{t('video.title')}</h1>
        <p className="vf-lead">{t('video.lead', { name: d.trackName })}</p>
        {drop}
        {lengthChips}
        {problemLine}
      </div>
    )
    : stage === 'ready'
      ? <div className="vf-form">{ready}{alone}<button type="button" className="btn btn-outline vf-wide" onClick={reset}>{t('video.another')}</button></div>
      : (
        <div className="vf-form">
          <div className="vf-fit">{clipBox()}{fitSide || noRule}</div>
          {timeline}
          {fit.kind === 'ok' && seconds && <p className="vf-hint">{t('video.cutHint', { max: MAX_MARKS })}</p>}
          {problemLine}
          {capLine}
          {fallback}
          {canSaveVideo && alone}
          {!canSaveVideo && note && <p className="vf-hint" role="status">{note}</p>}
        </div>
      );
  const sheetFoot = stage === 'add'
    ? (
      <div className="phone-code-foot vf-foot">
        <button type="button" className="btn btn-primary" disabled={!seconds || !known} onClick={toFit}>{t('video.fit')}</button>
        {!seconds && <p className="vf-hint">{t('video.needFirst')}</p>}
      </div>
    )
    : (stage === 'fitted' || stage === 'saving') && fit.kind === 'ok'
      ? <div className="phone-code-foot vf-foot">{canSaveVideo ? saveButton : trackButton(t('video.downloadTrack'))}</div>
      : null;
  const sheet = d.phone && isOpen && (
    <PhoneSheet label={t('video.title')} onClose={close} returnTo={d.returnTo} className="vf-sheet" foot={sheetFoot}>
      {fileInput}
      {sheetBody}
    </PhoneSheet>
  );

  // ---- the laptop's card ----
  const card = !d.phone && isOpen && (
    <section className="vf-card" aria-label={t('video.title')}>
      {fileInput}
      <button type="button" className="btn btn-ghost btn-icon vf-close" aria-label={t('studio.phone.close')} onClick={close}><CloseIcon /></button>
      {stage === 'add' && (
        <div className="vf-card-add">
          <h2>{t('video.title')}</h2>
          <p className="vf-lead">{t('video.lead', { name: d.trackName })}</p>
          <div className="vf-card-row">{drop}{lengthChips}</div>
          {problemLine}
          <div className="vf-card-actions">
            <button type="button" className="btn btn-primary" disabled={!seconds || !known} onClick={toFit}>{t('video.fit')}</button>
            {!seconds && <span className="vf-hint">{t('video.needFirst')}</span>}
          </div>
        </div>
      )}
      {(stage === 'fitted' || stage === 'saving') && (
        <>
          <div className="vf-fit">
            {clipBox()}
            <div className="vf-card-side">
              {fitSide || noRule}
              {fit.kind === 'ok' && (
                <div className="vf-card-actions">
                  {canSaveVideo ? saveButton : trackButton(t('video.downloadTrack'))}
                  <button type="button" className="btn btn-outline" onClick={reset}>{t('video.change')}</button>
                </div>
              )}
              {problemLine}
              {capLine}
              {fallback}
              {note && !canSaveVideo && <p className="vf-hint" role="status">{note}</p>}
            </div>
          </div>
          {timeline}
          {fit.kind === 'ok' && <p className="vf-hint">{t('video.cutHint', { max: MAX_MARKS })}</p>}
        </>
      )}
      {stage === 'ready' && (
        <div className="vf-card-ready">
          {ready}
          <div className="vf-card-side">{alone}<button type="button" className="btn btn-outline" onClick={reset}>{t('video.another')}</button></div>
        </div>
      )}
    </section>
  );

  return { open, isOpen, sheet, card };
}
