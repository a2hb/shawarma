import { useMemo, useState } from 'react';
import { FIT_LENGTHS, MAX_CLIP_SEC, MAX_FIT_SEC, MIN_FIT_SEC, type SongMap } from '@shawarma/shared';
import { type ExportRange, ExportRangeError, rangeSeconds, resolveRange } from './range';
import { formatDuration } from './ExportsTab';
import { t } from '../i18n';
import { appErrorText } from '../songs/pageError';
import { CREDIT_LINE } from '@shawarma/shared';

/** UI state of the range picker (cycle fields stay text while typing). */
export interface RangeChoice { kind: 'all' | 'section' | 'cycles' | 'exact'; section: number; from: string; to: string; /** The exact length, in seconds, as typed. */ seconds: string }
export const DEFAULT_RANGE: RangeChoice = { kind: 'all', section: 0, from: '0', to: '8', seconds: '30' };

export function toExportRange(c: RangeChoice): ExportRange {
  if (c.kind === 'section') return { kind: 'section', index: c.section };
  if (c.kind === 'cycles') return { kind: 'cycles', from: c.from.trim() === '' ? NaN : Number(c.from), to: c.to.trim() === '' ? NaN : Number(c.to) };
  if (c.kind === 'exact') return { kind: 'exact', seconds: c.seconds.trim() === '' ? NaN : Number(c.seconds) };
  return { kind: 'all' };
}

