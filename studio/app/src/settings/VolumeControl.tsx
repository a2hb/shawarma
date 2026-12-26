// The volume in the song's toolbar (both views): one speaker button that opens a small panel with the slider
// and Mute, so the toolbar stays as narrow as before. The button shows the level at a glance (its waves).
import { useRef, useState } from 'react';
import { useDismissableDetails } from '../editor/StatusBar';
import { chooseVolume, DEFAULT_VOLUME, savedVolume } from './volume';
import { t } from '../i18n';

function Speaker({ volume }: { volume: number }) {
  return (
    <svg className="ic ic-4" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.5 6h2.2L8 3.2v9.6L4.7 10H2.5z" fill="currentColor" />
      {volume === 0
        ? <path d="M10.5 6l3.5 4M14 6l-3.5 4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" fill="none" />
        : <>
            <path d="M10.4 6.1a2.6 2.6 0 0 1 0 3.8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" fill="none" />
            {volume > 0.5 && <path d="M12.2 4.4a5 5 0 0 1 0 7.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" fill="none" />}
          </>}
    </svg>
  );
}

/** The listening volume and its setter (saved; Mute goes back to the level before it). */
function useVolume() {
  const [volume, setVolume] = useState(savedVolume);
  const beforeMute = useRef(volume > 0 ? volume : DEFAULT_VOLUME);
  const set = (v: number) => { setVolume(v); chooseVolume(v); };
  const toggleMute = () => { if (volume === 0) set(beforeMute.current); else { beforeMute.current = volume; set(0); } };
  return { volume, set, toggleMute };
}

/** Mute and the slider with the level: the toolbar's volume panel, and a row of the phone's song menu. */
export function VolumeRow(props: { className?: string; vol?: ReturnType<typeof useVolume> }) {
  const own = useVolume();
  const { volume, set, toggleMute } = props.vol ?? own;
  const pct = Math.round(volume * 100);
  return (
    <div className={`volume-panel ${props.className ?? ''}`} role="group" aria-label={t('studio.volume.label')}>
      <button type="button" className="btn btn-ghost btn-icon" aria-pressed={volume === 0}
        aria-label={volume === 0 ? t('studio.volume.unmute') : t('studio.volume.mute')} title={volume === 0 ? t('studio.volume.unmute') : t('studio.volume.mute')} onClick={toggleMute}>
        <Speaker volume={volume} />
      </button>
      <input type="range" className="volume-range" min={0} max={100} step={1} value={pct} aria-label={t('studio.volume.label')} aria-valuetext={`${pct}%`}
        onChange={(e) => set(Number(e.target.value) / 100)} style={{ ['--fill' as string]: `${pct}%` }} />
      <span className="volume-pct">{pct}%</span>
    </div>
  );
}

export function VolumeControl() {
  const vol = useVolume();
  const ref = useRef<HTMLDetailsElement>(null);
  useDismissableDetails(ref);
  const pct = Math.round(vol.volume * 100);
  return (
    <details ref={ref} className="popover volume">
      <summary className="btn btn-ghost btn-icon" aria-label={t('studio.volume.level', { percent: pct })} title={t('studio.volume.level', { percent: pct })}><Speaker volume={vol.volume} /></summary>
      <VolumeRow className="popover-panel" vol={vol} />
    </details>
  );
}