/** The export popover's body: what to render (whole song, a section, or cycles) and the small-copy option. */
export function ExportOptions(props: {
  map: SongMap | null; choice: RangeChoice; onChoice(c: RangeChoice): void; small: boolean; onSmall(v: boolean): void;
  /** Hosted: the files are downloaded from the Exports tab (there is no project folder). */
  hosted?: boolean;
  /** Video for TikTok: start it, whether one is running, and the shawarma.example mark (only Pro may turn it off). */
  onVideo?(): void; videoBusy?: boolean; videoMark?: boolean; onVideoMark?(v: boolean): void; canHideMark?: boolean;
  /** "Music for my video" (video/MusicForVideo.tsx): opens its card above the parts. */
  onMusicForVideo?(): void;
  /** "For games" (export/GameFiles.tsx): opens its sheet. */
  onGame?(): void;
  /** The credit line in the files' tags ("Music: made with shawarma.example"): on by default, only Pro may turn it off. */
  /** Free: this month's MP3s (null: a plan, or this track paid for: WAV and MP3, not counted). */
  freeMp3?: { total: number; left: number } | null;
  /** Free: how to get the WAV (the download wall). */
  onWav?(): void;
  credit?: boolean; onCredit?(v: boolean): void; canHideCredit?: boolean;
}) {
  const [creditCopied, setCreditCopied] = useState(false);
  const copyCredit = () => {
    void navigator.clipboard?.writeText(CREDIT_LINE).then(() => { setCreditCopied(true); setTimeout(() => setCreditCopied(false), 2000); }, () => {});
  };
  const { map, choice } = props;
  const set = (patch: Partial<RangeChoice>) => props.onChoice({ ...choice, ...patch });
  const preview = useMemo(() => {
    try {
      const r = resolveRange(toExportRange(choice), map);
      if (choice.kind === 'exact') return { text: t('studio.exportOpts.exactNote'), error: '' };
      const cycles = t('studio.export.cycles', { from: r.from, to: r.to });
      return { text: map ? `${formatDuration(rangeSeconds(r, map.cps))} · ${cycles}` : cycles, error: '' };
    } catch (e) {
      return { text: '', error: appErrorText(e) };
    }
  }, [choice, map]);
  const sections = map?.sections ?? [];
  return (
    <div className="export-options">
      <fieldset className="export-range">
        <legend>{t('studio.exportOpts.what')}</legend>
        <label className="check">
          <input type="radio" name="export-range" checked={choice.kind === 'all'} onChange={() => set({ kind: 'all' })} />
          {t('studio.exportOpts.whole')}
        </label>
        <label className="check">
          <input type="radio" name="export-range" checked={choice.kind === 'section'} disabled={!sections.length} onChange={() => set({ kind: 'section' })} />
          {t('studio.exportOpts.section')}
        </label>
        {choice.kind === 'section' && sections.length > 0 && (
          <select className="export-select" aria-label={t('studio.exportOpts.which')} value={Math.min(choice.section, sections.length - 1)} onChange={(e) => set({ section: Number(e.target.value) })}>
            {sections.map((s, i) => <option key={i} value={i}>{t('studio.exportOpts.option', { n: i + 1, label: s.label.trim() || t('studio.exportOpts.sectionN', { n: i + 1 }), cycles: t('studio.exportOpts.cyclesCount', { count: s.cycles }) })}</option>)}
          </select>
        )}
        {!sections.length && <p className="muted hint">{t('studio.exportOpts.sectionsFrom')}</p>}
        <label className="check">
          <input type="radio" name="export-range" checked={choice.kind === 'cycles'} onChange={() => set({ kind: 'cycles', to: choice.kind === 'cycles' ? choice.to : String(map?.totalCycles ?? 8) })} />
          {t('studio.exportOpts.cycles')}
        </label>
        {choice.kind === 'cycles' && (
          <div className="row cycle-fields">
            <label>{t('studio.exportOpts.from')} <input type="number" min={0} step={1} value={choice.from} aria-label={t('studio.exportOpts.start')} onChange={(e) => set({ from: e.target.value })} /></label>
            <label>{t('studio.exportOpts.to')} <input type="number" min={0} step={1} value={choice.to} aria-label={t('studio.exportOpts.end')} onChange={(e) => set({ to: e.target.value })} /></label>
          </div>
        )}
        <label className="check">
          <input type="radio" name="export-range" checked={choice.kind === 'exact'} onChange={() => set({ kind: 'exact' })} />
          {t('studio.exportOpts.exact')}
        </label>
        {choice.kind === 'exact' && (
          <div className="export-lengths">
            <div className="row" role="group" aria-label={t('studio.exportOpts.exact')}>
              {FIT_LENGTHS.map((s) => <button key={s} type="button" className="btn btn-outline" aria-pressed={Number(choice.seconds) === s} onClick={() => set({ seconds: String(s) })}>{formatDuration(s)}</button>)}
            </div>
            <label className="row">{t('studio.exportOpts.seconds')} <input type="number" inputMode="decimal" min={MIN_FIT_SEC} max={MAX_FIT_SEC} step="0.1" value={choice.seconds} onChange={(e) => set({ seconds: e.target.value })} /></label>
          </div>
        )}
        {preview.error ? <p role="alert" className="err-text">{preview.error}</p> : <p className="muted hint" aria-live="polite">{preview.text}</p>}
      </fieldset>
      <label className="switch-row"><span>{t('studio.exportOpts.small')}</span><input type="checkbox" switch="" role="switch" checked={props.small} onChange={(e) => props.onSmall(e.target.checked)} /></label>
      {props.onCredit && (
        <div className="export-credit">
          <label className="switch-row">
            <span className="export-credit-label">{props.canHideCredit ? t('studio.exportOpts.credit') : t('studio.exportOpts.creditPro')}</span>
            <input type="checkbox" switch="" role="switch" checked={props.canHideCredit ? props.credit !== false : true} disabled={!props.canHideCredit}
              onChange={(e) => props.onCredit?.(e.target.checked)} />
          </label>
          <span className="export-credit-text">{CREDIT_LINE}</span>
          <p className="muted">{t('studio.exportOpts.creditNote')}</p>
          <div><button type="button" className="btn btn-outline" onClick={copyCredit}>{creditCopied ? t('studio.exportOpts.creditCopied') : t('studio.exportOpts.copyCredit')}</button></div>
        </div>
      )}
      <p className="muted">{props.freeMp3 ? t('studio.exportOpts.formatsFree', { count: props.freeMp3.left, total: props.freeMp3.total }) : t('studio.exportOpts.formats')}</p>
      {props.freeMp3 && props.onWav && <div><button type="button" className="btn btn-outline" onClick={props.onWav}>{t('studio.exportOpts.getWav')}</button></div>}
      {props.onVideo && (
        <div className="export-video">
          <h3>{t('studio.exportOpts.video')}</h3>
          <p className="muted">{t('studio.exportOpts.videoLength')}</p>
          <label className="switch-row">
            <span>{props.canHideMark ? t('studio.exportOpts.mark') : t('studio.exportOpts.markPro')}</span>
            <input type="checkbox" switch="" role="switch" checked={props.canHideMark ? Boolean(props.videoMark) : true} disabled={!props.canHideMark}
              onChange={(e) => props.onVideoMark?.(e.target.checked)} />
          </label>
          <button className="btn btn-primary" disabled={props.videoBusy} aria-busy={props.videoBusy} onClick={props.onVideo}>{t('studio.exportOpts.makeVideo')}</button>
        </div>
      )}
      {props.onGame && (
        <div className="export-video">
          <h3>{t('studio.game.title')}</h3>
          <p className="muted">{t('studio.game.what')}</p>
          <button className="btn btn-outline" onClick={props.onGame}>{t('studio.game.get')}</button>
        </div>
      )}
      {props.onMusicForVideo && (
        <div className="export-video">
          <h3>{t('video.entry')}</h3>
          <p className="muted">{t('video.upTo', { max: MAX_CLIP_SEC })}</p>
          <button className="btn btn-outline" onClick={props.onMusicForVideo}>{t('video.entry')}</button>
        </div>
      )}
    </div>
  );
}
